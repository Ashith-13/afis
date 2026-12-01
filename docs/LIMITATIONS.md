# AFIS Security & Operational Limitations

This document details the architectural security implementation, operational policies, and known boundaries of AFIS Stage 5 (Correction 10). It serves as an authoritative reference for systems architects, security auditors, and operations teams preparing for multi-instance production deployment.

---

## 1. Cryptographic Audit Ledger & Tamper Evidence

### 1.1 Decoupled Block-Sealing Architecture
In earlier iterations, computing in-memory hash chains inside HTTP middleware (`lastHash`) caused divergent forks when multiple backend instances ran behind a load balancer and reset on process restarts.

In AFIS Stage 5 (Correction 10), cryptographic audit integrity is decoupled from online mutation request handling:
1. **Online Transactional Persistence:** Business controllers write audit records directly to `AuditLog` inside MongoDB ACID sessions (`session.withTransaction`). Online mutations acquire zero distributed locks and never suffer latency spikes from cryptographic chaining.
2. **Deterministic Ledger Sealing:** The background ledger sealer (`auditLedgerService.ts`) gathers unsealed audit records ordered deterministically by `_id ASC`.
3. **Cryptographic Merkle Blocks:** Each batch is sealed into an immutable [`AuditBlock`](../afis-backend/src/models/AuditBlock.ts) containing:
   - `blockIndex`: Monotonically increasing sequential index (genesis block #0).
   - `previousBlockHash`: Cryptographically chained to the preceding block's `blockHash` (genesis block uses 64 zeros).
   - `merkleRoot`: Deterministic Merkle tree root calculated over canonical SHA-256 hashes of each audit log in the block.
   - `recordCount`, `firstRecordId`, `lastRecordId`, `firstRecordTimestamp`, `lastRecordTimestamp`.
   - `checkpointSignature`: HMAC-SHA256 signature enabling external anchoring.
4. **Idempotency & Concurrency Safety:** Competing sealer workers use atomic query guards (`sealedBlockIndex: { $exists: false }`) and unique database index constraints on `blockIndex` and `blockHash`, preventing double-sealing or chain forks.

### 1.2 Verification & Tamper Detection CLI
Integrity verification is executed via:
```bash
cd afis-backend
npm run verify:audit
```
The verification engine inspects the entire blockchain from genesis:
- Detects modified audit record fields (Merkle root mismatch).
- Detects deleted audit records (record count mismatch or boundary mismatch).
- Detects inserted or reordered records (canonical ordering violation).
- Detects broken block hash chaining or header modification.
- Safely distinguishes and preserves unsealed historical records without false positives.

### 1.3 External Non-Repudiation (WORM Storage)
While the cryptographic ledger immediately detects any unauthorized alteration or row deletion in MongoDB, a rogue database administrator with full Atlas `clusterAdmin` privileges could theoretically drop the database. For government-grade non-repudiation against host database administrators, sealed block checkpoints and their HMAC signatures (`checkpointSignature`) should be exported periodically to write-once-read-many (WORM) storage (e.g., AWS S3 Object Lock, Azure Immutable Blob, or dedicated SIEM ingest).

---

## 2. Distributed Access-Token Revocation

### 2.1 Stateless JWTs & Distributed Revocation
Stateless JWT access tokens provide high performance but historically suffered from revocation delay across multi-instance clusters until their 15-minute expiration timestamp elapsed.

In AFIS Stage 5 (Correction 10), distributed revocation is enforced on every authenticated request via [`tokenRevocationService.ts`](../afis-backend/src/services/tokenRevocationService.ts) and [`middleware/auth.ts`](../afis-backend/src/middleware/auth.ts):

1. **JTI Claim Issuance:** All newly minted access tokens include a cryptographically random UUID `jti` (JWT ID). Legacy tokens lacking `jti` are seamlessly supported and tracked by SHA-256 token hash.
2. **Individual Revocation (`logout`):** When a user logs out, the token's remaining TTL is calculated (`exp - now`). Redis keys are set via atomic pipeline:
   - `auth:revoked:jti:<jti>` with TTL
   - `auth:revoked:thash:<sha256>` with TTL
3. **Mass Revocation (`logoutAll`):** When a user invalidates all sessions, `auth:revoked:user:<userId>` is set to the current epoch timestamp. Any access token issued prior to or at that timestamp (`iat * 1000 <= revokedAt`) is immediately rejected.
4. **Data Privacy:** Raw access tokens are **never** stored as Redis keys or emitted in server logs. All keys use SHA-256 digests or UUIDs.

### 2.2 Outage Policy: Fail-Closed Protection (HTTP 503)
When Redis is configured (`REDIS_URL` present), the system enforces a strict **fail-closed security policy**:
- If Redis becomes unreachable, cluster network partitioning occurs, or Redis operations fail, `isTokenRevoked` throws `RevocationServiceUnavailableError`.
- `middleware/auth.ts` catches this error and halts execution with **HTTP 503 Service Unavailable** (`Authentication verification service temporarily unavailable`).
- **Rationale:** Under no circumstances are potentially revoked tokens allowed to bypass authentication during an infrastructure outage.

### 2.3 Single-Instance Fallback Mode
When `REDIS_URL` is omitted (e.g., local development or standalone testing):
- The service automatically operates in single-instance in-memory fallback mode using internal memory maps.
- Expirations are cleaned up periodically.
- Cross-process synchronization does not occur in fallback mode without Redis.

---

## 3. FOIS & Locomotive GPS Integration Reality

### 3.1 Absence of Live FOIS / Real GPS Integration
- The current AFIS codebase **does not possess an active, authorized production integration** with the Indian Railways Freight Operations Information System (FOIS) or Centre for Railway Information Systems (CRIS).
- There is no direct hardware telemetry integration with locomotive GPS units or wayside RFID wagon readers.

### 3.2 Current Data Modeling
- **Network Graph:** Real railway track topology and station coordinates are ingested from OpenStreetMap Overpass rail network queries into MongoDB `rail_edges` and `stations` (see [`docs/DATA_SOURCES.md`](DATA_SOURCES.md)).
- **Wagon Movements & History:** Wagon status updates, location transitions, and `locationHistory` are entered through authorized operator APIs (`PUT /api/wagons/:id/location`) or simulated via reproducible seeds.
- **Live Tracking Mock Data:** Live GPS coordinates displayed on frontend tracking maps are interpolated from station GeoJSON centroids or derived network paths, labeled with explicit `dataSource` provenance (`operator-entered` or `derived`).

Production deployment within Indian Railways operational zones requires establishing authorized CRIS API gateways and secure VPN/MPLS peering.
