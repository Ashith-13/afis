# RUNBOOK: MongoDB Replica Set Failure & Connection Pool Exhaustion

**Service:** AFIS Backend - MongoDB Database
**Owner:** Platform Engineering / SRE
**Last Updated:** 2026-08-26
**Version:** 1.0

---

## 📋 Quick Reference

| Severity | Impact | Response Time | Escalation |
|----------|--------|---------------|------------|
| **SEV-1** | Complete DB outage, all writes failing | 15 min | Page: on-call + tech lead + engineering manager |
| **SEV-2** | Replica set degraded, read replicas down | 30 min | Page: on-call + tech lead |
| **SEV-3** | Connection pool exhaustion, high latency | 1 hour | Slack: #incidents + on-call |
| **SEV-4** | Slow queries, minor replication lag | 4 hours | Ticket: assign to DBA team |

---

## 🚨 Detection

### Alerts
- **Prometheus Alert:** `mongodb_replica_set_status{status!="PRIMARY"} > 0` (SEV-1)
- **Prometheus Alert:** `mongodb_connections_used / mongodb_connections_max > 0.85` (SEV-2/3)
- **Prometheus Alert:** `mongodb_replication_lag_seconds > 30` (SEV-3)
- **Grafana Dashboard:** "MongoDB Overview" - replica set status panel red
- **Application Logs:** `MongoNetworkError`, `MongoServerSelectionError`, `connection pool exhausted`

### Symptoms
- API returns 503/504 on database operations
- Write operations timeout after 30s
- Replica set has no PRIMARY (all SECONDARY or ARBITER)
- Connection count near max (default: 1000)
- Replication lag > 60 seconds

### Monitoring Queries

```promql
# Replica set status (1=PRIMARY, 2=SECONDARY, 3=ARBITER, 0=DOWN)
mongodb_replset_member_state

# Connection pool utilization
mongodb_connections_used / mongodb_connections_max * 100

# Replication lag in seconds
mongodb_replset_member_optime_date - mongodb_replset_member_optime_date{state="PRIMARY"}

# Query latency p95
histogram_quantile(0.95, rate(mongodb_query_duration_seconds_bucket[5m]))

# Error rate
rate(mongodb_operation_failed_total[5m])
```

---

## 🔍 Diagnosis

### Step 1: Check Replica Set Status
```bash
# Connect to any mongod instance
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "rs.status()"

# Or from application pod
kubectl exec -it $(kubectl get pods -n afis-prod -l app=afis-backend -o jsonpath='{.items[0].metadata.name}') -n afis-prod -- mongosh "mongodb://mongodb-0.mongodb:27017,mongodb-1.mongodb:27017,mongodb-2.mongodb:27017/?replicaSet=rs0" --eval "rs.status()"
```

**Expected Output:** One PRIMARY, two SECONDARY, all health=1

### Step 2: Check Connection Pool
```bash
# Current connections
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "db.serverStatus().connections"

# Connection pool stats per client
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "db.currentOp(true)" | grep -A5 "waitingForLock"
```

### Step 3: Check Replication Lag
```bash
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "rs.printSecondaryReplicationInfo()"
```

### Step 4: Check Logs for Errors
```bash
# MongoDB logs
kubectl logs mongodb-0 -n afis-prod --tail=200 | grep -E "(ERROR|WARN|replica|election|primary)"

# Application logs (correlation ID tracking)
kubectl logs -l app=afis-backend -n afis-prod --tail=500 | grep -E "(MongoNetworkError|MongoServerSelectionError|connection pool)"
```

### Step 5: Check Resource Utilization
```bash
# Pod resources
kubectl top pods -n afis-prod -l app=mongodb

# Node resources
kubectl top nodes

# Disk I/O
kubectl exec -it mongodb-0 -n afis-prod -- iostat -x 1 3
```

---

## 🛠️ Resolution

### Scenario A: No PRIMARY (Election Failure)

#### 1. Force Re-election (if network partition resolved)
```bash
# Step into primary candidate
kubectl exec -it mongodb-1 -n afis-prod -- mongosh --eval "
rs.stepDown(60, {force: true})
"
```

#### 2. Manual Failover (if stepDown fails)
```bash
# Check current config
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "rs.conf()"

# Reconfigure if needed (last resort)
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
cfg = rs.conf()
cfg.members[0].priority = 2
cfg.members[1].priority = 1
cfg.members[2].priority = 1
rs.reconfig(cfg, {force: true})
"
```

#### 3. Restart MongoDB Pods (Rolling)
```bash
# Restart secondary first
kubectl delete pod mongodb-1 -n afis-prod
kubectl wait --for=condition=ready pod/mongodb-1 -n afis-prod --timeout=120s

kubectl delete pod mongodb-2 -n afis-prod
kubectl wait --for=condition=condition=ready pod/mongodb-2 -n afis-prod --timeout=120s

# Then primary (triggers election)
kubectl delete pod mongodb-0 -n afis-prod
kubectl wait --for=condition=ready pod/mongodb-0 -n afis-prod --timeout=120s
```

### Scenario B: Connection Pool Exhaustion

#### 1. Identify Leaking Clients
```bash
# List all connections with client info
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
db.currentOp(true).inprog.forEach(function(op) {
  if (op.client) printjson(op.client);
})
" | jq -r '.addr' | sort | uniq -c | sort -rn | head -20
```

#### 2. Kill Long-Running Operations
```bash
# Find ops > 30 seconds
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
db.currentOp(true).inprog.forEach(function(op) {
  if (op.secs_running > 30 && !op.ns.startsWith('local.')) {
    print('Killing op:', op.opid, 'ns:', op.ns, 'secs:', op.secs_running);
    db.killOp(op.opid);
  }
})
"
```

#### 3. Scale Application Pods (Reduce Connection Pressure)
```bash
# Scale down to reduce connections temporarily
kubectl scale deployment afis-backend -n afis-prod --replicas=3

# Wait for connections to drain
sleep 30

# Scale back up
kubectl scale deployment afis-backend -n afis-prod --replicas=10
```

#### 4. Increase Connection Limit (Emergency)
```bash
# Edit MongoDB config (requires restart)
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
db.adminCommand({setParameter: 1, maxIncomingConnections: 2000})
"
# Note: Persist via configmap and restart for permanence
```

### Scenario C: High Replication Lag

#### 1. Check Secondary Load
```bash
kubectl exec -it mongodb-1 -n afis-prod -- mongosh --eval "
db.serverStatus().metrics.repl.apply
"
```

#### 2. Pause Replication Temporarily (if secondary overloaded)
```bash
# On secondary
kubectl exec -it mongodb-1 -n afis-prod -- mongosh --eval "
rs.freeze(120)  # Freeze for 2 minutes
"
```

#### 3. Re-sync Secondary (if lag > 1 hour)
```bash
# Stop secondary
kubectl delete pod mongodb-1 -n afis-prod

# Wait for PVC to be reused and full resync
kubectl wait --for=condition=ready pod/mongodb-1 -n afis-prod --timeout=600s
```

---

## 🔄 Rollback Procedures

### Rollback Application Deployment
```bash
# If new deployment caused connection leak
kubectl rollout undo deployment/afis-backend -n afis-prod

# Verify rollback
kubectl rollout status deployment/afis-backend -n afis-prod --timeout=120s
```

### Rollback MongoDB Config
```bash
# Revert maxIncomingConnections
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
db.adminCommand({setParameter: 1, maxIncomingConnections: 1000})
"

# Restart mongod to apply configmap changes
kubectl rollout restart statefulset/mongodb -n afis-prod
```

---

## 📢 Communication

### SEV-1/SEV-2 Notification Template (Slack #incidents)
```
🚨 SEV-<1/2>: MongoDB <Outage/Degraded> - AFIS Production

**Impact:** <All writes failing / Read replicas unavailable / High latency>
**Started:** <timestamp UTC>
**Detection:** <Alert name / User report>
**Current Status:** <Investigating / Mitigating / Monitoring>

**Actions Taken:**
- <Action 1>
- <Action 2>

**Next Update:** <timestamp + 15min>
**Incident Commander:** @<oncall>
**Slack Thread:** <link>
```

### SEV-3/SEV-4 Notification Template (Slack #incidents)
```
⚠️ SEV-<3/4>: MongoDB <Connection Pool/Replication Lag> - AFIS Production

**Impact:** <Elevated latency / Slow queries>
**Started:** <timestamp UTC>
**Detection:** <Prometheus alert / Dashboard>

**Actions Taken:**
- <Action 1>

**ETA Resolution:** <timestamp>
**Assigned:** @<oncall>
```

### Stakeholder Email (SEV-1 only)
```
Subject: [SEV-1] AFIS Production - MongoDB Outage - <date>

Team,

We are experiencing a MongoDB outage affecting AFIS production services.

**Impact:** All database write operations are failing. Read operations may be degraded.
**Start Time:** <timestamp UTC>
**Current Status:** Engineering team is actively investigating. Failover in progress.

**Customer Impact:** <List affected features: shipment tracking, rate quotes, etc.>

Next update in 15 minutes.

- AFIS SRE Team
```

---

## 📝 Post-Incident Review

### Timeline Template
| Time (UTC) | Event | Action Taken | Owner |
|------------|-------|--------------|-------|
| | Alert fired | | |
| | On-call acknowledged | | |
| | Root cause identified | | |
| | Mitigation applied | | |
| | Service restored | | |
| | All clear declared | | |

### Root Cause Analysis (5 Whys)
1. **What happened?** <Symptom>
2. **Why?** <Immediate cause>
3. **Why?** <Deeper cause>
4. **Why?** <Systemic cause>
5. **Why?** <Root cause>

### Action Items
- [ ] **Prevent recurrence:** <Specific fix with ticket link>
- [ ] **Improve detection:** <Alert/dashboard improvement with ticket link>
- [ ] **Improve response:** <Runbook update / automation with ticket link>
- [ ] **Capacity planning:** <Scaling/config change with ticket link>

---

## 🛡️ Prevention

### Immediate (This Sprint)
- [ ] Add connection pool monitoring alert at 70% utilization
- [ ] Implement connection pool leak detection in application (log warnings at 80%)
- [ ] Set up replica set member health checks in k8s liveness probes

### Short-term (Next Sprint)
- [ ] Configure MongoDB `maxIncomingConnections` via ConfigMap (set to 2000)
- [ ] Implement client-side connection pooling best practices (maxPoolSize=50 per pod)
- [ ] Add automated failover testing to CI/CD pipeline

### Long-term (Next Quarter)
- [ ] Migrate to MongoDB Atlas (managed replica sets)
- [ ] Implement read/write splitting with dedicated read replicas
- [ ] Add circuit breaker pattern for database operations
- [ ] Chaos engineering: monthly replica set failure drills

---

## 🔧 Useful Commands Reference

```bash
# Full replica set status
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "rs.status()" | jq '.members[] | {name: .name, state: .stateStr, health: .health, lag: .optimeDate}'

# Connection count by client IP
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "db.serverStatus().connections"

# Current operations (long running)
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "db.currentOp(true)" | jq '.inprog[] | select(.secs_running > 10) | {opid: .opid, ns: .ns, secs: .secs_running, client: .client}'

# Index usage stats
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "db.shipments.aggregate([{\$indexStats: {}}])"

# Slow query log (last 100)
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "db.getSiblingDB('admin').system.profile.find().sort({ts: -1}).limit(100).pretty()"

# Enable profiling temporarily
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "db.setProfilingLevel(2, 100)"  # Level 2 = all, 100ms threshold

# Disable profiling
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "db.setProfilingLevel(0)"
```

---

## 📞 Escalation Contacts

| Role | Name | Slack | Phone | Email |
|------|------|-------|-------|-------|
| Primary On-call | | @oncall-primary | | |
| Secondary On-call | | @oncall-secondary | | |
| Tech Lead | | @tech-lead | | |
| Engineering Manager | | @eng-manager | | |
| MongoDB Expert (if contracted) | | | | |

---

*Document maintained by Platform Engineering. Review quarterly or after each SEV-1/2 incident.*