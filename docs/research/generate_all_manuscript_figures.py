"""
generate_all_manuscript_figures.py

Generates publication-quality 300 DPI PNG figures for the revised AFIS AIDE 2026 manuscript:
1. fig1_system_workflow.png: Modular AFIS Decision-Support Architecture and Computational Workflow
2. fig2_topology_and_corridors.png: Authoritative Indian Railways 23-Hub 33-Corridor Topology (strictly from hubs.json)
3. fig3_routing_latencies.png: Algorithmic Execution Latency Comparison (Log Scale)
4. fig4_weather_detour_impact.png: Environmental Weather Impedance and Localized Corridor Detour (Mumbai-Delhi via Nagpur)
5. fig5_allocation_empty_km.png: Fleet Allocation Empty Wagon-Kilometer Comparison (Scenarios A through F)
6. fig6_forecasting_error.png: Demand Forecasting Error Across Walk-Forward Horizons (h=1 and h=3)
"""

import os
import json
import numpy as np
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
import matplotlib.patches as mpatches
from matplotlib.patches import FancyBboxPatch, ArrowStyle

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
HUBS_JSON_PATH = os.path.join(BASE_DIR, "../../afis-backend/src/config/hubs.json")
OUTPUT_DIRS = [
    os.path.join(BASE_DIR, "figures"),
    os.path.join(BASE_DIR, "manuscript_final", "figures"),
    os.path.join(BASE_DIR, "manuscript_revisions", "figures"),
]

for d in OUTPUT_DIRS:
    os.makedirs(d, exist_ok=True)

# Set global Matplotlib styling to Times New Roman matching the Hinweis template
plt.rcParams['font.family'] = 'serif'
plt.rcParams['font.serif'] = ['Times New Roman', 'DejaVu Serif', 'Liberation Serif']
plt.rcParams['axes.edgecolor'] = '#333333'
plt.rcParams['axes.linewidth'] = 0.8

def save_fig_to_all(fig, filename):
    for d in OUTPUT_DIRS:
        target = os.path.join(d, filename)
        fig.savefig(target, dpi=300, bbox_inches='tight')
    plt.close(fig)
    print(f"Saved {filename} to all output directories.")

# ─────────────────────────────────────────────────────────────────────────────
# FIGURE 1: AFIS System Architecture & Modular Decision-Support Workflow
# ─────────────────────────────────────────────────────────────────────────────
def render_fig1_system_workflow():
    fig, ax = plt.subplots(figsize=(9.2, 5.2), dpi=300)
    ax.set_facecolor("#FCFCFD")
    ax.set_xlim(0, 100)
    ax.set_ylim(0, 100)
    ax.axis('off')

    # Title
    ax.text(50, 97, "AFIS Modular Decision-Support Architecture and Computational Workflow",
            ha='center', va='top', fontsize=11, weight='bold', color='#0F172A')
    ax.text(50, 93, "Three decoupled algorithmic components operating on an abstracted broad-gauge rail subgraph",
            ha='center', va='top', fontsize=8.5, style='italic', color='#475569')

    # Draw 3 Tiers
    # Tier 1: Input Data Layer (x: 2 to 24)
    # Tier 2: Algorithmic Engines (x: 28 to 72)
    # Tier 3: Decision-Support Outputs (x: 76 to 98)

    # Box Helper
    def draw_box(x, y, w, h, title, items, header_bg, body_bg, border_col):
        rect = FancyBboxPatch((x, y), w, h, boxstyle="round,pad=0.5,rounding_size=1.5",
                              facecolor=body_bg, edgecolor=border_col, linewidth=1.0)
        ax.add_patch(rect)
        hdr_rect = FancyBboxPatch((x, y + h - 5.5), w, 5.5, boxstyle="round,pad=0.2,rounding_size=1.0",
                                  facecolor=header_bg, edgecolor=border_col, linewidth=0.8)
        ax.add_patch(hdr_rect)
        ax.text(x + w/2, y + h - 2.8, title, ha='center', va='center', fontsize=7.8, weight='bold', color='#FFFFFF')
        for idx, item in enumerate(items):
            ax.text(x + 1.5, y + h - 8.5 - idx * 3.8, item, ha='left', va='center', fontsize=7.0, color='#1E293B')

    # Tier 1 Boxes
    draw_box(2, 63, 23, 26, "Infrastructure Data", [
        "• 23 Broad-Gauge Junctions",
        "• 33 Verified Rail Corridors",
        "• OpenStreetMap Track Distances",
        "• Station Yard Buffers (Ys - Is)"
    ], "#1E3A8A", "#EFF6FF", "#3B82F6")

    draw_box(2, 33, 23, 27, "Freight Demand & Fleet", [
        "• Demand Orders: Commodity Class,",
        "  Source, Dest, Tonnage (Qd)",
        "• Rolling Stock: BOXN, BOBR,",
        "  BCNA, BFNSM, BTPN",
        "• Operational Priority Levels"
    ], "#065F46", "#ECFDF5", "#10B981")

    draw_box(2, 4, 23, 26, "Time Series & Weather", [
        "• 36-Month MoR Freight Series",
        "  (Coal, Ore, Cement, Fert, POL)",
        "• IMD Environmental Impedance",
        "  Alert Factor (ω ≥ 0)",
        "• Severe Blockage Multiplier (m)"
    ], "#92400E", "#FFFBEB", "#F59E0B")

    # Tier 2: Algorithmic Engines (AFIS Core)
    # Background frame for AFIS Engine
    engine_frame = FancyBboxPatch((28, 3), 44, 86, boxstyle="round,pad=0.8,rounding_size=2.0",
                                  facecolor="#F8FAFC", edgecolor="#94A3B8", linewidth=1.2, linestyle="--")
    ax.add_patch(engine_frame)
    ax.text(50, 87, "AFIS ALGORITHMIC CORE (DECISION-SUPPORT ENGINE)",
            ha='center', va='center', fontsize=8.5, weight='bold', color='#0F172A')

    draw_box(30, 60, 40, 24, "Module 1: Corridor Routing & Detours", [
        "• Dijkstra Shortest Path: Mean Latency 82.1 µs",
        "• Yen's Loopless K-Shortest Paths (K=3): Mean 286.0 µs",
        "• Weather Impedance Cost: c(u,v) = d(u,v) · (1 + ω)",
        "• Localized Disruption Rerouting (Detour Threshold m*)"
    ], "#2563EB", "#FFFFFF", "#60A5FA")

    draw_box(30, 32, 40, 25, "Module 2: Fleet Allocation & Balancing", [
        "• Google OR-Tools SCIP 9.0 Exact MILP Formulation",
        "• Wagon-Commodity Compatibility Constraints (αw,d)",
        "• Static Inbound Yard Track Holding Buffer Limits",
        "• Priority Penalty vs. Empty Wagon-km Minimization"
    ], "#059669", "#FFFFFF", "#34D399")

    draw_box(30, 6, 40, 23, "Module 3: Econometric Demand Forecasting", [
        "• 36-Month Rolling-Origin Walk-Forward Backtesting",
        "• Holt-Winters Damped ETS: 100% Convergence Reliability",
        "• Box-Jenkins SARIMAX (1,1,0)×(0,1,1)12 Model",
        "• Multi-Horizon Predictions (h=1 Month, h=3 Months)"
    ], "#D97706", "#FFFFFF", "#FBBF24")

    # Tier 3 Boxes: Outputs
    draw_box(75, 63, 23, 26, "Routing Schedules", [
        "• Optimal Broad-Gauge Paths",
        "• K=3 Loopless Alternatives",
        "• Kinematic Transit-Time",
        "  Estimates (vavg = 25 km/h)",
        "• Disruption Detour Plans"
    ], "#1E3A8A", "#EFF6FF", "#3B82F6")

    draw_box(75, 33, 23, 27, "Allocation Plans", [
        "• Empty Wagon Dispatches",
        "• Saturated Yard Bypasses",
        "• Multi-Objective Balances",
        "  (+235.5 t Cargo Recovery)",
        "• 24.67% Penalty Savings"
    ], "#065F46", "#ECFDF5", "#10B981")

    draw_box(75, 4, 23, 26, "Demand Forecasts", [
        "• 1-Month & 3-Month Trajectories",
        "• Proactive Fleet Pre-Positioning",
        "• Seasonal Surge Projections",
        "• Zero Optimization Warnings",
        "  under Holt-Winters ETS"
    ], "#92400E", "#FFFBEB", "#F59E0B")

    # Draw Connecting Arrows
    def draw_arrow(x1, y1, x2, y2, color):
        ax.annotate('', xy=(x2, y2), xytext=(x1, y1),
                    arrowprops=dict(arrowstyle="-|>", color=color, lw=1.3, mutation_scale=10))

    # Data to Engine
    draw_arrow(25, 76, 30, 72, "#3B82F6")
    draw_arrow(25, 46, 30, 44, "#10B981")
    draw_arrow(25, 17, 30, 17, "#F59E0B")

    # Engine to Outputs
    draw_arrow(70, 72, 75, 76, "#3B82F6")
    draw_arrow(70, 44, 75, 46, "#10B981")
    draw_arrow(70, 17, 75, 17, "#F59E0B")

    # Inter-module interaction (Forecasting -> Allocation, Routing -> Allocation)
    ax.annotate('', xy=(50, 57), xytext=(50, 60),
                arrowprops=dict(arrowstyle="-|>", color="#64748B", lw=1.0, linestyle=":", mutation_scale=8))
    ax.annotate('', xy=(50, 32), xytext=(50, 29),
                arrowprops=dict(arrowstyle="-|>", color="#64748B", lw=1.0, linestyle=":", mutation_scale=8))

    save_fig_to_all(fig, "fig1_system_workflow.png")

# ─────────────────────────────────────────────────────────────────────────────
# FIGURE 2: Authoritative Indian Railways Topology (strictly from hubs.json)
# ─────────────────────────────────────────────────────────────────────────────
def render_fig2_network_topology():
    with open(HUBS_JSON_PATH, "r") as f:
        hubs_data = json.load(f)

    stations = {s["name"]: s["coordinates"] for s in hubs_data["stations"]}
    corridors = [(c["from"], c["to"], c["distanceKm"]) for c in hubs_data["verifiedCorridors"]]

    fig, ax = plt.subplots(figsize=(8.2, 7.4), dpi=300)
    ax.set_facecolor("#FAFAFA")

    # Calculate degrees
    degrees = {}
    for u, v, _ in corridors:
        degrees[u] = degrees.get(u, 0) + 1
        degrees[v] = degrees.get(v, 0) + 1

    # Plot Corridors
    western_corridor_edges = [
        ("Mumbai", "Surat"), ("Surat", "Ahmedabad"), ("Ahmedabad", "Jaipur"), ("Jaipur", "Delhi")
    ]
    detour_corridor_edges = [
        ("Mumbai", "Pune"), ("Pune", "Nagpur"), ("Nagpur", "Bhopal"), ("Bhopal", "Agra"), ("Agra", "Delhi")
    ]

    for u, v, dist in corridors:
        x = [stations[u][0], stations[v][0]]
        y = [stations[u][1], stations[v][1]]

        is_western = (u, v) in western_corridor_edges or (v, u) in western_corridor_edges
        is_detour = (u, v) in detour_corridor_edges or (v, u) in detour_corridor_edges

        if is_western:
            ax.plot(x, y, color="#059669", linewidth=2.8, linestyle="-", zorder=3, alpha=0.9)
        elif is_detour:
            ax.plot(x, y, color="#DC2626", linewidth=2.4, linestyle="--", zorder=3, alpha=0.85)
        else:
            ax.plot(x, y, color="#2563EB", linewidth=1.6, linestyle="-", zorder=2, alpha=0.7)

    # Plot Stations
    for name, (lon, lat) in stations.items():
        deg = degrees.get(name, 2)
        is_metro = name in ["Delhi", "Mumbai", "Chennai", "Howrah"]
        size = 85 if is_metro else 60 if deg >= 4 else 45
        color = "#B91C1C" if is_metro else "#1D4ED8" if deg >= 4 else "#0284C7" if deg == 3 else "#0D9488"
        ax.scatter(lon, lat, s=size, color=color, edgecolors="#FFFFFF", linewidths=1.2, zorder=4)

        offset_x, offset_y = 0.25, 0.22
        align = "left"
        if name in ["Mumbai", "Surat", "Ahmedabad", "Pune", "Mysuru"]:
            offset_x = -0.32
            align = "right"
        elif name in ["Delhi", "Agra", "Jaipur", "Lucknow"]:
            offset_y = 0.32
            align = "center"
        elif name in ["Chennai", "Coimbatore"]:
            offset_y = -0.32
            align = "center"

        ax.text(lon + offset_x, lat + offset_y, f"{name} ({deg})", fontsize=7.5,
                weight="bold", color="#1E293B", ha=align, zorder=5,
                bbox=dict(boxstyle="round,pad=0.18", fc="#FFFFFF", ec="#CBD5E1", lw=0.5, alpha=0.92))

    ax.set_xlim(70.5, 90.5)
    ax.set_ylim(9.5, 30.5)
    ax.set_xlabel("Longitude (°E)", fontsize=9, labelpad=4)
    ax.set_ylabel("Latitude (°N)", fontsize=9, labelpad=4)
    ax.tick_params(axis='both', labelsize=8)
    ax.grid(True, linestyle=":", alpha=0.5, color="#CCCCCC")

    # Legend
    leg_handles = [
        mpatches.Patch(color="#059669", label="Primary Western Corridor (Mumbai–Surat–Ahmedabad–Jaipur–Delhi: 1,464 km)"),
        mpatches.Patch(color="#DC2626", linestyle="--", label="Interior Detour Mainline (Mumbai–Pune–Nagpur–Bhopal–Agra–Delhi: 1,879 km)"),
        mpatches.Patch(color="#2563EB", label="Standard Broad-Gauge Corridors (OpenStreetMap Rail Centerlines)"),
        plt.Line2D([0], [0], marker='o', color='w', markerfacecolor='#B91C1C', markersize=7, label="Golden Quadrilateral Metro Terminus"),
        plt.Line2D([0], [0], marker='o', color='w', markerfacecolor='#1D4ED8', markersize=6, label="Major Zonal Junction (Degree >= 4)"),
        plt.Line2D([0], [0], marker='o', color='w', markerfacecolor='#0D9488', markersize=5, label="Intermediate / Spur Terminal (Degree <= 3)")
    ]
    ax.legend(handles=leg_handles, loc="lower right", fontsize=7.2, framealpha=0.95, edgecolor="#CCCCCC")

    plt.title("Representative Indian Railways Broad-Gauge Trunk Network (23 Hubs, 33 Corridors, 66 Directed Edges)",
              fontsize=9.8, weight="bold", pad=8)
    save_fig_to_all(fig, "fig2_topology_and_corridors.png")
    # Also save as fig1_topology_and_corridors.png for backward compatibility
    save_fig_to_all(fig, "fig1_topology_and_corridors.png")

# ─────────────────────────────────────────────────────────────────────────────
# FIGURE 3: Algorithmic Latency Comparison
# ─────────────────────────────────────────────────────────────────────────────
def render_fig3_routing_latencies():
    solvers = [
        "Kinematic\nProgression",
        "Reference\nDijkstra",
        "Production\nDijkstra",
        "Yen's K-SP\n(K=3)",
        "Greedy\n(W=50)",
        "Greedy\n(W=500)",
        "SCIP MILP\n(W=50)",
        "SCIP MILP\n(W=500)",
    ]

    latencies_ms = [
        0.0266,   # Kinematic simulation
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

    fig, ax = plt.subplots(figsize=(8.2, 4.4), dpi=300)
    ax.set_facecolor("#FAFAFA")

    bars = ax.bar(solvers, latencies_ms, color=colors, width=0.55, edgecolor="#333333", linewidth=0.7)
    ax.set_yscale('log')
    ax.set_ylim(0.01, 10000)

    # Sub-millisecond threshold line
    ax.axhline(1.0, color="#DC2626", linestyle=":", linewidth=1.2, label="Sub-millisecond Operational Planning Threshold (1.0 ms)")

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
    save_fig_to_all(fig, "fig3_routing_latencies.png")
    # Also save as fig2_routing_latencies.png for backward compatibility
    save_fig_to_all(fig, "fig2_routing_latencies.png")

# ─────────────────────────────────────────────────────────────────────────────
# FIGURE 4: Weather Impedance Detour Impact (Schematic with Nagpur)
# ─────────────────────────────────────────────────────────────────────────────
def render_fig4_weather_detour():
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(8.4, 4.2), dpi=300, gridspec_kw={'width_ratios': [1.3, 1.0]})
    ax1.set_facecolor("#FAFAFA")
    ax2.set_facecolor("#FAFAFA")

    # Left: Route schematics
    stages = ["Mumbai", "Surat", "Ahmedabad", "Jaipur", "Delhi"]
    x_base = [1.0, 2.0, 3.0, 4.0, 5.0]
    y_base = [1.0, 2.0, 3.0, 4.0, 5.0]
    ax1.plot(x_base, y_base, 'o-', color="#059669", linewidth=2.4, markersize=7, label="Clear Western Route (1,464 km, 58.6 h)")

    # Disrupted detour: Mumbai -> Pune -> Nagpur -> Bhopal -> Agra -> Delhi
    detour_stages = ["Mumbai", "Pune", "Nagpur", "Bhopal", "Agra", "Delhi"]
    x_detour = [1.0, 1.6, 2.8, 3.6, 4.4, 5.0]
    y_detour = [1.0, 0.4, 1.0, 2.2, 3.6, 5.0]
    ax1.plot(x_detour, y_detour, 's--', color="#DC2626", linewidth=2.0, markersize=6.5, label="Central Detour Route (1,879 km, 75.2 h, +415 km)")

    # Disruption marker at Mumbai-Surat
    ax1.scatter([1.5], [1.5], marker='X', color="#DC2626", s=150, zorder=6, label="Washout Obstruction (Mumbai–Surat, m=10.0)")

    for name, x, y in zip(stages, x_base, y_base):
        ax1.text(x - 0.15, y + 0.22, name, fontsize=7.2, weight="bold", color="#059669")
    for name, x, y in zip(detour_stages[1:5], x_detour[1:5], y_detour[1:5]):
        ax1.text(x + 0.08, y - 0.26, name, fontsize=7.2, weight="bold", color="#DC2626")

    ax1.set_xlim(0.5, 5.8)
    ax1.set_ylim(-0.2, 5.8)
    ax1.set_xticks([])
    ax1.set_yticks([])
    ax1.legend(loc="upper left", fontsize=7.0, framealpha=0.92)
    ax1.set_title("(a) Mumbai–Delhi Corridor Detour (via Pune–Nagpur)", fontsize=8.8, weight="bold")

    # Right: Network-wide transit inflation bar chart
    scenarios = ["Clear (ω=0.0)", "Moderate (ω=0.25)", "Severe (ω=0.50)"]
    transit_hrs = [51.82, 64.78, 77.74]
    bar_colors = ["#059669", "#D97706", "#DC2626"]
    bars = ax2.bar(scenarios, transit_hrs, color=bar_colors, width=0.5, edgecolor="#333333", linewidth=0.7)

    for bar, val in zip(bars, transit_hrs):
        ax2.text(bar.get_x() + bar.get_width() / 2.0, val + 1.5, f"{val:.2f} h",
                 ha='center', va='bottom', fontsize=8, weight="bold", color="#1E293B")

    ax2.set_ylim(0, 95)
    ax2.set_ylabel("Mean Journey Transit Time Across 506 Pairs (Hours)", fontsize=8.0)
    ax2.tick_params(axis='both', labelsize=7.5)
    ax2.grid(axis='y', linestyle=":", alpha=0.5, color="#CCCCCC")
    ax2.set_title("(b) Network Transit Time Scaling", fontsize=8.8, weight="bold")

    plt.suptitle("Environmental Weather Impedance and Localized Corridor Detour Impact", fontsize=9.8, weight="bold", y=0.98)
    save_fig_to_all(fig, "fig4_weather_detour_impact.png")
    # Also save as fig3_weather_detour_impact.png for backward compatibility
    save_fig_to_all(fig, "fig3_weather_detour_impact.png")

# ─────────────────────────────────────────────────────────────────────────────
# FIGURE 5: Fleet Allocation Empty Wagon-Km Comparison
# ─────────────────────────────────────────────────────────────────────────────
def render_fig5_allocation():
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
    save_fig_to_all(fig, "fig5_allocation_empty_km.png")
    # Also save as fig4_allocation_empty_km.png for backward compatibility
    save_fig_to_all(fig, "fig4_allocation_empty_km.png")

# ─────────────────────────────────────────────────────────────────────────────
# FIGURE 6: Demand Forecasting Error Comparison
# ─────────────────────────────────────────────────────────────────────────────
def render_fig6_forecasting():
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
    save_fig_to_all(fig, "fig6_forecasting_error.png")
    # Also save as fig5_forecasting_error.png for backward compatibility
    save_fig_to_all(fig, "fig5_forecasting_error.png")

if __name__ == "__main__":
    print("Rendering all publication figures...")
    render_fig1_system_workflow()
    render_fig2_network_topology()
    render_fig3_routing_latencies()
    render_fig4_weather_detour()
    render_fig5_allocation()
    render_fig6_forecasting()
    print("All figures successfully rendered at 300 DPI!")
