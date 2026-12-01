import sys, os, warnings, json
import numpy as np
import collections

sys.path.insert(0, "afis-ml")
from services.forecasting import predict_sarimax, predict_ets, predict_seasonal_naive, calculate_zero_safe_mape

COMMODITY_SERIES = {
    "Coal": [48.2, 51.5, 52.8, 49.1, 46.5, 47.8, 51.2, 53.6, 56.4, 58.1, 57.8, 62.5, 52.4, 54.1, 55.6, 52.0, 49.3, 50.8, 54.5, 57.2, 60.1, 62.0, 61.5, 66.8, 56.1, 58.0, 59.5, 55.8, 52.9, 54.6, 58.4, 61.3, 64.7, 66.5, 65.8, 71.4],
    "Iron_Ore": [13.5, 14.2, 14.8, 12.1, 11.4, 11.9, 13.0, 13.8, 14.5, 15.2, 14.9, 16.5, 14.2, 14.9, 15.5, 12.8, 12.0, 12.6, 13.7, 14.6, 15.3, 16.0, 15.8, 17.4, 15.0, 15.8, 16.4, 13.5, 12.8, 13.4, 14.5, 15.5, 16.2, 17.0, 16.7, 18.5],
    "Cement": [11.2, 11.8, 12.4, 10.5,  9.8, 10.2, 11.5, 12.1, 13.0, 13.8, 13.5, 14.9, 11.9, 12.5, 13.1, 11.2, 10.4, 10.9, 12.2, 12.9, 13.8, 14.6, 14.4, 15.8, 12.6, 13.3, 14.0, 11.9, 11.1, 11.6, 13.0, 13.7, 14.7, 15.5, 15.3, 16.8],
    "Fertilizer": [3.8,  4.5,  5.2,  4.9,  4.1,  3.6,  4.8,  5.6,  5.4,  4.2,  3.7,  4.0,  4.1,  4.8,  5.5,  5.2,  4.4,  3.9,  5.1,  6.0,  5.8,  4.5,  4.0,  4.3,  4.4,  5.1,  5.9,  5.6,  4.7,  4.2,  5.5,  6.4,  6.2,  4.8,  4.3,  4.6],
    "POL": [3.7,  3.8,  3.9,  3.8,  3.7,  3.8,  3.9,  4.0,  4.1,  4.2,  4.1,  4.4,  3.9,  4.0,  4.1,  4.0,  3.9,  4.0,  4.1,  4.2,  4.3,  4.4,  4.3,  4.6,  4.1,  4.2,  4.3,  4.2,  4.1,  4.2,  4.3,  4.4,  4.5,  4.6,  4.5,  4.8],
}

fold_records = []
all_actuals = collections.defaultdict(list)
all_preds_sarimax = collections.defaultdict(list)
all_preds_ets = collections.defaultdict(list)
all_preds_sn = collections.defaultdict(list)
converged_sarimax_flags = collections.defaultdict(list)

for h in [1, 3]:
    for comm, series in COMMODITY_SERIES.items():
        n = len(series)
        max_train_end = n - h
        num_folds = max_train_end - 24 + 1
        for fold in range(num_folds):
            train_end = 24 + fold
            train_data = series[:train_end]
            target_actual = series[train_end + h - 1]
            
            # 1. Seasonal-Naive
            sn_preds = predict_seasonal_naive(train_data, horizon=h)
            sn_pred = sn_preds[-1]
            
            # 2. ETS
            with warnings.catch_warnings(record=True) as caught_ets:
                warnings.simplefilter("always")
                ets_preds = predict_ets(train_data, horizon=h)
                ets_pred = ets_preds[-1]
                ets_warns = [w.category.__name__ for w in caught_ets]
                
            # 3. SARIMAX
            with warnings.catch_warnings(record=True) as caught_sx:
                warnings.simplefilter("always")
                sx_preds, sx_diag = predict_sarimax(train_data, horizon=h)
                sx_pred = sx_preds[-1]
                sx_warn_cats = [w.category.__name__ for w in caught_sx]
                is_converged = "ConvergenceWarning" not in sx_warn_cats
                has_runtime_warn = "RuntimeWarning" in sx_warn_cats
                
            key = (comm, h)
            all_actuals[key].append(target_actual)
            all_preds_sn[key].append(sn_pred)
            all_preds_ets[key].append(ets_pred)
            all_preds_sarimax[key].append(sx_pred)
            converged_sarimax_flags[key].append(is_converged)
            
            fold_records.append({
                "commodity": comm,
                "horizon": h,
                "fold": fold,
                "train_len": len(train_data),
                "actual": target_actual,
                "sn_pred": sn_pred,
                "ets_pred": ets_pred,
                "ets_warn_count": len(ets_warns),
                "sarimax_pred": sx_pred,
                "sarimax_warn_count": len(sx_warn_cats),
                "sarimax_warn_cats": sx_warn_cats,
                "sarimax_converged": is_converged,
                "sarimax_runtime_warn": has_runtime_warn,
            })

print(f"Total evaluated fold records: {len(fold_records)}")

# Compare metrics
print("\n=== METRICS COMPARISON (ALL FITS vs CONVERGENT-ONLY SARIMAX) ===")
print("Comm | h | Model | Fits | MAE | MAPE (%) | Converged Fits (%)")
print("-" * 75)

for h in [1, 3]:
    for comm in COMMODITY_SERIES.keys():
        key = (comm, h)
        acts = np.array(all_actuals[key])
        sn_p = np.array(all_preds_sn[key])
        ets_p = np.array(all_preds_ets[key])
        sx_p = np.array(all_preds_sarimax[key])
        conv_mask = np.array(converged_sarimax_flags[key])
        
        # SN
        sn_mae = np.mean(np.abs(acts - sn_p))
        sn_mape = calculate_zero_safe_mape(acts, sn_p)
        
        # ETS
        ets_mae = np.mean(np.abs(acts - ets_p))
        ets_mape = calculate_zero_safe_mape(acts, ets_p)
        
        # SARIMAX ALL
        sx_mae_all = np.mean(np.abs(acts - sx_p))
        sx_mape_all = calculate_zero_safe_mape(acts, sx_p)
        
        # SARIMAX CONVERGENT ONLY
        if np.sum(conv_mask) > 0:
            sx_mae_conv = np.mean(np.abs(acts[conv_mask] - sx_p[conv_mask]))
            sx_mape_conv = calculate_zero_safe_mape(acts[conv_mask], sx_p[conv_mask])
            conv_ratio = f"{np.sum(conv_mask)}/{len(acts)}"
        else:
            sx_mae_conv = float("nan")
            sx_mape_conv = float("nan")
            conv_ratio = "0/0"
            
        print(f"{comm:10s} | {h} | SN          | {len(acts):2d} | {sn_mae:6.3f} MT | {sn_mape:5.2f}% | 100%")
        print(f"{comm:10s} | {h} | ETS         | {len(acts):2d} | {ets_mae:6.3f} MT | {ets_mape:5.2f}% | 100%")
        print(f"{comm:10s} | {h} | SARIMAX-All | {len(acts):2d} | {sx_mae_all:6.3f} MT | {sx_mape_all:5.2f}% | {np.sum(conv_mask)/len(acts)*100:5.1f}%")
        print(f"{comm:10s} | {h} | SARIMAX-Cnv | {np.sum(conv_mask):2d} | {sx_mae_conv:6.3f} MT | {sx_mape_conv:5.2f}% | 100%")
        print("-" * 75)

# Save fold records to json for reproducibility
with open("docs/research/experiments/data/forecasting_reproducibility_audit.json", "w") as f:
    json.dump(fold_records, f, indent=2)
print("Saved fold records to docs/research/experiments/data/forecasting_reproducibility_audit.json")
