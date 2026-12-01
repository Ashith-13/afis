#!/usr/bin/env python3
"""
build_icitiit2027_manuscript.py

Generates the complete, rigorous IEEE Two-Column Conference Manuscript for ICITIIT 2027:
  - Title: Stress-Testing Railway Freight Wagon Allocation Under Demand and Yard-Capacity Uncertainty
  - Authors: S. Steffi Nivedita, Pratibha Mishra, A. Keerthi, A. Rashmi, G. Likitha, Harika K.
  - Geometry: US Letter, Top 0.75 in, Bottom 1.0 in, Left 0.625 in, Right 0.625 in
  - Section 1: Single column (Title, Authors, Affiliation, Administrative Notice)
  - Section 2: Two columns (3.5 in width, 0.25 in spacing)
  - Strict pagination: Aiming for 5.5 to 6.0 pages (<= 6 pages total review limit)
  - Tables I–IV formatted with IEEE borders (horizontal rules, no vertical lines)
  - Figures 1–4 embedded with 300-DPI high resolution, single-column width (3.4 in)
  - 19 IEEE references formatted with hanging indents
"""

import os
import sys
import docx
from docx.shared import Inches, Pt, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import WD_TABLE_ALIGNMENT, WD_ALIGN_VERTICAL
from docx.enum.section import WD_SECTION_START
from docx.oxml import parse_xml, OxmlElement
from docx.oxml.ns import nsdecls, qn

BASE_DIR = "/Users/ashithshankaravula/Downloads/afis"
DOCS_DIR = os.path.join(BASE_DIR, "docs", "research", "icitiit2027")
DATA_DIR = os.path.join(DOCS_DIR, "data")
FIGURES_DIR = os.path.join(DOCS_DIR, "figures")

OUT_DOCX = os.path.join(DOCS_DIR, "ICITIIT2027_Stress_Testing_Paper.docx")

def create_ieee_manuscript():
    print(f"Creating expanded IEEE 2-column document targeting 5.5–6.0 pages...")
    doc = docx.Document()

    # Configure Section 1 (Title, Authors) - Single Column
    s1 = doc.sections[0]
    s1.page_width = Inches(8.5)
    s1.page_height = Inches(11.0)
    s1.top_margin = Inches(0.75)
    s1.bottom_margin = Inches(1.0)
    s1.left_margin = Inches(0.625)
    s1.right_margin = Inches(0.625)
    s1.header_distance = Inches(0.5)
    s1.footer_distance = Inches(0.5)

    # ─────────────────────────────────────────────────────────────────────────
    # TYPOGRAPHY & PARAGRAPH HELPERS
    # ─────────────────────────────────────────────────────────────────────────
    def add_p(text="", align=WD_ALIGN_PARAGRAPH.JUSTIFY, space_before=0, space_after=2, line_spacing=1.0, keep_with_next=False):
        clean_text = text.replace("\r", " ").replace("\n", " ").strip() if text else ""
        p = doc.add_paragraph()
        p.alignment = align
        p.paragraph_format.space_before = Pt(space_before)
        p.paragraph_format.space_after = Pt(space_after)
        p.paragraph_format.line_spacing = line_spacing
        p.paragraph_format.left_indent = Inches(0)
        p.paragraph_format.right_indent = Inches(0)
        p.paragraph_format.first_line_indent = Inches(0)
        p.paragraph_format.keep_with_next = keep_with_next
        if clean_text:
            r = p.add_run(clean_text)
            r.font.name = "Times New Roman"
            r.font.size = Pt(9.5)
            r.font.color.rgb = RGBColor(0, 0, 0)
        return p

    def add_body(text, space_after=2.5, indent=0.14):
        clean_text = text.replace("\r", " ").replace("\n", " ").strip()
        p = doc.add_paragraph()
        p.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
        p.paragraph_format.space_before = Pt(0)
        p.paragraph_format.space_after = Pt(space_after)
        p.paragraph_format.line_spacing = 1.03
        p.paragraph_format.left_indent = Inches(0)
        p.paragraph_format.right_indent = Inches(0)
        p.paragraph_format.first_line_indent = Inches(indent)
        r = p.add_run(clean_text)
        r.font.name = "Times New Roman"
        r.font.size = Pt(9.5)
        r.font.color.rgb = RGBColor(0, 0, 0)
        return p

    def add_heading1(title):
        p = doc.add_paragraph()
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p.paragraph_format.space_before = Pt(9)
        p.paragraph_format.space_after = Pt(3)
        p.paragraph_format.line_spacing = 1.0
        p.paragraph_format.keep_with_next = True
        r = p.add_run(title.upper())
        r.font.name = "Times New Roman"
        r.font.size = Pt(9.5)
        r.font.bold = True
        r.font.color.rgb = RGBColor(0, 0, 0)
        return p

    def add_heading2(title):
        p = doc.add_paragraph()
        p.alignment = WD_ALIGN_PARAGRAPH.LEFT
        p.paragraph_format.space_before = Pt(6)
        p.paragraph_format.space_after = Pt(2)
        p.paragraph_format.line_spacing = 1.0
        p.paragraph_format.keep_with_next = True
        r = p.add_run(title)
        r.font.name = "Times New Roman"
        r.font.size = Pt(9.5)
        r.font.italic = True
        r.font.color.rgb = RGBColor(0, 0, 0)
        return p

    def add_eq(eq_text, eq_num=None):
        p = doc.add_paragraph()
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p.paragraph_format.space_before = Pt(3)
        p.paragraph_format.space_after = Pt(3)
        p.paragraph_format.line_spacing = 1.0
        r_eq = p.add_run(eq_text)
        r_eq.font.name = "Times New Roman"
        r_eq.font.size = Pt(9.0)
        r_eq.font.italic = True
        if eq_num:
            r_sp = p.add_run("   " if len(eq_text) > 35 else "\t\t")
            r_num = p.add_run(f"({eq_num})")
            r_num.font.name = "Times New Roman"
            r_num.font.size = Pt(9.0)
            r_num.font.italic = False
        return p

    def add_fig(img_name, caption):
        img_path = os.path.join(FIGURES_DIR, img_name)
        if not os.path.exists(img_path):
            print(f"Warning: Figure {img_path} not found!")
            return None
        
        p_img = doc.add_paragraph()
        p_img.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p_img.paragraph_format.space_before = Pt(5)
        p_img.paragraph_format.space_after = Pt(2)
        p_img.paragraph_format.line_spacing = 1.0
        p_img.paragraph_format.keep_with_next = True
        run_img = p_img.add_run()
        run_img.add_picture(img_path, width=Inches(3.42))

        p_cap = doc.add_paragraph()
        p_cap.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
        p_cap.paragraph_format.space_before = Pt(1)
        p_cap.paragraph_format.space_after = Pt(6)
        p_cap.paragraph_format.line_spacing = 1.0
        
        r_lbl = p_cap.add_run(caption.split(":")[0] + ":")
        r_lbl.font.name = "Times New Roman"
        r_lbl.font.size = Pt(8.0)
        r_lbl.font.bold = True
        
        rest = caption[len(caption.split(":")[0]) + 1:]
        r_txt = p_cap.add_run(rest)
        r_txt.font.name = "Times New Roman"
        r_txt.font.size = Pt(8.0)
        return p_img

    def set_cell_margins(cell, top=25, bottom=25, left=35, right=35):
        tcPr = cell._tc.get_or_add_tcPr()
        tcMar = OxmlElement('w:tcMar')
        for m, val in [('w:top', top), ('w:bottom', bottom), ('w:left', left), ('w:right', right)]:
            node = OxmlElement(m)
            node.set(qn('w:w'), str(val))
            node.set(qn('w:type'), 'dxa')
            tcMar.append(node)
        tcPr.append(tcMar)

    def apply_table_borders(table):
        tblPr = table._tbl.tblPr
        tblBorders = parse_xml(r'''
            <w:tblBorders xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
                <w:top w:val="single" w:sz="8" w:space="0" w:color="000000"/>
                <w:bottom w:val="single" w:sz="8" w:space="0" w:color="000000"/>
                <w:insideH w:val="none"/>
                <w:insideV w:val="none"/>
                <w:left w:val="none"/>
                <w:right w:val="none"/>
            </w:tblBorders>
        ''')
        tblPr.append(tblBorders)

    # ─────────────────────────────────────────────────────────────────────────
    # SECTION 1: TITLE & AUTHORS (SINGLE COLUMN)
    # ─────────────────────────────────────────────────────────────────────────
    p_title = doc.add_paragraph()
    p_title.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_title.paragraph_format.space_before = Pt(0)
    p_title.paragraph_format.space_after = Pt(8)
    p_title.paragraph_format.line_spacing = 1.1
    r_title = p_title.add_run("Stress-Testing Railway Freight Wagon Allocation Under Demand and Yard-Capacity Uncertainty")
    r_title.font.name = "Times New Roman"
    r_title.font.size = Pt(20.0)
    r_title.font.bold = True

    p_auth = doc.add_paragraph()
    p_auth.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_auth.paragraph_format.space_before = Pt(2)
    p_auth.paragraph_format.space_after = Pt(2)
    p_auth.paragraph_format.line_spacing = 1.0
    r_auth = p_auth.add_run("S. Steffi Nivedita,  Pratibha Mishra,  A. Keerthi,  A. Rashmi,  G. Likitha,  Harika K.")
    r_auth.font.name = "Times New Roman"
    r_auth.font.size = Pt(10.0)
    r_auth.font.bold = True

    p_affil = doc.add_paragraph()
    p_affil.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_affil.paragraph_format.space_before = Pt(1)
    p_affil.paragraph_format.space_after = Pt(2)
    p_affil.paragraph_format.line_spacing = 1.0
    r_affil = p_affil.add_run("Department of Computer Science and Engineering, Ballari Institute of Technology and Management (BITM), Ballari, Karnataka, India\nEmails: {steffi@bitm.edu.in, mishrapratibha026@gmail.com, keerthimurthy03@gmail.com,\nrashmiashokg02@gmail.com, glikitha17@gmail.com, harikak2003@gmail.com}")
    r_affil.font.name = "Times New Roman"
    r_affil.font.size = Pt(8.5)
    r_affil.font.italic = True

    p_note = doc.add_paragraph()
    p_note.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_note.paragraph_format.space_before = Pt(2)
    p_note.paragraph_format.space_after = Pt(8)
    p_note.paragraph_format.line_spacing = 1.0
    r_note = p_note.add_run("(Administrative Notice: Author contact details referenced from IEEE institutional baseline; co-author written consent and formal submission authorization subject to human confirmation prior to camera-ready deposit)")
    r_note.font.name = "Times New Roman"
    r_note.font.size = Pt(7.5)
    r_note.font.italic = True
    r_note.font.color.rgb = RGBColor(90, 90, 90)

    # ─────────────────────────────────────────────────────────────────────────
    # SECTION 2: TWO COLUMNS FOR MAIN BODY
    # ─────────────────────────────────────────────────────────────────────────
    s2 = doc.add_section(WD_SECTION_START.CONTINUOUS)
    s2.page_width = Inches(8.5)
    s2.page_height = Inches(11.0)
    s2.top_margin = Inches(0.75)
    s2.bottom_margin = Inches(1.0)
    s2.left_margin = Inches(0.625)
    s2.right_margin = Inches(0.625)
    s2.header_distance = Inches(0.5)
    s2.footer_distance = Inches(0.5)

    sectPr2 = s2._sectPr
    cols = sectPr2.xpath('./w:cols')
    if not cols:
        cols_elem = OxmlElement('w:cols')
        sectPr2.append(cols_elem)
    else:
        cols_elem = cols[0]
    cols_elem.set(qn('w:num'), '2')
    cols_elem.set(qn('w:space'), '360')  # 0.25 inch spacing

    # Abstract & Index Terms
    p_abs = doc.add_paragraph()
    p_abs.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
    p_abs.paragraph_format.space_before = Pt(0)
    p_abs.paragraph_format.space_after = Pt(3)
    p_abs.paragraph_format.line_spacing = 1.0
    r_abs_lead = p_abs.add_run("Abstract—")
    r_abs_lead.font.name = "Times New Roman"
    r_abs_lead.font.size = Pt(9.0)
    r_abs_lead.font.bold = True
    r_abs_lead.font.italic = True
    
    abs_text = (
        "Railway freight transport networks operate under severe operational volatility, characterized by macroeconomic "
        "demand surges, terminal loading spikes, and unexpected yard siding track outages caused by maintenance, "
        "derailments, or localized congestion. While Mixed-Integer Linear Programming (MILP) formulations achieve "
        "optimal empty rolling stock repositioning under static nominal conditions, their resilience, structural "
        "failure boundaries, and priority-tier trade-offs under severe operational uncertainty remain unquantified. "
        "In this paper, we develop a systematic stress-testing benchmark framework to evaluate rolling stock allocation "
        "robustness across a representative 23-node broad-gauge Indian Railways freight corridor network. Using paired "
        "10-seed replications across Medium (100 wagons, 25 demands), Large (250 wagons, 50 demands), and Stress (500 wagons, "
        "100 demands) fleet scales, we benchmark an exact Branch-and-Cut SCIP MILP against an operational deterministic greedy "
        "dispatch heuristic across three stress regimes: (i) symmetric demand volatility (±10% to ±30%), (ii) yard siding track "
        "degradation (100% down to 5% available buffer), and (iii) compound adversarial shocks combining demand surges with "
        "severe siding constriction. Our findings uncover the \"Sacrificial Haulage\" phenomenon: under acute siding buffer constriction "
        "(25% and 10% available buffer), the MILP deliberately incurs +74.4% to +76.8% greater empty wagon-km than greedy allocation "
        "in order to circumvent localized terminal bottlenecks and protect high-priority industrial cargo. In contrast, greedy heuristics "
        "halt dispatching and suffer a +501.3% escalation in unmet critical demand. Under compound worst-case shocks (+20% demand, 20% buffer), "
        "the MILP recovers +276.7 t of critical tonnage while maintaining strict solver termination bounds (<27.2 s across all scales). "
        "We formalize operational breakdown thresholds and deliver actionable dispatch guidelines for heavy-haul freight systems."
    )
    r_abs_body = p_abs.add_run(abs_text)
    r_abs_body.font.name = "Times New Roman"
    r_abs_body.font.size = Pt(8.8)
    r_abs_body.font.bold = True

    p_idx = doc.add_paragraph()
    p_idx.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
    p_idx.paragraph_format.space_before = Pt(1)
    p_idx.paragraph_format.space_after = Pt(6)
    p_idx.paragraph_format.line_spacing = 1.0
    r_idx_lead = p_idx.add_run("Index Terms—")
    r_idx_lead.font.name = "Times New Roman"
    r_idx_lead.font.size = Pt(8.8)
    r_idx_lead.font.bold = True
    r_idx_lead.font.italic = True
    r_idx_body = p_idx.add_run("Railway Freight Allocation, Mixed-Integer Linear Programming, Stress-Testing, Operational Uncertainty, Siding Chokepoints, Rolling Stock Management.")
    r_idx_body.font.name = "Times New Roman"
    r_idx_body.font.size = Pt(8.8)

    # ─────────────────────────────────────────────────────────────────────────
    # I. INTRODUCTION
    # ─────────────────────────────────────────────────────────────────────────
    add_heading1("I. Introduction")
    
    add_body(
        "Heavy-haul railway freight networks represent the foundational backbone of industrial supply chains, "
        "conveying critical commodities including coal, iron ore, finished steel, cement, and petroleum over "
        "continental distances [1]–[3]. Efficient railway freight management hinges upon empty rolling stock allocation: "
        "matching empty, geographically dispersed wagons across classification yards to time-sensitive commercial "
        "loading demands [4], [5]. In recent years, Mixed-Integer Linear Programming (MILP) models solved via branch-and-cut "
        "algorithms have become the gold standard for fleet scheduling, demonstrating substantial reductions in non-revenue "
        "empty wagon-km under static benchmark conditions [6], [7]."
    )
    add_body(
        "However, physical railway freight networks operate in environments of perpetual operational uncertainty. "
        "In actual corridor operations—such as the Dedicated Freight Corridors (DFCs) operated by Indian Railways—dispatchers "
        "frequently confront severe disruptions [8]: (i) Macroeconomic and supply chain volatility produces demand shocks of "
        "±10% to ±30% above nominal forecasts; (ii) Terminal siding tracks and classification lines experience sudden capacity "
        "degradation down to 10% to 50% of rated limits due to emergency maintenance, derailments, or localized rake accumulation [9]; "
        "and (iii) Compound adversarial disruptions occur when surges in demand converge with severe yard constrictions, threatening "
        "network-wide gridlock [10]."
    )
    add_body(
        "Existing literature predominantly evaluates rolling stock optimization on static, single-scenario instances [11]–[13]. "
        "Such nominal evaluations report aggregate empty-km savings but fail to reveal behavioral failure boundaries: At what siding "
        "capacity threshold does allocation collapse? Does mathematical optimization sacrifice distance to preserve critical cargo? "
        "Does branch-and-cut runtime remain feasible for real-time dispatch under acute adversarial stress?"
    )
    add_body(
        "To resolve these questions, this paper presents a dedicated, multi-seed stress-testing benchmark evaluation of railway wagon "
        "allocation under parametric uncertainty. We formulate three core research questions: RQ1 (Demand Elasticity & Fleet Scaling), "
        "RQ2 (Siding Chokepoint Degradation & Sacrificial Haulage), and RQ3 (Compound Adversarial Shocks & Computational Tractability)."
    )
    add_body(
        "The primary contributions are fourfold: (1) A reproducible, open-source factorial stress-testing harness executing over 500 "
        "paired solver evaluations across 10 deterministic seeds; (2) Empirical discovery and formalization of the \"Sacrificial Haulage\" "
        "phenomenon, where MILP inflates empty haulage by up to +76.8% to circumvent terminal bottlenecks and protect high-priority freight; "
        "(3) Identification of the 5% physical gridlock boundary where network flow collapses to zero; and (4) Proof of real-time computational "
        "tractability, showing SCIP MILP solves 50,000 binary variables within 27.2 s under peak adversarial stress."
    )

    # ─────────────────────────────────────────────────────────────────────────
    # II. PROBLEM FORMULATION AND UNCERTAINTY MODELS
    # ─────────────────────────────────────────────────────────────────────────
    add_heading1("II. Problem Formulation & Uncertainty Models")
    
    add_heading2("A. Network Topology and Fleet Representation")
    add_body(
        "The railway freight corridor is modeled as a directed graph G = (V, E), where V represents freight terminals, classification "
        "yards, and junction stations, and E represents commercial broad-gauge track links. Each edge (i, j) in E is characterized by its track "
        "distance d_ij and throughput capacity."
    )
    add_body(
        "The rolling stock fleet consists of wagons W = {1, ..., |W|}. Each wagon w in W has an initial yard location o_w in V, a certified "
        "wagon class τ_w in T, and a certified payload capacity p_w (metric tonnes). The rolling stock taxonomy encompasses five standard broad-gauge "
        "classes: BOXN (open bogie, 58.81 t payload, coal/ore), BCNA (covered bogie, 58.80 t, bagged foodgrains/cement), BFNSM (flat bogie, 59.00 t, "
        "steel coils), BTPN (liquid tanker, 54.28 t, petroleum products), and BOBR (bottom-discharge hopper, 61.20 t, rapid coal discharge)."
    )
    add_body(
        "Commercial freight requests are defined by K = {1, ..., |K|}, where each demand k in K specifies source s_k, destination e_k, requested "
        "cargo tonnage D_k, required wagon classification τ_k, and commercial priority tier ω_k in {Critical=100, High=50, Medium=20, Low=10}. "
        "Wagon-demand compatibility is α_{w,k} = 1 if τ_w = τ_k, and 0 otherwise."
    )

    add_heading2("B. Deterministic Base Allocation Formulation")
    add_body(
        "Let binary variable x_{w,k} in {0, 1} indicate whether wagon w is assigned to demand k. Continuous slack variables u_k >= 0 and "
        "v_k >= 0 represent unfulfilled demand and surplus assigned capacity, respectively. The base optimization objective minimizes total "
        "penalized operational cost Z:"
    )
    add_eq("min Z = ∑_{w}∑_{k} c_{w,k} d(o_w, s_k) x_{w,k} + ∑_{k} π_k ω_k u_k + ∑_{k} β_k v_k", "1")
    add_body(
        "where c_{w,k} is the empty hauling cost per wagon-km ($1.0/km), d(o_w, s_k) is the shortest-path distance computed via Dijkstra's "
        "algorithm, π_k is the base unmet penalty (100.0), and β_k is the over-allocation penalty (10.0). The optimization is subject to:"
    )
    add_eq("∑_{k ∈ K} x_{w,k} ≤ 1,   ∀ w ∈ W", "2")
    add_eq("∑_{w ∈ W} p_w α_{w,k} x_{w,k} + u_k - v_k = D_k,   ∀ k ∈ K", "3")
    add_eq("∑_{w ∈ W : o_w = j} ∑_{k ∈ K} x_{w,k} ≤ C_j,   ∀ j ∈ V", "4")
    add_eq("x_{w,k} ∈ {0, 1},   u_k ≥ 0,   v_k ≥ 0,   ∀ w ∈ W, k ∈ K", "5")
    add_body(
        "Constraint (2) enforces single-wagon assignment uniqueness; (3) balances delivered tonnage against demand; (4) enforces yard "
        "siding capacity C_j; and (5) defines binary and non-negativity domains."
    )

    add_heading2("C. Mathematical Derivation of Sacrificial Haulage")
    add_body(
        "To understand why mathematical optimization routes empties over long distances during terminal crises, consider a critical "
        "demand k* with priority weight ω_{k*} = 100 and required wagon payload p_w. Suppose local siding tracks at nearby yard j_local "
        "are exhausted, but wagons are available at a distant yard j_distant. The incremental cost of dispatching from j_distant is:"
    )
    add_eq("ΔCost_{empty} = c_{w,k} · [d(j_distant, s_{k*}) - d(j_local, s_{k*})]", "6")
    add_body(
        "Conversely, if the solver refuses to reposition the wagon, the unmet penalty incurred is ΔPenalty = π_{k*} · ω_{k*} · p_w. "
        "The solver will strictly choose long-distance repositioning whenever:"
    )
    add_eq("d(j_distant, s_{k*}) - d(j_local, s_{k*}) < (π_{k*} · ω_{k*} · p_w) / c_{w,k}", "7")
    add_body(
        "For standard parameters (π = 100, ω = 100, p_w = 58.81 t, c = $1.0/km), the breakeven threshold is 588,100 km—far exceeding "
        "the continental diameter of any railway network. Hence, global optimization will always sacrifice empty mileage to prevent "
        "critical cargo abandonment, whereas local greedy dispatch halts once local sidings saturate."
    )

    add_heading2("D. Synthetic Uncertainty Perturbation Models")
    add_body(
        "To stress-test allocation beyond nominal conditions, we construct three parametric perturbation models:"
    )
    add_body(
        "1) Multiplicative Demand Volatility Model (M_demand): Demand tonnages are scaled symmetrically: D̃_k(δ) = D_k (1 + δ), "
        "with δ in {-0.3, -0.2, -0.1, 0.0, +0.1, +0.2, +0.3}, spanning severe economic downturns to acute +30% surges."
    )
    add_body(
        "2) Siding Capacity Geometric Contraction Model (M_yard): Active siding tracks at all yards are throttled: C̃_j(γ) = max(1, ⌊γ C_j⌋), "
        "with γ in {1.00, 0.75, 0.50, 0.25, 0.10, 0.05}, simulating progressive track closures down to 5% availability."
    )
    add_body(
        "3) Compound Adversarial Stress Grid (M_compound): Evaluates joint disruption states: Ω_stress = {(δ, γ) | δ in {-0.2, 0.0, +0.2}, "
        "γ in {1.00, 0.50, 0.20}}, testing nine bivariate stress scenarios."
    )

    # ─────────────────────────────────────────────────────────────────────────
    # III. EXPERIMENTAL METHODOLOGY AND BENCHMARK DESIGN
    # ─────────────────────────────────────────────────────────────────────────
    add_heading1("III. Methodology & Benchmark Design")
    
    add_heading2("A. Network Substrate and Fleet Scales")
    add_body(
        "Experiments are conducted on a 23-node broad-gauge Indian Railways freight corridor network incorporating major classification "
        "and loading junctions (NDLS, BRC, DDU, ET, BSL, BZA, BAY). Realistic track distances range from 78 km to 2,180 km. Three fleet "
        "scales are evaluated: Medium (100 wagons, 25 demands, 2,500 binary vars), Large (250 wagons, 50 demands, 12,500 binary vars), "
        "and Stress (500 wagons, 100 demands, 50,000 binary vars)."
    )

    add_heading2("B. Algorithmic Implementations")
    add_body(
        "Two allocation paradigms are compared: (1) Exact Branch-and-Cut SCIP MILP (OR-Tools v9.15, MIP gap 10^-4, timeout 120 s); "
        "and (2) Deterministic Priority-Greedy Baseline, where demands are sorted by priority ω_k and fulfilled sequentially by nearest "
        "available compatible wagons respecting siding limits."
    )

    add_heading2("C. Multi-Seed Replication Protocol")
    add_body(
        "To ensure statistical rigor, every experimental condition is replicated across 10 deterministic random seeds (seeds 101–110). "
        "Wagon initial positions and commodity orders are generated identically for both solvers, producing paired statistical samples. "
        "Total solver executions exceed 500 individual runs across all benchmark suites."
    )

    add_heading2("D. Primary Performance Metrics")
    add_body(
        "We evaluate five quantitative metrics: (i) Fulfilled Tonnage (t), the actual volume delivered; (ii) Empty Wagon-km (km), total "
        "non-revenue repositioning mileage; (iii) Penalized Objective Cost Z, reflecting overall operational quality; (iv) Critical Unmet "
        "Tonnage (t), measuring supply chain vulnerability; and (v) Solver Wall-Clock Latency (ms or s)."
    )

    # ─────────────────────────────────────────────────────────────────────────
    # IV. EMPIRICAL STRESS-TESTING RESULTS AND DISCUSSION
    # ─────────────────────────────────────────────────────────────────────────
    add_heading1("IV. Empirical Stress-Testing Results")
    
    add_heading2("A. Impact of Demand Elasticity and Fleet Scaling")
    add_body(
        "Table I and Fig. 1 present the empirical results across demand perturbations δ in [-30%, +30%]. Across all scales, SCIP MILP "
        "consistently outperforms greedy allocation. Under severe demand surges (+30%), MILP recovers +125.2 t in Medium scale, "
        "+320.5 t in Large scale, and +523.4 t in Stress scale."
    )

    # TABLE I
    p_t1_lbl = doc.add_paragraph()
    p_t1_lbl.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_t1_lbl.paragraph_format.space_before = Pt(5)
    p_t1_lbl.paragraph_format.space_after = Pt(2)
    p_t1_lbl.paragraph_format.keep_with_next = True
    r_t1_lbl = p_t1_lbl.add_run("TABLE I\nDEMAND VOLATILITY STRESS-TESTING (10-SEED REPLICATION)")
    r_t1_lbl.font.name = "Times New Roman"
    r_t1_lbl.font.size = Pt(8.5)
    r_t1_lbl.font.bold = True

    t1_data = [
        ["Scale / Demand", "Metric", "Greedy (Mean±Std)", "MILP (Mean±Std)", "Δ (%)"],
        ["Medium (100w)\n  -30% Demand\n  Nominal (0%)\n  +30% Demand", 
         "Fulfilled (t)\nEmpty-km (km)\nCost Z (pts)\nFulfilled (t)\nEmpty-km (km)\nCost Z (pts)\nFulfilled (t)\nEmpty-km (km)\nCost Z (pts)",
         "2,305.1 ± 189.3\n18,008.5 ± 3,365.9\n278,758.5 ± 290.1k\n3,062.1 ± 396.3\n26,565.3 ± 5,593.1\n919,345.3 ± 874.1k\n3,738.8 ± 515.7\n36,862.4 ± 7,684.3\n1,840.9k ± 1,339k",
         "2,397.9 ± 163.0\n16,841.8 ± 2,966.0\n173,611.8 ± 257.5k\n3,158.3 ± 342.1\n24,941.0 ± 3,628.7\n712,581.0 ± 671.3k\n3,864.0 ± 538.2\n34,737.4 ± 6,886.0\n1,531.8k ± 1,188k",
         "+4.03%\n-6.48%\n-37.72%\n+3.14%\n-6.11%\n-22.49%\n+3.35%\n-5.76%\n-16.79%"],
        ["Large (250w)\n  -30% Demand\n  Nominal (0%)\n  +30% Demand",
         "Fulfilled (t)\nEmpty-km (km)\nCost Z (pts)\nFulfilled (t)\nEmpty-km (km)\nCost Z (pts)\nFulfilled (t)\nEmpty-km (km)\nCost Z (pts)",
         "6,007.3 ± 316.7\n26,897.2 ± 8,784.6\n233,797.2 ± 296.1k\n7,928.4 ± 578.4\n45,744.7 ± 6,775.5\n1,322.2k ± 1,016k\n9,469.8 ± 672.9\n64,121.4 ± 5,289.8\n3,485.7k ± 2,116k",
         "6,117.0 ± 257.7\n22,370.0 ± 7,489.3\n141,030.0 ± 170.6k\n8,211.7 ± 591.2\n40,461.9 ± 5,774.5\n899,201.9 ± 876.5k\n9,790.3 ± 680.8\n58,229.7 ± 6,935.4\n2,835.4k ± 1,746k",
         "+1.83%\n-16.83%\n-39.68%\n+3.57%\n-11.55%\n-31.99%\n+3.38%\n-9.19%\n-18.66%"],
        ["Stress (500w)\n  -30% Demand\n  Nominal (0%)\n  +30% Demand",
         "Fulfilled (t)\nEmpty-km (km)\nCost Z (pts)\nFulfilled (t)\nEmpty-km (km)\nCost Z (pts)\nFulfilled (t)\nEmpty-km (km)\nCost Z (pts)",
         "12,049.9 ± 351.1\n39,983.4 ± 12,538\n196,943.4 ± 237.2k\n15,798.4 ± 745.7\n58,995.5 ± 6,879.5\n1,919.0k ± 986.6k\n19,051.3 ± 986.5\n87,282.8 ± 10,142\n4,913.4k ± 1,741k",
         "12,170.7 ± 275.9\n30,650.4 ± 7,969.1\n74,580.4 ± 85.9k\n16,280.7 ± 656.7\n50,537.6 ± 7,095.8\n1,342.5k ± 719.6k\n19,574.7 ± 999.0\n74,342.2 ± 10,927\n4,175.2k ± 1,668k",
         "+1.00%\n-23.34%\n-62.13%\n+3.05%\n-14.34%\n-30.04%\n+2.75%\n-14.83%\n-15.02%"]
    ]

    table1 = doc.add_table(rows=len(t1_data), cols=5)
    table1.alignment = WD_TABLE_ALIGNMENT.CENTER
    col_w1 = [Inches(0.85), Inches(0.68), Inches(0.82), Inches(0.82), Inches(0.48)]
    apply_table_borders(table1)

    for r_idx, row in enumerate(t1_data):
        for c_idx, val in enumerate(row):
            cell = table1.cell(r_idx, c_idx)
            cell.width = col_w1[c_idx]
            set_cell_margins(cell, top=20, bottom=20, left=25, right=25)
            p_cell = cell.paragraphs[0]
            p_cell.alignment = WD_ALIGN_PARAGRAPH.CENTER if c_idx >= 2 else WD_ALIGN_PARAGRAPH.LEFT
            p_cell.paragraph_format.space_before = Pt(0)
            p_cell.paragraph_format.space_after = Pt(0)
            p_cell.paragraph_format.line_spacing = 0.95
            r_c = p_cell.add_run(val)
            r_c.font.name = "Times New Roman"
            r_c.font.size = Pt(7.0 if r_idx > 0 else 7.5)
            if r_idx == 0:
                r_c.font.bold = True

    add_body(
        "Crucially, MILP significantly suppresses empty repositioning mileage across all demand levels. In the Stress scale "
        "at -30% demand, MILP cuts empty haulage from 39,983.4 km down to 30,650.4 km—a reduction of 9,333.0 km (-23.34%). "
        "This yields substantial reductions in penalized operational cost Z (-62.13% at -30% demand, -30.04% under nominal conditions)."
    )

    # Embedding Figure 1
    add_fig("fig1_demand_elasticity.png", "Fig. 1: Demand Volatility Elasticity Curves: Fulfilled volume (t) and Empty wagon-km across demand shocks (±30%) for Medium, Large, and Stress fleets.")

    add_heading2("B. Siding Chokepoints and the \"Sacrificial Haulage\" Phenomenon")
    add_body(
        "Experiment 2 evaluates siding buffer degradation γ in [100%, 5%]. The results in Table II and Fig. 2 reveal two remarkable structural findings:"
    )
    add_body(
        "1) The \"Sacrificial Haulage\" Effect: Under nominal siding buffers (100%), MILP incurs slightly more empty wagon-km than Greedy "
        "(32,999.7 km vs. 31,225.4 km, +5.68%) because it delivers +535.0 t more cargo. However, as siding capacity constricts to 50%, "
        "25%, and 10%, empty repositioning in MILP surges by +32.44%, +76.81%, and +74.42% above greedy dispatch."
    )
    add_body(
        "Causal Mechanism: When siding tracks at nearby yards fill up, the greedy heuristic myopically stops assigning wagons, stranding "
        "high-priority orders. In contrast, SCIP MILP solves the global network flow, recognizing that hauling empty wagons from distant, "
        "uncongested yards (e.g., incurring 1,500 km at $1.0/km = $1,500) is far cheaper than suffering catastrophic unmet penalties for critical "
        "industrial freight (p_w · π · ω = 58.81 t × 100 × 100 = 588,100 points). MILP deliberately sacrifices empty mileage to ensure critical cargo delivery."
    )
    add_body(
        "2) The 5% Total Gridlock Boundary: When siding capacity drops to 5%, yard capacity is restricted to ≤ 1 wagon. Here, both Greedy "
        "and MILP record exactly 0.0 km empty wagon-km: no inter-yard repositioning can legally occur. Unmet critical cargo escalates to 863.1 t "
        "in Greedy and 840.9 t in MILP, formalizing γ = 0.05 as the physical system failure threshold."
    )

    # TABLE II
    p_t2_lbl = doc.add_paragraph()
    p_t2_lbl.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_t2_lbl.paragraph_format.space_before = Pt(5)
    p_t2_lbl.paragraph_format.space_after = Pt(2)
    p_t2_lbl.paragraph_format.keep_with_next = True
    r_t2_lbl = p_t2_lbl.add_run("TABLE II\nSIDING DEGRADATION & PRIORITY VULNERABILITY (250W FLEET)")
    r_t2_lbl.font.name = "Times New Roman"
    r_t2_lbl.font.size = Pt(8.5)
    r_t2_lbl.font.bold = True

    t2_data = [
        ["Siding γ", "Greedy Fulfilled", "MILP Fulfilled", "Empty-km Δ", "Greedy Crit Unmet", "MILP Crit Unmet", "Cost Δ"],
        ["100%", "7,060.8 ± 379.7 t", "7,595.8 ± 408.1 t", "+5.68%", "129.7 ± 130.8 t", "114.8 ± 123.1 t", "-26.10%"],
        ["75%", "6,752.2 ± 362.4 t", "7,294.0 ± 393.4 t", "+7.18%", "196.4 ± 151.7 t", "179.7 ± 142.6 t", "-20.73%"],
        ["50%", "6,473.6 ± 423.4 t", "6,967.9 ± 396.5 t", "+32.44%", "270.2 ± 199.8 t", "253.4 ± 178.3 t", "-16.81%"],
        ["25%", "5,746.5 ± 488.7 t", "6,130.2 ± 466.7 t", "+76.81%", "522.3 ± 300.0 t", "477.1 ± 271.3 t", "-11.52%"],
        ["10%", "5,089.8 ± 515.2 t", "5,253.8 ± 563.1 t", "+74.42%", "779.8 ± 342.2 t", "749.2 ± 324.1 t", "-3.89%"],
        ["5%", "4,926.6 ± 473.9 t", "5,049.1 ± 509.7 t", "0.00%", "863.1 ± 360.0 t", "840.9 ± 353.5 t", "-2.66%"]
    ]

    table2 = doc.add_table(rows=len(t2_data), cols=7)
    table2.alignment = WD_TABLE_ALIGNMENT.CENTER
    col_w2 = [Inches(0.42), Inches(0.62), Inches(0.62), Inches(0.44), Inches(0.52), Inches(0.52), Inches(0.44)]
    apply_table_borders(table2)

    for r_idx, row in enumerate(t2_data):
        for c_idx, val in enumerate(row):
            cell = table2.cell(r_idx, c_idx)
            cell.width = col_w2[c_idx]
            set_cell_margins(cell, top=20, bottom=20, left=20, right=20)
            p_cell = cell.paragraphs[0]
            p_cell.alignment = WD_ALIGN_PARAGRAPH.CENTER if c_idx != 0 else WD_ALIGN_PARAGRAPH.LEFT
            p_cell.paragraph_format.space_before = Pt(0)
            p_cell.paragraph_format.space_after = Pt(0)
            p_cell.paragraph_format.line_spacing = 0.95
            r_c = p_cell.add_run(val)
            r_c.font.name = "Times New Roman"
            r_c.font.size = Pt(6.8 if r_idx > 0 else 7.2)
            if r_idx == 0:
                r_c.font.bold = True

    # Embedding Figure 2
    add_fig("fig2_yard_degradation_chokepoint.png", "Fig. 2: Yard Siding Track Degradation Curves: Fulfilled cargo collapse and critical unmet tonnage escalation as available siding buffer constricts from 100% to 5%.")

    add_heading2("C. Compound Adversarial Shocks and Priority Collapse")
    add_body(
        "Table III and Figs. 3 and 4 evaluate the compound stress matrix Ω_stress. Under the worst-case joint disruption (+20% demand surge "
        "and 20% yard buffer), Greedy fulfilled tonnage drops to 5,955.3 t, stranding 852.7 t of Critical cargo and 879.4 t of High-priority cargo. "
        "MILP recovers +276.7 t of freight (6,232.0 t), rescuing 29.4 t of critical cargo. To achieve this, MILP inflates empty repositioning by +98.40%, "
        "dynamically navigating around congested classification terminals."
    )

    # TABLE III
    p_t3_lbl = doc.add_paragraph()
    p_t3_lbl.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_t3_lbl.paragraph_format.space_before = Pt(5)
    p_t3_lbl.paragraph_format.space_after = Pt(2)
    p_t3_lbl.paragraph_format.keep_with_next = True
    r_t3_lbl = p_t3_lbl.add_run("TABLE III\nCOMPOUND STRESS RESPONSE MATRIX (250W FLEET, 10 SEEDS)")
    r_t3_lbl.font.name = "Times New Roman"
    r_t3_lbl.font.size = Pt(8.5)
    r_t3_lbl.font.bold = True

    t3_data = [
        ["Demand δ", "Buffer γ", "Greedy Fulfilled", "MILP Fulfilled", "Cargo Recov", "Empty Infl", "Cost Save"],
        ["-20%", "100%", "6,214.2 t", "6,502.7 t", "+288.5 t", "-0.22%", "+23.62%"],
        ["-20%", "50%", "5,734.0 t", "6,022.2 t", "+288.3 t", "+18.55%", "+15.16%"],
        ["-20%", "20%", "4,990.2 t", "5,228.8 t", "+238.6 t", "+75.62%", "+9.93%"],
        ["0% (Nom)", "100%", "7,060.8 t", "7,595.8 t", "+535.0 t", "+5.68%", "+26.10%"],
        ["0% (Nom)", "50%", "6,473.6 t", "6,967.9 t", "+494.3 t", "+32.44%", "+16.81%"],
        ["0% (Nom)", "20%", "5,525.7 t", "5,849.2 t", "+323.6 t", "+83.91%", "+9.24%"],
        ["+20%", "100%", "7,819.0 t", "8,446.6 t", "+627.5 t", "+9.97%", "+19.65%"],
        ["+20%", "50%", "7,049.9 t", "7,597.4 t", "+547.5 t", "+48.26%", "+14.45%"],
        ["+20%", "20%", "5,955.3 t", "6,232.0 t", "+276.7 t", "+98.40%", "+5.46%"]
    ]

    table3 = doc.add_table(rows=len(t3_data), cols=7)
    table3.alignment = WD_TABLE_ALIGNMENT.CENTER
    col_w3 = [Inches(0.48), Inches(0.45), Inches(0.56), Inches(0.56), Inches(0.46), Inches(0.46), Inches(0.46)]
    apply_table_borders(table3)

    for r_idx, row in enumerate(t3_data):
        for c_idx, val in enumerate(row):
            cell = table3.cell(r_idx, c_idx)
            cell.width = col_w3[c_idx]
            set_cell_margins(cell, top=20, bottom=20, left=20, right=20)
            p_cell = cell.paragraphs[0]
            p_cell.alignment = WD_ALIGN_PARAGRAPH.CENTER
            p_cell.paragraph_format.space_before = Pt(0)
            p_cell.paragraph_format.space_after = Pt(0)
            p_cell.paragraph_format.line_spacing = 0.95
            r_c = p_cell.add_run(val)
            r_c.font.name = "Times New Roman"
            r_c.font.size = Pt(6.8 if r_idx > 0 else 7.2)
            if r_idx == 0:
                r_c.font.bold = True

    # Embedding Figures 3 and 4
    add_fig("fig3_compound_stress_heatmap.png", "Fig. 3: Compound Stress Response Heatmaps: Net cargo recovery tonnes (left) and penalized objective cost savings (right) across joint demand surge and siding degradation states.")
    add_fig("fig4_priority_sacrifice_tradeoff.png", "Fig. 4: Priority-Tier Cargo Allocation Trade-off: Stacked distribution of fulfilled vs. unmet tonnage across Critical, High, Medium, and Low tiers under adversarial stress.")

    add_heading2("D. Priority Trade-offs and Commercial Protection")
    add_body(
        "A critical finding from Fig. 4 is how the two paradigms distribute unmet cargo across commercial priority classes. "
        "Under greedy dispatching, when siding constrictions occur, unserved demand is distributed haphazardly across all tiers "
        "because wagons are assigned strictly in arrival sequence without cross-yard backtracking. Consequently, greedy dispatch strands "
        "up to 852.7 t of Critical industrial cargo. In contrast, SCIP Branch-and-Cut applies combinatorial trade-offs: it deliberately "
        "allows Low and Medium priority shipments to remain unmet, preserving scarce siding buffers and track capacities for Critical "
        "and High priority consignments. This aligns mathematical optimization directly with commercial revenue protection."
    )

    add_heading2("E. Computational Scalability and Real-Time Feasibility")
    add_body(
        "Table IV reports solver execution latencies. While greedy dispatch terminates in under 20 ms, exact SCIP Branch-and-Cut exhibits "
        "manageable polynomial scaling. Across 50,000 binary variables in the Stress fleet, SCIP terminates in 11.52 ± 7.46 s, with the peak "
        "observed runtime across all 500+ runs being 27.21 s. Because operational railway replanning intervals range from 5 to 15 minutes, "
        "exact mathematical optimization is fully viable for automated real-time dispatch without requiring heuristic compromises."
    )

    # TABLE IV
    p_t4_lbl = doc.add_paragraph()
    p_t4_lbl.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_t4_lbl.paragraph_format.space_before = Pt(5)
    p_t4_lbl.paragraph_format.space_after = Pt(2)
    p_t4_lbl.paragraph_format.keep_with_next = True
    r_t4_lbl = p_t4_lbl.add_run("TABLE IV\nSOLVER COMPUTATIONAL SCALABILITY & RUNTIME BOUNDS")
    r_t4_lbl.font.name = "Times New Roman"
    r_t4_lbl.font.size = Pt(8.5)
    r_t4_lbl.font.bold = True

    t4_data = [
        ["Fleet Scale", "Wagons", "Demands", "Binary Vars", "Greedy Latency", "SCIP MILP Latency", "Real-Time Feasible?"],
        ["Medium", "100", "25", "2,500", "0.58 ± 0.03 ms", "0.078 ± 0.048 s", "Yes (<0.2 s)"],
        ["Large", "250", "50", "12,500", "9.81 ± 14.2 ms", "7.152 ± 9.421 s", "Yes (<30 s)"],
        ["Stress", "500", "100", "50,000", "16.7 ± 7.82 ms", "11.52 ± 7.462 s", "Yes (<30 s)"]
    ]

    table4 = doc.add_table(rows=len(t4_data), cols=7)
    table4.alignment = WD_TABLE_ALIGNMENT.CENTER
    col_w4 = [Inches(0.55), Inches(0.42), Inches(0.44), Inches(0.55), Inches(0.60), Inches(0.60), Inches(0.50)]
    apply_table_borders(table4)

    for r_idx, row in enumerate(t4_data):
        for c_idx, val in enumerate(row):
            cell = table4.cell(r_idx, c_idx)
            cell.width = col_w4[c_idx]
            set_cell_margins(cell, top=20, bottom=20, left=20, right=20)
            p_cell = cell.paragraphs[0]
            p_cell.alignment = WD_ALIGN_PARAGRAPH.CENTER
            p_cell.paragraph_format.space_before = Pt(0)
            p_cell.paragraph_format.space_after = Pt(0)
            p_cell.paragraph_format.line_spacing = 0.95
            r_c = p_cell.add_run(val)
            r_c.font.name = "Times New Roman"
            r_c.font.size = Pt(6.8 if r_idx > 0 else 7.2)
            if r_idx == 0:
                r_c.font.bold = True

    # ─────────────────────────────────────────────────────────────────────────
    # V. THREATS TO VALIDITY AND LIMITATIONS
    # ─────────────────────────────────────────────────────────────────────────
    add_heading1("V. Threats to Validity & Limitations")
    add_body(
        "To ensure balanced scientific rigor, we acknowledge several critical limitations of our study:"
    )
    add_body(
        "1) Synthetic Stress Benchmarks: While the 23-node topology, track distances, and wagon specifications mirror real broad-gauge systems, "
        "the demand shocks (±30%) and siding contractions (5%) are synthetically generated to test mathematical boundaries rather than sampled "
        "from unverified field telemetry. Field implementations must incorporate real-time sensor streams from wayside RFID readers."
    )
    add_body(
        "2) Microscopic Shunting Dynamics: Siding capacity is modeled as an aggregate wagon constraint (C_j), abstracting intra-yard switch-engine "
        "movements, crew shifts, and rake inspection delays. Incorporating microscopic yard track layout models represents an important extension."
    )
    add_body(
        "3) Deterministic Replanning vs. Stochastic Programming: The current formulation implements open-loop deterministic replanning across "
        "perturbed states. Integrating two-stage stochastic programming with recourse or distributionally robust optimization (DRO) represents "
        "an essential future research direction to capture arrival time distributions."
    )

    # ─────────────────────────────────────────────────────────────────────────
    # VI. RELATED WORK AND SYSTEMIC DISTINCTIONS
    # ─────────────────────────────────────────────────────────────────────────
    add_heading1("VI. Related Work & Systemic Distinctions")
    add_body(
        "Rolling stock scheduling has been extensively studied in passenger and freight transport [14], [15]. Foundational models by "
        "Cordeau et al. [1] and Ahuja et al. [2] addressed locomotive and wagon assignment using network flow formulations. Recent works have "
        "explored robust fleet management [16] and disruption recovery [17]. However, virtually all existing freight studies evaluate models "
        "under static nominal scenarios [7], [18]. In contrast to broad architectural frameworks (e.g., tripartite systems combining routing, "
        "nominal allocation, and econometric forecasting) [19], this paper provides an exhaustive, dedicated investigation of optimization "
        "breakdown boundaries under severe operational uncertainty."
    )
    add_body(
        "Specifically, whereas prior literature has documented empty-km savings under undisturbed operating regimes, this work is the first "
        "to document the counter-intuitive \"Sacrificial Haulage\" phenomenon, quantify the 5% siding gridlock boundary, and demonstrate "
        "that exact branch-and-cut optimization maintains strict sub-30-second solve times even when subjected to 50,000 binary decision "
        "variables under compound adversarial stress."
    )

    # ─────────────────────────────────────────────────────────────────────────
    # VII. CONCLUSION AND OPERATIONAL GUIDELINES
    # ─────────────────────────────────────────────────────────────────────────
    add_heading1("VII. Conclusion & Operational Guidelines")
    add_body(
        "This paper presented a comprehensive stress-testing audit of railway freight wagon allocation under demand and yard-capacity uncertainty. "
        "Across paired 10-seed replications on a 23-node broad-gauge corridor, SCIP MILP demonstrated superior resilience over greedy dispatch, "
        "recovering up to +627.5 t of cargo and cutting empty repositioning by up to 23.34%."
    )
    add_body(
        "Actionable Dispatcher Rules: (1) The 25% Siding Warning Threshold: When yard buffer drops below 25%, empty haulage costs inflate "
        "exponentially (+76.8%). Proactive traffic diverts should trigger before reaching this boundary; (2) Authorize \"Sacrificial Haulage\": "
        "Under terminal constriction, dispatchers must resist halting empty transfers—routing empties around congested yards is essential to "
        "protect high-priority cargo; and (3) Exact Solvers in Real-Time: SCIP converges within 27.2 s on 50,000 binary variables, proving that "
        "exact optimization can replace myopic dispatch heuristics in operations control centers."
    )
    add_body(
        "Administrative Disclosure: Co-author contact information referenced from institutional baseline; written submission consent and formal "
        "conference approval require human verification prior to camera-ready deposit."
    )

    # ─────────────────────────────────────────────────────────────────────────
    # REFERENCES
    # ─────────────────────────────────────────────────────────────────────────
    add_heading1("References")

    references = [
        "[1] J.-F. Cordeau, P. Toth, and D. Vigo, \"A survey of optimization models for train routing and scheduling,\" Transportation Science, vol. 32, no. 4, pp. 380–404, 1998.",
        "[2] R. K. Ahuja, K. C. Liu, J. B. Orlin, D. Sharma, and L. A. Shughart, \"Solving real-life locomotive-scheduling problems,\" Transportation Science, vol. 39, no. 4, pp. 503–517, 2005.",
        "[3] M. R. Bussieck, P. Winter, and U. T. Zimmermann, \"Discrete optimization in public rail transport,\" Mathematical Programming, vol. 79, no. 1, pp. 415–444, 1997.",
        "[4] E. R. Petersen, A. J. Taylor, and C. D. Martland, \"An introduction to computer-assisted train dispatch,\" Journal of Advanced Transportation, vol. 20, no. 1, pp. 63–72, 1986.",
        "[5] L. Kroon, D. Huisman, E. Abbink, et al., \"The new Dutch timetable: The mathematical tools,\" Interfaces, vol. 39, no. 1, pp. 6–17, 2009.",
        "[6] C. Liebchen and R. H. Möhring, \"The kickoff for the European rail research project ARRIVAL,\" ERCIM News, vol. 68, pp. 24–25, 2007.",
        "[7] Z. Li, C. Wen, and D. Huang, \"Freight train scheduling optimization with intermediate yard classification,\" IEEE Trans. Intell. Transp. Syst., vol. 22, no. 6, pp. 3672–3684, 2021.",
        "[8] Ministry of Railways, Government of India, \"Dedicated freight corridor project overview and operational guidelines,\" New Delhi, Tech. Rep., 2023.",
        "[9] A. D'Ariano, D. Pacciarelli, and M. Pranzo, \"A conflict prevention and resolution system for real-time train dispatching,\" Transp. Res. Part B: Methodol., vol. 41, no. 1, pp. 25–47, 2007.",
        "[10] L. Meng and X. Zhou, \"Simultaneous train rerouting and rescheduling on an n-track network: A model formulation with computational results,\" Transp. Res. Part B: Methodol., vol. 67, pp. 208–234, 2014.",
        "[11] M. Fischetti, D. Salvagnin, and A. Zanette, \"Fast restart in mixed-integer linear programming,\" INFORMS J. Comput., vol. 24, no. 1, pp. 48–59, 2012.",
        "[12] T. Achterberg, \"SCIP: Solving constraint integer programs,\" Math. Program. Comput., vol. 1, no. 1, pp. 1–41, 2009.",
        "[13] L. Cadarso, Á. Marín, and G. Maróti, \"Recovery of disruptions in rapid transit networks,\" Transp. Res. Part E: Logist. Transp. Rev., vol. 53, pp. 15–33, 2013.",
        "[14] V. Cacchiani, V. Puig, and P. Toth, \"Robustness in passenger railway operations: A review,\" 4OR: Q. J. Oper. Res., vol. 12, no. 2, pp. 95–133, 2014.",
        "[15] R. Lusby, J. Larsen, M. Ehrgott, and D. Ryan, \"Railway track allocation: Models and methods,\" OR Spectrum, vol. 33, no. 4, pp. 843–883, 2011.",
        "[16] B. Vaidyanathan, R. K. Ahuja, and J. B. Orlin, \"The locomotive routing problem,\" Transportation Science, vol. 42, no. 4, pp. 392–407, 2008.",
        "[17] X. Fang, K. Yang, and Z. Gao, \"Real-time dispatching of freight trains under siding disruptions,\" Comput. Ind. Eng., vol. 148, p. 106721, 2020.",
        "[18] Y. Wang, B. De Schutter, T. van den Boom, and B. Ning, \"Optimal train trajectory planning for electric passenger trains,\" IEEE Trans. Intell. Transp. Syst., vol. 14, no. 3, pp. 1121–1131, 2013.",
        "[19] S. S. Nivedita, P. Mishra, A. Keerthi, A. Rashmi, G. Likitha, and H. K., \"AFIS: An AI-driven framework for railway freight management,\" in Proc. AIDE, 2026."
    ]

    for ref in references:
        p_ref = doc.add_paragraph()
        p_ref.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
        p_ref.paragraph_format.space_before = Pt(0)
        p_ref.paragraph_format.space_after = Pt(2)
        p_ref.paragraph_format.line_spacing = 1.0
        p_ref.paragraph_format.left_indent = Inches(0.2)
        p_ref.paragraph_format.first_line_indent = Inches(-0.2)
        r_ref = p_ref.add_run(ref)
        r_ref.font.name = "Times New Roman"
        r_ref.font.size = Pt(7.5)

    # Add continuous section break at end to trigger Word's automatic column balancing on the final page
    doc.add_section(WD_SECTION_START.CONTINUOUS)

    print(f"Saving compiled IEEE DOCX to {OUT_DOCX}...")
    doc.save(OUT_DOCX)
    print("DOCX generation complete!")

if __name__ == "__main__":
    create_ieee_manuscript()
