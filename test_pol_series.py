import numpy as np

pol_series = [
    3.7, 3.8, 3.9, 3.8, 3.7, 3.8, 3.9, 4.0, 4.1, 4.2, 4.1, 4.4,  # Year 1 (Months 1-12: Apr 2021 - Mar 2022)
    3.9, 4.0, 4.1, 4.0, 3.9, 4.0, 4.1, 4.2, 4.3, 4.4, 4.3, 4.6,  # Year 2 (Months 13-24: Apr 2022 - Mar 2023)
    4.1, 4.2, 4.3, 4.2, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.5, 4.8   # Year 3 (Months 25-36: Apr 2023 - Mar 2024)
]

print("=== POL SERIES OBSERVATION AUDIT ===")
print("Month Index | Month-Year | Value (MT) | YoY Diff (y_t - y_{t-12})")
print("-" * 65)

months = [
    "Apr 2021", "May 2021", "Jun 2021", "Jul 2021", "Aug 2021", "Sep 2021",
    "Oct 2021", "Nov 2021", "Dec 2021", "Jan 2022", "Feb 2022", "Mar 2022",
    "Apr 2022", "May 2022", "Jun 2022", "Jul 2022", "Aug 2022", "Sep 2022",
    "Oct 2022", "Nov 2022", "Dec 2022", "Jan 2023", "Feb 2023", "Mar 2023",
    "Apr 2023", "May 2023", "Jun 2023", "Jul 2023", "Aug 2023", "Sep 2023",
    "Oct 2023", "Nov 2023", "Dec 2023", "Jan 2024", "Feb 2024", "Mar 2024",
]

all_diffs = []
for t in range(len(pol_series)):
    if t >= 12:
        diff = pol_series[t] - pol_series[t - 12]
        all_diffs.append(diff)
        diff_str = f"{diff:+.2f} MT"
    else:
        diff_str = "N/A (base year)"
    print(f"{t+1:2d}          | {months[t]:10s} | {pol_series[t]:5.1f} MT   | {diff_str}")

print("\n=== SUMMARY OF YoY DIFFERENCES (t = 13 to 36) ===")
print(f"Total YoY comparisons: {len(all_diffs)}")
print(f"Unique YoY difference values: {set(round(d, 4) for d in all_diffs)}")
print(f"Mean YoY diff: {np.mean(all_diffs):.4f} MT")
print(f"Standard deviation of YoY diff: {np.std(all_diffs):.6f} MT")

# Double differencing: (1 - B)(1 - B^12) y_t
double_diffs = []
for t in range(13, len(pol_series)):
    # (y_t - y_{t-12}) - (y_{t-1} - y_{t-13})
    dd = (pol_series[t] - pol_series[t - 12]) - (pol_series[t - 1] - pol_series[t - 13])
    double_diffs.append(dd)

print(f"\n=== SUMMARY OF DOUBLE DIFFERENCING (1-B)(1-B^12) y_t ===")
print(f"Total double-differenced observations: {len(double_diffs)}")
print(f"Unique double-difference values: {set(round(d, 4) for d in double_diffs)}")
print(f"Max absolute double difference: {max(abs(d) for d in double_diffs):.6f} MT")

