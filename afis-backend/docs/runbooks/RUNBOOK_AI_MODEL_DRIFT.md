# RUNBOOK: AI Model Drift & Performance Degradation

**Service:** AFIS AI/ML Pipeline - Rate Prediction, Carrier Recommendation, ETA Models
**Owner:** ML Engineering / Data Science
**Last Updated:** 2026-08-26
**Version:** 1.0

---

## 📋 Quick Reference

| Severity | Impact | Response Time | Escalation |
|----------|--------|---------------|------------|
| **SEV-1** | Prediction accuracy drop >20%, recommendations acceptance <20% | 30 min | Page: ML on-call + tech lead + engineering manager |
| **SEV-2** | Accuracy drop >10%, acceptance <30% | 1 hour | Page: ML on-call + tech lead |
| **SEV-3** | Accuracy drop >5%, acceptance <40% | 4 hours | Slack: #ml-incidents + ML on-call |
| **SEV-4** | Drift detected, no immediate business impact | 24 hours | Ticket: assign to ML team |

---

## 🚨 Detection

### Alerts
- **Prometheus Alert:** `model_accuracy_rate{model="rate_prediction"} < 0.80` (SEV-2)
- **Prometheus Alert:** `model_recommendation_acceptance_rate < 0.30` (SEV-2)
- **Prometheus Alert:** `model_prediction_drift_score > 0.15` (SEV-3)
- **Prometheus Alert:** `model_feature_drift{feature=~".*"} > 0.10` (SEV-3)
- **Grafana Dashboard:** "Model Performance" - accuracy/acceptance trends
- **Scheduled Job:** Daily model evaluation report (Airflow/DBT)

### Symptoms
- Carrier recommendation acceptance rate drops below 30%
- Rate prediction MAE increases >10% week-over-week
- ETA prediction error increases significantly
- Feature distribution shifts detected in monitoring
- User complaints about "bad recommendations"
- A/B test shows new model underperforming

### Monitoring Queries

```promql
# Model accuracy (rate prediction)
model_accuracy_rate{model="rate_prediction_v2"}

# Recommendation acceptance rate
model_recommendation_acceptance_rate{model="carrier_recommender_v3"}

# Prediction drift score (PSI - Population Stability Index)
model_prediction_drift_score{model="rate_prediction_v2"}

# Feature drift per feature
model_feature_drift{model="rate_prediction_v2"}

# Prediction volume
rate(model_predictions_total{model="rate_prediction_v2"}[1h])

# Prediction latency
histogram_quantile(0.95, rate(model_inference_duration_seconds_bucket{model="rate_prediction_v2"}[5m]))

# Error rate
rate(model_inference_errors_total{model="rate_prediction_v2"}[5m])

# Business metric: cost per shipment (if predictions affect routing)
business_cost_per_shipment
```

---

## 🔍 Diagnosis

### Step 1: Check Model Performance Metrics
```bash
# Get current model metrics from Prometheus
curl -s "http://prometheus:9090/api/v1/query?query=model_accuracy_rate{model=\"rate_prediction_v2\"}" | jq '.data.result[0].value[1]'

curl -s "http://prometheus:9090/api/v1/query?query=model_recommendation_acceptance_rate{model=\"carrier_recommender_v3\"}" | jq '.data.result[0].value[1]'

# Get drift scores
curl -s "http://prometheus:9090/api/v1/query?query=model_prediction_drift_score{model=\"rate_prediction_v2\"}" | jq '.data.result[0].value[1]'
```

### Step 2: Analyze Feature Drift
```bash
# Check feature drift for all features
curl -s "http://prometheus:9090/api/v1/query?query=model_feature_drift{model=\"rate_prediction_v2\"}" | jq '.data.result[] | {feature: .metric.feature, drift: .value[1]}' | jq -s 'sort_by(.drift) | reverse'

# Expected output: features with drift > 0.10 need investigation
```

### Step 3: Compare Prediction Distributions
```bash
# Run drift analysis script
kubectl exec -it ml-pipeline-0 -n afis-ml -- python -m scripts.drift_analysis \
  --model rate_prediction_v2 \
  --reference-window 7d \
  --current-window 1d \
  --output /tmp/drift_report.json

# View report
kubectl cp afis-ml/ml-pipeline-0:/tmp/drift_report.json ./drift_report.json
cat drift_report.json | jq '.'
```

### Step 4: Check Data Quality
```bash
# Check training data freshness
kubectl exec -it ml-pipeline-0 -n afis-ml -- python -c "
import pandas as pd
from datetime import datetime, timedelta

# Check latest training data date
df = pd.read_parquet('s3://afis-ml-data/training/rate_prediction/latest.parquet')
print('Latest training data:', df['created_at'].max())
print('Data age (days):', (datetime.now() - df['created_at'].max()).days)
print('Row count:', len(df))
print('Null rate:', df.isnull().mean().max())
"

# Check feature statistics vs training
kubectl exec -it ml-pipeline-0 -n afis-ml -- python -m scripts.data_quality_check \
  --model rate_prediction_v2 \
  --threshold 0.05
```

### Step 5: Check Model Serving Health
```bash
# Check model server status
kubectl get pods -n afis-ml -l app=model-server

# Check inference logs for errors
kubectl logs -l app=model-server -n afis-ml --tail=500 | grep -E "(ERROR|WARN|timeout|OOM)"

# Check model load time
kubectl logs -l app=model-server -n afis-ml --tail=100 | grep "Model loaded"

# Check GPU memory (if using GPU)
kubectl exec -it $(kubectl get pods -n afis-ml -l app=model-server -o jsonpath='{.items[0].metadata.name}') -n afis-ml -- nvidia-smi
```

### Step 6: A/B Test Analysis (if running)
```bash
# Compare model versions
kubectl exec -it ml-pipeline-0 -n afis-ml -- python -m scripts.ab_test_analysis \
  --model-a rate_prediction_v1 \
  --model-b rate_prediction_v2 \
  --metric mae \
  --window 7d

# Check traffic split
kubectl get virtualservice -n afis-ml -o yaml | grep -A10 "route:"
```

### Step 7: Correlation ID Analysis for Bad Predictions
```bash
# Find low-confidence predictions
kubectl logs -l app=model-server -n afis-ml --tail=10000 | \
  grep "confidence" | \
  awk -F'confidence=' '{print $2}' | \
  awk '{print $1}' | \
  awk '$1 < 0.5' | wc -l

# Trace specific bad prediction
CORRELATION_ID="pred-abc-123"
kubectl logs -l app=afis-backend -n afis-prod --tail=5000 | grep "$CORRELATION_ID"
kubectl logs -l app=model-server -n afis-ml --tail=5000 | grep "$CORRELATION_ID"
```

---

## 🛠️ Resolution

### Scenario A: Feature Drift Detected

#### 1. Identify Drifted Features
```bash
# Get top drifted features
kubectl exec -it ml-pipeline-0 -n afis-ml -- python -c "
import json
with open('/tmp/drift_report.json') as f:
    report = json.load(f)
for feat, score in sorted(report['feature_drift'].items(), key=lambda x: x[1], reverse=True)[:10]:
    if score > 0.10:
        print(f'{feat}: {score:.4f}')
"
```

#### 2. Retrain with Fresh Data
```bash
# Trigger emergency retraining
kubectl create job --from=cronjob/rate-prediction-retrain rate-prediction-emergency-retrain-$(date +%s) -n afis-ml

# Monitor job
kubectl logs -l job-name=rate-prediction-emergency-retrain-<timestamp> -n afis-ml -f
```

#### 3. Validate New Model
```bash
# Run validation on holdout set
kubectl exec -it ml-pipeline-0 -n afis-ml -- python -m scripts.validate_model \
  --model rate_prediction_v2 \
  --data s3://afis-ml-data/validation/latest.parquet \
  --threshold-mae 0.15 \
  --threshold-rmse 0.20
```

### Scenario B: Concept Drift (Relationship Change)

#### 1. Analyze Prediction Errors by Segment
```bash
# Error analysis by carrier, lane, weight class
kubectl exec -it ml-pipeline-0 -n afis-ml -- python -m scripts.error_analysis \
  --model rate_prediction_v2 \
  --window 7d \
  --segment-by carrier,lane,weight_class
```

#### 2. Add/Update Features
```bash
# If new patterns detected, add features and retrain
# Example: fuel_price_index, seasonal_indicator, capacity_tightness
kubectl exec -it ml-pipeline-0 -n afis-ml -- python -m scripts.feature_engineering \
  --add-features fuel_price,seasonality,capacity \
  --retrain
```

#### 3. Ensemble Fallback
```bash
# Enable ensemble with previous stable model
kubectl patch configmap model-config -n afis-ml -p '{"data":{"rate_prediction":"ensemble:v1,v2"}}'

# Restart model server to pick up config
kubectl rollout restart deployment/model-server -n afis-ml
```

### Scenario C: Recommendation Model Degradation

#### 1. Check Recommendation Logic
```bash
# Analyze recommendation diversity
kubectl exec -it ml-pipeline-0 -n afis-ml -- python -c "
import pandas as pd
df = pd.read_parquet('s3://afis-ml-data/recommendations/latest.parquet')
print('Unique carriers recommended:', df['carrier_id'].nunique())
print('Top 5 carriers:', df['carrier_id'].value_counts().head())
print('Avg confidence:', df['confidence'].mean())
"
```

#### 2. Re-rank with Business Rules
```bash
# Enable business rule re-ranking (fallback)
kubectl patch configmap recommender-config -n afis-ml -p '{"data":{"rerank_enabled":"true","rules":"cost,reliability,capacity"}}'
kubectl rollout restart deployment/recommender -n afis-ml
```

#### 3. Fallback to Heuristic
```bash
# Emergency: switch to rule-based recommender
kubectl patch virtualservice recommender -n afis-ml -p '{"spec":{"http":[{"route":[{"destination":{"host":"heuristic-recommender"},"weight":100}]}]}}'
```

### Scenario D: Data Pipeline Issue

#### 1. Check Data Freshness
```bash
# Check when training data was last updated
aws s3 ls s3://afis-ml-data/training/rate_prediction/ --recursive | tail -5

# Check feature store freshness
kubectl exec -it feature-store-0 -n afis-ml -- python -c "
from feast import FeatureStore
fs = FeatureStore(repo_path='/feast')
print(fs.get_historical_features(entity_df=...))
"
```

#### 2. Re-run Feature Pipeline
```bash
# Trigger feature pipeline
kubectl create job --from=cronjob/feature-pipeline feature-pipeline-$(date +%s) -n afis-ml

# Or trigger specific feature view materialization
kubectl exec -it feature-store-0 -n afis-ml -- feast materialize-incremental $(date -u +%Y-%m-%dT%H:%M:%S)
```

### Scenario E: Model Serving Infrastructure Issue

#### 1. Scale Model Servers
```bash
# Scale up replicas
kubectl scale deployment model-server -n afis-ml --replicas=10

# Enable HPA if not enabled
kubectl autoscale deployment model-server -n afis-ml --cpu-percent=70 --min=5 --max=20
```

#### 2. Rollback Model Version
```bash
# List deployed versions
kubectl get configmap model-config -n afis-ml -o yaml

# Rollback to previous version
kubectl patch configmap model-config -n afis-ml -p '{"data":{"rate_prediction":"rate_prediction_v1"}}'
kubectl rollout restart deployment/model-server -n afis-ml
```

---

## 🔄 Rollback Procedures

### Rollback Model Version
```bash
# 1. Check current version
kubectl get configmap model-config -n afis-ml -o jsonpath='{.data.rate_prediction}'

# 2. Rollback to previous version
kubectl patch configmap model-config -n afis-ml -p '{"data":{"rate_prediction":"rate_prediction_v1"}}'

# 3. Restart model server
kubectl rollout restart deployment/model-server -n afis-ml

# 4. Verify rollback
kubectl rollout status deployment/model-server -n afis-ml --timeout=120s
kubectl logs -l app=model-server -n afis-ml --tail=20 | grep "Model loaded"
```

### Rollback Traffic Split (A/B Test)
```bash
# Route 100% to stable version
kubectl patch virtualservice rate-prediction -n afis-ml -p '{"spec":{"http":[{"route":[{"destination":{"host":"rate-prediction-v1"},"weight":100}]}]}}'
```

### Rollback Feature Store
```bash
# Revert feature definitions
kubectl exec -it feature-store-0 -n afis-ml -- feast apply -f /feast/feature_definitions_v1.py
```

---

## 📢 Communication

### SEV-1/SEV-2 Notification Template (Slack #ml-incidents)
```
🚨 SEV-<1/2>: Model Performance Degradation - AFIS Production

**Model:** <rate_prediction_v2 / carrier_recommender_v3 / eta_v1>
**Metric:** <Accuracy: X% (threshold: Y%) / Acceptance: X% (threshold: Y%)>
**Drift Score:** <PSI: X.XX (threshold: 0.15)>
**Started:** <timestamp UTC>
**Detection:** <Scheduled eval / Prometheus alert / User report>

**Current Status:** <Investigating / Retraining / Rolling back>
**Suspected Cause:** <Feature drift / Concept drift / Data pipeline / Infra>

**Actions Taken:**
- <Action 1: Drift analysis complete>
- <Action 2: Emergency retrain triggered>

**Next Update:** <timestamp + 30min>
**Incident Commander:** @<ml-oncall>
```

### Stakeholder Email (SEV-1 only)
```
Subject: [SEV-1] AFIS Production - AI Model Degradation - <date>

Team,

Our <model name> model is showing significant performance degradation.

**Impact:** 
- Rate prediction MAE increased by X% (current: Y, baseline: Z)
- Carrier recommendation acceptance rate: X% (threshold: 30%)
- Affected features: <rate quotes, carrier selection, dispatch optimization>

**Start Time:** <timestamp UTC>
**Current Status:** ML team investigating. <Emergency retrain / rollback in progress>.

**Business Impact:** <Estimated cost impact, affected shipments>

Next update in 30 minutes.

- AFIS ML Engineering Team
```

---

## 📝 Post-Incident Review

### Timeline Template
| Time (UTC) | Event | Action Taken | Owner |
|------------|-------|--------------|-------|
| | Alert fired / Report received | | |
| | ML on-call acknowledged | | |
| | Drift analysis complete | | |
| | Root cause identified | | |
| | Mitigation applied (retrain/rollback) | | |
| | Model validated | | |
| | Traffic restored | | |
| | All clear declared | | |

### Root Cause Analysis (ML-Specific)
1. **What happened?** Model performance dropped on <metric>
2. **Why?** <Feature drift / Concept drift / Label drift / Data quality / Infrastructure>
3. **Why?** <Upstream data change / Seasonal pattern / Carrier behavior change / Pipeline bug>
4. **Why?** <No drift detection / Insufficient monitoring / No automated retraining>
5. **Why?** <Root cause>

### Action Items
- [ ] **Fix root cause:** <Ticket link>
- [ ] **Improve drift detection:** <Add feature X monitoring / lower threshold with ticket link>
- [ ] **Automate retraining:** <Trigger on drift score > 0.10 with ticket link>
- [ ] **Add model validation:** <Pre-deployment checks with ticket link>
- [ ] **Data quality:** <Upstream data contract with ticket link>

---

## 🛡️ Prevention

### Immediate (This Sprint)
- [ ] Lower drift alert threshold to 0.10 (from 0.15)
- [ ] Add per-segment accuracy monitoring (by carrier, lane, region)
- [ ] Implement automated daily model evaluation report
- [ ] Add prediction confidence distribution monitoring

### Short-term (Next Sprint)
- [ ] Implement automated retraining trigger on drift > 0.12
- [ ] Add shadow mode for new model versions (10% traffic)
- [ ] Implement feature store data freshness alerts
- [ ] Set up model performance SLOs with burn rate alerts

### Long-term (Next Quarter)
- [ ] Implement continuous training pipeline
- [ ] Add online learning for recommendation model
- [ ] Build model observability platform (Evidently/WhyLogs)
- [ ] Implement data contracts with upstream providers
- [ ] Chaos engineering: synthetic drift injection tests
- [ ] Model governance: approval workflow for production models

---

## 🔧 Useful Commands Reference

```bash
# Trigger manual model evaluation
kubectl create job --from=cronjob/model-evaluation model-eval-$(date +%s) -n afis-ml

# View model registry
kubectl exec -it ml-pipeline-0 -n afis-ml -- python -c "
import mlflow
client = mlflow.MlflowClient()
for mv in client.search_model_versions('name=\"rate_prediction\"'):
    print(f'v{mv.version}: {mv.current_stage} - {mv.run_id}')
"

# Promote model to production
kubectl exec -it ml-pipeline-0 -n afis-ml -- python -c "
import mlflow
client = mlflow.MlflowClient()
client.transition_model_version_stage('rate_prediction', '5', 'Production', archive_existing_versions=True)
"

# Check feature store online features
kubectl exec -it feature-store-0 -n afis-ml -- feast online_read \
  --entity-rows '{"shipment_id": ["SHIP-123", "SHIP-456"]}' \
  --features carrier_rate,historical_volume,capacity_score

# Compare model predictions side-by-side
kubectl exec -it ml-pipeline-0 -n afis-ml -- python -m scripts.compare_models \
  --models rate_prediction_v1,rate_prediction_v2 \
  --data s3://afis-ml-data/eval/latest.parquet \
  --metrics mae,rmse,mape

# Download model artifacts for local analysis
aws s3 sync s3://afis-ml-models/rate_prediction/v2 ./model_v2 --exclude "*.log"
aws s3 sync s3://afis-ml-models/rate_prediction/v1 ./model_v1 --exclude "*.log"

# Check training job logs
kubectl logs -l job-name=rate-prediction-retrain -n afis-ml --tail=200
```

---

## 📞 Escalation Contacts

| Role | Name | Slack | Phone | Email |
|------|------|-------|-------|-------|
| ML Primary On-call | | @ml-oncall-primary | | |
| ML Secondary On-call | | @ml-oncall-secondary | | |
| ML Tech Lead | | @ml-tech-lead | | |
| Data Engineering Lead | | @data-eng-lead | | |
| Platform Engineering | | @platform-oncall | | |
| Engineering Manager | | @eng-manager | | |

---

## 📚 Model-Specific Information

### Rate Prediction Model (rate_prediction_v2)
- **Framework:** XGBoost 2.0
- **Features:** 47 (origin, destination, weight, dimensions, carrier, fuel_index, seasonality, capacity)
- **Training Data:** 6 months rolling window
- **Retrain Schedule:** Weekly (Sunday 02:00 UTC)
- **SLA:** MAE < 0.15, p95 latency < 100ms
- **Drift Threshold:** PSI > 0.15

### Carrier Recommender (carrier_recommender_v3)
- **Framework:** Two-tower neural network (PyTorch)
- **Features:** Shipment embeddings (32-dim) + Carrier embeddings (16-dim)
- **Training Data:** 3 months implicit feedback
- **Retrain Schedule:** Daily (03:00 UTC)
- **SLA:** Acceptance rate > 40%, p95 latency < 50ms
- **Drift Threshold:** PSI > 0.10

### ETA Model (eta_v1)
- **Framework:** LightGBM
- **Features:** 35 (route, traffic, weather, historical, carrier)
- **Training Data:** 12 months
- **Retrain Schedule:** Monthly (1st of month)
- **SLA:** MAPE < 15%, p95 latency < 80ms
- **Drift Threshold:** PSI > 0.20

---

*Document maintained by ML Engineering. Review monthly or after each SEV-1/2 incident.*