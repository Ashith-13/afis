# RUNBOOK: High API Latency (p95 > 2s)

**Service:** AFIS Backend API
**Owner:** Platform Engineering / Backend Team
**Last Updated:** 2026-08-26
**Version:** 1.0

---

## 📋 Quick Reference

| Severity | Impact | Response Time | Escalation |
|----------|--------|---------------|------------|
| **SEV-1** | p95 > 10s, timeout errors > 5% | 15 min | Page: on-call + tech lead + engineering manager |
| **SEV-2** | p95 > 5s, timeout errors > 1% | 30 min | Page: on-call + tech lead |
| **SEV-3** | p95 > 2s, elevated error rate | 1 hour | Slack: #incidents + on-call |
| **SEV-4** | p95 > 1.5s, no errors | 4 hours | Ticket: assign to backend team |

---

## 🚨 Detection

### Alerts
- **Prometheus Alert:** `histogram_quantile(0.95, rate(http_request_duration_seconds_bucket[5m])) > 2` (SEV-3)
- **Prometheus Alert:** `histogram_quantile(0.99, rate(http_request_duration_seconds_bucket[5m])) > 10` (SEV-1)
- **Prometheus Alert:** `rate(http_requests_total{status=~"5.."}[5m]) > 0.05` (SEV-1)
- **Grafana Dashboard:** "API Latency" - p95 line crosses 2s threshold
- **Application Logs:** `Slow query detected`, `Event loop lag detected`, `Request timeout`

### Symptoms
- API response times gradually increasing
- Specific endpoints consistently slow (e.g., `/api/shipments`, `/api/rates`)
- Node.js event loop lag > 100ms
- Database query times increasing
- Memory/CPU pressure on pods

### Monitoring Queries

```promql
# API p95 latency by endpoint
histogram_quantile(0.95, sum by (le, route) (rate(http_request_duration_seconds_bucket[5m])))

# API p99 latency
histogram_quantile(0.99, rate(http_request_duration_seconds_bucket[5m]))

# Error rate by endpoint
sum by (route) (rate(http_requests_total{status=~"5.."}[5m])) / sum by (route) (rate(http_requests_total[5m]))

# Event loop lag (Node.js)
nodejs_eventloop_lag_seconds > 0.1

# CPU/Memory per pod
rate(container_cpu_usage_seconds_total{pod=~"afis-backend-.*"}[5m])
container_memory_usage_bytes{pod=~"afis-backend-.*"} / container_spec_memory_limit_bytes{pod=~"afis-backend-.*"}

# Database query latency
histogram_quantile(0.95, rate(mongodb_query_duration_seconds_bucket[5m]))

# Queue depth (if using Bull/Redis queues)
redis_queue_length
```

---

## 🔍 Diagnosis

### Step 1: Identify Slow Endpoints
```bash
# Get p95 latency per endpoint (last 15 min)
curl -s "http://prometheus:9090/api/v1/query?query=histogram_quantile(0.95,+sum+by+(le,+route)+(rate(http_request_duration_seconds_bucket[15m])))" | jq '.data.result[] | {route: .metric.route, p95: .value[1]}'

# Top 10 slowest endpoints
curl -s "http://prometheus:9090/api/v1/query?query=topk(10,+histogram_quantile(0.95,+sum+by+(le,+route)+(rate(http_request_duration_seconds_bucket[15m]))))" | jq '.data.result[] | {route: .metric.route, p95: .value[1]}'
```

### Step 2: Check Event Loop Lag
```bash
# Check Node.js event loop lag per pod
kubectl exec -it $(kubectl get pods -n afis-prod -l app=afis-backend -o jsonpath='{.items[0].metadata.name}') -n afis-prod -- node -e "
const { performance } = require('perf_hooks');
setInterval(() => {
  const start = performance.now();
  setImmediate(() => {
    console.log('Event loop lag:', (performance.now() - start).toFixed(2), 'ms');
  });
}, 1000);
" --timeout=10s

# Or via Prometheus metric
curl -s "http://prometheus:9090/api/v1/query?query=nodejs_eventloop_lag_seconds" | jq '.data.result[] | {pod: .metric.pod, lag: .value[1]}'
```

### Step 3: Analyze Slow Database Queries
```bash
# MongoDB slow queries (if profiling enabled)
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
db.getSiblingDB('afis').system.profile.find(
  { millis: { \$gt: 1000 } },
  { ns: 1, query: 1, millis: 1, ts: 1 }
).sort({ ts: -1 }).limit(20).pretty()
"

# Explain slow query
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
db.shipments.explain('executionStats').find({ status: 'in_transit', carrier: 'FedEx' })
"
```

### Step 4: Check Resource Utilization
```bash
# Pod CPU/Memory
kubectl top pods -n afis-prod -l app=afis-backend --sort-by=cpu

# Container restarts
kubectl get pods -n afis-prod -l app=afis-backend -o custom-columns=NAME:.metadata.name,RESTARTS:.status.containerStatuses[0].restartCount

# HPA status
kubectl get hpa -n afis-prod
```

### Step 5: Log Analysis with Correlation IDs
```bash
# Find requests with high latency (correlation ID tracking)
kubectl logs -l app=afis-backend -n afis-prod --tail=1000 --since=10m | \
  grep -E "duration_ms.*[3-9][0-9]{3,}|duration_ms.*[1-9][0-9]{4,}" | \
  awk -F'correlation_id=' '{print $2}' | awk '{print $1}' | sort | uniq -c | sort -rn | head -20

# Trace specific correlation ID
CORRELATION_ID="abc-123-def"
kubectl logs -l app=afis-backend -n afis-prod --tail=5000 | grep "$CORRELATION_ID" | head -50
```

### Step 6: Check External Dependencies
```bash
# Redis latency
kubectl exec -it redis-0 -n afis-prod -- redis-cli --latency-history -i 1

# External API latency (carrier APIs, etc.)
kubectl logs -l app=afis-backend -n afis-prod --tail=500 | grep -E "(carrier_api|external_api|webhook).*duration" | awk '{print $NF}' | sort -n | tail -20
```

---

## 🛠️ Resolution

### Scenario A: Database Query Performance

#### 1. Add Missing Index
```bash
# Identify missing index from explain plan
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
db.shipments.createIndex({ status: 1, carrier: 1, createdAt: -1 }, { background: true })
"

# Verify index creation
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
db.shipments.getIndexes()
"
```

#### 2. Kill Long-Running Queries
```bash
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
db.currentOp(true).inprog.forEach(function(op) {
  if (op.secs_running > 30 && op.ns === 'afis.shipments') {
    print('Killing:', op.opid, op.secs_running, 'secs');
    db.killOp(op.opid);
  }
})
"
```

#### 3. Scale Read Replicas
```bash
# Add read replica (if using MongoDB replica set)
kubectl scale statefulset mongodb-read -n afis-prod --replicas=5

# Update application to use read preference
# Set MONGODB_READ_PREFERENCE=secondaryPreferred in deployment env
```

### Scenario B: Event Loop Lag / CPU Bound

#### 1. Identify Blocking Operations
```bash
# Generate CPU profile
kubectl exec -it $(kubectl get pods -n afis-prod -l app=afis-backend -o jsonpath='{.items[0].metadata.name}') -n afis-prod -- node --prof /app/dist/main.js &
sleep 30
kill %1
# Download and analyze with: node --prof-process isolate-*.log > profile.txt
```

#### 2. Offload Heavy Computation
```bash
# Scale up worker pods for background jobs
kubectl scale deployment afis-worker -n afis-prod --replicas=10

# Or move CPU-intensive tasks to separate service
```

#### 3. Increase Pod Resources
```bash
# Emergency resource increase
kubectl patch deployment afis-backend -n afis-prod -p '{"spec":{"template":{"spec":{"containers":[{"name":"afis-backend","resources":{"limits":{"cpu":"4000m","memory":"4Gi"},"requests":{"cpu":"2000m","memory":"2Gi"}}}]}}}}'

# Wait for rollout
kubectl rollout status deployment/afis-backend -n afis-prod --timeout=300s
```

### Scenario C: Memory Pressure / GC Thrashing

#### 1. Check Heap Usage
```bash
kubectl exec -it $(kubectl get pods -n afis-prod -l app=afis-backend -o jsonpath='{.items[0].metadata.name}') -n afis-prod -- node -e "
const v8 = require('v8');
console.log('Heap:', v8.getHeapStatistics());
console.log('Heap Space:', v8.getHeapSpaceStatistics());
"
```

#### 2. Trigger GC / Restart Pods
```bash
# Rolling restart to clear memory
kubectl rollout restart deployment/afis-backend -n afis-prod

# Or scale to zero and back (faster memory release)
kubectl scale deployment afis-backend -n afis-prod --replicas=0
sleep 10
kubectl scale deployment afis-backend -n afis-prod --replicas=10
```

#### 3. Increase Memory Limit
```bash
kubectl patch deployment afis-backend -n afis-prod -p '{"spec":{"template":{"spec":{"containers":[{"name":"afis-backend","resources":{"limits":{"memory":"6Gi"},"requests":{"memory":"3Gi"}}}]}}}}'
```

### Scenario D: Redis Latency

#### 1. Check Redis Memory
```bash
kubectl exec -it redis-0 -n afis-prod -- redis-cli INFO memory | grep -E "used_memory|maxmemory|mem_fragmentation"

# Check slowlog
kubectl exec -it redis-0 -n afis-prod -- redis-cli SLOWLOG GET 20
```

#### 2. Evict Expired Keys / Flush Cache
```bash
# Scan for large keys
kubectl exec -it redis-0 -n afis-prod -- redis-cli --bigkeys -i 0.1

# Flush specific pattern (careful!)
kubectl exec -it redis-0 -n afis-prod -- redis-cli KEYS "session:*" | xargs redis-cli DEL
```

#### 3. Scale Redis
```bash
# Add replica
kubectl scale statefulset redis -n afis-prod --replicas=3

# Or upgrade to cluster mode (requires config change)
```

### Scenario E: Thread Pool / Connection Pool Exhaustion

#### 1. Check Pool Sizes
```bash
# Database connection pool
kubectl exec -it $(kubectl get pods -n afis-prod -l app=afis-backend -o jsonpath='{.items[0].metadata.name}') -n afis-prod -- node -e "
const mongoose = require('mongoose');
console.log('Pool size:', mongoose.connections[0].pool.size);
console.log('Available:', mongoose.connections[0].pool.available);
console.log('Pending:', mongoose.connections[0].pool.pending);
"

# Redis connection pool
kubectl exec -it $(kubectl get pods -n afis-prod -l app=afis-backend -o jsonpath='{.items[0].metadata.name}') -n afis-prod -- node -e "
const redis = require('ioredis');
const client = new redis(process.env.REDIS_URL);
console.log('Status:', client.status);
"
```

#### 2. Increase Pool Sizes
```bash
# Update deployment env vars
kubectl set env deployment/afis-backend -n afis-prod \
  MONGODB_MAX_POOL_SIZE=100 \
  REDIS_MAX_CONNECTIONS=50

# Rollout
kubectl rollout restart deployment/afis-backend -n afis-prod
```

---

## 🔄 Rollback Procedures

### Rollback Application Deployment
```bash
# Check rollout history
kubectl rollout history deployment/afis-backend -n afis-prod

# Rollback to previous version
kubectl rollout undo deployment/afis-backend -n afis-prod

# Rollback to specific revision
kubectl rollout undo deployment/afis-backend -n afis-prod --to-revision=42

# Verify
kubectl rollout status deployment/afis-backend -n afis-prod --timeout=120s
```

### Rollback Database Index Changes
```bash
# Drop problematic index
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
db.shipments.dropIndex('status_1_carrier_1_createdAt_-1')
"
```

### Rollback Resource Changes
```bash
# Revert resource limits
kubectl patch deployment afis-backend -n afis-prod -p '{"spec":{"template":{"spec":{"containers":[{"name":"afis-backend","resources":{"limits":{"cpu":"2000m","memory":"2Gi"},"requests":{"cpu":"1000m","memory":"1Gi"}}}]}}}}'
```

---

## 📢 Communication

### SEV-1/SEV-2 Notification Template (Slack #incidents)
```
🚨 SEV-<1/2>: High API Latency - AFIS Production

**Impact:** p95 latency <value>s (threshold: <2/5/10>s), error rate <value>%
**Started:** <timestamp UTC>
**Detection:** <Prometheus alert / Grafana / User report>
**Affected Endpoints:** <list from Step 1>

**Current Status:** <Investigating / Mitigating / Monitoring>
**Suspected Cause:** <Database / Event Loop / Memory / Redis / External API>

**Actions Taken:**
- <Action 1>
- <Action 2>

**Next Update:** <timestamp + 15min>
**Incident Commander:** @<oncall>
```

### Stakeholder Email (SEV-1 only)
```
Subject: [SEV-1] AFIS Production - High API Latency - <date>

Team,

API response times are significantly degraded.

**Impact:** p95 latency at <value>s (normal: <500ms). <X>% of requests timing out.
**Start Time:** <timestamp UTC>
**Affected Features:** <shipment tracking, rate quotes, dispatch, etc.>

**Current Status:** Engineering investigating. <Specific mitigation in progress>.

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
| | Slow endpoint identified | | |
| | Root cause identified | | |
| | Mitigation applied | | |
| | Latency restored | | |
| | All clear declared | | |

### Root Cause Analysis
1. **What happened?** p95 latency spiked to X seconds
2. **Why?** <Immediate cause: slow query / GC / event loop / external API>
3. **Why?** <Deeper cause: missing index / memory leak / inefficient algorithm / dependency outage>
4. **Why?** <Systemic cause: no index review process / no load testing / no circuit breaker>
5. **Why?** <Root cause>

### Action Items
- [ ] **Fix root cause:** <Ticket link>
- [ ] **Add monitoring:** <Alert for specific metric with ticket link>
- [ ] **Performance test:** <Load test scenario with ticket link>
- [ ] **Architecture improvement:** <Circuit breaker / caching / async processing with ticket link>

---

## 🛡️ Prevention

### Immediate (This Sprint)
- [ ] Add p95 latency alerts per critical endpoint
- [ ] Enable MongoDB slow query logging (threshold: 100ms)
- [ ] Add Node.js event loop lag alert (>100ms)
- [ ] Implement request timeout budgets per endpoint

### Short-term (Next Sprint)
- [ ] Add database query performance to CI/CD (benchmark tests)
- [ ] Implement automatic query explain plan analysis
- [ ] Set up Redis slowlog monitoring
- [ ] Add distributed tracing (OpenTelemetry/Jaeger)

### Long-term (Next Quarter)
- [ ] Implement read replicas for read-heavy endpoints
- [ ] Add GraphQL query complexity limiting
- [ ] Move heavy computations to worker queues
- [ ] Implement response caching strategy
- [ ] Chaos engineering: latency injection tests

---

## 🔧 Useful Commands Reference

```bash
# Real-time latency by endpoint (watch)
watch -n 5 'curl -s "http://prometheus:9090/api/v1/query?query=histogram_quantile(0.95,+sum+by+(le,+route)+(rate(http_request_duration_seconds_bucket[5m])))" | jq -r ".data.result[] | \"\\(.metric.route): \\(.value[1] | tonumber * 1000 | floor)ms\"" | sort -k2 -nr'

# Pod-level latency
kubectl exec -it $(kubectl get pods -n afis-prod -l app=afis-backend -o jsonpath='{.items[0].metadata.name}') -n afis-prod -- curl -s localhost:3000/metrics | grep http_request_duration_seconds_bucket

# Node.js heap snapshot (for memory analysis)
kubectl exec -it <pod> -n afis-prod -- node -e "
const v8 = require('v8');
const fs = require('fs');
const stream = fs.createWriteStream('/tmp/heap.heapsnapshot');
v8.writeHeapSnapshot(stream);
console.log('Heap snapshot written to /tmp/heap.heapsnapshot');
"

# Download heap snapshot
kubectl cp afis-prod/<pod>:/tmp/heap.heapsnapshot ./heap.heapsnapshot

# Flame graph (if 0x installed)
npx 0x -- node server.js

# Check HPA scaling events
kubectl get events -n afis-prod --field-selector involvedObject.kind=HorizontalPodAutoscaler --sort-by=.metadata.creationTimestamp
```

---

## 📞 Escalation Contacts

| Role | Name | Slack | Phone | Email |
|------|------|-------|-------|-------|
| Primary On-call | | @oncall-primary | | |
| Secondary On-call | | @oncall-secondary | | |
| Backend Tech Lead | | @backend-lead | | |
| Platform Tech Lead | | @platform-lead | | |
| Engineering Manager | | @eng-manager | | |

---

*Document maintained by Platform Engineering. Review quarterly or after each SEV-1/2 incident.*