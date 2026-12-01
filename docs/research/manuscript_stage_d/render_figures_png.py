"""
render_figures_png.py

Generates publication-quality 300 DPI PNG figures for embedding into AFIS_AIDE2026_Manuscript.docx.
Strictly grounded in verified benchmark outputs from docs/research/benchmarks/data/.
"""

import os
import json
import numpy as np
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
import matplotlib.patches as mpatches

OUTPUT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "figures"))
os.makedirs(OUTPUT_DIR, exist_ok=True)

# Set global Matplotlib styling to Times New Roman matching the Hinweis template
plt.rcParams['font.family'] = 'serif'
plt.rcParams['font.serif'] = ['Times New Roman', 'DejaVu Serif', 'Liberation Serif']
plt.rcParams['axes.edgecolor'] = '#333333'
plt.rcParams['axes.linewidth'] = 0.8

# ─────────────────────────────────────────────────────────────────────────────
# FIGURE 1: Network Topology & Freight Density
# ─────────────────────────────────────────────────────────────────────────────
def render_fig1():
    coords = {
        "Delhi": (77.2090, 28.6139), "Agra": (78.0081, 27.1767), "Jaipur": (75.7873, 26.9124),
        "Lucknow": (80.9462, 26.8467), "Varanasi": (82.9739, 25.3176), "Patna": (85.1376, 25.5941),
        "Howrah": (88.3426, 22.5958), "Bhubaneswar": (85.8245, 20.2961), "Vizag": (83.2185, 17.6868),
        "Vijayawada": (80.6480, 16.5062), "Chennai": (80.2707, 13.0827), "Bengaluru": (77.5946, 12.9716),
        "Mysuru": (76.6394, 12.2958), "Coimbatore": (76.9558, 11.0168), "Hyderabad": (78.4867, 17.3850),
        "Nagpur": (79.0882, 21.1458), "Raipur": (81.6296, 21.2514), "Bilaspur": (82.1409, 22.0797),
        "Bhopal": (77.4026, 23.2599), "Pune": (73.8567, 18.5204), "Mumbai": (72.8777, 19.0760),
        "Surat": (72.8311, 21.1702), "Ahmedabad": (72.5714, 23.0225),
    }

    gq_corridors = [
        ("Mumbai", "Surat"), ("Surat", "Ahmedabad"), ("Ahmedabad", "Jaipur"),
        ("Jaipur", "Delhi"), ("Delhi", "Agra"), ("Agra", "Lucknow"),
        ("Lucknow", "Varanasi"), ("Varanasi", "Patna"), ("Patna", "Howrah"),
        ("Howrah", "Bhubaneswar"), ("Bhubaneswar", "Vizag"), ("Vizag", "Vijayawada"),
        ("Vijayawada", "Chennai"), ("Chennai", "Bengaluru"), ("Bengaluru", "Mysuru"),
        ("Bengaluru", "Coimbatore"), ("Chennai", "Coimbatore"), ("Mumbai", "Pune"),
        ("Pune", "Hyderabad"), ("Hyderabad", "Vijayawada"),
    ]

    diagonal_corridors = [
        ("Delhi", "Bhopal"), ("Bhopal", "Nagpur"), ("Nagpur", "Hyderabad"),
        ("Mumbai", "Nagpur"), ("Nagpur", "Raipur"), ("Raipur", "Bilaspur"),
        ("Bilaspur", "Howrah"), ("Bhopal", "Agra"), ("Raipur", "Bhubaneswar"),
        ("Pune", "Bhopal"), ("Varanasi", "Bhopal"), ("Lucknow", "Agra"), ("Jaipur", "Bhopal")
    ]

    fig, ax = plt.subplots(figsize=(8.0, 7.2), dpi=300)
    ax.set_facecolor("#FAFAFA")

    # Plot diagonals first
    for u, v in diagonal_corridors:
        if u in coords and v in coords:
            x = [coords[u][0], coords[v][0]]
            y = [coords[u][1], coords[v][1]]
            ax.plot(x, y, color="#2563EB", linewidth=1.8, linestyle="--", alpha=0.85, zorder=2)

    # Plot GQ corridors
    for u, v in gq_corridors:
        if u in coords and v in coords:
            x = [coords[u][0], coords[v][0]]
            y = [coords[u][1], coords[v][1]]
            ax.plot(x, y, color="#B45309", linewidth=2.4, linestyle="-", zorder=3)

    # Plot nodes
    degrees = {}
    for u, v in gq_corridors + diagonal_corridors:
        degrees[u] = degrees.get(u, 0) + 1
        degrees[v] = degrees.get(v, 0) + 1

    for name, (lon, lat) in coords.items():
        deg = degrees.get(name, 2)
        color = "#DC2626" if deg >= 4 else "#1D4ED8" if deg == 3 else "#059669"
        size = 80 if deg >= 4 else 60 if deg == 3 else 45
        ax.scatter(lon, lat, s=size, color=color, edgecolors="#FFFFFF", linewidths=1.2, zorder=4)

        # Label offset
        offset_x, offset_y = 0.25, 0.22
        if name in ["Mumbai", "Surat", "Ahmedabad", "Pune"]:
            offset_x = -0.3
            align = "right"
        elif name in ["Delhi", "Agra", "Jaipur"]:
            offset_y = 0.3
            align = "center"
        else:
            align = "left"

        ax.text(lon + offset_x, lat + offset_y, f"{name} ({deg})", fontsize=7.5,
                weight="bold", color="#1E293B", ha=align, zorder=5,
                bbox=dict(boxstyle="round,pad=0.18", fc="#FFFFFF", ec="#E2E8F0", lw=0.5, alpha=0.9))

    ax.set_xlim(70.5, 90.5)
    ax.set_ylim(9.5, 30.5)
    ax.set_xlabel("Longitude (°E)", fontsize=9, labelpad=4)
    ax.set_ylabel("Latitude (°N)", fontsize=9, labelpad=4)
    ax.tick_params(axis='both', labelsize=8)
    ax.grid(True, linestyle=":", alpha=0.5, color="#CCCCCC")

    # Legend
    gq_patch = mpatches.Patch(color="#B45309", label="Golden Quadrilateral Trunk Corridors (20 links)")
    diag_patch = mpatches.Patch(color="#2563EB", linestyle="--", label="Central Freight Diagonals (13 links)")
    deg4_dot = plt.Line2D([0], [0], marker='o', color='w', markerfacecolor='#DC2626', markersize=7, label="Major Junction Terminal (Degree >= 4)")
    deg3_dot = plt.Line2D([0], [0], marker='o', color='w', markerfacecolor='#1D4ED8', markersize=6, label="Intermediate Junction (Degree = 3)")
    deg2_dot = plt.Line2D([0], [0], marker='o', color='w', markerfacecolor='#059669', markersize=5, label="Trunk / Spur Terminal (Degree <= 2)")

    ax.legend(handles=[gq_patch, diag_patch, deg4_dot, deg3_dot, deg2_dot],
              loc="lower right", fontsize=7.5, framealpha=0.95, edgecolor="#CCCCCC")

    plt.title("Authoritative Indian Railways Freight Trunk Network (23 Hubs, 33 Corridors, 66 Directed Edges)",
              fontsize=10, weight="bold", pad=8)
    plt.tight_layout()
    out_path = os.path.join(OUTPUT_DIR, "fig1_topology_and_corridors.png")
    plt.savefig(out_path, dpi=300)
    plt.close()
    print("Generated:", out_path)


# ─────────────────────────────────────────────────────────────────────────────
# FIGURE 2: Algorithmic Execution Latency Comparison
# ─────────────────────────────────────────────────────────────────────────────
def render_fig2():
    solvers = [
        "Digital Twin\nKinematics",
        "Reference\nDijkstra",
        "Production\nDijkstra",
        "Yen's K-SP\n(K=3)",
        "Greedy\n(W=50)",
        "Greedy\n(W=500)",
        "SCIP MILP\n(W=50)",
        "SCIP MILP\n(W=500)",
    ]

    latencies_ms = [
        0.0266,   # Digital Twin
        0.0818,   # Ref Dijkstra
        0.0821,   # Prod Dijkstra
        0.2860,   # Yen K-SP
        0.2100,   # Greedy small
        10.120,   # Greedy stress
        64.800,   # SCIP MILP small
        3192.02,  # SCIP MILP stress
    ]

    colors = [
        "#059669", "#1D4ED8", "#2563EB", "#7C3AED",
        "#D97706", "#B45309", "#DC2626", "#991B1B"
    ]

    fig, ax = plt.subplots(figsize=(8.0, 4.4), dpi=300)
    ax.set_facecolor("#FAFAFA")

    bars = ax.bar(solvers, latencies_ms, color=colors, width=0.55, edgecolor="#333333", linewidth=0.7)
    ax.set_yscale('log')
    ax.set_ylim(0.01, 10000)

    # Sub-millisecond threshold line
    ax.axhline(1.0, color="#DC2626", linestyle=":", linewidth=1.2, label="Sub-millisecond Real-Time Threshold (1.0 ms)")

    # Data value labels on top of bars
    for bar, val in zip(bars, latencies_ms):
        y_val = bar.get_height()
        label = f"{val:.4f} ms" if val < 0.1 else f"{val:.3f} ms" if val < 1.0 else f"{val:.2f} ms" if val < 100 else f"{val:.1f} ms"
        ax.text(bar.get_x() + bar.get_width() / 2.0, y_val * 1.3, label,
                ha='center', va='bottom', fontsize=7.2, weight="bold", color="#1E293B")

    ax.set_ylabel("Execution Latency in Milliseconds (Logarithmic Scale)", fontsize=8.5)
    ax.tick_params(axis='x', labelsize=8)
    ax.tick_params(axis='y', labelsize=8)
    ax.grid(axis='y', which='both', linestyle=":", alpha=0.5, color="#CCCCCC")
    ax.legend(loc="upper left", fontsize=7.8, framealpha=0.95)

    plt.title("Empirical Execution Latency Across Routing Algorithms and Allocation Solvers",
              fontsize=9.5, weight="bold", pad=8)
    plt.tight_layout()
    out_path = os.path.join(OUTPUT_DIR, "fig2_routing_latencies.png")
    plt.savefig(out_path, dpi=300)
    plt.close()
    print("Generated:", out_path)


# ─────────────────────────────────────────────────────────────────────────────
# FIGURE 3: Weather Impedance Detour Impact
# ─────────────────────────────────────────────────────────────────────────────
def render_fig3():
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(8.2, 4.2), dpi=300, gridspec_kw={'width_ratios': [1.3, 1.0]})
    ax1.set_facecolor("#FAFAFA")
    ax2.set_facecolor("#FAFAFA")

    # Left: Route schematics
    stages = ["Mumbai", "Surat", "Ahmedabad", "Jaipur", "Delhi"]
    x_base = [1, 2, 3, 4, 5]
    y_base = [1, 2, 3, 4, 5]
    ax1.plot(x_base, y_base, 'o-', color="#059669", linewidth=2.2, markersize=7, label="Clear Western Route (1,464 km, 58.6 h)")

    # Disrupted detour: Mumbai -> Pune -> Bhopal -> Agra -> Delhi
    detour_stages = ["Mumbai", "Pune", "Bhopal", "Agra", "Delhi"]
    x_detour = [1, 1.8, 3.2, 4.4, 5]
    y_detour = [1, 0.4, 1.8, 3.6, 5]
    ax1.plot(x_detour, y_detour, 's--', color="#DC2626", linewidth=2.0, markersize=6.5, label="Central Detour Route (1,879 km, 75.2 h, +415 km)")

    # Disruption marker
    ax1.scatter([1.5], [1.5], marker='X', color="#DC2626", s=140, zorder=6, label="Mainline Flood Washout (Mumbai-Surat)")

    for name, x, y in zip(stages, x_base, y_base):
        ax1.text(x - 0.15, y + 0.2, name, fontsize=7.5, weight="bold", color="#059669")
    for name, x, y in zip(detour_stages[1:4], x_detour[1:4], y_detour[1:4]):
        ax1.text(x + 0.1, y - 0.28, name, fontsize=7.5, weight="bold", color="#DC2626")

    ax1.set_xlim(0.5, 5.8)
    ax1.set_ylim(-0.2, 5.8)
    ax1.set_xticks([])
    ax1.set_yticks([])
    ax1.legend(loc="upper left", fontsize=7.2, framealpha=0.92)
    ax1.set_title("(a) Mumbai-Delhi Corridor Rerouting", fontsize=8.8, weight="bold")

    # Right: Network-wide transit inflation bar chart
    scenarios = ["Clear (ω=0.0)", "Moderate (ω=0.25)", "Severe (ω=0.50)"]
    transit_hrs = [51.82, 64.78, 77.74]
    bar_colors = ["#059669", "#D97706", "#DC2626"]
    bars = ax2.bar(scenarios, transit_hrs, color=bar_colors, width=0.5, edgecolor="#333333", linewidth=0.7)

    for bar, val in zip(bars, transit_hrs):
        ax2.text(bar.get_x() + bar.get_width() / 2.0, val + 1.5, f"{val:.2f} h",
                 ha='center', va='bottom', fontsize=8, weight="bold", color="#1E293B")

    ax2.set_ylim(0, 95)
    ax2.set_ylabel("Mean Journey Transit Time across 506 Pairs (Hours)", fontsize=8.0)
    ax2.tick_params(axis='both', labelsize=7.5)
    ax2.grid(axis='y', linestyle=":", alpha=0.5, color="#CCCCCC")
    ax2.set_title("(b) Network Journey Time Inflation", fontsize=8.8, weight="bold")

    plt.suptitle("Environmental Weather Impedance and Localized Corridor Detour Impact", fontsize=9.8, weight="bold", y=0.98)
    plt.tight_layout()
    out_path = os.path.join(OUTPUT_DIR, "fig3_weather_detour_impact.png")
    plt.savefig(out_path, dpi=300)
    plt.close()
    print("Generated:", out_path)


# ─────────────────────────────────────────────────────────────────────────────
# FIGURE 4: Fleet Allocation Empty Wagon-Km Comparison
# ─────────────────────────────────────────────────────────────────────────────
def render_fig4():
    scenarios = [
        "A: Small\n(50w, 10d)",
        "B: Medium\n(100w, 25d)",
        "C: Large\n(250w, 50d)",
        "D: Stress\n(500w, 100d)",
        "E: Deficit\n(100w, 35d)",
        "F: Yard-Lim\n(150w, 30d)",
    ]

    greedy_empty_km = [28556.0, 24357.0, 49291.0, 41306.0, 62139.0, 21622.0]
    milp_empty_km   = [24229.0, 23038.0, 44143.0, 38936.0, 52871.0, 25167.0]
    savings_pct     = [+15.15, +5.42, +10.44, +5.74, +14.91, -16.40]

    x = np.arange(len(scenarios))
    width = 0.35

    fig, ax = plt.subplots(figsize=(8.2, 4.4), dpi=300)
    ax.set_facecolor("#FAFAFA")

    rects1 = ax.bar(x - width/2, greedy_empty_km, width, label='Deterministic Greedy Baseline',
                    color='#D97706', edgecolor='#333333', linewidth=0.7)
    rects2 = ax.bar(x + width/2, milp_empty_km, width, label='Google OR-Tools SCIP MILP',
                    color='#1D4ED8', edgecolor='#333333', linewidth=0.7)

    # Annotate percentage savings on top of bars
    for i, (sav, g_val, m_val) in enumerate(zip(savings_pct, greedy_empty_km, milp_empty_km)):
        max_val = max(g_val, m_val)
        color = "#059669" if sav > 0 else "#DC2626"
        label = f"+{sav:.1f}%" if sav > 0 else f"{sav:.1f}%\n(+235.5t fulfilled)"
        ax.text(x[i], max_val + 2200, label, ha='center', va='bottom', fontsize=7.5, weight="bold", color=color)

    ax.set_ylabel('Total Empty Wagon-Kilometers (Lower is Better)', fontsize=8.5)
    ax.set_xticks(x)
    ax.set_xticklabels(scenarios, fontsize=8)
    ax.set_ylim(0, 75000)
    ax.tick_params(axis='y', labelsize=8)
    ax.grid(axis='y', linestyle=":", alpha=0.5, color="#CCCCCC")
    ax.legend(loc="upper left", fontsize=8, framealpha=0.95)

    plt.title("Fleet Rolling Stock Allocation: Google OR-Tools SCIP MILP vs. Greedy Heuristic",
              fontsize=9.5, weight="bold", pad=12)
    plt.tight_layout()
    out_path = os.path.join(OUTPUT_DIR, "fig4_allocation_empty_km.png")
    plt.savefig(out_path, dpi=300)
    plt.close()
    print("Generated:", out_path)


# ─────────────────────────────────────────────────────────────────────────────
# FIGURE 5: Demand Forecasting Error (MAPE %) Comparison
# ─────────────────────────────────────────────────────────────────────────────
def render_fig5():
    commodities = ["Coal", "Iron Ore", "Cement", "Fertilizer", "POL", "Macro Avg"]

    # Horizon h = 1 Month
    naive_h1 = [6.72, 5.67, 6.00, 6.66, 4.61, 5.93]
    ets_h1   = [0.55, 0.56, 0.71, 0.82, 0.03, 0.53]
    sari_h1  = [0.35, 0.58, 0.76, 0.66, 0.00, 0.47]

    # Horizon h = 3 Months
    naive_h3 = [6.74, 5.70, 6.04, 6.72, 4.57, 5.95]
    ets_h3   = [1.01, 0.90, 1.05, 1.94, 0.10, 1.00]
    sari_h3  = [0.77, 0.72, 0.83, 1.56, 0.00, 0.78]

    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(8.4, 4.2), dpi=300, sharey=True)
    ax1.set_facecolor("#FAFAFA")
    ax2.set_facecolor("#FAFAFA")

    x = np.arange(len(commodities))
    width = 0.26

    # Subplot 1: Horizon h = 1
    ax1.bar(x - width, naive_h1, width, label='Seasonal-Naive', color='#D97706', edgecolor='#333333', linewidth=0.6)
    ax1.bar(x, ets_h1, width, label='Holt-Winters ETS', color='#059669', edgecolor='#333333', linewidth=0.6)
    ax1.bar(x + width, sari_h1, width, label='Box-Jenkins SARIMAX', color='#2563EB', edgecolor='#333333', linewidth=0.6)

    ax1.set_title("(a) Forecast Horizon $h = 1$ Month (12 Folds)", fontsize=8.8, weight="bold")
    ax1.set_xticks(x)
    ax1.set_xticklabels(commodities, fontsize=7.5, rotation=20)
    ax1.set_ylabel("Zero-Safe Mean Absolute Percentage Error (MAPE %)", fontsize=8.0)
    ax1.grid(axis='y', linestyle=":", alpha=0.5, color="#CCCCCC")
    ax1.legend(loc="upper right", fontsize=7.2, framealpha=0.92)

    # Subplot 2: Horizon h = 3
    ax2.bar(x - width, naive_h3, width, label='Seasonal-Naive', color='#D97706', edgecolor='#333333', linewidth=0.6)
    ax2.bar(x, ets_h3, width, label='Holt-Winters ETS', color='#059669', edgecolor='#333333', linewidth=0.6)
    ax2.bar(x + width, sari_h3, width, label='Box-Jenkins SARIMAX', color='#2563EB', edgecolor='#333333', linewidth=0.6)

    ax2.set_title("(b) Forecast Horizon $h = 3$ Months (10 Folds)", fontsize=8.8, weight="bold")
    ax2.set_xticks(x)
    ax2.set_xticklabels(commodities, fontsize=7.5, rotation=20)
    ax2.grid(axis='y', linestyle=":", alpha=0.5, color="#CCCCCC")
    ax2.legend(loc="upper right", fontsize=7.2, framealpha=0.92)

    ax1.set_ylim(0, 8.0)

    plt.suptitle("Commodity Freight Demand Forecasting Error Across Walk-Forward Horizons", fontsize=9.8, weight="bold", y=0.98)
    plt.tight_layout()
    out_path = os.path.join(OUTPUT_DIR, "fig5_forecasting_error.png")
    plt.savefig(out_path, dpi=300)
    plt.close()
    print("Generated:", out_path)


if __name__ == "__main__":
    render_fig1()
    render_fig2()
    render_fig3()
    render_fig4()
    render_fig5()
    print("All figures successfully rendered to PNG in", OUTPUT_DIR)
