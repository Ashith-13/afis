# RUNBOOK: Security Incident Response

**Service:** AFIS Backend - Security Incident Response
**Owner:** Security Team / Platform Engineering
**Last Updated:** 2026-08-26
**Version:** 1.0

---

## 📋 Quick Reference

| Severity | Impact | Response Time | Escalation |
|----------|--------|---------------|------------|
| **SEV-1** | Active breach, data exfiltration, ransomware | 15 min | Page: on-call + CISO + legal + exec leadership |
| **SEV-2** | Compromised credentials, unauthorized access | 30 min | Page: on-call + security lead + tech lead |
| **SEV-3** | Vulnerability exploitation attempt, brute force | 1 hour | Slack: #security-incidents + on-call |
| **SEV-4** | Suspicious activity, policy violation | 4 hours | Ticket: assign to security team |

---

## 🚨 Detection

### Alerts
- **Prometheus Alert:** `rate(auth_failures_total[5m]) > 100` (Brute force - SEV-3)
- **Prometheus Alert:** `rate(auth_failures_total{type="token_reuse"}[5m]) > 0` (Token reuse - SEV-2)
- **Prometheus Alert:** `rate(rate_limit_exceeded_total[5m]) > 50` (Rate limit abuse - SEV-3)
- **Audit Log Alert:** `audit_log_entries{action=~"DELETE|ADMIN_.*"} > 10` (SEV-2/3)
- **SIEM/Log Alert:** Failed login from new geo/IP for admin user (SEV-2)
- **Application Logs:** `SECURITY_EVENT`, `UNAUTHORIZED_ACCESS`, `PRIVILEGE_ESCALATION`

### Symptoms
- Unusual spike in authentication failures
- Requests from known malicious IPs (Tor, VPN, proxy)
- Privilege escalation attempts (role manipulation)
- Data access patterns inconsistent with user role
- Audit log tampering detection (hash chain break)
- JWT tokens with invalid signatures or expired but accepted
- Concurrent sessions from geographically impossible locations

### Monitoring Queries

```promql
# Authentication failure rate by type
sum by (type) (rate(auth_failures_total[5m]))

# Rate limit violations
sum by (user_id, endpoint) (rate(rate_limit_exceeded_total[5m]))

# Token reuse detection (critical!)
rate(auth_failures_total{type="token_reuse"}[5m])

# Audit log anomalies
rate(audit_log_entries{action=~"DELETE|ADMIN_.*"}[5m])

# Geographic anomalies
sum by (country) (rate(auth_success_total{country!~"IN|US|SG"}[5m]))

# Suspicious user agents
sum by (user_agent) (rate(http_requests_total{user_agent=~"(sqlmap|nikto|nmap|dirb|gobuster|burp|zap|acunetix)"}[5m]))

# JWT validation failures
rate(jwt_validation_failures_total[5m])

# Privilege escalation attempts
rate(authorization_failures_total{reason="insufficient_role"}[5m])
```

---

## 🔍 Diagnosis

### Step 1: Identify Attack Vector
```bash
# Check recent authentication failures
kubectl logs -l app=afis-backend -n afis-prod --tail=5000 --since=1h | \
  grep -E "(AUTH_FAILURE|UNAUTHORIZED|INVALID_TOKEN)" | \
  jq -r '.message' | sort | uniq -c | sort -rn | head -20

# Check for token reuse (critical indicator of compromise)
kubectl logs -l app=afis-backend -n afis-prod --tail=5000 --since=1h | \
  grep "TOKEN_REUSE_DETECTED" | head -20

# Check rate limit violations
kubectl logs -l app=afis-backend -n afis-prod --tail=5000 --since=1h | \
  grep "RATE_LIMIT_EXCEEDED" | \
  jq -r '.user_id' | sort | uniq -c | sort -rn | head -20

# Check audit log for suspicious activity
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
db.audit_logs.find({
  timestamp: { \$gte: new Date(Date.now() - 3600000) },
  \$or: [
    { action: { \$in: ['DELETE', 'ADMIN_USER_CREATE', 'ADMIN_ROLE_CHANGE', 'BULK_EXPORT'] } },
    { severity: 'HIGH' }
  ]
}).sort({ timestamp: -1 }).limit(50).pretty()
"
```

### Step 2: Verify Audit Log Integrity
```bash
# Check audit log hash chain integrity
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
var lastHash = null;
var broken = 0;
db.audit_logs.find().sort({ timestamp: 1 }).forEach(function(doc) {
  if (lastHash && doc.previousHash !== lastHash) {
    print('HASH CHAIN BROKEN at:', doc._id, 'expected:', lastHash, 'got:', doc.previousHash);
    broken++;
  }
  lastHash = doc.currentHash;
});
print('Total breaks:', broken);
"
```

### Step 3: Check for Compromised Accounts
```bash
# Find users with suspicious activity
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
// Users with logins from multiple countries in 1 hour
db.audit_logs.aggregate([
  { \$match: { 
    timestamp: { \$gte: new Date(Date.now() - 3600000) },
    action: 'LOGIN_SUCCESS',
    'metadata.country': { \$exists: true }
  }},
  { \$group: { 
    _id: '\$userId', 
    countries: { \$addToSet: '\$metadata.country' },
    count: { \$sum: 1 },
    ips: { \$addToSet: '\$metadata.ip' }
  }},
  { \$match: { 'countries.1': { \$exists: true } }},
  { \$project: { userId: '\$_id', countryCount: { \$size: '\$countries' }, countries: 1, ipCount: { \$size: '\$ips' }, loginCount: '\$count' }}
]).pretty()
"
```

### Step 4: Check External Threat Intelligence
```bash
# Check if attacking IPs are in threat intel feeds
# (Requires integration with threat intel platform)
# Example manual check:
for ip in $(kubectl logs -l app=afis-backend -n afis-prod --tail=10000 | grep "AUTH_FAILURE" | jq -r '.ip' | sort -u); do
  curl -s "https://api.abuseipdb.com/api/v2/check?ipAddress=$ip" -H "Key: $ABUSEIPDB_KEY" -H "Accept: application/json" | jq -r '.data.abuseConfidenceScore';
done
```

### Step 5: Assess Data Exposure
```bash
# Check for bulk data access/export
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
db.audit_logs.find({
  timestamp: { \$gte: new Date(Date.now() - 3600000) },
  action: { \$in: ['EXPORT', 'BULK_READ', 'REPORT_GENERATE'] },
  'metadata.recordCount': { \$gt: 1000 }
}).sort({ timestamp: -1 }).limit(20).pretty()
"

# Check for unauthorized PII access
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
db.audit_logs.find({
  timestamp: { \$gte: new Date(Date.now() - 3600000) },
  resource: { \$in: ['users', 'freight_requests'] },
  'metadata.fields': { \$in: ['phone', 'address', 'bank_details', 'pan', 'aadhaar'] }
}).sort({ timestamp: -1 }).limit(20).pretty()
"
```

---

## 🛠️ Resolution

### Scenario A: Brute Force / Credential Stuffing Attack

#### 1. Immediate Blocking
```bash
# Block attacking IPs at WAF/Cloudflare level
# (Add to IP blocklist via Cloudflare API or firewall)
curl -X POST "https://api.cloudflare.com/client/v4/accounts/$ACCOUNT_ID/firewall/access_rules/rules" \
  -H "Authorization: Bearer $CF_TOKEN" \
  -H "Content-Type: application/json" \
  --data '{"mode":"block","configuration":{"target":"ip","value":"<ATTACKER_IP>"},"notes":"AFIS brute force attack"}'

# Or at Kubernetes NetworkPolicy level
kubectl apply -f - <<EOF
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: block-attacker-ips
  namespace: afis-prod
spec:
  podSelector:
    matchLabels:
      app: afis-backend
  policyTypes:
  - Ingress
  ingress:
  - from:
    - ipBlock:
        cidr: 0.0.0.0/0
        except:
        - <ATTACKER_IP>/32
EOF
```

#### 2. Invalidate Compromised Sessions
```bash
# Revoke all refresh tokens for affected users
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
db.users.updateMany(
  { _id: { \$in: [<COMPROMISED_USER_IDS>] } },
  { \$set: { refreshTokenVersion: { \$inc: 1 }, lastSecurityEvent: new Date() } }
)
"

# Force logout - delete all sessions
kubectl exec -it redis-0 -n afis-prod -- redis-cli KEYS "session:*<USER_ID>*" | xargs redis-cli DEL
```

#### 3. Enable Enhanced Rate Limiting
```bash
# Temporarily increase rate limit strictness
kubectl set env deployment/afis-backend -n afis-prod \
  RATE_LIMIT_MAX_REQUESTS=20 \
  RATE_LIMIT_WINDOW_MS=60000
kubectl rollout restart deployment/afis-backend -n afis-prod
```

### Scenario B: Compromised Admin Account

#### 1. Immediate Account Lockdown
```bash
# Disable admin account
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
db.users.updateOne(
  { email: '<COMPROMISED_ADMIN_EMAIL>' },
  { \$set: { 
    isActive: false, 
    lockedAt: new Date(), 
    lockReason: 'Security incident - compromised credentials',
    refreshTokenVersion: { \$inc: 1 }
  }}
)
"

# Revoke all API keys for this user
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
db.api_keys.updateMany(
  { userId: '<COMPROMISED_USER_ID>' },
  { \$set: { revoked: true, revokedAt: new Date(), revokedReason: 'Security incident' }}
)
"
```

#### 2. Audit All Actions by Compromised Account
```bash
# Full audit trail
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
db.audit_logs.find({ 
  userId: '<COMPROMISED_USER_ID>',
  timestamp: { \$gte: new Date(Date.now() - 86400000) }  // Last 24 hours
}).sort({ timestamp: -1 }).pretty()
"
```

#### 3. Rotate All Secrets
```bash
# Rotate JWT secrets (requires coordinated deployment)
# 1. Generate new secrets in Vault
# 2. Update both JWT_SECRET and JWT_REFRESH_SECRET
# 3. Rolling restart to pick up new secrets
# 4. All existing tokens become invalid immediately

kubectl set env deployment/afis-backend -n afis-prod \
  JWT_SECRET="$(vault kv get -field=jwt_secret secret/afis/prod)" \
  JWT_REFRESH_SECRET="$(vault kv get -field=jwt_refresh_secret secret/afis/prod)"
kubectl rollout restart deployment/afis-backend -n afis-prod
```

### Scenario C: SQL/NoSQL Injection Attempt

#### 1. Block Attacker
```bash
# Identify injection patterns in logs
kubectl logs -l app=afis-backend -n afis-prod --tail=10000 | \
  grep -E "(\\$where|\\$ne|\\$gt|\\$lt|\\$regex|\\$or|\\$and).*[\"']" | head -20

# Block IP at WAF
# Add WAF rule for SQL/NoSQL injection patterns
```

#### 2. Verify Data Integrity
```bash
# Check for unauthorized data modifications
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
db.freight_requests.find({
  updatedAt: { \$gte: new Date(Date.now() - 3600000) },
  \$or: [
    { status: { \$in: ['CANCELLED', 'DELIVERED'] } },
    { amount: { \$lt: 0 } }
  ]
}).pretty()
"
```

### Scenario D: Audit Log Tampering Detected

#### 1. Immediate Isolation
```bash
# Alert security team immediately
# Preserve forensic evidence - snapshot affected systems
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
// Export tampered audit logs for forensics
db.audit_logs.find({ 
  \$or: [
    { previousHash: { \$ne: '\$currentHash' } },
    { currentHash: { \$exists: false } }
  ]
}).sort({ timestamp: 1 }).toArray()
" > /tmp/tampered_audit_logs.json
```

#### 2. Restore from Immutable Backup
```bash
# Restore audit logs from last known good backup
# (Requires WORM/immutable storage)
./scripts/restore-mongodb.sh --collection=audit_logs --point-in-time="<BEFORE_TAMPERING>"
```

---

## 🔄 Rollback Procedures

### Rollback Application Deployment (if malicious code deployed)
```bash
# Check rollout history
kubectl rollout history deployment/afis-backend -n afis-prod

# Rollback to previous clean version
kubectl rollout undo deployment/afis-backend -n afis-prod

# Verify rollback
kubectl rollout status deployment/afis-backend -n afis-prod --timeout=120s
```

### Rollback Database Changes (if data corrupted)
```bash
# Point-in-time recovery
./scripts/restore-mongodb.sh --point-in-time="<TIMESTAMP_BEFORE_INCIDENT>"

# Or restore specific collections
./scripts/restore-mongodb.sh --collections="users,freight_requests,audit_logs"
```

---

## 📢 Communication

### SEV-1/SEV-2 Notification Template (Slack #security-incidents + PagerDuty)
```
🚨 SEV-<1/2>: SECURITY INCIDENT - AFIS Production

**Incident Type:** <Brute Force / Compromised Account / Injection / Data Exfiltration / Audit Tampering>
**Impact:** <User accounts compromised / Data accessed / Service disrupted>
**Started:** <timestamp UTC>
**Detection:** <Alert name / SIEM / User report / Audit log anomaly>

**Current Status:** <Investigating / Containing / Eradicating / Recovering>
**Attack Vector:** <Credential stuffing / Phishing / Vulnerability exploit / Insider>

**Indicators of Compromise (IOCs):**
- IPs: <list>
- User Agents: <list>
- Compromised Accounts: <list>
- Affected Data: <list>

**Actions Taken:**
- <Action 1: Blocked IPs>
- <Action 2: Revoked tokens>
- <Action 3: Locked accounts>

**Next Update:** <timestamp + 15min>
**Incident Commander:** @<security-oncall>
**War Room:** <Slack thread / Zoom link>
```

### Executive Notification (SEV-1 only)
```
Subject: [SEV-1 SECURITY] AFIS Production - Security Incident - <date>

Leadership,

We are responding to a security incident affecting AFIS production.

**Incident Type:** <Type>
**Severity:** SEV-1 (Highest)
**Start Time:** <timestamp UTC>
**Current Status:** <Containment in progress>

**Potential Impact:**
- <Number> user accounts potentially compromised
- <Type> data potentially accessed
- Service availability: <Normal/Degraded/Down>

**Immediate Actions:**
- Incident response team activated
- Affected systems isolated
- Forensic preservation initiated
- Law enforcement notification: <Yes/No/Pending>

**Next Update:** <timestamp + 30min>
**Incident Commander:** <Name/Contact>

- AFIS Security Team
```

### Customer/Regulator Notification (if data breach confirmed)
```
Subject: Security Incident Notification - AFIS Platform - <date>

Dear <Customer/Regulator>,

We are writing to inform you of a security incident that may have affected your data.

**What Happened:** <Plain language description>
**Data Involved:** <Specific data types>
**Timeframe:** <Start> to <End>
**Actions Taken:** <Remediation steps>
**What You Should Do:** <Password reset / Monitor accounts / etc.>
**Support:** <Contact information>

We take this matter seriously and have engaged <forensic firm / law enforcement>.
```

---

## 📝 Post-Incident Review

### Timeline Template
| Time (UTC) | Event | Action Taken | Owner |
|------------|-------|--------------|-------|
| | Alert fired | | |
| | On-call acknowledged | | |
| | Attack vector identified | | |
| | Containment initiated | | |
| | Eradication complete | | |
| | Recovery verified | | |
| | All clear declared | | |

### Root Cause Analysis
1. **What happened?** <Incident description>
2. **Why?** <Immediate cause: weak password / missing MFA / unpatched vuln / insider>
3. **Why?** <Deeper cause: no rate limit / no anomaly detection / excessive privileges>
4. **Why?** <Systemic cause: no security training / no threat modeling / no pen testing>
5. **Why?** <Root cause>

### Action Items
- [ ] **Fix root cause:** <Ticket link>
- [ ] **Improve detection:** <New alert / SIEM rule with ticket link>
- [ ] **Harden defenses:** <WAF rule / Rate limit / MFA enforcement with ticket link>
- [ ] **Update runbook:** <Lessons learned with ticket link>
- [ ] **Security training:** <Targeted training with ticket link>
- [ ] **Penetration test:** <Schedule with ticket link>

---

## 🛡️ Prevention

### Immediate (This Sprint)
- [ ] Enforce MFA for all admin/operator accounts
- [ ] Implement account lockout after 5 failed attempts
- [ ] Add geo-velocity detection for logins
- [ ] Enable audit log integrity monitoring (real-time hash verification)
- [ ] Deploy WAF rules for OWASP Top 10

### Short-term (Next Sprint)
- [ ] Implement device fingerprinting and trusted device management
- [ ] Add behavioral anomaly detection (impossible travel, unusual access patterns)
- [ ] Implement just-in-time (JIT) privileged access
- [ ] Add API security testing to CI/CD (OWASP ZAP)
- [ ] Set up threat intelligence feed integration

### Long-term (Next Quarter)
- [ ] Implement Zero Trust architecture (mTLS, service mesh)
- [ ] Deploy Runtime Application Self-Protection (RASP)
- [ ] Regular red team exercises
- [ ] Security chaos engineering (simulated attacks)
- [ ] Achieve ISO 27001 / SOC 2 Type II compliance

---

## 🔧 Useful Commands Reference

```bash
# Real-time auth failure monitoring
watch -n 5 'kubectl logs -l app=afis-backend -n afis-prod --tail=100 --since=1m | grep -c "AUTH_FAILURE"'

# Active sessions count
kubectl exec -it redis-0 -n afis-prod -- redis-cli KEYS "session:*" | wc -l

# Audit log integrity check
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
var lastHash = null, broken = 0;
db.audit_logs.find().sort({ timestamp: 1 }).forEach(function(doc) {
  if (lastHash && doc.previousHash !== lastHash) { broken++; print('BROKEN:', doc._id); }
  lastHash = doc.currentHash;
});
print('Total breaks:', broken);
"

# User activity summary
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
db.audit_logs.aggregate([
  { \$match: { timestamp: { \$gte: new Date(Date.now() - 3600000) }}},
  { \$group: { _id: '\$userId', actions: { \$push: '\$action' }, count: { \$sum: 1 }}},
  { \$sort: { count: -1 }},
  { \$limit: 20 }
]).pretty()
"

# Export audit logs for forensics
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
db.audit_logs.find({ timestamp: { \$gte: new Date('<START>'), \$lte: new Date('<END>') }}).toArray()
" > audit_logs_forensics.json

# Check for privileged operations
kubectl exec -it mongodb-0 -n afis-prod -- mongosh --eval "
db.audit_logs.find({
  timestamp: { \$gte: new Date(Date.now() - 86400000) },
  action: { \$in: ['ADMIN_USER_CREATE', 'ADMIN_ROLE_CHANGE', 'ADMIN_CONFIG_CHANGE', 'BULK_EXPORT', 'DELETE'] }
}).sort({ timestamp: -1 }).pretty()
"
```

---

## 📞 Escalation Contacts

| Role | Name | Slack | Phone | Email |
|------|------|-------|-------|-------|
| Primary Security On-call | | @sec-oncall-primary | | |
| Secondary Security On-call | | @sec-oncall-secondary | | |
| CISO | | @ciso | | |
| Legal/Compliance | | @legal | | |
| Engineering Manager | | @eng-manager | | |
| External Forensics (if contracted) | | | | |

---

## 🔒 Evidence Preservation Checklist

- [ ] Snapshot affected Kubernetes pods (etcd, PVCs)
- [ ] Export relevant audit logs with hash chain
- [ ] Capture network traffic (tcpdump on affected nodes)
- [ ] Preserve application logs (ship to immutable storage)
- [ ] Document all commands run during investigation
- [ ] Maintain chain of custody log
- [ ] Notify legal before any destructive actions

---

*Document maintained by Security Engineering. Review quarterly or after each SEV-1/2 incident. All security incidents must be reported to legal/compliance within 24 hours per regulatory requirements.*