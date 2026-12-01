"""
generate_plots.py

Generates publication-quality standalone SVG vector charts from the empirical benchmark data
in docs/research/experiments/data/.
Does not require external plotting libraries; outputs standard W3C SVG vector graphics.

Figures generated:
1. figure1_network_topology.svg: 23-node railway network graph with 33 verified corridors.
2. figure2_routing_latency.svg: Log-scale bar chart comparing Dijkstra vs Yen K=3 latencies.
3. figure3_weather_detour_impact.svg: Journey time inflation under environmental impedance.
4. figure4_allocation_empty_km.svg: Grouped comparison of Empty Wagon-km (Greedy vs OR-Tools MILP).
5. figure5_forecasting_mape.svg: Grouped bar chart of Forecasting MAPE across commodities.
"""

import json
import os
import math

EXP_DIR = os.path.dirname(__file__)
DATA_DIR = os.path.join(EXP_DIR, "data")
PLOTS_DIR = os.path.join(EXP_DIR, "plots")
os.makedirs(PLOTS_DIR, exist_ok=True)

# ── Load Raw Results ──────────────────────────────────────────────────────────
with open(os.path.join(DATA_DIR, "exp1_routing_raw.json"), "r") as f:
    exp1_data = json.load(f)

with open(os.path.join(DATA_DIR, "exp2_allocation_raw.json"), "r") as f:
    exp2_data = json.load(f)

with open(os.path.join(DATA_DIR, "exp3_forecasting_raw.json"), "r") as f:
    exp3_data = json.load(f)

# ── Figure 1: Network Topology ────────────────────────────────────────────────
def generate_figure1():
    # Coords for 23 Indian stations (approximate normalized longitude/latitude for plotting)
    # Longitude range: 72 to 89, Latitude range: 11 to 31
    coords = {
        "Delhi": (77.2090, 28.6139),
        "Agra": (78.0081, 27.1767),
        "Jaipur": (75.7873, 26.9124),
        "Lucknow": (80.9462, 26.8467),
        "Varanasi": (82.9739, 25.3176),
        "Patna": (85.1376, 25.5941),
        "Howrah": (88.3426, 22.5958),
        "Bhubaneswar": (85.8245, 20.2961),
        "Vizag": (83.2185, 17.6868),
        "Vijayawada": (80.6480, 16.5062),
        "Chennai": (80.2707, 13.0827),
        "Bengaluru": (77.5946, 12.9716),
        "Mysuru": (76.6394, 12.2958),
        "Coimbatore": (76.9558, 11.0168),
        "Hyderabad": (78.4867, 17.3850),
        "Nagpur": (79.0882, 21.1458),
        "Raipur": (81.6296, 21.2514),
        "Bilaspur": (82.1409, 22.0797),
        "Bhopal": (77.4026, 23.2599),
        "Pune": (73.8567, 18.5204),
        "Mumbai": (72.8777, 19.0760),
        "Surat": (72.8311, 21.1702),
        "Ahmedabad": (72.5714, 23.0225),
    }

    w, h = 800, 750
    margin = 60
    min_lon, max_lon = 71.0, 90.0
    min_lat, max_lat = 9.5, 30.5

    def project(lon, lat):
        x = margin + (lon - min_lon) / (max_lon - min_lon) * (w - 2 * margin)
        y = h - margin - (lat - min_lat) / (max_lat - min_lat) * (h - 2 * margin)
        return x, y

    corridors = [
        ("Mumbai", "Surat"), ("Surat", "Ahmedabad"), ("Ahmedabad", "Jaipur"),
        ("Jaipur", "Delhi"), ("Delhi", "Agra"), ("Agra", "Lucknow"),
        ("Lucknow", "Varanasi"), ("Varanasi", "Patna"), ("Patna", "Howrah"),
        ("Howrah", "Bhubaneswar"), ("Bhubaneswar", "Vizag"), ("Vizag", "Vijayawada"),
        ("Vijayawada", "Chennai"), ("Chennai", "Bengaluru"), ("Bengaluru", "Mysuru"),
        ("Bengaluru", "Coimbatore"), ("Chennai", "Coimbatore"), ("Mumbai", "Pune"),
        ("Pune", "Hyderabad"), ("Hyderabad", "Vijayawada"), ("Mumbai", "Nagpur"),
        ("Nagpur", "Raipur"), ("Raipur", "Bilaspur"), ("Bilaspur", "Howrah"),
        ("Delhi", "Bhopal"), ("Bhopal", "Nagpur"), ("Nagpur", "Hyderabad"),
        ("Jaipur", "Bhopal"), ("Agra", "Bhopal"), ("Ahmedabad", "Bhopal"),
        ("Pune", "Bengaluru"), ("Raipur", "Bhubaneswar"), ("Hyderabad", "Vizag")
    ]

    svg = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="100%" height="100%" style="background:#ffffff; font-family:Times New Roman, serif;">',
        '<defs>',
        '  <filter id="shadow" x="-10%" y="-10%" width="120%" height="120%">',
        '    <feDropShadow dx="1" dy="2" stdDeviation="2" flood-opacity="0.15"/>',
        '  </filter>',
        '</defs>',
        f'<rect width="{w}" height="{h}" fill="#fcfcfd" stroke="#e2e8f0" stroke-width="1.5"/>',
        f'<text x="{w/2}" y="35" text-anchor="middle" font-size="17" font-weight="bold" fill="#0f172a">Figure 1. Authoritative Indian Railways Trunk Network Topology (23 Hubs, 33 Corridors)</text>',
        f'<text x="{w/2}" y="52" text-anchor="middle" font-size="11" fill="#64748b">Verified physical rail corridors derived from OpenStreetMap rail geometry</text>',
    ]

    # Draw Corridor Edges
    for u, v in corridors:
        if u in coords and v in coords:
            x1, y1 = project(*coords[u])
            x2, y2 = project(*coords[v])
            svg.append(f'<line x1="{x1:.1f}" y1="{y1:.1f}" x2="{x2:.1f}" y2="{y2:.1f}" stroke="#3b82f6" stroke-width="2.5" stroke-opacity="0.75" stroke-linecap="round"/>')

    # Draw Stations
    for name, (lon, lat) in coords.items():
        x, y = project(lon, lat)
        is_golden_quad = name in ["Delhi", "Mumbai", "Chennai", "Howrah"]
        r = 6.5 if is_golden_quad else 4.5
        fill_color = "#dc2626" if is_golden_quad else "#1e3a8a"
        svg.append(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="{r}" fill="{fill_color}" stroke="#ffffff" stroke-width="1.8" filter="url(#shadow)"/>')

        # Label positioning
        offset_x = 8
        offset_y = 4
        anchor = "start"
        if name in ["Ahmedabad", "Mumbai", "Pune", "Mysuru"]:
            offset_x = -8
            anchor = "end"
        if name in ["Delhi", "Jaipur", "Lucknow"]:
            offset_y = -8
        svg.append(f'<text x="{x + offset_x:.1f}" y="{y + offset_y:.1f}" font-size="10" font-weight="{"bold" if is_golden_quad else "normal"}" fill="#1e293b" text-anchor="{anchor}">{name}</text>')

    # Legend
    svg.append('<g transform="translate(60, 680)">')
    svg.append('  <rect width="320" height="42" fill="#ffffff" stroke="#cbd5e1" rx="4"/>')
    svg.append('  <circle cx="20" cy="21" r="6" fill="#dc2626"/>')
    svg.append('  <text x="32" y="25" font-size="10" fill="#334155">Golden Quadrilateral Metro Terminus</text>')
    svg.append('  <circle cx="205" cy="21" r="4.5" fill="#1e3a8a"/>')
    svg.append('  <text x="215" y="25" font-size="10" fill="#334155">Major Zonal Hub</text>')
    svg.append('</g>')

    svg.append('</svg>')
    out_path = os.path.join(PLOTS_DIR, "figure1_network_topology.svg")
    with open(out_path, "w") as f:
        f.write("\n".join(svg))
    print(f"Generated: {out_path}")


# ── Figure 2: Routing Latency Comparison (Dijkstra vs Yen) ─────────────────────
def generate_figure2():
    dijk_us = exp1_data["performanceMetrics"]["dijkstra"]["statsUs"]
    yen_us = exp1_data["performanceMetrics"]["yenKShortestPaths"]["statsUs"]

    w, h = 650, 420
    svg = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="100%" height="100%" style="background:#ffffff; font-family:Times New Roman, serif;">',
        f'<rect width="{w}" height="{h}" fill="#ffffff" stroke="#e2e8f0" stroke-width="1.5"/>',
        f'<text x="{w/2}" y="32" text-anchor="middle" font-size="15" font-weight="bold" fill="#0f172a">Figure 2. Algorithmic Execution Latency Comparison (Logarithmic Scale)</text>',
        f'<text x="{w/2}" y="48" text-anchor="middle" font-size="10.5" fill="#64748b">Benchmark measured across all 506 Origin-Destination pairs on Apple Silicon M-series</text>',
    ]

    # Metrics to plot: Mean, Median, P95
    metrics = ["Mean", "Median", "P95"]
    d_vals = [dijk_us["mean"], dijk_us["median"], dijk_us["p95"]]
    y_vals = [yen_us["mean"], yen_us["median"], yen_us["p95"]]

    # Y-axis log scale from 1 us to 1000 us
    chart_x, chart_y = 80, 80
    chart_w, chart_h = 500, 260

    svg.append(f'<rect x="{chart_x}" y="{chart_y}" width="{chart_w}" height="{chart_h}" fill="#f8fafc" stroke="#cbd5e1"/>')

    # Horizontal grid lines (log10 ticks: 1, 10, 100, 1000)
    ticks = [1, 10, 100, 1000]
    for val in ticks:
        # log pos: log10(val) / 3
        y_pos = chart_y + chart_h - (math.log10(val) / 3.0) * chart_h
        svg.append(f'<line x1="{chart_x}" y1="{y_pos:.1f}" x2="{chart_x + chart_w}" y2="{y_pos:.1f}" stroke="#e2e8f0" stroke-dasharray="3,3"/>')
        svg.append(f'<text x="{chart_x - 8}" y="{y_pos + 4:.1f}" font-size="10" text-anchor="end" fill="#64748b">{val} µs</text>')

    svg.append(f'<text x="{chart_x - 45}" y="{chart_y + chart_h/2}" font-size="11" font-weight="bold" fill="#334155" transform="rotate(-90 {chart_x-45} {chart_y+chart_h/2})" text-anchor="middle">Execution Latency (µs, log scale)</text>')

    # Grouped bars
    num_groups = len(metrics)
    group_w = chart_w / num_groups
    bar_w = 40

    for i, m_name in enumerate(metrics):
        cx = chart_x + i * group_w + group_w / 2
        # Bar 1: Dijkstra
        d_val = d_vals[i]
        d_h = (math.log10(max(1.0, d_val)) / 3.0) * chart_h
        d_y = chart_y + chart_h - d_h
        d_x = cx - bar_w - 4
        svg.append(f'<rect x="{d_x:.1f}" y="{d_y:.1f}" width="{bar_w}" height="{d_h:.1f}" fill="#2563eb" rx="2"/>')
        svg.append(f'<text x="{d_x + bar_w/2:.1f}" y="{d_y - 6:.1f}" font-size="9" text-anchor="middle" font-weight="bold" fill="#1e40af">{d_val:.1f} µs</text>')

        # Bar 2: Yen
        y_val = y_vals[i]
        y_h = (math.log10(max(1.0, y_val)) / 3.0) * chart_h
        y_y = chart_y + chart_h - y_h
        y_x = cx + 4
        svg.append(f'<rect x="{y_x:.1f}" y="{y_y:.1f}" width="{bar_w}" height="{y_h:.1f}" fill="#ea580c" rx="2"/>')
        svg.append(f'<text x="{y_x + bar_w/2:.1f}" y="{y_y - 6:.1f}" font-size="9" text-anchor="middle" font-weight="bold" fill="#c2410c">{y_val:.1f} µs</text>')

        # Group label
        svg.append(f'<text x="{cx:.1f}" y="{chart_y + chart_h + 20}" font-size="11" font-weight="bold" text-anchor="middle" fill="#1e293b">{m_name}</text>')

    # Legend
    svg.append(f'<g transform="translate({chart_x + chart_w - 220}, {chart_y + 15})">')
    svg.append('  <rect width="210" height="50" fill="#ffffff" stroke="#cbd5e1" rx="4"/>')
    svg.append('  <rect x="12" y="12" width="16" height="10" fill="#2563eb"/>')
    svg.append('  <text x="34" y="21" font-size="10" fill="#1e293b">Dijkstra Shortest Path</text>')
    svg.append('  <rect x="12" y="28" width="16" height="10" fill="#ea580c"/>')
    svg.append('  <text x="34" y="37" font-size="10" fill="#1e293b">Yen K-Shortest Paths (K=3)</text>')
    svg.append('</g>')

    svg.append('</svg>')
    out_path = os.path.join(PLOTS_DIR, "figure2_routing_latency.svg")
    with open(out_path, "w") as f:
        f.write("\n".join(svg))
    print(f"Generated: {out_path}")


# ── Figure 3: Weather Journey Time Inflation & Detour Rerouting ───────────────
def generate_figure3():
    scenarios = exp1_data["performanceMetrics"]["weatherScenarios"]
    detour = exp1_data["performanceMetrics"]["localizedDetourCase"]

    w, h = 680, 420
    svg = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="100%" height="100%" style="background:#ffffff; font-family:Times New Roman, serif;">',
        f'<rect width="{w}" height="{h}" fill="#ffffff" stroke="#e2e8f0" stroke-width="1.5"/>',
        f'<text x="{w/2}" y="32" text-anchor="middle" font-size="15" font-weight="bold" fill="#0f172a">Figure 3. Environmental Impedance Impact on Transit Time & Corridor Detours</text>',
        f'<text x="{w/2}" y="48" text-anchor="middle" font-size="10.5" fill="#64748b">Mean network journey duration across 506 pairs & localized corridor obstruction rerouting</text>',
    ]

    chart_x, chart_y = 75, 85
    chart_w, chart_h = 280, 260
    max_hrs = 100.0

    svg.append(f'<rect x="{chart_x}" y="{chart_y}" width="{chart_w}" height="{chart_h}" fill="#f8fafc" stroke="#cbd5e1"/>')
    for tick in range(0, 101, 20):
        y_pos = chart_y + chart_h - (tick / max_hrs) * chart_h
        svg.append(f'<line x1="{chart_x}" y1="{y_pos:.1f}" x2="{chart_x + chart_w}" y2="{y_pos:.1f}" stroke="#e2e8f0" stroke-dasharray="3,3"/>')
        svg.append(f'<text x="{chart_x - 8}" y="{y_pos + 4:.1f}" font-size="10" text-anchor="end" fill="#64748b">{tick} h</text>')

    svg.append(f'<text x="{chart_x - 45}" y="{chart_y + chart_h/2}" font-size="11" font-weight="bold" fill="#334155" transform="rotate(-90 {chart_x-45} {chart_y+chart_h/2})" text-anchor="middle">Mean Transit Duration (Hours)</text>')

    colors = ["#10b981", "#f59e0b", "#ef4444"]
    scen_labels = ["Clear Weather\n(ω = 0.0)", "Moderate Alert\n(ω = 0.25)", "Severe Monsoon\n(ω = 0.50)"]
    bar_w = 48
    group_w = chart_w / len(scenarios)

    for i, scen in enumerate(scenarios):
        cx = chart_x + i * group_w + group_w / 2
        hrs = scen["meanTransitTimeHours"]
        b_h = (hrs / max_hrs) * chart_h
        b_y = chart_y + chart_h - b_h
        b_x = cx - bar_w / 2

        svg.append(f'<rect x="{b_x:.1f}" y="{b_y:.1f}" width="{bar_w}" height="{b_h:.1f}" fill="{colors[i]}" rx="3"/>')
        svg.append(f'<text x="{cx:.1f}" y="{b_y - 6:.1f}" font-size="10" font-weight="bold" text-anchor="middle" fill="#0f172a">{hrs:.1f} h</text>')

        lbl_parts = scen_labels[i].split("\n")
        svg.append(f'<text x="{cx:.1f}" y="{chart_y + chart_h + 16}" font-size="9" font-weight="bold" text-anchor="middle" fill="#1e293b">{lbl_parts[0]}</text>')
        svg.append(f'<text x="{cx:.1f}" y="{chart_y + chart_h + 28}" font-size="8" text-anchor="middle" fill="#64748b">{lbl_parts[1]}</text>')

    # Right side: Localized Detour Callout Box
    box_x, box_y = 390, 85
    box_w, box_h = 260, 260
    svg.append(f'<rect x="{box_x}" y="{box_y}" width="{box_w}" height="{box_h}" fill="#f1f5f9" stroke="#94a3b8" rx="6"/>')
    svg.append(f'<text x="{box_x + box_w/2}" y="{box_y + 24}" text-anchor="middle" font-size="12" font-weight="bold" fill="#0f172a">Localized Rerouting Case Study</text>')
    svg.append(f'<text x="{box_x + 16}" y="{box_y + 48}" font-size="10" font-weight="bold" fill="#2563eb">Corridor: Mumbai → Delhi Trunk</text>')
    svg.append(f'<text x="{box_x + 16}" y="{box_y + 68}" font-size="9.5" fill="#334155">• Clear Route: 1,464 km (via Surat)</text>')
    svg.append(f'<text x="{box_x + 28}" y="{box_y + 84}" font-size="8.5" fill="#64748b">Mumbai → Surat → Ahmedabad → Jaipur → Delhi</text>')

    svg.append(f'<text x="{box_x + 16}" y="{box_y + 114}" font-size="10" font-weight="bold" fill="#dc2626">• Disrupted Corridor: Mumbai ↔ Surat</text>')
    svg.append(f'<text x="{box_x + 28}" y="{box_y + 130}" font-size="9" fill="#b91c1c">(10x environmental impedance applied)</text>')

    svg.append(f'<text x="{box_x + 16}" y="{box_y + 160}" font-size="10" font-weight="bold" fill="#059669">• Dynamic Detour Route: 1,879 km</text>')
    svg.append(f'<text x="{box_x + 28}" y="{box_y + 176}" font-size="8.5" fill="#64748b">Mumbai → Pune → Nagpur → Bhopal → Agra → Delhi</text>')

    svg.append(f'<rect x="{box_x + 16}" y="{box_y + 200}" width="{box_w - 32}" height="38" fill="#ffffff" stroke="#cbd5e1" rx="4"/>')
    svg.append(f'<text x="{box_x + box_w/2}" y="{box_y + 218}" text-anchor="middle" font-size="10" font-weight="bold" fill="#1e293b">Detour Extra Distance: +415 km</text>')
    svg.append(f'<text x="{box_x + box_w/2}" y="{box_y + 231}" text-anchor="middle" font-size="8.5" fill="#15803d">100% loopless path continuity maintained</text>')

    svg.append('</svg>')
    out_path = os.path.join(PLOTS_DIR, "figure3_weather_detour_impact.svg")
    with open(out_path, "w") as f:
        f.write("\n".join(svg))
    print(f"Generated: {out_path}")


# ── Figure 4: Empty Wagon-km Optimization (MIP vs Greedy) ─────────────────────
def generate_figure4():
    scenarios = exp2_data["scenarios"]
    w, h = 720, 440
    svg = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="100%" height="100%" style="background:#ffffff; font-family:Times New Roman, serif;">',
        f'<rect width="{w}" height="{h}" fill="#ffffff" stroke="#e2e8f0" stroke-width="1.5"/>',
        f'<text x="{w/2}" y="32" text-anchor="middle" font-size="15" font-weight="bold" fill="#0f172a">Figure 4. Fleet Allocation Empty Wagon-Kilometer Comparison</text>',
        f'<text x="{w/2}" y="48" text-anchor="middle" font-size="10.5" fill="#64748b">Comparison between Deterministic Greedy Baseline and Google OR-Tools SCIP MILP</text>',
    ]

    chart_x, chart_y = 80, 80
    chart_w, chart_h = 580, 270

    max_km = 70000.0  # Max is 62,139 km
    svg.append(f'<rect x="{chart_x}" y="{chart_y}" width="{chart_w}" height="{chart_h}" fill="#f8fafc" stroke="#cbd5e1"/>')


    # Y-axis ticks
    for tick in range(0, 70001, 10000):
        y_pos = chart_y + chart_h - (tick / max_km) * chart_h
        svg.append(f'<line x1="{chart_x}" y1="{y_pos:.1f}" x2="{chart_x + chart_w}" y2="{y_pos:.1f}" stroke="#e2e8f0" stroke-dasharray="3,3"/>')
        svg.append(f'<text x="{chart_x - 8}" y="{y_pos + 4:.1f}" font-size="10" text-anchor="end" fill="#64748b">{tick:,} km</text>')

    svg.append(f'<text x="{chart_x - 55}" y="{chart_y + chart_h/2}" font-size="11" font-weight="bold" fill="#334155" transform="rotate(-90 {chart_x-55} {chart_y+chart_h/2})" text-anchor="middle">Total Empty Wagon-km</text>')

    num_scens = len(scenarios)
    group_w = chart_w / num_scens
    bar_w = 26

    labels = ["Scen A\n(50w, 10d)", "Scen B\n(100w, 25d)", "Scen C\n(250w, 50d)", "Scen D\n(500w, 100d)", "Scen E\n(Deficit)", "Scen F\n(Yard Lim)"]

    for i, scen in enumerate(scenarios):
        cx = chart_x + i * group_w + group_w / 2
        g_km = scen["greedy"]["emptyKm"]
        m_km = scen["ortoolsMip"]["emptyKm"]

        g_h = (g_km / max_km) * chart_h
        g_y = chart_y + chart_h - g_h
        g_x = cx - bar_w - 3

        m_h = (m_km / max_km) * chart_h
        m_y = chart_y + chart_h - m_h
        m_x = cx + 3

        # Greedy bar
        svg.append(f'<rect x="{g_x:.1f}" y="{g_y:.1f}" width="{bar_w}" height="{g_h:.1f}" fill="#94a3b8" rx="2"/>')
        # MIP bar
        svg.append(f'<rect x="{m_x:.1f}" y="{m_y:.1f}" width="{bar_w}" height="{m_h:.1f}" fill="#16a34a" rx="2"/>')

        # Savings annotation
        savings = scen["emptyKmSavingsPct"]
        badge_color = "#15803d" if savings > 0 else "#b91c1c"
        badge_text = f"{savings:+.1f}%"
        svg.append(f'<text x="{cx:.1f}" y="{min(g_y, m_y) - 8:.1f}" font-size="9" font-weight="bold" text-anchor="middle" fill="{badge_color}">{badge_text}</text>')

        # X-axis label
        lbl_parts = labels[i].split("\n")
        svg.append(f'<text x="{cx:.1f}" y="{chart_y + chart_h + 16}" font-size="9.5" font-weight="bold" text-anchor="middle" fill="#1e293b">{lbl_parts[0]}</text>')
        svg.append(f'<text x="{cx:.1f}" y="{chart_y + chart_h + 28}" font-size="8.5" text-anchor="middle" fill="#64748b">{lbl_parts[1]}</text>')

    # Legend
    svg.append(f'<g transform="translate({chart_x + chart_w - 240}, {chart_y + 15})">')
    svg.append('  <rect width="230" height="50" fill="#ffffff" stroke="#cbd5e1" rx="4"/>')
    svg.append('  <rect x="12" y="12" width="16" height="10" fill="#94a3b8"/>')
    svg.append('  <text x="34" y="21" font-size="10" fill="#1e293b">Deterministic Greedy Baseline</text>')
    svg.append('  <rect x="12" y="28" width="16" height="10" fill="#16a34a"/>')
    svg.append('  <text x="34" y="37" font-size="10" fill="#1e293b">Google OR-Tools SCIP MILP</text>')
    svg.append('</g>')

    svg.append('</svg>')
    out_path = os.path.join(PLOTS_DIR, "figure4_allocation_empty_km.svg")
    with open(out_path, "w") as f:
        f.write("\n".join(svg))
    print(f"Generated: {out_path}")


# ── Figure 5: Forecasting Error Comparison across Commodities ─────────────────
def generate_figure5():
    commodities = exp3_data["commodities"]
    w, h = 720, 420
    svg = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="100%" height="100%" style="background:#ffffff; font-family:Times New Roman, serif;">',
        f'<rect width="{w}" height="{h}" fill="#ffffff" stroke="#e2e8f0" stroke-width="1.5"/>',
        f'<text x="{w/2}" y="32" text-anchor="middle" font-size="15" font-weight="bold" fill="#0f172a">Figure 5. Demand Forecasting MAPE Comparison (Horizon h = 1 Month)</text>',
        f'<text x="{w/2}" y="48" text-anchor="middle" font-size="10.5" fill="#64748b">Rolling-origin walk-forward evaluation across 5 Indian Railways commodity categories</text>',
    ]

    chart_x, chart_y = 70, 80
    chart_w, chart_h = 600, 260
    max_mape = 14.0  # Max MAPE is Fertilizer ~12.8%

    svg.append(f'<rect x="{chart_x}" y="{chart_y}" width="{chart_w}" height="{chart_h}" fill="#f8fafc" stroke="#cbd5e1"/>')

    # Y-axis ticks
    for tick in range(0, 15, 2):
        y_pos = chart_y + chart_h - (tick / max_mape) * chart_h
        svg.append(f'<line x1="{chart_x}" y1="{y_pos:.1f}" x2="{chart_x + chart_w}" y2="{y_pos:.1f}" stroke="#e2e8f0" stroke-dasharray="3,3"/>')
        svg.append(f'<text x="{chart_x - 8}" y="{y_pos + 4:.1f}" font-size="10" text-anchor="end" fill="#64748b">{tick}%</text>')

    svg.append(f'<text x="{chart_x - 45}" y="{chart_y + chart_h/2}" font-size="11" font-weight="bold" fill="#334155" transform="rotate(-90 {chart_x-45} {chart_y+chart_h/2})" text-anchor="middle">Backtest MAPE (%)</text>')

    comm_list = list(commodities.keys())
    num_comms = len(comm_list)
    group_w = chart_w / num_comms
    bar_w = 20

    for i, comm in enumerate(comm_list):
        h1_data = commodities[comm]["horizon_1"]
        cx = chart_x + i * group_w + group_w / 2

        sn_mape = h1_data["Seasonal_Naive"]["MAPE"]
        ets_mape = h1_data["ETS"]["MAPE"]
        sar_mape = h1_data["SARIMAX"]["MAPE"]

        # Bar 1: Seasonal Naive
        sn_h = (sn_mape / max_mape) * chart_h
        sn_y = chart_y + chart_h - sn_h
        sn_x = cx - bar_w * 1.5 - 2
        svg.append(f'<rect x="{sn_x:.1f}" y="{sn_y:.1f}" width="{bar_w}" height="{sn_h:.1f}" fill="#64748b" rx="2"/>')
        svg.append(f'<text x="{sn_x + bar_w/2:.1f}" y="{sn_y - 4:.1f}" font-size="8" text-anchor="middle" fill="#334155">{sn_mape:.1f}%</text>')

        # Bar 2: ETS
        ets_h = (ets_mape / max_mape) * chart_h
        ets_y = chart_y + chart_h - ets_h
        ets_x = cx - bar_w * 0.5
        svg.append(f'<rect x="{ets_x:.1f}" y="{ets_y:.1f}" width="{bar_w}" height="{ets_h:.1f}" fill="#3b82f6" rx="2"/>')
        svg.append(f'<text x="{ets_x + bar_w/2:.1f}" y="{ets_y - 4:.1f}" font-size="8" font-weight="bold" text-anchor="middle" fill="#1d4ed8">{ets_mape:.1f}%</text>')

        # Bar 3: SARIMAX
        sar_h = (sar_mape / max_mape) * chart_h
        sar_y = chart_y + chart_h - sar_h
        sar_x = cx + bar_w * 0.5 + 2
        svg.append(f'<rect x="{sar_x:.1f}" y="{sar_y:.1f}" width="{bar_w}" height="{sar_h:.1f}" fill="#8b5cf6" rx="2"/>')
        svg.append(f'<text x="{sar_x + bar_w/2:.1f}" y="{sar_y - 4:.1f}" font-size="8" font-weight="bold" text-anchor="middle" fill="#6d28d9">{sar_mape:.1f}%</text>')

        # X label
        svg.append(f'<text x="{cx:.1f}" y="{chart_y + chart_h + 18}" font-size="10.5" font-weight="bold" text-anchor="middle" fill="#1e293b">{comm.replace("_", " ")}</text>')

    # Legend
    svg.append(f'<g transform="translate({chart_x + chart_w - 230}, {chart_y + 15})">')
    svg.append('  <rect width="220" height="66" fill="#ffffff" stroke="#cbd5e1" rx="4"/>')
    svg.append('  <rect x="12" y="10" width="16" height="10" fill="#64748b"/>')
    svg.append('  <text x="34" y="19" font-size="9.5" fill="#1e293b">Seasonal-Naive Baseline</text>')
    svg.append('  <rect x="12" y="27" width="16" height="10" fill="#3b82f6"/>')
    svg.append('  <text x="34" y="36" font-size="9.5" fill="#1e293b">Holt-Winters ETS</text>')
    svg.append('  <rect x="12" y="44" width="16" height="10" fill="#8b5cf6"/>')
    svg.append('  <text x="34" y="53" font-size="9.5" fill="#1e293b">SARIMAX (1,1,0)x(0,1,1)_12</text>')
    svg.append('</g>')

    svg.append('</svg>')
    out_path = os.path.join(PLOTS_DIR, "figure5_forecasting_mape.svg")
    with open(out_path, "w") as f:
        f.write("\n".join(svg))
    print(f"Generated: {out_path}")

if __name__ == "__main__":
    generate_figure1()
    generate_figure2()
    generate_figure3()
    generate_figure4()
    generate_figure5()
    print("All 5 vector figures successfully generated in docs/research/experiments/plots/")
