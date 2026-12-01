# MongoDB Atlas Setup Guide for AFIS

This guide documents the production and development provisioning procedures for MongoDB Atlas in the Autonomous Freight Intelligence System (AFIS).

---

## 1. Cluster Provisioning

### 1.1 Development Environment
- **Tier**: M0 (Shared Cluster) or M10 (Dedicated Cluster).
- **Region**: `ap-south-1` (Mumbai) recommended to minimize latency for Indian Railways operational endpoints.
- **TLS**: Managed automatically by Atlas (`mongodb+srv` protocol mandates TLS 1.2+).

### 1.2 Production Environment
- **Tier**: M10 or higher (Dedicated Cluster).
- **Cluster Specs**: 3-node replica set (1 primary, 2 secondaries) across multiple availability zones.
- **Backup**: **Atlas Cloud Backup** enabled. Continuous cloud backups (point-in-time recovery with 1-second granularity) require dedicated tier (M10+).

---

## 2. Least-Privilege Database Users

Never use Atlas Admin or organization-wide owners for backend application connections.

### 2.1 Application Database User
- **Authentication Method**: Password or X.509 Certificate.
- **Username**: `afis_app` (or environment-specific, e.g. `afis_dev_user`).
- **Role**: Custom or Built-in `readWrite` strictly restricted to the application database (`afis` or `afis_dev`).
  ```javascript
  // Atlas Custom Role Definition
  {
    role: "afisApplicationRole",
    privileges: [
      {
        resource: { db: "afis", collection: "" },
        actions: [ "find", "insert", "update", "delete", "createIndex" ]
      }
    ],
    roles: []
  }
  ```
- **Prohibited Permissions**:
  - `clusterAdmin` / `atlasAdmin`
  - `readWriteAnyDatabase`
  - Access to `admin`, `config`, or `local` system databases.

---

## 3. Network Access & IP Access Lists (Allowlist)

### 3.1 Policy
- **Never allow `0.0.0.0/0` (allow access from anywhere) in staging or production environments.**
- Strict CIDR-based access entries restricted to:
  1. Production application host IPs / VPC NAT gateway elastic IPs.
  2. Staging server egress IPs.
  3. CI/CD runners via temporary API-managed access list entries or dedicated runner static IPs.

### 3.2 VPC Peering / Private Service Connect (Enterprise)
- For dedicated production deployments in AWS/GCP, configure VPC Peering or AWS PrivateLink between the application VPC and Atlas VPC.

---

## 4. Connection String Configuration

### 4.1 Format
Connection strings must be supplied **exclusively** via the `MONGODB_URI` environment variable. Never commit connection strings or credentials to source control.

```env
MONGODB_URI=mongodb+srv://<db_username>:<db_password>@<cluster-host>/afis?retryWrites=true&w=majority
```

### 4.2 Guidelines
- Do **not** specify manual replica set parameters (`replicaSet=...`) or manual TLS flags (`ssl=true`) when using the `mongodb+srv` protocol; Atlas DNS seed records configure these automatically.
- Always include `retryWrites=true` and `w=majority` write concerns for durability and transaction support.

---

## 5. Idempotent Schema & Index Migrations

Indexes and collection initializations are managed via the idempotent migration command:
```bash
npm run migrate
```

### Managed Collections and Indexes
| Collection | Indexes | Notes |
| :--- | :--- | :--- |
| `stations` | `{ location: '2dsphere' }`, `{ code: 1 }` (unique) | GeoJSON station locations for spatial queries |
| `rail_edges` | `{ from: 1, to: 1 }` (unique) | Corridors with distance and source |
| `weather_snapshots` | `{ fetchedAt: 1 }` (`expireAfterSeconds: 604800`) | 7-day TTL index for automated expiry |
| `refresh_tokens` | `{ expiresAt: 1 }` (`expireAfterSeconds: 0`) | TTL index for session cleanup |
| `alerts` | `{ dedupeKey: 1 }` (unique, sparse) | Deduplication for railway alerts |
| `auditlogs` | TTL retention policies | Tiered retention (7-year standard, 10-year extended) |
| `freightrequests` | Compound queries, tracking TTL | Core freight bookings and milestones |

---

## 6. Backup and Recovery

### 6.1 Cloud Backup Policies
- **Snapshots**: Automated daily snapshots retained for 7 days; weekly snapshots retained for 4 weeks; monthly snapshots retained for 12 months.
- **Point-in-Time Restore (PITR)**: Available on M10+ clusters, allowing rollbacks to any second within the retention window.
- **Disaster Recovery**: Cross-region snapshot distribution enabled for critical disaster recovery requirements.
