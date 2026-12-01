# RUNBOOK: Data Corruption & Integrity Issues

**Service:** AFIS Backend - MongoDB Data Integrity
**Owner:** Platform Engineering / DBA Team
**Last Updated:** 2026-08-26
**Version:** 1.0

---

## 📋 Quick Reference

| Severity | Impact | Response Time | Escalation |
|----------|--------|---------------|------------|
| **SEV-1** | Widespread corruption, data loss, financial impact | 15 min | Page: on-call + tech lead + engineering manager + legal |
| **SEV-2** | Collection-level corruption, referential integrity broken | 30 min | Page: on-call + tech lead + DBA |
| **SEV-3** | Document-level corruption, isolated inconsistencies | 1 hour | Slack: #incidents + on-call + DBA |
| **SEV-4** | Schema validation failures, minor inconsistencies | 4 hours | Ticket: assign to backend team |

---

## 🚨 Detection

### Alerts
- **Prometheus Alert:** `mongodb_data_corruption_detected > 0` (SEV-1)
- **Prometheus Alert:** `rate(mongodb_write_failures_total[5m]) > 10` (SEV-2)
- **Prometheus Alert:** `mongodb_invalid_document_count > 100` (SEV-3)
- **Application Logs:** `VALIDATION_ERROR`, `CAST_ERROR`, `DUPLICATE_KEY`, `REFERENCE_INTEGRITY_VIOLATION`
- **Scheduled Job:** Daily integrity check reports anomalies
- **User Reports:** "Data missing", "Wrong calculations", "Inconsistent state"

### Symptoms
- Mongoose validation errors on read (documents don't match schema)
- Referential integrity broken (freight request references deleted wagon)
- Duplicate unique keys (wagon numbers, user emails)
- Missing required fields in production documents
- Aggregation pipelines returning wrong results
- Checksum/hash mismatches on critical fields
- Index corruption (queries return incomplete results)

### Monitoring Queries

```promql
# Document validation failure rate
rate(mongoose_validation_errors_total[5m])

# Referential integrity violations (custom metric)
rate(referential_integrity_violations_total[5m])

# Duplicate key errors
rate(mongodb_write_errors_total{code="11000"}[5m])

# Collection stats anomalies
mongodb_collection_document_count / mongodb_collection_document_count_offset_1h > 1.5

# Index health
mongodb_index_build_status{status!="ready"} > 0

# Checksum mismatches (if implemented)
rate(data_checksum_mismatch_total[5m])
```

---

## 🔍 Diagnosis

### Step 1: Run Integrity Checks
```bash
# 1. Schema validation check (all collections)
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
const collections = ['users', 'freight_requests', 'wagons', 'rakes', 'routes', 'alerts', 'analytics', 'audit_logs'];
collections.forEach(coll => {
  const invalid = db[coll].find({ \$nor: [ { \$jsonSchema: db.getCollectionInfos({name: coll})[0].validator?.\$jsonSchema || {} } ] }).count();
  if (invalid > 0) print(coll + ': ' + invalid + ' invalid documents');
});
"

# 2. Referential integrity check
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
// Freight requests referencing non-existent wagons
const missingWagons = db.freight_requests.aggregate([
  { \$lookup: { from: 'wagons', localField: 'wagonIds', foreignField: '_id', as: 'wagonRefs' }},
  { \$match: { \$expr: { \$lt: [ { \$size: '\$wagonRefs' }, { \$size: '\$wagonIds' } ] }}},
  { \$project: { _id: 1, wagonIds: 1, missingCount: { \$subtract: [ { \$size: '\$wagonIds' }, { \$size: '\$wagonRefs' } ] } }}
]).toArray();
print('Freight requests with missing wagons:', missingWagons.length);
missingWagons.forEach(d => print('  ', d._id, 'missing:', d.missingCount));
"

# 3. Unique constraint violations
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
// Check for duplicate wagon numbers
db.wagons.aggregate([
  { \$group: { _id: '\$wagonNumber', count: { \$sum: 1 }, ids: { \$push: '\$_id' } }},
  { \$match: { count: { \$gt: 1 } }}
]).forEach(d => print('Duplicate wagonNumber:', d._id, 'count:', d.count, 'ids:', d.ids));

// Check for duplicate user emails
db.users.aggregate([
  { \$group: { _id: '\$email', count: { \$sum: 1 }, ids: { \$push: '\$_id' } }},
  { \$match: { count: { \$gt: 1 } }}
]).forEach(d => print('Duplicate email:', d._id, 'count:', d.count));
"

# 4. Required field check
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
// Freight requests missing required fields
db.freight_requests.find({
  \$or: [
    { sourceStation: { \$exists: false } },
    { destinationStation: { \$exists: false } },
    { commodity: { \$exists: false } },
    { status: { \$exists: false } }
  ]
}).forEach(d => print('Missing required:', d._id));
"

# 5. Index health check
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
db.getCollectionInfos().forEach(coll => {
  if (coll.indexSpecs) {
    coll.indexSpecs.forEach(idx => {
      print(coll.name + '.' + idx.name + ': ' + (idx.buildState || 'ready'));
    });
  }
});
"
```

### Step 2: Identify Corruption Scope
```bash
# Check specific collection for corruption patterns
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
// Check freight_requests for common corruption patterns
const issues = [];
db.freight_requests.find().forEach(doc => {
  // Negative amounts
  if (doc.totalAmount && doc.totalAmount < 0) issues.push({id: doc._id, issue: 'NEGATIVE_AMOUNT', value: doc.totalAmount});
  // Invalid status transitions
  if (doc.statusHistory) {
    for (let i = 1; i < doc.statusHistory.length; i++) {
      const prev = doc.statusHistory[i-1].status;
      const curr = doc.statusHistory[i].status;
      if (!['PENDING','APPROVED','ASSIGNED','IN_TRANSIT','DELIVERED','CANCELLED'].includes(curr)) {
        issues.push({id: doc._id, issue: 'INVALID_STATUS', value: curr});
      }
    }
  }
  // Future dates
  if (doc.createdAt && doc.createdAt > new Date()) issues.push({id: doc._id, issue: 'FUTURE_CREATED_AT', value: doc.createdAt});
});
print('Total issues found:', issues.length);
issues.slice(0, 20).forEach(i => print(JSON.stringify(i)));
"
```

### Step 3: Check MongoDB Logs for Hardware/Storage Issues
```bash
# Check MongoDB logs for I/O errors, checksum failures
kubectl logs mongodb-0 -n afis-prod --tail=500 | grep -E "(checksum|corrupt|I/O error|bad block|WT_SESSION.verify)"

# Check disk health
kubectl exec -it mongodb-0 -n afis-prod -- smartctl -a /dev/nvme0n1 2>/dev/null || echo "smartctl not available"

# Check filesystem
kubectl exec -it mongodb-0 -n afis-prod -- dmesg | grep -i -e ext4 -e xfs -e btrfs | tail -20
```

### Step 4: Verify Backup Integrity
```bash
# Check last successful backup
ls -la /backups/mongodb/
cat /backups/mongodb/latest_backup.info

# Verify backup checksums
sha256sum -c /backups/mongodb/latest_backup.sha256

# Test restore to staging (non-destructive)
./scripts/restore-mongodb.sh --dry-run --target=staging --backup=latest
```

---

## 🛠️ Resolution

### Scenario A: Schema Validation Failures (Documents Don't Match Schema)

#### 1. Identify and Isolate Invalid Documents
```bash
# Move invalid documents to quarantine collection
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
const coll = 'freight_requests';
const schema = db.getCollectionInfos({name: coll})[0].validator.\$jsonSchema;

const invalid = db[coll].find({ \$nor: [schema] }).toArray();
print('Found', invalid.length, 'invalid documents');

if (invalid.length > 0) {
  db[coll + '_quarantine'].insertMany(invalid.map(d => ({...d, quarantinedAt: new Date(), reason: 'schema_validation_failed'})));
  const ids = invalid.map(d => d._id);
  db[coll].deleteMany({ _id: { \$in: ids }});
  print('Quarantined and removed', ids.length, 'documents');
}
"
```

#### 2. Repair Common Schema Issues
```bash
// Fix missing required fields with defaults
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
db.freight_requests.updateMany(
  { status: { \$exists: false } },
  { \$set: { status: 'PENDING', statusUpdatedAt: new Date() } }
);

db.freight_requests.updateMany(
  { createdAt: { \$exists: false } },
  { \$set: { createdAt: new Date() } }
);

// Fix negative amounts
db.freight_requests.updateMany(
  { totalAmount: { \$lt: 0 } },
  { \$set: { totalAmount: 0, correctedAt: new Date(), correctionReason: 'negative_amount_fixed' } }
);
"
```

### Scenario B: Referential Integrity Violations

#### 1. Orphaned References (Freight Request → Missing Wagon)
```bash
// Option A: Remove invalid references
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
db.freight_requests.aggregate([
  { \$lookup: { from: 'wagons', localField: 'wagonIds', foreignField: '_id', as: 'wagonRefs' }},
  { \$match: { \$expr: { \$lt: [ { \$size: '\$wagonRefs' }, { \$size: '\$wagonIds' } ] }}},
  { \$project: { _id: 1, validWagonIds: '\$wagonRefs._id' }}
]).forEach(doc => {
  db.freight_requests.updateOne(
    { _id: doc._id },
    { \$set: { wagonIds: doc.validWagonIds, correctedAt: new Date(), correctionReason: 'orphaned_wagon_refs_removed' }}
  );
});
print('Fixed orphaned wagon references');
"
```

#### 2. Missing Referenced Documents (Create Stubs)
```bash
// Option B: Create stub documents for missing references (if business logic allows)
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
// Find missing wagon IDs referenced by freight requests
const referenced = db.freight_requests.distinct('wagonIds');
const existing = db.wagons.distinct('_id');
const missing = referenced.filter(id => !existing.some(e => e.equals(id)));

print('Missing wagons:', missing.length);
missing.forEach(id => {
  db.wagons.insertOne({
    _id: id,
    wagonNumber: 'MISSING-' + id.toString().slice(-6),
    status: 'UNKNOWN',
    createdAt: new Date(),
    recoveredAt: new Date(),
    recoveryReason: 'referential_integrity_repair'
  });
});
print('Created stub wagons for missing references');
"
```

### Scenario C: Duplicate Unique Keys

#### 1. Duplicate Wagon Numbers
```bash
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
// Find duplicates
const dupes = db.wagons.aggregate([
  { \$group: { _id: '\$wagonNumber', count: { \$sum: 1 }, ids: { \$push: '\$_id' }, docs: { \$push: '\$\$ROOT' } }},
  { \$match: { count: { \$gt: 1 } }}
]).toArray();

dupes.forEach(group => {
  // Keep the most recently updated, archive others
  const sorted = group.docs.sort((a, b) => b.updatedAt - a.updatedAt);
  const keep = sorted[0];
  const remove = sorted.slice(1);

  remove.forEach(doc => {
    // Archive before deletion
    db.wagons_archive.insertOne({...doc, archivedAt: new Date(), reason: 'duplicate_wagon_number', keptId: keep._id});
    db.wagons.deleteOne({ _id: doc._id });
  });
  print('Kept:', keep._id, 'Removed:', remove.length, 'for wagonNumber:', group._id);
});
"
```

#### 2. Duplicate User Emails
```bash
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
const dupes = db.users.aggregate([
  { \$group: { _id: '\$email', count: { \$sum: 1 }, ids: { \$push: '\$_id' }, docs: { \$push: '\$\$ROOT' } }},
  { \$match: { count: { \$gt: 1 } }}
]).toArray();

dupes.forEach(group => {
  // Keep the most recently active, merge data if needed
  const sorted = group.docs.sort((a, b) => (b.lastLoginAt || 0) - (a.lastLoginAt || 0));
  const keep = sorted[0];
  const remove = sorted.slice(1);

  remove.forEach(doc => {
    // Merge any unique data (freight requests, etc.)
    if (doc.freightRequestIds && doc.freightRequestIds.length > 0) {
      db.freight_requests.updateMany(
        { _id: { \$in: doc.freightRequestIds }},
        { \$set: { userId: keep._id }}
      );
    }
    db.users_archive.insertOne({...doc, archivedAt: new Date(), reason: 'duplicate_email', keptId: keep._id});
    db.users.deleteOne({ _id: doc._id });
  });
  print('Kept:', keep._id, 'Removed:', remove.length, 'for email:', group._id);
});
"
```

### Scenario D: Index Corruption

#### 1. Rebuild Corrupted Indexes
```bash
# Check index build status
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
db.getCollectionInfos().forEach(coll => {
  if (coll.indexSpecs) {
    coll.indexSpecs.forEach(idx => {
      if (idx.buildState && idx.buildState !== 'ready') {
        print('REBUILDING:', coll.name, idx.name, 'state:', idx.buildState);
        db[coll.name].dropIndex(idx.name);
        // Recreate from index spec
        const keys = {};
        idx.key.forEach(k => keys[k[0]] = k[1]);
        db[coll.name].createIndex(keys, { name: idx.name, background: true });
      }
    });
  }
});
"
```

#### 2. Full Index Rebuild (Maintenance Window)
```bash
# Drop and recreate all indexes for a collection
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
const coll = 'freight_requests';
// Get current indexes
const indexes = db[coll].getIndexes();
indexes.forEach(idx => {
  if (idx.name !== '_id_') {
    print('Dropping:', idx.name);
    db[coll].dropIndex(idx.name);
  }
});

// Recreate from model definition (requires application restart or manual recreation)
// This is safer during maintenance window
"
```

### Scenario E: Widespread Corruption - Point-in-Time Recovery

#### 1. Assess Recovery Point Objective (RPO)
```bash
# Determine last known good state
# Check oplog for when corruption started
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
// Look for first signs of corruption in oplog
use local;
db.oplog.rs.find({
  'o.totalAmount': { \$lt: 0 },
  ns: 'afis.freight_requests'
}).sort({ '\$natural': 1 }).limit(1).pretty();
"
```

#### 2. Execute Point-in-Time Recovery
```bash
# Stop application writes (scale to 0)
kubectl scale deployment afis-backend -n afis-prod --replicas=0

# Restore from backup to just before corruption
./scripts/restore-mongodb.sh \
  --point-in-time="<TIMESTAMP_BEFORE_CORRUPTION>" \
  --target=afis-prod \
  --namespace=afis-prod

# Verify restore
./scripts/verify-restore.sh --collections="freight_requests,wagons,users"

# Restart application
kubectl scale deployment afis-backend -n afis-prod --replicas=10
```

### Scenario F: Audit Log Tampering / Hash Chain Break

#### 1. Detect and Isolate
```bash
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
var lastHash = null;
var broken = [];
db.audit_logs.find().sort({ timestamp: 1 }).forEach(function(doc) {
  if (lastHash && doc.previousHash !== lastHash) {
    broken.push({ id: doc._id, expected: lastHash, actual: doc.previousHash, timestamp: doc.timestamp });
  }
  lastHash = doc.currentHash;
});
print('Chain breaks:', broken.length);
broken.forEach(b => print('  ', b.id, 'at', b.timestamp, 'expected:', b.expected, 'got:', b.actual));
"
```

#### 2. Restore from Immutable Backup
```bash
# Audit logs must be restored from WORM/immutable storage
./scripts/restore-mongodb.sh \
  --collection=audit_logs \
  --source=immutable-backup \
  --point-in-time="<LAST_KNOWN_GOOD>"
```

---

## 🔄 Rollback Procedures

### Rollback Application Code (if bug introduced corruption)
```bash
# Identify bad deployment
kubectl rollout history deployment/afis-backend -n afis-prod

# Rollback
kubectl rollout undo deployment/afis-backend -n afis-prod --to-revision=<GOOD_REVISION>

# Verify
kubectl rollout status deployment/afis-backend -n afis-prod --timeout=120s
```

### Rollback Database Schema Changes
```bash
# If migration caused corruption
./scripts/migrate.sh --down --to-version=<PREVIOUS_VERSION>

# Or restore pre-migration backup
./scripts/restore-mongodb.sh --backup=pre-migration-<VERSION>
```

---

## 📢 Communication

### SEV-1/SEV-2 Notification Template (Slack #incidents)
```
🚨 SEV-<1/2>: DATA CORRUPTION - AFIS Production

**Type:** <Schema Validation / Referential Integrity / Duplicate Keys / Index Corruption / Audit Tampering>
**Impact:** <Data loss / Incorrect calculations / Compliance violation / Financial impact>
**Started:** <timestamp UTC>
**Detection:** <Alert / User report / Scheduled integrity check / Audit>

**Affected Collections:** <list>
**Estimated Records Affected:** <count>
**Business Impact:** <Freight tracking broken / Billing incorrect / Compliance report wrong>

**Current Status:** <Investigating / Containing / Repairing / Recovering>
**Root Cause (suspected):** <Application bug / Migration error / Hardware failure / Malicious>

**Actions Taken:**
- <Action 1: Quarantined invalid documents>
- <Action 2: Stopped writes to affected collections>
- <Action 3: Initiated point-in-time recovery>

**Next Update:** <timestamp + 15min>
**Incident Commander:** @<oncall>
**War Room:** <Slack thread / Zoom link>
```

### Stakeholder Email (SEV-1 with Financial/Compliance Impact)
```
Subject: [SEV-1] AFIS Production - Data Corruption Incident - <date>

Team,

We are responding to a data corruption incident affecting AFIS production.

**Incident Type:** <Type>
**Severity:** SEV-1 (Highest)
**Start Time:** <timestamp UTC>
**Detection:** <How detected>

**Potential Impact:**
- <Number> freight records affected
- Financial calculations may be incorrect
- Compliance reports may be inaccurate
- Customer data integrity: <Assessed/Unknown>

**Current Status:** <Containment in progress / Recovery initiated>
**RPO Target:** <1 hour / 4 hours / 24 hours>
**RTO Target:** <4 hours / 24 hours>

**Immediate Actions:**
- Application writes paused for affected collections
- Point-in-time recovery initiated from <timestamp>
- Forensic analysis started

**Next Update:** <timestamp + 30min>
**Incident Commander:** <Name/Contact>

- AFIS SRE Team
```

---

## 📝 Post-Incident Review

### Timeline Template
| Time (UTC) | Event | Action Taken | Owner |
|------------|-------|--------------|-------|
| | Alert fired / Report received | | |
| | On-call acknowledged | | |
| | Corruption scope identified | | |
| | Root cause identified | | |
| | Containment initiated | | |
| | Repair/Recovery started | | |
| | Data integrity verified | | |
| | Service restored | | |
| | All clear declared | | |

### Root Cause Analysis (5 Whys)
1. **What happened?** <Corruption type and scope>
2. **Why?** <Immediate cause: bug in validation / migration / race condition / hardware>
3. **Why?** <Deeper cause: missing validation / no integration test / no chaos test>
4. **Why?** <Systemic cause: no schema enforcement / no referential integrity at DB level / no backup verification>
5. **Why?** <Root cause>

### Action Items
- [ ] **Fix root cause:** <Application fix / Schema migration / Infrastructure fix with ticket link>
- [ ] **Add validation:** <Database-level constraints / Application validation with ticket link>
- [ ] **Improve detection:** <Integrity check job / Alert with ticket link>
- [ ] **Improve recovery:** <Automated PITR / Better backup verification with ticket link>
- [ ] **Chaos engineering:** <Corruption injection test with ticket link>

---

## 🛡️ Prevention

### Immediate (This Sprint)
- [ ] Enable MongoDB schema validation (strict mode) on all collections
- [ ] Add application-level referential integrity checks before writes
- [ ] Implement daily automated integrity check job
- [ ] Add checksums/hashes for critical financial fields
- [ ] Verify backup restore process works (test in staging)

### Short-term (Next Sprint)
- [ ] Implement event sourcing for critical aggregates (freight requests, wagons)
- [ ] Add database-level foreign key constraints (via triggers or application)
- [ ] Set up continuous backup verification (automated restore test weekly)
- [ ] Implement immutable audit log storage (WORM/S3 Object Lock)
- [ ] Add data lineage tracking for forensic analysis

### Long-term (Next Quarter)
- [ ] Migrate to MongoDB Atlas with continuous backup & PITR
- [ ] Implement change data capture (CDC) for real-time replication
- [ ] Add automated data quality dashboards
- [ ] Chaos engineering: monthly corruption injection drills
- [ ] Achieve SOC 2 Type II for data integrity controls

---

## 🔧 Useful Commands Reference

```bash
# Full integrity check (run daily via cron)
./scripts/integrity-check.sh --all-collections --report

# Schema validation for specific collection
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
db.runCommand({
  validate: 'freight_requests',
  full: true
})
"

# Referential integrity check script
./scripts/check-referential-integrity.sh --collections="freight_requests:wagons,rakes:freight_requests"

# Find documents with specific corruption pattern
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
db.freight_requests.find({
  \$or: [
    { totalAmount: { \$lt: 0 } },
    { status: { \$nin: ['PENDING','APPROVED','ASSIGNED','IN_TRANSIT','DELIVERED','CANCELLED'] }},
    { wagonIds: { \$size: 0 } },
    { createdAt: { \$gt: new Date() }}
  ]
}).forEach(printjson)
"

# Export collection for offline analysis
kubectl exec -it mongodb-0 -n afis-prod -- mongodump --db=afis --collection=freight_requests --out=/tmp/export
kubectl cp afis-prod/mongodb-0:/tmp/export ./freight_requests_export

# Compare document counts over time
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
['users','freight_requests','wagons','rakes','routes','alerts','analytics'].forEach(c => {
  const count = db[c].countDocuments();
  print(c + ': ' + count);
});
"

# Verify index consistency
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
db.runCommand({ validate: 'freight_requests', full: true }).indexDetails
"

# Check for phantom reads / write conflicts (transaction issues)
kubectl logs -l app=afis-backend -n afis-prod --tail=5000 | grep -E "(TransactionTooLarge|WriteConflict|TransientTransactionError)"
```

---

## 📞 Escalation Contacts

| Role | Name | Slack | Phone | Email |
|------|------|-------|-------|-------|
| Primary On-call | | @oncall-primary | | |
| Secondary On-call | | @oncall-secondary | | |
| DBA Lead | | @dba-lead | | |
| Tech Lead | | @tech-lead | | |
| Engineering Manager | | @eng-manager | | |
| Legal/Compliance (if financial data) | | @legal | | |

---

## 🔒 Evidence Preservation (for SEV-1 with potential legal implications)

- [ ] Snapshot MongoDB PVCs before any repair attempts
- [ ] Export corrupted documents with full context
- [ ] Preserve application logs (ship to immutable storage)
- [ ] Document all diagnostic queries and results
- [ ] Maintain chain of custody for forensic data
- [ ] Notify legal before destructive repair operations

---

*Document maintained by Platform Engineering. Review quarterly or after each SEV-1/2 incident. All data corruption incidents affecting financial or compliance data must be reported to legal within 24 hours.*