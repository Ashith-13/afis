# AFIS AIDE 2026 Research Experiments & Reproducibility Guide

This directory contains the standalone, reproducible empirical experiment suite supporting the research paper:
> **"Multi-Criteria Freight Corridor Optimization and Fleet Allocation on the Indian Railway Network: An Algorithmic Evaluation of Weather-Impeded Dijkstra, Yen’s K-Shortest Paths, and Mixed-Integer Programming"**  
> *Target: 5th International Conference on Artificial Intelligence and Data Science (AIDE 2026)*

Every number, table cell, and vector diagram in the manuscript is generated directly from the scripts in this directory.

---

## 1. Directory Structure

```
docs/research/experiments/
├── exp1_routing_benchmark.js       # Experiment 1: Dijkstra & Yen K=3 routing benchmark (Node.js)
├── exp2_allocation_benchmark.py    # Experiment 2: Google OR-Tools SCIP MILP vs Greedy (Python)
├── exp3_forecasting_benchmark.py   # Experiment 3: Seasonal-Naive, ETS, SARIMAX backtest (Python)
├── generate_plots.py               # Standalone publication-grade SVG vector chart generator
├── data/                           # Raw JSON outputs and summary CSV tables
│   ├── exp1_routing_raw.json
│   ├── exp1_routing_summary.csv
│   ├── exp2_allocation_raw.json
│   ├── exp2_allocation_summary.csv
│   ├── exp3_forecasting_raw.json
│   └── exp3_forecasting_summary.csv
├── plots/                          # Publication-quality vector charts (W3C SVG)
│   ├── figure1_network_topology.svg
│   ├── figure2_routing_latency.svg
│   ├── figure3_weather_detour_impact.svg
│   ├── figure4_allocation_empty_km.svg
│   └── figure5_forecasting_mape.svg
├── README.md                       # This reproducibility runbook
└── EVIDENCE_REPORT.md              # Line-by-line mapping of all empirical metrics
```

---

## 2. Experimental Environment & System Specifications

All benchmarks were executed on the following documented computational environment:
- **Host OS:** macOS (Darwin 24.6.0, Apple Silicon M-series)
- **Node.js Runtime:** v25.9.0 (V8 Engine)
- **Python Runtime:** Python 3.13.5 (Virtual Environment: `afis-ml/.venv`)
- **Optimization Solver:** Google OR-Tools v9.x (SCIP 8.0+ mixed-integer programming solver)
- **Statistical Econometrics:** `statsmodels` v0.14.4, `scipy` v1.15.2, `pandas` v2.2.3, `numpy` v2.2.3
- **Timers:** High-resolution monotonic timers (`performance.now()` in Node.js, `time.perf_counter()` in Python)

---

## 3. Step-by-Step Reproduction Instructions

To reproduce the entire empirical pipeline from scratch, execute the following commands from the workspace root (`/Users/ashithshankaravula/Downloads/afis`):

### Step 1: Run Experiment 1 (Railway Routing Algorithms)
```bash
# Executes 5,060 Dijkstra runs and 1,518 Yen's K-shortest paths across all 506 O-D pairs
node docs/research/experiments/exp1_routing_benchmark.js
```
*Outputs generated:*
- `data/exp1_routing_raw.json` (Full latency distributions, path continuity audits, weather impact)
- `data/exp1_routing_summary.csv` (Sample count, mean, median, std, p95, min, max)

### Step 2: Run Experiment 2 (Fleet Allocation Optimization)
```bash
# Executes SCIP MILP vs. Deterministic Greedy Baseline across 6 scenario matrices
afis-ml/.venv/bin/python3 docs/research/experiments/exp2_allocation_benchmark.py
```
*Outputs generated:*
- `data/exp2_allocation_raw.json` (Per-scenario empty-km, tonnages, solver statuses, runtimes)
- `data/exp2_allocation_summary.csv` (Tabular comparison across fleet sizes 50 to 500 wagons)

### Step 3: Run Experiment 3 (Commodity Demand Forecasting)
```bash
# Executes rolling-origin walk-forward backtest (h=1, h=3) on data.gov.in commodity series
afis-ml/.venv/bin/python3 docs/research/experiments/exp3_forecasting_benchmark.py
```
*Outputs generated:*
- `data/exp3_forecasting_raw.json` (Fold-by-fold predictions, actuals, MAE, RMSE, zero-safe MAPE)
- `data/exp3_forecasting_summary.csv` (Commodity-wise error metrics across models)

### Step 4: Generate Publication Figures
```bash
# Reads data/ files and generates crisp, publication-grade SVG vector diagrams
python3 docs/research/experiments/generate_plots.py
```
*Figures generated in `plots/`:*
- `figure1_network_topology.svg` (23-station, 33-corridor Indian Railways topology)
- `figure2_routing_latency.svg` (Dijkstra vs. Yen K=3 latency bar chart on log scale)
- `figure3_weather_detour_impact.svg` (Transit time inflation and localized detour callout)
- `figure4_allocation_empty_km.svg` (Empty wagon-km reduction across fleet sizes)
- `figure5_forecasting_mape.svg` (Backtest MAPE comparison across 5 commodity streams)

---

## 4. Deterministic Random Seeds & Integrity Safeguards

- **Graph Topology:** Grounded in `afis-backend/src/config/hubs.json` (23 physical stations, 33 OSM-derived corridors).
- **Fleet Allocation Scenarios:** Generated using fixed seeds (`42, 101, 202, 303, 404, 505`) via `random.Random(seed)` to guarantee 100% deterministic reproducibility across repeated runs.
- **Walk-Forward Evaluation:** Chronological splits without shuffle or future leakage; training window strictly precedes test fold.
- **Timing:** JIT warmup phases are executed prior to measurement to eliminate cold-start compilation outliers.
