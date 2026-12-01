# AFIS Operational Runbook: AuditLog Collection Migration & Maintenance

This runbook documents the safe operational procedure for migrating the AFIS `auditlogs` collection from a legacy MongoDB capped collection to a standard non-capped collection, verifying data integrity, and recovering from any operational interruption.

---

## 1. Context: Why Migration Requires a Maintenance Window

### 1.1 The Multi-Document Transaction Constraint
In MongoDB (WiredTiger storage engine), multi-document ACID transactions **cannot write to capped collections**. Any attempt to insert or update documents in a capped collection inside a transaction throws `OperationFailure: Transaction numbers are only allowed on a replica set member or mongos` or `Cannot perform operations on a capped collection in a multi-document transaction`.

To ensure full transactional consistency (so that operational state mutations—such as wagon reservations, freight booking, or rake assignment—roll back if audit persistence fails), the `auditlogs` collection must be a standard non-capped collection.

### 1.2 The One-Way Nature of Capped Collections
MongoDB does not provide an in-place command to un-cap an existing capped collection (`convertToCapped` exists only to convert standard collections to capped, not the inverse). The migration protocol implemented in [`afis-backend/src/migrations/migrate.ts`](../afis-backend/src/migrations/migrate.ts) executes the following sequence:
1. Creates a temporary staging collection: `auditlogs_uncapped_migrating`.
2. Copies all existing historical audit records via `$out` aggregation pipeline.
3. Reconciles delta documents created during the aggregation pass.
4. Performs an exact count verification (`copiedCount === currentSourceCount`).
5. Atomically renames the active capped collection to a backup (`auditlogs_capped_backup_<timestamp>`).
6. Atomically renames `auditlogs_uncapped_migrating` to `auditlogs`.
7. Synchronizes indexes via Mongoose `AuditLog.syncIndexes()`.

### 1.3 Why Live-Workload Migration Is Unsafe
Although `migrateOrRecoverAuditLogs()` includes a delta reconciliation query for records inserted during `$out`, running this against an active, concurrent write workload presents severe risks:
- **Write Skew / Race Conditions:** A high volume of incoming writes between delta reconciliation and the collection rename can result in uncopied records or count mismatch errors (`AuditLog migration verification failed: source has X docs but copied Y. Aborting promotion`).
- **Namespace Rename Locks:** Renaming collections in MongoDB requires an exclusive database metadata lock, which blocks incoming writes and causes connection pool exhaustion or transaction timeouts across active application pods.
- **Transaction Rollbacks:** In-flight transactions attempting to write to `auditlogs` during the rename phase will abort with namespace conflict errors.

**Policy:** The capped-to-uncapped migration **must strictly be performed within a scheduled maintenance window** with application writes quiesced.

---

## 2. Pre-Migration Checklist & Write Quiescence

### 2.1 Schedule Maintenance Window
- Coordinate a 30-to-60 minute operational maintenance window.
- Notify operations stakeholders and industry portal users.

### 2.2 Stop / Quiesce Application Writes
Before initiating the database migration, ensure zero client writes reach MongoDB:

1. **Ingress / Load Balancer Cutover:**
   Route incoming HTTP and WebSocket traffic at the reverse proxy (Nginx / Cloud Ingress / ALB) to a maintenance response (HTTP 503 Service Unavailable):
   ```bash
   # Example: Toggle Nginx maintenance configuration
   ln -sf /etc/nginx/conf.d/maintenance.conf /etc/nginx/sites-enabled/afis.conf
   nginx -s reload
   ```

2. **Stop Backend Application Instances:**
   Gracefully shut down all running Node.js backend processes to ensure all active database sessions and background workers (e.g. `checkAndGenerateAlerts` cron jobs) terminate cleanly:
   ```bash
   # If running via systemd:
   sudo systemctl stop afis-backend

   # If running via Docker / Kubernetes:
   kubectl scale deployment afis-backend --replicas=0
   ```

3. **Verify Zero Active Application Connections:**
   In `mongosh`, confirm no active client sessions are writing to `auditlogs`:
   ```javascript
   db.currentOp({
     "ns": "afis.auditlogs",
     "op": { "$in": ["insert", "update", "delete"] }
   });
   ```

---

## 3. Pre-Migration Backup & Verification

Always take a standalone, verified point-in-time backup prior to executing schema migrations.

### 3.1 Trigger Dedicated Backup
- **MongoDB Atlas:**
  Trigger an on-demand cluster snapshot via the Atlas Console:
  *Database Deployments* → *Cluster* → *Backup* → *Take On-Demand Snapshot*.
- **Self-Hosted / Replica Set via `mongodump`:**
  ```bash
  BACKUP_DIR="/var/backups/afis/pre-audit-migration-$(date +%s)"
  mkdir -p "$BACKUP_DIR"
  mongodump --uri="$MONGODB_URI" --collection=auditlogs --out="$BACKUP_DIR"
  ```

### 3.2 Verify the Backup
Verify that the dumped BSON file exists and matches the live collection count:
```bash
# Check record count in dump
bsondump "$BACKUP_DIR/afis/auditlogs.bson" | wc -l

# Compare against live collection count in mongosh:
mongosh "$MONGODB_URI" --eval "db.auditlogs.countDocuments()"
```

---

## 4. Execution: Running the Migration

The migration is invoked using the standard project migration command from `afis-backend/package.json`:

```bash
cd afis-backend
npm run migrate
```

### 4.1 Internal Migration Mechanics (`migrateOrRecoverAuditLogs`)
When `npm run migrate` runs (`ts-node src/migrations/migrate.ts`):
1. Connects to `MONGODB_URI`.
2. Inspects `db.collection('auditlogs').isCapped()`.
3. If already non-capped: Logs confirmation, cleans up any dangling temporary collections, and syncs indexes.
4. If capped:
   - Drops any stale `auditlogs_uncapped_migrating` collection.
   - Copies existing records to `auditlogs_uncapped_migrating`.
   - Reconciles delta documents with `timestamp >= migrationStart`.
   - Asserts `copiedCount === currentSourceCount`. If counts differ, aborts *before* touching the live collection.
   - Atomically renames `auditlogs` → `auditlogs_capped_backup_<timestamp>`.
   - Atomically renames `auditlogs_uncapped_migrating` → `auditlogs`.
   - Syncs all indexes defined in Mongoose schema [`AuditLog.ts`](../afis-backend/src/models/AuditLog.ts).

Expected console output:
```text
[info]: Starting AFIS database migrations...
[info]: Connected to MongoDB database
[info]: Migrating capped auditlogs collection to standard non-capped collection for transaction support...
[info]: Successfully migrated auditlogs to non-capped collection. Preserved 14502 historical records. Backup retained at auditlogs_capped_backup_1760375000000.
[info]: Synced 8 indexes for auditlogs
[info]: Migrations finished successfully across 18 collections.
```

---

## 5. Post-Migration Verification

Run the following verification checks in `mongosh "$MONGODB_URI"` before restoring application traffic:

### 5.1 Verify Non-Capped State
```javascript
// MUST return false
db.auditlogs.isCapped();
```

### 5.2 Verify Document Counts Match Backup
```javascript
// Find the backup collection name generated during migration:
const backupColls = db.getCollectionNames().filter(c => c.startsWith('auditlogs_capped_backup_')).sort().reverse();
const latestBackup = backupColls[0];

const activeCount = db.auditlogs.countDocuments();
const backupCount = db[latestBackup].countDocuments();

print(`Active auditlogs count: ${activeCount}`);
print(`Backup ${latestBackup} count: ${backupCount}`);

// Both counts MUST be identical
if (activeCount !== backupCount) {
  throw new Error(`Integrity check failed: ${activeCount} != ${backupCount}`);
}
```

### 5.3 Sample Document Content
```javascript
// Verify recent documents are intact with expected fields
db.auditlogs.find().sort({ timestamp: -1 }).limit(3).pretty();
```

### 5.4 Verify Indexes
```javascript
// List indexes on active collection
db.auditlogs.getIndexes();
```
Confirm the presence of all required indexes:
- `{ correlationId: 1 }`
- `{ timestamp: -1 }`
- `{ userId: 1, timestamp: -1 }`
- `{ resource: 1, resourceId: 1, timestamp: -1 }`
- `{ action: 1, timestamp: -1 }`
- `{ 'businessContext.freightRequestId': 1, timestamp: -1 }`
- `{ retentionCategory: 1, timestamp: 1 }`
- **Standard TTL Index (7 years / 2555 days):** `idx_audit_ttl_standard` with filter `{ retentionCategory: 'standard' }`
- **Extended TTL Index (10 years / 3650 days):** `idx_audit_ttl_extended` with filter `{ retentionCategory: 'extended' }`

---

## 6. Interruption & Recovery Procedures

If the migration process crashes, loses database connectivity, or is terminated mid-flight, the built-in crash-recovery protocol in `migrateOrRecoverAuditLogs()` resolves it automatically.

### 6.1 Automatic Recovery via Re-running Migration
Simply re-run the command:
```bash
cd afis-backend && npm run migrate
```
The recovery logic evaluates the collection state:
- **Scenario A (Crash during copy):** `auditlogs` is still active, `auditlogs_uncapped_migrating` is partial. The script drops the partial temporary collection and restarts the copy safely.
- **Scenario B (Crash after active rename but before temp rename):** `auditlogs` is missing, but `auditlogs_uncapped_migrating` has all verified records. The script detects `!activeExists && tempCount > 0` and immediately promotes `auditlogs_uncapped_migrating` to `auditlogs`.
- **Scenario C (Crash after temp drop or corruption):** `auditlogs` is missing, but `auditlogs_capped_backup_*` exists. The script detects `!activeExists` and restores `auditlogs` directly from the latest backup.

### 6.2 Manual Emergency Rollback
If manual operator intervention is required via `mongosh`:
```javascript
// 1. Identify collections
db.getCollectionNames().filter(c => c.includes('auditlogs'));

// 2. If auditlogs is missing and auditlogs_capped_backup_<ts> exists:
db['auditlogs_capped_backup_1760375000000'].renameCollection('auditlogs');

// 3. Drop orphaned temporary collection if present:
if (db.getCollectionNames().includes('auditlogs_uncapped_migrating')) {
  db.auditlogs_uncapped_migrating.drop();
}
```

---

## 7. Service Restoration & Operational Verification

1. **Start Backend Instances:**
   ```bash
   # Systemd
   sudo systemctl start afis-backend

   # Kubernetes
   kubectl scale deployment afis-backend --replicas=3
   ```

2. **Verify Backend Startup & Health:**
   Check application logs for successful database connection and zero startup errors:
   ```bash
   curl -s http://localhost:5001/api/health | jq .
   ```

3. **Verify Transactional Write with Audit Logging:**
   Execute a smoke test booking or state update:
   - Perform an authenticated request (e.g. `POST /api/freight/book` or `POST /api/alerts`).
   - Query `db.auditlogs.find().sort({ timestamp: -1 }).limit(1)` in `mongosh` to verify the audit document was created inside the transaction.

4. **Restore Ingress Traffic:**
   Remove the maintenance page at the reverse proxy / load balancer and monitor error rates and latency.

---

## 8. Distributed Token Revocation & Redis Operations

### 8.1 Key Structure & Automatic Expiration
Token revocation keys in Redis are written with strict TTLs derived from the access token's `exp` claim:
- `auth:revoked:jti:<jti>`: Flag `1` expiring when the access token reaches expiration (max 900 seconds / 15 minutes).
- `auth:revoked:thash:<sha256>`: Flag `1` expiring when the token reaches expiration.
- `auth:revoked:user:<userId>`: Epoch millisecond string representing the time of `logoutAll`. Retained for 24 hours (86,400 seconds) to ensure all tokens issued before logout expire naturally.

### 8.2 Memory Sizing & Sizing Formula
Because keys automatically expire via Redis `EX` TTL and values are minimal strings (`"1"` or a millisecond timestamp):
$$\text{Memory per revoked token} \approx 120 \text{ bytes}$$
Under high turnover (e.g., 100,000 logouts per 15-minute window), total Redis memory consumption for revocation keys remains under 15 MB.

### 8.3 Handling Redis Outages (HTTP 503 Fail-Closed Alerting)
When Redis is configured, AFIS enforces a **fail-closed outage policy**:
- If Redis connections fail or experience network partitions, `middleware/auth.ts` returns `HTTP 503 Service Unavailable`.
- **Operator Runbook on HTTP 503 Alert:**
  1. Inspect Redis cluster health and connectivity:
     ```bash
     redis-cli -u "$REDIS_URL" ping
     ```
  2. Check backend logs for `RevocationServiceUnavailableError`:
     ```bash
     grep "Revocation store unavailable" /var/log/afis/backend.log
     ```
  3. If Redis underwent node failover, verify DNS resolution and Sentinel/Cluster topology updates.
  4. Once Redis is reachable, requests resume immediately with 200/401; no server restart is required.

---

## 9. Cryptographic Audit Ledger Operations & Tamper Verification

### 9.1 Background Sealing Schedule
In production, audit records should be periodically sealed into `AuditBlock` documents to maintain a compact verification chain.
- Recommended sealing schedule: Every 5 minutes (or via a scheduled background worker executing `sealAuditRecords({ batchSize: 500 })`).
- Sealing is completely non-blocking and decoupled from live customer transactions.

### 9.2 Running Ledger Verification
Operations and compliance teams should run the audit verification CLI on a daily cron or before compliance audits:
```bash
cd afis-backend
npm run verify:audit
```
Expected output:
```text
===============================================================
AFIS CRYPTOGRAPHIC AUDIT LEDGER VERIFICATION
===============================================================

Connecting to MongoDB at: mongodb://***:***@cluster0...

Running cryptographic ledger audit...

---------------------------------------------------------------
VERIFICATION SUMMARY:
---------------------------------------------------------------
  • Overall Status:           VALID (PASSED)
  • Total Sealed Blocks:      48
  • Total Verified Records:   14502
  • Unsealed Records Pending: 12
  • Latest Block Index:       #47
  • Latest Block Hash:        095c0b6e992d1c86...

All sealed audit blocks and record Merkle roots verified successfully.
```

### 9.3 Incident Response: Tamper Violation Detected
If `npm run verify:audit` exits with status `1` and prints `[!] Tamper detected`:
1. **Identify Affected Block:** Note the block index reported (e.g. `Tamper detected in block #14`).
2. **Retrieve Boundary Information:**
   ```javascript
   db.auditblocks.findOne({ blockIndex: 14 });
   ```
3. **Inspect Modified Documents:**
   Compare the documents in MongoDB (`db.auditlogs.find({ sealedBlockIndex: 14 })`) against the external cold backup or SIEM archive for that time window (`firstRecordTimestamp` to `lastRecordTimestamp`).
4. **Initiate Security Incident:** Treat any Merkle root or block hash mismatch as an unauthorized administrative database modification or data corruption event.

