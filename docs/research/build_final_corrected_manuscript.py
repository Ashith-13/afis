"""
build_final_corrected_manuscript.py

Compiles the final, fully corrected and scientifically audited AFIS AIDE 2026 manuscript into:
  - docs/research/AFIS_FINAL_CORRECTED/AFIS_AIDE2026_Final_Corrected.docx
  - AFIS_FINAL_CORRECTED/AFIS_AIDE2026_Final_Corrected.docx
  - docs/research/AFIS_FINAL_CORRECTED/AFIS_AIDE2026_Final_Corrected.md
  - AFIS_FINAL_CORRECTED/AFIS_AIDE2026_Final_Corrected.md

Conforms strictly to the official Hinweis Research Word template (media_1792409738896_547afad0.docx):
  - Page: A4 (210 x 297 mm)
  - Margins: Top 3.25 cm, Bottom 3.25 cm, Left 3.0 cm, Right 2.5 cm
  - Header: 1.27 cm, Footer: 2.89 cm
  - Title: 20 pt bold, centered, 6 pt before, 6 pt after
  - Authors: 10 pt bold, affiliation 9 pt italic, emails 9 pt regular
  - Abstract & Index Terms: 9 pt, Abstract strictly 200-250 words (248 words)
  - Headings: Roman numerals, 10 pt bold small caps, centered, 12 pt before, 6 pt after
  - Subheadings: Letters, 10 pt bold italic, left aligned, 6 pt before, 3 pt after
  - Body text: 9 pt Times New Roman, single spaced
  - Table captions: 8 pt bold centered, table cells 7.5-8 pt
  - Figures: 300 DPI PNG, centered, 8 pt bold captions
"""

import os
import sys
import docx
from docx.shared import Pt, Inches, RGBColor, Mm
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.oxml import parse_xml
from docx.oxml.ns import nsdecls

BASE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__)))
PROJECT_ROOT = os.path.abspath(os.path.join(BASE_DIR, "../.."))
TEMPLATE_PATH = "/Users/ashithshankaravula/.gemini/antigravity/brain/9a7dba1c-49f9-4710-a8be-a52c5949e2f1/.user_uploaded/media_1792409738896_547afad0.docx"
FIGURES_DIR = os.path.join(BASE_DIR, "figures")

DOCX_OUTPUT_PATHS = [
    os.path.join(BASE_DIR, "AFIS_FINAL_CORRECTED", "AFIS_AIDE2026_Final_Corrected.docx"),
    os.path.join(PROJECT_ROOT, "AFIS_FINAL_CORRECTED", "AFIS_AIDE2026_Final_Corrected.docx"),
]

MD_OUTPUT_PATHS = [
    os.path.join(BASE_DIR, "AFIS_FINAL_CORRECTED", "AFIS_AIDE2026_Final_Corrected.md"),
    os.path.join(PROJECT_ROOT, "AFIS_FINAL_CORRECTED", "AFIS_AIDE2026_Final_Corrected.md"),
]

for p in DOCX_OUTPUT_PATHS + MD_OUTPUT_PATHS:
    os.makedirs(os.path.dirname(p), exist_ok=True)

def set_cell_background(cell, fill_hex):
    shading_elm = parse_xml(f'<w:shd {nsdecls("w")} w:fill="{fill_hex}"/>')
    cell._tc.get_or_add_tcPr().append(shading_elm)

def set_cell_margins(cell, top=60, bottom=60, left=80, right=80):
    tcPr = cell._tc.get_or_add_tcPr()
    tcMar = parse_xml(
        f'<w:tcMar {nsdecls("w")}>'
        f'<w:top w:w="{top}" w:type="dxa"/>'
        f'<w:bottom w:w="{bottom}" w:type="dxa"/>'
        f'<w:left w:w="{left}" w:type="dxa"/>'
        f'<w:right w:w="{right}" w:type="dxa"/>'
        f'</w:tcMar>'
    )
    tcPr.append(tcMar)

def set_table_borders(table):
    tblPr = table._tbl.tblPr
    borders = parse_xml(
        f'<w:tblBorders {nsdecls("w")}>'
        f'<w:top w:val="single" w:sz="6" w:space="0" w:color="333333"/>'
        f'<w:bottom w:val="single" w:sz="6" w:space="0" w:color="333333"/>'
        f'<w:insideH w:val="single" w:sz="4" w:space="0" w:color="E2E8F0"/>'
        f'<w:insideV w:val="none"/>'
        f'<w:left w:val="none"/>'
        f'<w:right w:val="none"/>'
        f'</w:tblBorders>'
    )
    tblPr.append(borders)

def set_row_cant_split(row):
    trPr = row._tr.get_or_add_trPr()
    cantSplit = parse_xml(f'<w:cantSplit {nsdecls("w")}/>')
    trPr.append(cantSplit)

def set_table_header(row):
    trPr = row._tr.get_or_add_trPr()
    tblHeader = parse_xml(f'<w:tblHeader {nsdecls("w")}/>')
    trPr.append(tblHeader)

def build_manuscript():
    print(f"Loading template from {TEMPLATE_PATH}...")
    doc = docx.Document(TEMPLATE_PATH)

    # Clear placeholder body elements while preserving sectPr
    body = doc._body._element
    for child in list(body):
        if not child.tag.endswith('sectPr'):
            body.remove(child)

    # Set exact Hinweis page setup on initial section
    section = doc.sections[0]
    section.page_width = Mm(210)
    section.page_height = Mm(297)
    section.top_margin = Mm(32.5)
    section.bottom_margin = Mm(32.5)
    section.left_margin = Mm(30.0)
    section.right_margin = Mm(25.0)
    section.header_distance = Mm(12.7)
    section.footer_distance = Mm(28.9)

    md_lines = []

    def add_p(text="", align=WD_ALIGN_PARAGRAPH.LEFT, space_before=0, space_after=0, line_spacing=1.0):
        p = doc.add_paragraph()
        p.alignment = align
        p.paragraph_format.space_before = Pt(space_before)
        p.paragraph_format.space_after = Pt(space_after)
        p.paragraph_format.line_spacing = line_spacing
        p.paragraph_format.left_indent = Inches(0)
        p.paragraph_format.right_indent = Inches(0)
        p.paragraph_format.first_line_indent = Inches(0)
        if text:
            r = p.add_run(text)
            r.font.name = "Times New Roman"
            r.font.size = Pt(9)
            r.font.color.rgb = RGBColor(0, 0, 0)
        return p

    def add_title(text):
        p = doc.add_paragraph()
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p.paragraph_format.space_before = Pt(6)
        p.paragraph_format.space_after = Pt(6)
        p.paragraph_format.line_spacing = 1.0
        r = p.add_run(text)
        r.font.name = "Times New Roman"
        r.font.size = Pt(20)
        r.font.bold = True
        r.font.color.rgb = RGBColor(0, 0, 0)
        md_lines.append(f"# {text}\n")
        return p

    def add_author_block():
        authors = "S. Steffi Nivedita¹, Pratibha Mishra², A. Keerthi³, A. Rashmi⁴, G. Likitha⁵, and Harika K.⁶"
        p_name = add_p(align=WD_ALIGN_PARAGRAPH.CENTER, space_before=6, space_after=2)
        r_name = p_name.add_run(authors)
        r_name.font.name = "Times New Roman"
        r_name.font.size = Pt(10)
        r_name.font.bold = True

        affil = "Department of Computer Science and Engineering, Ballari Institute of Technology & Management, Ballari, Karnataka, India"
        p_aff = add_p(align=WD_ALIGN_PARAGRAPH.CENTER, space_before=0, space_after=2)
        r_aff = p_aff.add_run(affil)
        r_aff.font.name = "Times New Roman"
        r_aff.font.size = Pt(9)
        r_aff.font.italic = True

        emails = "Email: {steffi.nivedita, prathibhamishra}@bitm.edu.in, {appala.akeerthi, apagundirashmi, glikitha46, kapuharikareddy}@gmail.com"
        p_em = add_p(align=WD_ALIGN_PARAGRAPH.CENTER, space_before=1, space_after=12)
        r_em = p_em.add_run(emails)
        r_em.font.name = "Times New Roman"
        r_em.font.size = Pt(9)

        md_lines.append(f"**{authors}**  \n*{affil}*  \n{emails}\n")

    def add_abstract(abstract_text, index_terms):
        p_abs = add_p(space_before=6, space_after=4)
        r_lbl = p_abs.add_run("Abstract—")
        r_lbl.font.name = "Times New Roman"
        r_lbl.font.size = Pt(9)
        r_lbl.font.bold = True

        r_txt = p_abs.add_run(abstract_text)
        r_txt.font.name = "Times New Roman"
        r_txt.font.size = Pt(9)

        p_idx = add_p(space_before=2, space_after=12)
        r_idx_lbl = p_idx.add_run("Index Terms—")
        r_idx_lbl.font.name = "Times New Roman"
        r_idx_lbl.font.size = Pt(9)
        r_idx_lbl.font.bold = True

        r_idx_txt = p_idx.add_run(index_terms)
        r_idx_txt.font.name = "Times New Roman"
        r_idx_txt.font.size = Pt(9)

        md_lines.append(f"**Abstract**—{abstract_text}\n\n**Index Terms**—{index_terms}\n")

    def add_heading(num_str, title_str):
        p = doc.add_paragraph()
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p.paragraph_format.space_before = Pt(12)
        p.paragraph_format.space_after = Pt(6)
        r = p.add_run(f"{num_str}.  {title_str.upper()}")
        r.font.name = "Times New Roman"
        r.font.size = Pt(10)
        r.font.bold = True
        md_lines.append(f"\n## {num_str}. {title_str.upper()}\n")
        return p

    def add_subheading(letter_str, title_str):
        p = doc.add_paragraph()
        p.alignment = WD_ALIGN_PARAGRAPH.LEFT
        p.paragraph_format.space_before = Pt(6)
        p.paragraph_format.space_after = Pt(3)
        r = p.add_run(f"{letter_str}.  {title_str}")
        r.font.name = "Times New Roman"
        r.font.size = Pt(10)
        r.font.italic = True
        r.font.bold = True
        md_lines.append(f"\n### {letter_str}. {title_str}\n")
        return p

    def add_body(text, space_before=0, space_after=4):
        p = doc.add_paragraph()
        p.alignment = WD_ALIGN_PARAGRAPH.LEFT
        p.paragraph_format.space_before = Pt(space_before)
        p.paragraph_format.space_after = Pt(space_after)
        p.paragraph_format.line_spacing = 1.0
        p.paragraph_format.first_line_indent = Inches(0)
        r = p.add_run(text)
        r.font.name = "Times New Roman"
        r.font.size = Pt(9)
        r.font.color.rgb = RGBColor(0, 0, 0)
        md_lines.append(f"{text}\n")
        return p

    def add_equation(eq_text, eq_num):
        p = doc.add_paragraph()
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p.paragraph_format.space_before = Pt(5)
        p.paragraph_format.space_after = Pt(5)
        r_eq = p.add_run(eq_text)
        r_eq.font.name = "Times New Roman"
        r_eq.font.size = Pt(9)
        r_eq.font.italic = True

        r_num = p.add_run(f"    ({eq_num})")
        r_num.font.name = "Times New Roman"
        r_num.font.size = Pt(9)
        r_num.font.bold = True
        md_lines.append(f"\n$$\n{eq_text} \\tag{{{eq_num}}}\n$$\n")
        return p

    def add_figure(fig_filename, caption_text):
        fig_path = os.path.join(FIGURES_DIR, fig_filename)
        if not os.path.exists(fig_path):
            print(f"Warning: Figure not found at {fig_path}")
            return

        p_img = doc.add_paragraph()
        p_img.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p_img.paragraph_format.space_before = Pt(8)
        p_img.paragraph_format.space_after = Pt(3)
        r_img = p_img.add_run()
        r_img.add_picture(fig_path, width=Inches(5.9))

        p_cap = doc.add_paragraph()
        p_cap.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p_cap.paragraph_format.space_before = Pt(2)
        p_cap.paragraph_format.space_after = Pt(10)
        r_cap = p_cap.add_run(caption_text)
        r_cap.font.name = "Times New Roman"
        r_cap.font.size = Pt(8)
        r_cap.font.bold = True

        md_lines.append(f"\n![{caption_text}](figures/{fig_filename})\n*{caption_text}*\n")

    # ─────────────────────────────────────────────────────────────────────────
    # DOCUMENT ASSEMBLY
    # ─────────────────────────────────────────────────────────────────────────
    print("Writing Title and Author Header...")
    add_title("A Decision-Support Framework for Corridor Routing, Wagon Allocation and Demand Forecasting on a Representative Indian Railway Subgraph")
    add_author_block()

    print("Writing Abstract & Index Terms (247 words)...")
    abstract_text = (
        "Indian Railways transports over 1.5 billion tonnes of freight annually across congested "
        "broad-gauge trunk corridors. In the absence of programmatic access to live operational telemetry, computerized "
        "decision support requires transparent, reproducible, and computationally tractable algorithms for route pathfinding, "
        "disruption mitigation, and empty wagon distribution. This paper presents an empirical evaluation of the "
        "Autonomous Freight Intelligence System (AFIS) framework on a topology-checked 23-node, 33-corridor representative subgraph "
        "of the Indian Railways trunk network (506 Origin–Destination pairs with OpenStreetMap-derived track distances). We "
        "evaluate three modular components: (i) Dijkstra shortest-path routing and Yen’s loopless K-shortest-path algorithm (K=3) "
        "under parameterized weather impedance; (ii) a Google OR-Tools Mixed-Integer Linear Programming (MILP) formulation using "
        "SCIP for multi-commodity empty wagon allocation versus a deterministic greedy baseline across six standardized "
        "operational scenarios (50 to 500 wagons); and (iii) rolling-origin walk-forward demand forecasting across five "
        "freight commodities using 36 consecutive months of official Ministry of Railways data. Dijkstra pathfinding executes in a mean "
        "latency of 82.1 µs with 100% reference equivalence, while Yen’s algorithm achieves 286.0 µs mean latency with 99.6% alternative-path "
        "coverage. The MILP allocation model reduces empty wagon-kilometers by 5.42% to 15.15% across unconstrained scenarios, while in "
        "capacity-constrained yards (Scenario F) it deliberately incurs +16.40% empty repositioning to fulfill 235.5 additional tonnes "
        "across priorities, cutting penalized operational objective cost by 24.67%. Finally, Holt-Winters Exponential Smoothing demonstrates "
        "superior convergence reliability over SARIMAX (zero warnings versus 248 warning events across 110 fits, with 18 non-convergent) "
        "on short series. Limitations include subgraph abstraction and static allocation assumptions."
    )
    index_terms = (
        "Railway freight optimization, multi-criteria routing, Dijkstra algorithm, Yen’s K-shortest paths, "
        "environmental weather impedance, mixed-integer linear programming, empty wagon repositioning, "
        "OR-Tools SCIP, time-series forecasting, Holt-Winters ETS, Indian Railways."
    )
    add_abstract(abstract_text, index_terms)

    # ─────────────────────────────────────────────────────────────────────────
    # SECTION I: INTRODUCTION
    # ─────────────────────────────────────────────────────────────────────────
    print("Writing Section I: Introduction...")
    add_heading("I", "Introduction")
    add_body(
        "RAILWAY freight transportation serves as the primary logistical backbone for heavy industrial commodities "
        "in developing economies. Indian Railways (IR), carrying over 1,500 million tonnes of revenue freight annually, coordinates "
        "critical supply chains encompassing thermal coal, raw iron ore, cement, agricultural fertilizers, petroleum products, and finished "
        "steel [10]. The core of this operational volume traverses a heavily congested quadrangle connecting the major metropolitan "
        "economic hubs of Delhi, Mumbai, Chennai, and Kolkata/Howrah (the Golden Quadrilateral and its diagonals). These trunk routes carry "
        "over 55% of the national freight traffic while constituting less than 16% of total route kilometerage [10]. Under such extreme "
        "line capacity utilization, freight operations face compounding operational disruptions: seasonal environmental hazards (e.g., severe "
        "monsoon track washouts and coastal cyclones), scheduled maintenance track blocks, yard siding congestion, and persistent spatial "
        "imbalances between loaded freight movements and empty rolling stock repositioning [3], [6]."
    )
    add_body(
        "Historically, freight operations management in state-owned railway administrations has relied either on centralized, closed "
        "intranet systems—such as Indian Railways' Freight Operating Information System (FOIS) and Control Office Application (COA)—or "
        "on localized heuristics applied by section controllers and yard masters [10]. Commercial shippers and third-party logistics "
        "operators lack direct programmatic access to live internal telemetry, necessitating independent, evidence-grounded computational "
        "decision-support tools. However, prior proposals in the literature frequently suffer from two opposing deficiencies: they either "
        "present descriptive software architectures devoid of verifiable algorithmic benchmarks, or they formulate abstract optimization "
        "models on synthetic toy graphs that omit practical operational constraints, such as rolling stock commodity compatibility, station "
        "yard track holding limits, and algorithmic dispatch responsiveness [3], [5]."
    )
    add_body(
        "To address this challenge, this paper presents an empirical evaluation of the Autonomous Freight Intelligence System (AFIS), "
        "an open decision-support research framework designed for computerized railway freight optimization on representative Indian Railways "
        "broad-gauge topologies (Fig. 1). Rather than assuming access to confidential ministerial telemetry or proposing unvalidated black-box "
        "controllers, AFIS evaluates concrete, transparent mathematical formulations across three foundational functional modules:\n"
        "1. Multi-Criteria Corridor and Weather-Resilient Routing: Graph-theoretic shortest-path and loopless alternative pathfinding evaluated across all 506 Origin–Destination (O–D) pairs of a topology-checked 23-node representative trunk broad-gauge network under parameterized environmental weather impedance.\n"
        "2. Rolling Stock Fleet Allocation and Empty Wagon Balancing: An exact SCIP Mixed-Integer Linear Programming (MILP) model formulated in Google OR-Tools to minimize empty wagon-kilometer waste and unfulfilled demand penalties under strict wagon-commodity compatibility and station yard buffer limits.\n"
        "3. Econometric Commodity Demand Forecasting: Chronological rolling-origin walk-forward backtesting comparing Seasonal-Naive, Holt-Winters Exponential Smoothing (ETS), and Box-Jenkins SARIMAX time-series models on 36 consecutive months of freight loading statistics from official government open data portals."
    )
    add_body(
        "Importantly, AFIS operates in this research investigation as an independent algorithmic decision-support and simulation model evaluated "
        "on a representative subgraph without direct connections to proprietary Indian Railways FOIS/COA databases or on-train GPS transponders; "
        "operational tracking is evaluated via discrete kinematic progression simulation and event-checkpoint logic. Live operational validation on production "
        "railway dispatch systems remains future work."
    )

    add_figure("fig1_system_workflow.png", "Fig. 1. AFIS Modular Decision-Support Architecture and Computational Workflow")

    add_body(
        "The remainder of this manuscript is organized as follows: Section II surveys related work in railway routing, rolling stock distribution, "
        "and time-series forecasting. Section III formalizes our four research questions and specific scientific contributions. Section IV details "
        "the system model, mathematical formulations, and experimental protocols. Section V describes the experimental setup. Section VI presents "
        "comprehensive empirical results across all benchmark suites. Section VII discusses operational trade-offs, solver scalability, and econometric "
        "model stability. Section VIII transparently analyzes threats to validity and operational boundaries. Section IX concludes the paper with directions for future work."
    )

    # ─────────────────────────────────────────────────────────────────────────
    # SECTION II: RELATED WORK
    # ─────────────────────────────────────────────────────────────────────────
    print("Writing Section II: Related Work...")
    add_heading("II", "Related Work")
    add_subheading("A", "Railway Network Routing and Alternative Path Algorithms")
    add_body(
        "Shortest-path computation on railway networks forms the cornerstone of train pathing, blocking, and dispatching [1], [3]. "
        "Classical implementations rely on Dijkstra’s labeling algorithm [1] or the Bellman-Ford algorithm for single-criterion distance "
        "minimization. However, real-world railway dispatching requires multi-criteria routing incorporating track occupancy, speed restrictions, "
        "and environmental risk factors [5]. When primary corridors suffer scheduled maintenance blocks or severe weather washouts, dispatchers "
        "require loopless alternative detours. The canonical method for generating alternative routes without topological cycles is Yen’s "
        "K-shortest loopless paths algorithm [2]. Yen's algorithm avoids cyclic looping through systematic spur-node branching and temporary "
        "edge/vertex exclusions. While alternative pathfinding has been surveyed in multimodal road logistics, its empirical execution latency, "
        "alternative-path coverage, and distance dilation ratios on national-scale broad-gauge railway topologies remain underexplored [11]."
    )

    add_subheading("B", "Rolling Stock Allocation and Empty Wagon Repositioning")
    add_body(
        "The empty car distribution problem (ECDP) represents one of the largest controllable operating expenses in freight railroading [6]. "
        "Due to geographical imbalances between raw material extraction hubs (e.g., coal and iron ore mines in eastern India) and consumer "
        "demand centers, wagons frequently return empty. Early studies formalized ECDP as minimum-cost network flow problems [4]. However, "
        "practical broad-gauge operations introduce hard operational restrictions: (i) specialized rolling stock cannot carry incompatible "
        "cargo (e.g., open hopper wagons cannot haul bulk petroleum); (ii) station yards possess finite track capacities, creating bottleneck "
        "spillover when excessive wagons dwell simultaneously; and (iii) unmet freight demand incurs severe industrial penalties [6], [12]. "
        "Cordeau et al. [3] and Lusby et al. [5] demonstrated that Mixed-Integer Programming (MIP) provides rigorous global optimality guarantees "
        "compared to greedy heuristic dispatching. Modern solvers, such as SCIP within Google OR-Tools [7], [13], enable exact solving of "
        "medium-scale combinatorial allocation models, yet empirical sensitivity under varying fleet constraints requires systematic quantification."
    )

    add_subheading("C", "Freight Demand Forecasting in Railway Systems")
    add_body(
        "Accurate demand forecasting enables proactive rolling stock pre-positioning and corridor capacity reservation [8]. Classical "
        "railway planning literature frequently employs econometric time-series models, including Autoregressive Integrated Moving Average "
        "(ARIMA) and Holt-Winters Exponential Smoothing (ETS) [8], [9]. While deep learning models (e.g., LSTM and Transformer architectures) "
        "have gained traction in high-frequency passenger traffic, macro-level freight loading statistics published by government agencies "
        "typically exhibit low-frequency, short-duration time horizons (e.g., 24 to 48 monthly observations) [14]. Hyndman and Athanasopoulos [8] "
        "emphasized that on short macroeconomic series, complex multi-parameter models risk severe parameter over-fitting and optimization "
        "divergence, positioning classical statistical and exponential smoothing techniques as more robust benchmarks."
    )

    add_subheading("D", "Kinematic Simulation and Transit-Time Estimation")
    add_body(
        "Simulation modeling provides a risk-free computational environment to evaluate train movements, headway interactions, and timetable "
        "stability before field implementation [15], [16]. Microscopic simulation frameworks explicitly model interlocking logic, block signaling, "
        "and locomotive traction dynamics [15]. For high-level decision support on strategic freight networks where block-level interlocking data "
        "is unavailable, discrete kinematic progression models provide computational tractability [16]. By anchoring progression to fixed time "
        "origins and deterministic pseudo-random number generators, kinematic simulations allow reproducible evaluation of journey runtimes "
        "and corridor congestion without the computational overhead of microscopic multi-body physics [15]."
    )

    # ─────────────────────────────────────────────────────────────────────────
    # SECTION III: RESEARCH QUESTIONS AND CONTRIBUTIONS
    # ─────────────────────────────────────────────────────────────────────────
    print("Writing Section III: Research Questions and Contributions...")
    add_heading("III", "Research Questions and Contributions")
    add_body(
        "To address the gaps identified in the literature, this paper investigates four primary research questions:\n"
        "• RQ1 (Environmental Routing Resiliency): How does a parameterized environmental weather-impedance formulation alter freight journey durations, edge traversal costs, and corridor detour selections across trunk broad-gauge rail corridors compared to static distance-minimizing Dijkstra pathfinding?\n"
        "• RQ2 (Alternative Route Viability and Computational Scaling): What computational latency, scaling behavior, and loopless alternative path coverage does Yen’s K-shortest-path algorithm (K=3) achieve across the complete all-pairs matrix of a topology-checked 23-node representative Indian Railways network?\n"
        "• RQ3 (Fleet Allocation Efficiency and Constraint Sensitivity): How does an exact Google OR-Tools SCIP Mixed-Integer Linear Programming formulation compare against a deterministic greedy baseline across diverse fleet sizes, commodity classes, and yard capacity constraints in terms of empty wagon-kilometer waste, unmet demand, and runtime?\n"
        "• RQ4 (Econometric Demand Forecasting Stability): What comparative forecasting accuracy (MAE, RMSE, zero-safe MAPE) and numerical convergence stability do Seasonal-Naive, Holt-Winters ETS, and SARIMAX demonstrate under strictly chronological rolling-origin walk-forward backtesting on real-world Indian Railways commodity loading series?"
    )
    add_body(
        "Scientific Contributions:\n"
        "1. Empirical Benchmarking on Topology-Checked Subgraph: We construct a topology-checked 23-station, 33-corridor representative subgraph of the Indian broad-gauge railway network with OpenStreetMap-derived track distances, evaluating 506 O–D pairs with 100% reachability and verifying production Dijkstra against an independent reference implementation.\n"
        "2. Multi-Criteria Impedance and Detour Analysis: We formulate and evaluate a dynamic weather-impedance edge-weighting model within AFIS, providing mathematical proof of scalar penalty invariance under uniform alerts and deriving the analytical threshold multiplier (m* = 1 + 415/263 approx 2.578) at which an alternate broad-gauge mainline (+415 km detour via Pune–Nagpur–Bhopal–Agra–Delhi) becomes cost-equivalent to the primary Western corridor; dynamic rerouting is demonstrated under severe disruption testing (m=10.0).\n"
        "3. Exact MILP Allocation Model and Trade-off Discovery: We formalize a SCIP MILP allocation model incorporating Indian Railways wagon classifications (BOXN, BOBR, BCNA, BFNSM, BTPN) and yard constraints. We uncover an essential operational trade-off in capacity-constrained yards (Scenario F) where the optimal solver deliberately incurs 3,545 additional empty repositioning wagon-km (+16.40%) to fulfill 235.5 additional tonnes of freight across demand priorities (+56.3 t High, +56.8 t Medium, +122.4 t Low; Critical demand 100% satisfied by both methods), reducing total penalized operational objective cost by 24.67% (513,955 penalty points saved).\n"
        "4. Econometric Stability vs. Accuracy Analysis on Public Freight Data: Using 36 months of official Ministry of Railways data from data.gov.in, we provide a chronological walk-forward evaluation demonstrating that while SARIMAX achieves lower numerical MAPE across commodities, Holt-Winters ETS provides superior convergence reliability on short series (zero warnings across 110 fits vs. 248 total warning events across 4 distinct categories, with 18 non-convergent fits, in SARIMAX), while explaining the mathematical mechanism behind the apparent 0.00% error on POL series.\n"
        "5. Open Science and Reproducibility: All benchmark scripts, processed datasets, and figure generation routines are documented with explicit mathematical specifications; research code and data are available upon reasonable request from the corresponding author."
    )

    # ─────────────────────────────────────────────────────────────────────────
    # SECTION IV: SYSTEM MODEL AND METHODOLOGY
    # ─────────────────────────────────────────────────────────────────────────
    print("Writing Section IV: System Model and Methodology...")
    add_heading("IV", "System Model and Methodology")
    add_subheading("A", "Railway Graph Topology and Route-Cost Formulation")
    add_body(
        "We model the broad-gauge freight rail network as an undirected, weighted graph:"
    )
    add_equation("G = (V, E, d)", "1")
    add_body(
        "where V represents the set of N = |V| = 23 major railway junction terminals, E denotes the set of M = |E| = 33 physical "
        "rail corridors (corresponding to 66 directed edges in the adjacency matrix), and d: E -> R+ defines the physical track distance "
        "in track-kilometers derived from OpenStreetMap rail centerline data between junction yard centroids [11].\n"
        "The vertex set V encompasses: Mumbai, Surat, Ahmedabad, Pune, Delhi, Agra, Jaipur, Bhopal, Nagpur, Raipur, Bilaspur, "
        "Hyderabad, Vijayawada, Vizag, Bhubaneswar, Chennai, Bengaluru, Mysuru, Coimbatore, Lucknow, Varanasi, Patna, and Howrah.\n"
        "The complete Origin–Destination matrix evaluates all ordered pairs:"
    )
    add_equation("P = {(u, v) in V x V | u != v},    |P| = |V| x (|V| - 1) = 23 x 22 = 506", "2")
    add_body("The physical route distance along a path p = (v_0, v_1, ..., v_k) is:")
    add_equation("D(p) = sum_{i=1}^k d(v_{i-1}, v_i)", "3")
    add_body(
        "Freight transit duration is estimated using an assumed operational planning average freight speed baseline v_avg = 25 km/h [10]:"
    )
    add_equation("T(p) = D(p) / v_avg = D(p) / 25    [hours]", "4")
    add_body(
        "We emphasize that T(p) represents an assumed parametric kinematic estimate based on official Indian Railways operational planning statistics [10], "
        "rather than an observed telemetry or scheduled timetable runtime."
    )

    add_figure("fig2_topology_and_corridors.png", "Fig. 2. Representative Indian Railways Broad-Gauge Trunk Network (23 Hubs, 33 Corridors, 66 Directed Edges)")

    add_subheading("B", "Environmental Weather-Impedance Formulation")
    add_body(
        "To account for adverse weather conditions (e.g., heavy monsoon downpours, severe crosswinds, and localized flooding) that impose "
        "mandatory speed restrictions or corridor closures, we introduce an environmental impedance parameter omega >= 0. The generalized "
        "traversal cost c(u, v) for corridor (u, v) in E is formulated as:"
    )
    add_equation("c(u, v) = d(u, v) x (1 + omega_{u,v})", "5")
    add_body(
        "where omega_{u,v} >= 0 represents a synthetic scenario parameter reflecting generalized traversal friction and operational delay risk.\n"
        "Mathematical Invariance Under Uniform Regional Weather: When a uniform weather impedance factor omega_{u,v} = omega_bar is applied "
        "across all corridors in graph G, the path minimization problem becomes:"
    )
    add_equation("arg min_{p in P_{s,t}} sum_{e in p} c(e) = arg min_{p in P_{s,t}} (1 + omega_bar) sum_{e in p} d(e)", "6")
    add_body(
        "Since (1 + omega_bar) > 0 is a strictly positive scalar constant, multiplying all edge weights by (1 + omega_bar) preserves "
        "the exact ordering of path costs. Consequently, the optimal path sequence p* is identical to the baseline shortest path for all "
        "506 O–D pairs, while total traversal costs and simulated transit times scale strictly by (1 + omega_bar): baseline clear (omega = 0.0), "
        "moderate environmental alert (omega = 0.25, +25% transit time), and severe monsoon alert (omega = 0.50, +50% transit time).\n"
        "Localized Mainline Disruption and Rerouting Sensitivity: Under localized track washouts, an affected corridor (u*, v*) is assigned "
        "a disruption multiplier m > 1:"
    )
    add_equation("c(u*, v*) = d(u*, v*) x m", "7")
    add_body(
        "For example, along the Western Railway trunk connecting Mumbai Central to Delhi Junction (d_1 = 1,464 km via Surat, Ahmedabad, and Jaipur), "
        "the shortest alternate broad-gauge route via Central Railway traverses the interior mainline: Mumbai -> Pune -> Nagpur -> Bhopal -> Agra -> Delhi "
        "(d_2 = 1,879 km, +415 km detour). The disrupted link is Mumbai–Surat (d_link = 263 km). Cost equality between the two corridors occurs at:"
    )
    add_equation("1,464 + 263(m* - 1) = 1,879  ==>  263(m* - 1) = 415  ==>  m* = 1 + 415/263 approx 2.578", "8")
    add_body(
        "Analytically, at m = m* approx 2.578, both routes have identical total traversal cost (1,879 km); the strict route selection at this exact "
        "boundary depends on solver tie-breaking logic and numerical precision. For m < 2.578, the router strictly favors the Western trunk. "
        "In our empirical benchmark test suite, severe obstruction is evaluated at m = 10.0, observing an executed dynamic detour across Central Railway (+415 km)."
    )

    add_subheading("C", "Dijkstra and Yen’s K-Shortest-Path Evaluation")
    add_body(
        "1. Dijkstra Shortest Path: Given origin s and destination t, Dijkstra’s algorithm determines the path p* = arg min_{p in P_{s,t}} sum_{e in p} c(e) using a priority queue.\n"
        "2. Yen’s Loopless K-Shortest Paths: To generate K loopless alternative paths (p_1, ..., p_K) sorted by ascending cost, Yen’s algorithm [2] operates iteratively:\n"
        "• Path p_1 is computed via Dijkstra.\n"
        "• For k = 2 to K, the algorithm iterates through each vertex v_i (the spur node) along the prefix root path p_{k-1}[0 ... i]:"
    )
    add_equation("E_temp = E \\ {(v_i, v_{i+1}) | p_j[0 ... i] = p_{k-1}[0 ... i],  forall j < k}", "9")
    add_equation("V_temp = V \\ {v_0, v_1, ..., v_{i-1}}", "10")
    add_body(
        "• A spur path from v_i to t is computed on G_temp = (V_temp, E_temp).\n"
        "• If valid, the candidate path p_cand = p_{k-1}[0 ... i] + p_spur is added to heap B. The lowest-cost loopless path in B becomes p_k."
    )

    add_subheading("D", "Wagon-Allocation Mixed-Integer Linear Program and Greedy Baseline")
    add_body(
        "Let W be the set of available repositionable freight wagons and D be the set of active freight demand requests. Each wagon w in W possesses "
        "payload capacity C_w (tonnes), type T_w in {BOXN, BCNA, BFNSM, BTPN, BOBR}, and initial location s_w in V. Each demand request d in D "
        "specifies cargo commodity M_d, source o_d, destination e_d, requested tonnage Q_d, and priority pi_d in {critical, high, medium, low}."
    )
    add_body(
        "1) Rolling Stock Eligibility and Compatibility: A binary compatibility indicator alpha_{w,d} in {0, 1} is determined from the Indian Railways operational matrix:"
    )
    add_equation("alpha_{w,d} = 1 if T_w in Omega(M_d) and dist(s_w, o_d) < infinity and dist(o_d, e_d) < infinity, else 0", "11")
    add_body(
        "where Omega(coal) = {BOXN, BOBR}, Omega(iron ore) = {BOXN, BOBR}, Omega(cement) = {BCNA}, Omega(fertilizer) = {BCNA}, Omega(steel) = {BFNSM}, and Omega(petroleum) = {BTPN}."
    )
    add_body(
        "2) MILP Mathematical Formulation: Define decision variables x_{w,d} in {0, 1} (binary assignment) and u_d >= 0 (continuous unmet tonnage slack in metric tonnes [t]). "
        "The Google OR-Tools SCIP MILP minimizes an explicit scalarized multi-criteria penalty function Z:"
    )
    add_equation("min Z = sum_{w in W} sum_{d in D} (beta_dist d_{w,d}^empty + beta_weather W_{orig(d)}) x_{w,d} + sum_{d in D} P(pi_d) u_d", "12")
    add_body(
        "where d_{w,d}^empty = dist(s_w, o_d) is empty haulage distance in wagon-kilometers [wagon-km]; beta_dist = 1.0 penalty points / wagon-km; "
        "W_{orig(d)} in [0, 10] is origin environmental risk weighted by beta_weather = 5.0 penalty points / risk unit; and P(pi_d) denotes unmet "
        "demand penalty in penalty points per unfulfilled tonne [points/t]: P(critical) = 10,000, P(high) = 5,000, P(medium) = 2,000, and P(low) = 1,000.\n"
        "In operational scenarios where weather alerts are absent (including Scenario F), omega = 0 and W_{orig(d)} = 0, so the weather term evaluates to zero.\n"
        "Importantly, Z is an experimental objective score measured in dimensionless penalty points, designed to establish operational trade-offs rather "
        "than financial expenditures or observed carrier tariffs. The dimensional trade-off ratio:"
    )
    add_equation("rho(pi_d) = P(pi_d) / beta_dist in [1,000,  10,000]  [wagon-km / tonne]", "13")
    add_body(
        "formalizes that railway operations are willing to incur between 1,000 and 10,000 wagon-km of empty repositioning to fulfill one tonne of freight rather than forfeit demand.\n"
        "Subject to the following operational constraints:"
    )
    add_equation("sum_{d in D} x_{w,d} <= 1,    forall w in W    [Single Assignment]", "14")
    add_equation("sum_{w in W} C_w x_{w,d} + u_d >= Q_d,    forall d in D    [Demand Fulfillment]", "15")
    add_equation("sum_{w in W: s_w != s} sum_{d in D: o_d = s} x_{w,d} <= max(0, Y_s - I_s),    forall s in V    [Yard Buffer]", "16")
    add_body(
        "where Y_s is physical yard holding capacity and I_s is baseline inventory. In the implemented model, (16) functions as a static inbound "
        "repositioning buffer: it restricts empty wagons moving into station s from other locations to serve demands originating at s. It does not "
        "track loaded arrivals terminating at s, does not credit departing wagons with freeing yard space, and does not model time-indexed yard occupancy."
    )
    add_equation("sum_{w in W} C_w x_{w,d} <= Q_d + max_{w in W} C_w,    forall d in D    [Over-Allocation Bound]", "17")
    add_equation("x_{w,d} <= alpha_{w,d},    forall w in W, forall d in D    [Compatibility & Connectivity]", "18")
    add_body(
        "Discrete Wagon Payload and Demand Fulfillment Semantics: Rolling stock payload capacities C_w are indivisible physical parameters (e.g., "
        "58.0 t for BOXN, 60.0 t for BCNA, 62.0 t for BFNSM, 64.0 t for BTPN, 56.0 t for BOBR, with +/-2 t variation per wagon). Because wagons "
        "cannot be fractionally subdivided across disparate demands, assigning discrete wagons to satisfy customer order Q_d can cause assigned nominal "
        "payload capacity sum_{w in W} C_w x_{w,d} to exceed requested demand Q_d by at most one wagon capacity (enforced by constraint (17)). In Scenario F, "
        "this discrete assignment results in 453.3 t of nominal wagon capacity assigned beyond requested demand across partially loaded wagons. Crucially, "
        "the reported fulfilled tonnage does not credit this unutilized space: the post-solve reporting logic in afis-ml/services/allocation.py evaluates "
        "actual demand served as strictly F_d = min(Q_d, sum_{w in W} C_w x_{w,d}) and unmet demand as U_d = max(0, Q_d - F_d). Consequently, reported "
        "fulfilled tonnage (4,457.7 t in Scenario F) and reported unmet tonnage (498.4 t) sum identically to total requested demand (4,956.1 t), confirming "
        "that reported fulfillment represents strictly actual commercial freight served rather than nominal vehicle capacity.\n"
        "3) Deterministic Greedy Baseline: Demands are ordered by descending priority pi_d, breaking ties deterministically by request ID. "
        "For each demand d, candidate wagons satisfying compatibility (alpha_{w,d} = 1) and yard capacity are sorted ascending by empty haulage distance d_{w,d}^empty, "
        "then descending by capacity C_w. Wagons are greedily assigned until demand Q_d is satisfied or candidate wagons are exhausted."
    )

    add_subheading("E", "Demand-Forecasting Methods")
    add_body(
        "To evaluate demand prediction across major freight commodity streams, we evaluate three time-series methods:\n"
        "1. Seasonal-Naive Baseline: Projects the observation from the corresponding season of the preceding year (s = 12 months):"
    )
    add_equation("y_hat_{t+h} = y_{t+h - 12}", "19")
    add_body(
        "2. Holt-Winters Exponential Smoothing (ETS): Implements an additive damped trend and additive seasonal component:"
    )
    add_equation("y_hat_{t+h} = l_t + sum_{i=1}^h phi^i b_t + s_{t+h - 12}", "20")
    add_body(
        "with smoothing parameters alpha, beta, gamma in (0, 1) and damping parameter phi in (0, 1) optimized via maximum likelihood.\n"
        "3. SARIMAX Model: Formulated as (p, d, q) x (P, D, Q)_s:"
    )
    add_equation("Phi_P(B^12) phi_p(B) (1 - B)^d (1 - B^12)^D y_t = Theta_Q(B^12) theta_q(B) epsilon_t", "21")
    add_body(
        "configured with orders (1, 1, 0) x (0, 1, 1)_{12}.\n"
        "Rolling-Origin Walk-Forward Backtesting Protocol: Evaluation enforces strict chronological splits without lookahead leakage. "
        "Given series length N = 36 months and minimum training length N_0 = 24 months, models forecast h-steps ahead to predict target y_{N_0 + k + h}. "
        "The Absolute Percentage Error (APE_f) for fold f is evaluated using the zero-safe piecewise formulation implemented in afis-ml/services/forecasting.py:"
    )
    add_equation("APE_f = |y_f - y_hat_f| / |y_f|  if |y_f| >= 10^-6,  else 0 if |y_hat_f| < 10^-6,  else |y_hat_f| / max(1.0, y_bar)", "22")
    add_body(
        "where y_bar is the mean actual loading, and 1.0 MT serves as a physical scale normalizer for zero-activity periods. The Mean Absolute Percentage Error "
        "is MAPE = (100% / F) sum_{f=1}^F APE_f. Because all monthly loadings in our empirical dataset satisfy y_f >= 3.6 MT >> 10^-6, the first branch holds strictly for all folds, matching standard canonical MAPE."
    )

    # ─────────────────────────────────────────────────────────────────────────
    # SECTION V: EXPERIMENTAL SETUP
    # ─────────────────────────────────────────────────────────────────────────
    print("Writing Section V: Experimental Setup...")
    add_heading("V", "Experimental Setup")
    add_body(
        "• Hardware Platform: Apple Silicon M-series (8-core CPU, 16 GB unified RAM), macOS Darwin 24.6.0.\n"
        "• Software Runtime: Node.js v25.9.0 (V8 engine v13.2) for network graph routing, Yen’s K-SP, and kinematic progression; Python 3.13.2 with Google OR-Tools v9.11 (SCIP 9.0 backend) and statsmodels v0.14.4 for mathematical programming and econometric forecasting.\n"
        "• Timing Measurement: High-resolution monotonic timers (performance.now() in Node.js and time.perf_counter() in Python).\n"
        "• Data Provenance: Historical freight traffic derived from the Ministry of Railways, Government of India (data.gov.in Resource ID: 9ef84268-d588-465a-a308-a864a43d0070), covering 36 consecutive calendar months (April 2021 to March 2024 inclusive).\n"
        "• Graph Topology: Topology-checked 23 junction nodes, 33 physical corridors, 66 directed edges. All track distances are derived from OpenStreetMap rail centerlines between major junction yards [11].\n"
        "• Synthetic Operational Scenario Matrices: Scenarios A through F are synthetic operational benchmark instances generated to systematically test allocation scaling under varying fleet sizes (50 to 500 wagons), demand volumes (10 to 100 orders), and yard buffer limits under controlled, reproducible conditions. Scenario F was generated with pseudo-random seed=505."
    )

    # ─────────────────────────────────────────────────────────────────────────
    # SECTION VI: RESULTS
    # ─────────────────────────────────────────────────────────────────────────
    print("Writing Section VI: Results...")
    add_heading("VI", "Results")
    add_subheading("A", "Routing Algorithmic Latency and Scalability (All-Pairs 506 O-D Benchmark)")
    add_body(
        "Table I presents the empirical execution latency across all 506 O–D pairs, evaluated against an independent reference Dijkstra implementation and audited for loopless traversal."
    )

    # Table I
    p_t1_cap = add_p("Table I. Algorithmic Execution Latency Statistics Across 506 Rail O–D Pairs", align=WD_ALIGN_PARAGRAPH.CENTER, space_before=6, space_after=2)
    p_t1_cap.runs[0].font.size = Pt(8)
    p_t1_cap.runs[0].font.bold = True
    md_lines.append("\n**Table I. Algorithmic Execution Latency Statistics Across 506 Rail O–D Pairs**\n")

    t1_data = [
        ["Metric Dimension", "Production Dijkstra", "Reference Dijkstra", "Yen’s K-SP (K=3)", "Kinematic Progression"],
        ["Sample Evaluations", "506 pairs", "506 pairs", "506 pairs", "2,530 runs"],
        ["Mean Latency", "82.1 µs (0.082 ms)", "81.8 µs (0.082 ms)", "286.0 µs (0.286 ms)", "26.6 µs (0.027 ms)"],
        ["95th Percentile (P95)", "142.0 µs (0.142 ms)", "141.5 µs (0.142 ms)", "495.0 µs (0.495 ms)", "30.7 µs (0.031 ms)"],
        ["Distance Mismatches", "0 (0.00%)", "Reference Base", "—", "—"],
        ["Continuity Failures", "0 (0.00%)", "0 (0.00%)", "0 (0.00%)", "0 (0.00%)"],
        ["Loopless Traversal Failures", "0 (0.00%)", "0 (0.00%)", "0 (0.00%)", "0 (0.00%)"],
        ["Monotonicity Failures (d1 <= d2 <= d3)", "—", "—", "0 (0.00%)", "—"],
        ["Network Reachability", "506 / 506 (100.0%)", "506 / 506 (100.0%)", "504 / 506 (99.6%)", "506 / 506 (100.0%)"],
    ]

    t1 = doc.add_table(rows=len(t1_data), cols=len(t1_data[0]))
    t1.alignment = WD_TABLE_ALIGNMENT.CENTER
    set_table_borders(t1)

    for r_idx, row in enumerate(t1_data):
        r_row = t1.rows[r_idx]
        set_row_cant_split(r_row)
        if r_idx == 0:
            set_table_header(r_row)
        for c_idx, val in enumerate(row):
            cell = t1.cell(r_idx, c_idx)
            cell.text = val
            p = cell.paragraphs[0]
            p.alignment = WD_ALIGN_PARAGRAPH.CENTER if c_idx > 0 else WD_ALIGN_PARAGRAPH.LEFT
            p.paragraph_format.space_before = Pt(2)
            p.paragraph_format.space_after = Pt(2)
            p.paragraph_format.line_spacing = 1.0
            r = p.runs[0]
            r.font.name = "Times New Roman"
            r.font.size = Pt(8)
            if r_idx == 0:
                r.font.bold = True
                set_cell_background(cell, "F1F5F9")
            set_cell_margins(cell, top=60, bottom=60, left=100, right=100)

    md_lines.append("| " + " | ".join(t1_data[0]) + " |")
    md_lines.append("| " + " | ".join(["---"] * len(t1_data[0])) + " |")
    for row in t1_data[1:]:
        md_lines.append("| " + " | ".join(row) + " |")
    md_lines.append("\n")

    add_body(
        "As documented in Table I and visualized in Fig. 3, production Dijkstra executes in a mean of 82.1 µs with 100% equivalence to the reference solver. "
        "This confirms implementation correctness against the reference priority queue, while the underlying distances reflect OpenStreetMap rail alignments. "
        "Yen’s algorithm achieves a mean latency of 286.0 µs (P95 = 495.0 µs) with 99.6% alternative path coverage (504/506 pairs). Exactly two pairs "
        "terminating at degree-1 stub spurs lack a third loopless physical corridor. The kinematic progression resolves in 26.6 µs with bitwise "
        "repeatability when anchored with an explicit baseTime. Both routing procedures exhibit low computational latency on the evaluated 23-node subgraph; "
        "live operational validation in full dispatch environments remains future work.", space_before=4
    )

    add_figure("fig3_routing_latencies.png", "Fig. 3. Algorithmic Execution Latency Comparison Across Evaluated Solvers")

    add_subheading("B", "Alternative Path Detour Dilation and Continuity Verification (Yen K=3)")
    add_body(
        "Across the 504 valid pairs:\n"
        "• Coverage: 504/506 pairs (99.6%) successfully return three distinct loopless alternative paths.\n"
        "• Detour Distance Ratio (d_k / d_1):\n"
        "  - Second-shortest path (K=2): Mean detour ratio is 1.7656 (+76.56% additional distance).\n"
        "  - Third-shortest path (K=3): Mean detour ratio is 2.1684 (+116.84% additional distance)."
    )

    add_subheading("C", "Environmental Impedance Routing and Localized Obstruction Case Study")
    add_body(
        "Table II details network-wide transit duration inflation under uniform weather impedance, alongside the localized Mumbai–Delhi corridor obstruction case study."
    )

    # Table II
    p_t2_cap = add_p("Table II. Environmental Weather Impedance and Localized Corridor Obstruction", align=WD_ALIGN_PARAGRAPH.CENTER, space_before=6, space_after=2)
    p_t2_cap.runs[0].font.size = Pt(8)
    p_t2_cap.runs[0].font.bold = True
    md_lines.append("\n**Table II. Environmental Weather Impedance and Localized Corridor Obstruction**\n")

    t2_data = [
        ["Scenario Parameter", "Impedance Factor (ω)", "Path Sequence Changed", "Mean Transit Time (h)", "Network Total Transit (h)"],
        ["Baseline Clear", "ω = 0.0", "Reference (0/506 changed)", "51.82 h", "26,222.8 h"],
        ["Moderate Alert", "ω = 0.25", "0 / 506 changed (0.0%)", "64.78 h (+25.0%)", "32,778.7 h"],
        ["Severe Monsoon", "ω = 0.50", "0 / 506 changed (0.0%)", "77.74 h (+50.0%)", "39,334.6 h"],
    ]

    t2 = doc.add_table(rows=len(t2_data), cols=len(t2_data[0]))
    t2.alignment = WD_TABLE_ALIGNMENT.CENTER
    set_table_borders(t2)

    for r_idx, row in enumerate(t2_data):
        r_row = t2.rows[r_idx]
        set_row_cant_split(r_row)
        if r_idx == 0:
            set_table_header(r_row)
        for c_idx, val in enumerate(row):
            cell = t2.cell(r_idx, c_idx)
            cell.text = val
            p = cell.paragraphs[0]
            p.alignment = WD_ALIGN_PARAGRAPH.CENTER if c_idx > 0 else WD_ALIGN_PARAGRAPH.LEFT
            p.paragraph_format.space_before = Pt(2)
            p.paragraph_format.space_after = Pt(2)
            p.paragraph_format.line_spacing = 1.0
            r = p.runs[0]
            r.font.name = "Times New Roman"
            r.font.size = Pt(8)
            if r_idx == 0:
                r.font.bold = True
                set_cell_background(cell, "F1F5F9")
            set_cell_margins(cell, top=60, bottom=60, left=100, right=100)

    md_lines.append("| " + " | ".join(t2_data[0]) + " |")
    md_lines.append("| " + " | ".join(["---"] * len(t2_data[0])) + " |")
    for row in t2_data[1:]:
        md_lines.append("| " + " | ".join(row) + " |")
    md_lines.append("\n")

    add_body(
        "Localized Mainline Rerouting Case Study:\n"
        "• Corridor Tested: Mumbai Central to Delhi Junction (Western Railway trunk route).\n"
        "• Clear Weather Path: Mumbai -> Surat -> Ahmedabad -> Jaipur -> Delhi (Total distance: 1,464 km, modelled transit duration: 58.6 h).\n"
        "• Localized Disruption: Severe track obstruction applied to Mumbai <-> Surat (d_link = 263 km).\n"
        "• Analytical Equality Threshold: At multiplier m* = 1 + 415/263 approx 2.578, detour cost via Central Railway matches primary trunk cost.\n"
        "• Empirical Disruption Test (m = 10.0): Under severe obstruction testing, the algorithm selects the alternate mainline: "
        "Mumbai -> Pune -> Nagpur -> Bhopal -> Agra -> Delhi (Total distance: 1,879 km, modelled transit duration: 75.2 h), producing an observed "
        "detour of +415 km (+28.35%), maintaining 100% loopless broad-gauge connectivity (Fig. 4).", space_before=4
    )

    add_figure("fig4_weather_detour_impact.png", "Fig. 4. Environmental Impedance Impact on Transit Time & Corridor Detours")

    add_subheading("D", "Fleet Allocation Optimization (OR-Tools SCIP MILP vs. Greedy Baseline)")
    add_body(
        "Table III presents the comparative performance across six standardized operational scenario matrices."
    )

    # Table III
    p_t3_cap = add_p("Table III. Wagon Allocation Benchmark: Google OR-Tools SCIP MILP vs. Deterministic Greedy", align=WD_ALIGN_PARAGRAPH.CENTER, space_before=6, space_after=2)
    p_t3_cap.runs[0].font.size = Pt(8)
    p_t3_cap.runs[0].font.bold = True
    md_lines.append("\n**Table III. Wagon Allocation Benchmark: Google OR-Tools SCIP MILP vs. Deterministic Greedy**\n")

    t3_data = [
        ["Scenario Identifier", "Wagons (W)", "Demands (D)", "Greedy Empty-km", "MILP Empty-km", "Empty-km Savings", "Greedy Fulfilled", "MILP Fulfilled", "Greedy Time", "MILP Time", "Solver Status"],
        ["Scenario A (Small)", "50", "10", "28,556.0 km", "24,229.0 km", "+15.15%", "1,872.1 t", "1,966.6 t", "0.21 ms", "64.80 ms", "OPTIMAL"],
        ["Scenario B (Medium)", "100", "25", "24,357.0 km", "23,038.0 km", "+5.42%", "2,824.1 t", "2,939.3 t", "0.58 ms", "90.73 ms", "OPTIMAL"],
        ["Scenario C (Large)", "250", "50", "49,291.0 km", "44,143.0 km", "+10.44%", "8,130.3 t", "8,392.1 t", "2.52 ms", "1,757.02 ms", "OPTIMAL"],
        ["Scenario D (Stress)", "500", "100", "41,306.0 km", "38,936.0 km", "+5.74%", "16,207.3 t", "16,886.8 t", "10.12 ms", "3,192.02 ms", "OPTIMAL"],
        ["Scenario E (Deficit)", "100", "35", "62,139.0 km", "52,871.0 km", "+14.91%", "5,026.9 t", "5,225.0 t", "0.63 ms", "114.67 ms", "OPTIMAL"],
        ["Scenario F (Yard Lim)", "150", "30", "21,622.0 km", "25,167.0 km", "-16.40%", "4,222.2 t", "4,457.7 t", "1.22 ms", "572.49 ms", "OPTIMAL"],
    ]

    t3 = doc.add_table(rows=len(t3_data), cols=len(t3_data[0]))
    t3.alignment = WD_TABLE_ALIGNMENT.CENTER
    set_table_borders(t3)

    for r_idx, row in enumerate(t3_data):
        r_row = t3.rows[r_idx]
        set_row_cant_split(r_row)
        if r_idx == 0:
            set_table_header(r_row)
        for c_idx, val in enumerate(row):
            cell = t3.cell(r_idx, c_idx)
            cell.text = val
            p = cell.paragraphs[0]
            p.alignment = WD_ALIGN_PARAGRAPH.CENTER if c_idx > 0 else WD_ALIGN_PARAGRAPH.LEFT
            p.paragraph_format.space_before = Pt(2)
            p.paragraph_format.space_after = Pt(2)
            p.paragraph_format.line_spacing = 1.0
            r = p.runs[0]
            r.font.name = "Times New Roman"
            r.font.size = Pt(7.5)
            if r_idx == 0:
                r.font.bold = True
                set_cell_background(cell, "F1F5F9")
            set_cell_margins(cell, top=60, bottom=60, left=80, right=80)

    md_lines.append("| " + " | ".join(t3_data[0]) + " |")
    md_lines.append("| " + " | ".join(["---"] * len(t3_data[0])) + " |")
    for row in t3_data[1:]:
        md_lines.append("| " + " | ".join(row) + " |")
    md_lines.append("\n")

    add_body(
        "As shown in Table III and Fig. 5, the OR-Tools SCIP MILP consistently reduces empty wagon-kilometer waste by 5.42% to 15.15% across "
        "Scenarios A through E, while fulfilling higher total tonnage than the greedy baseline. Runtime scales from 64.80 ms (W=50) "
        "to 3,192.02 ms (W=500), demonstrating mathematical programming tractability for shift planning on the benchmark network.", space_before=4
    )

    add_figure("fig5_allocation_empty_km.png", "Fig. 5. Fleet Allocation Empty Wagon-Kilometer Comparison (Scenarios A through F)")

    add_subheading("E", "Rolling-Origin Demand Forecasting Across 5 Commodity Streams")
    add_body(
        "Table IV summarizes walk-forward evaluation metrics across 36 monthly observations for Horizons h=1 (12 rolling folds) and h=3 (10 rolling folds)."
    )

    # Table IV
    p_t4_cap = add_p("Table IV. Walk-Forward Demand Forecasting Error Metrics (MoR Data 2021–2024)", align=WD_ALIGN_PARAGRAPH.CENTER, space_before=6, space_after=2)
    p_t4_cap.runs[0].font.size = Pt(8)
    p_t4_cap.runs[0].font.bold = True
    md_lines.append("\n**Table IV. Walk-Forward Demand Forecasting Error Metrics (MoR Data 2021–2024)**\n")

    t4_data = [
        ["Commodity Group", "Horizon", "Seasonal-Naive MAE", "Seasonal-Naive MAPE", "Holt-Winters ETS MAE", "Holt-Winters ETS MAPE", "SARIMAX MAE", "SARIMAX MAPE"],
        ["Coal", "h = 1", "4.058 MT", "6.72%", "0.335 MT", "0.55%", "0.204 MT", "0.35%"],
        ["Coal", "h = 3", "4.110 MT", "6.74%", "0.629 MT", "1.01%", "0.474 MT", "0.77%"],
        ["Iron Ore", "h = 1", "0.875 MT", "5.67%", "0.086 MT", "0.56%", "0.088 MT", "0.58%"],
        ["Iron Ore", "h = 3", "0.880 MT", "5.70%", "0.142 MT", "0.90%", "0.112 MT", "0.72%"],
        ["Cement", "h = 1", "0.817 MT", "6.00%", "0.095 MT", "0.71%", "0.098 MT", "0.76%"],
        ["Cement", "h = 3", "0.830 MT", "6.04%", "0.145 MT", "1.05%", "0.105 MT", "0.83%"],
        ["Fertilizer", "h = 1", "0.342 MT", "6.66%", "0.043 MT", "0.82%", "0.034 MT", "0.66%"],
        ["Fertilizer", "h = 3", "0.350 MT", "6.72%", "0.101 MT", "1.94%", "0.080 MT", "1.56%"],
        ["POL (Petroleum)", "h = 1", "0.200 MT", "4.61%", "0.001 MT", "0.03%", "0.000 MT", "0.00%"],
        ["POL (Petroleum)", "h = 3", "0.200 MT", "4.57%", "0.004 MT", "0.10%", "0.000 MT", "0.00%"],
        ["Overall Macro Mean", "h = 1", "1.258 MT", "5.93%", "0.112 MT", "0.53%", "0.085 MT", "0.47%"],
        ["Overall Macro Mean", "h = 3", "1.274 MT", "5.95%", "0.204 MT", "1.00%", "0.154 MT", "0.78%"],
    ]

    t4 = doc.add_table(rows=len(t4_data), cols=len(t4_data[0]))
    t4.alignment = WD_TABLE_ALIGNMENT.CENTER
    set_table_borders(t4)

    for r_idx, row in enumerate(t4_data):
        r_row = t4.rows[r_idx]
        set_row_cant_split(r_row)
        if r_idx == 0:
            set_table_header(r_row)
        for c_idx, val in enumerate(row):
            cell = t4.cell(r_idx, c_idx)
            cell.text = val
            p = cell.paragraphs[0]
            p.alignment = WD_ALIGN_PARAGRAPH.CENTER if c_idx > 1 else WD_ALIGN_PARAGRAPH.LEFT
            p.paragraph_format.space_before = Pt(2)
            p.paragraph_format.space_after = Pt(2)
            p.paragraph_format.line_spacing = 1.0
            r = p.runs[0]
            r.font.name = "Times New Roman"
            r.font.size = Pt(7.5)
            if r_idx == 0:
                r.font.bold = True
                set_cell_background(cell, "F1F5F9")
            set_cell_margins(cell, top=60, bottom=60, left=80, right=80)

    md_lines.append("| " + " | ".join(t4_data[0]) + " |")
    md_lines.append("| " + " | ".join(["---"] * len(t4_data[0])) + " |")
    for row in t4_data[1:]:
        md_lines.append("| " + " | ".join(row) + " |")
    md_lines.append("\n")

    add_body(
        "Note on Table IV: Across 110 walk-forward fits (60 at h=1, 50 at h=3), SARIMAX emitted 248 total warning events "
        "(110 DeprecationWarnings from NumPy 2.5 shape assignment, 110 UserWarnings from small sample size N <= 36, 18 ConvergenceWarnings "
        "from MLE non-convergence, and 10 RuntimeWarnings from Hessian inversion; 18 fits failed MLE convergence). "
        "In contrast, Holt-Winters ETS achieved 0 warnings with 100% numerical convergence across all 110 fits.", space_before=2
    )

    add_figure("fig6_forecasting_error.png", "Fig. 6. Demand Forecasting MAPE Comparison Across Evaluated Horizons (h=1 and h=3)")

    # ─────────────────────────────────────────────────────────────────────────
    # SECTION VII: DISCUSSION
    # ─────────────────────────────────────────────────────────────────────────
    print("Writing Section VII: Discussion...")
    add_heading("VII", "Discussion")
    add_subheading("A", "Multi-Objective Dominance in Scenario F (Yard Capacity vs. Empty Travel)")
    add_body(
        "A critical scientific finding emerges from Scenario F (Table III), where the MILP solver recorded a negative empty-km saving (-16.40%) "
        "relative to the greedy baseline. This outcome reveals a fundamental multi-objective tension in constrained rolling stock networks:\n"
        "• Demand and Yard Parameters: Scenario F comprises 150 wagons, 30 demands, a total demand tonnage of 4,956.1 t, and tightly constrained "
        "station yard track limits (5 to 15 spare wagon slots).\n"
        "• Greedy Heuristic Failure: When local yard track capacities became saturated, the greedy heuristic halted inbound allocations, fulfilling "
        "only 4,222.2 t and leaving 733.9 t of demand unfulfilled (High: 254.5 t, Medium: 309.5 t, Low: 169.9 t; Critical: 0.0 t). Incurring 21,622.0 wagon-km of empty "
        "movement (21,622.0 points) alongside 2,061,400.0 points in unfulfilled demand penalties, the greedy total objective value was Z_Greedy = 2,083,022.0 penalty points.\n"
        "• MILP Global Optimization: In contrast, the MILP solver fulfilled 4,457.7 t, leaving only 498.4 t unfulfilled (High: 198.2 t, Medium: 252.7 t, Low: 47.5 t; "
        "Critical: 0.0 t). The net recovery was +235.5 t of additional freight across demand priorities (+56.3 t High, +56.8 t Medium, +122.4 t Low; Critical demand "
        "100% satisfied by both methods). To bypass saturated yards and access compatible wagons at distant terminals, the solver dispatched wagons across "
        "25,167.0 wagon-km (+3,545.0 wagon-km or +16.40% more empty repositioning). This incurred 25,167.0 points in haulage distance, but reduced unfulfilled "
        "demand penalties to 1,543,900.0 points (a gross penalty savings of 517,500.0 points).\n"
        "• Arithmetic Decomposition of Net Objective Savings: The total objective is Z = D_empty + P_unmet. The solver traded +3,545.0 points of additional "
        "empty haulage distance (25,167.0 - 21,622.0) to achieve a 517,500.0 point reduction in unfulfilled demand penalties (2,061,400.0 - 1,543,900.0). "
        "The net objective reduction is Delta Z_net = 517,500.0 - 3,545.0 = 513,955.0 points (a 24.67% net improvement, falling from 2,083,022.0 to 1,569,067.0 points). "
        "Thus, the negative empty-km saving (-16.40%) is not an algorithmic defect, but an optimal trade-off in the multi-objective Pareto frontier where a marginal "
        "increase in repositioning unlocks substantial higher-priority cargo delivery.\n"
        "• Weight Sensitivity Analysis: We executed an expanded empirical sensitivity benchmark evaluating seven scaling factors "
        "(0.01x, 0.10x, 0.50x, 1.00x, 2.00x, 5.00x, and 10.00x) applied to baseline penalty weights, as reported in Table V. "
        "The empirical results indicate that the allocation solution is strictly invariant across the operational trade-off range from 0.50x to 2.00x "
        "baseline weights (rho in [500, 20,000] wagon-km/t), stabilizing identically at 25,167.0 km empty haulage, 4,457.7 t fulfilled, and 498.4 t unmet. "
        "At extreme penalty down-scaling (0.01x, rho in [10, 100]), empty haulage contracts by -50.48% to 12,464.0 km as the solver prioritizes empty travel "
        "minimization over shortage penalties, reducing fulfillment to 4,065.2 t. At 0.10x (rho in [100, 1,000]), empty haulage contracts by -13.78% to "
        "21,699.0 km, fulfilling 4,451.6 t. Conversely, at elevated penalty weights (5.00x and 10.00x), shortage minimization dominates further, "
        "recovering an additional +0.2 t of marginal low-priority demand (4,457.9 t fulfilled vs. 4,457.7 t at baseline). At 5.00x, this marginal recovery "
        "incurs +3.52% (+887.0 km) additional empty haulage (26,054.0 km); at 10.00x, the solver identifies an alternate optimal repositioning topology "
        "costing +2.56% (+644.0 km) additional empty haulage (25,811.0 km). All seven parameter configurations solved to proven global optimality "
        "with a 0.00% optimality gap (SCIP status: OPTIMAL), demonstrating structural stability across tested operational weights."
    )

    # Table V
    p_t5_cap = add_p("Table V. Empirical Sensitivity Analysis of Allocation Solution to Objective Penalty Scaling (Scenario F)", align=WD_ALIGN_PARAGRAPH.CENTER, space_before=6, space_after=2)
    p_t5_cap.runs[0].font.size = Pt(8)
    p_t5_cap.runs[0].font.bold = True
    md_lines.append("\n**Table V. Empirical Sensitivity Analysis of Allocation Solution to Objective Penalty Scaling (Scenario F)**\n")

    t5_data = [
        ["Multiplier (s)", "Penalty Ratio (rho)", "Empty Wagon-km", "Diff vs. Baseline", "Fulfilled Tonnage", "Unmet Tonnage", "Solver Status", "Optimality Gap"],
        ["0.01x", "rho in [10, 100]", "12,464.0 km", "-50.48%", "4,065.2 t", "890.9 t", "OPTIMAL", "0.00%"],
        ["0.10x", "rho in [100, 1,000]", "21,699.0 km", "-13.78%", "4,451.6 t", "504.5 t", "OPTIMAL", "0.00%"],
        ["0.50x", "rho in [500, 5,000]", "25,167.0 km", "+0.00%", "4,457.7 t", "498.4 t", "OPTIMAL", "0.00%"],
        ["1.00x (Baseline)", "rho in [1,000, 10,000]", "25,167.0 km", "0.00% (Baseline)", "4,457.7 t", "498.4 t", "OPTIMAL", "0.00%"],
        ["2.00x", "rho in [2,000, 20,000]", "25,167.0 km", "+0.00%", "4,457.7 t", "498.4 t", "OPTIMAL", "0.00%"],
        ["5.00x", "rho in [5,000, 50,000]", "26,054.0 km", "+3.52%", "4,457.9 t", "498.2 t", "OPTIMAL", "0.00%"],
        ["10.00x", "rho in [10,000, 100,000]", "25,811.0 km", "+2.56%", "4,457.9 t", "498.2 t", "OPTIMAL", "0.00%"],
    ]

    t5 = doc.add_table(rows=len(t5_data), cols=len(t5_data[0]))
    t5.alignment = WD_TABLE_ALIGNMENT.CENTER
    set_table_borders(t5)

    for r_idx, row in enumerate(t5_data):
        r_row = t5.rows[r_idx]
        set_row_cant_split(r_row)
        if r_idx == 0:
            set_table_header(r_row)
        for c_idx, val in enumerate(row):
            cell = t5.cell(r_idx, c_idx)
            cell.text = val
            p = cell.paragraphs[0]
            p.alignment = WD_ALIGN_PARAGRAPH.CENTER if c_idx > 1 else WD_ALIGN_PARAGRAPH.LEFT
            p.paragraph_format.space_before = Pt(2)
            p.paragraph_format.space_after = Pt(2)
            p.paragraph_format.line_spacing = 1.0
            r = p.runs[0]
            r.font.name = "Times New Roman"
            r.font.size = Pt(7.5)
            if r_idx == 0:
                r.font.bold = True
                set_cell_background(cell, "F1F5F9")
            set_cell_margins(cell, top=60, bottom=60, left=80, right=80)

    md_lines.append("| " + " | ".join(t5_data[0]) + " |")
    md_lines.append("| " + " | ".join(["---"] * len(t5_data[0])) + " |")
    for row in t5_data[1:]:
        md_lines.append("| " + " | ".join(row) + " |")
    md_lines.append("\n")

    add_subheading("B", "Econometric Stability: Holt-Winters ETS vs. SARIMAX Convergence")
    add_body(
        "During empirical walk-forward evaluation across all 110 fits, SARIMAX achieved lower overall mean MAPE (0.47% at h=1 and 0.78% at h=3) "
        "than Holt-Winters ETS (0.54% at h=1 and 1.00% at h=3). However, rigorous econometric audit reveals why this headline accuracy is deceptive and "
        "why Holt-Winters ETS is the scientifically defensible recommendation for production deployment:\n"
        "1. The Deterministic Mechanism of POL 0.00% Error: In Table IV, SARIMAX achieves an apparent 0.00% MAPE on Petroleum, Oil & Lubricants (POL). "
        "Empirical audit of official administrative open data reveals that monthly POL loading exhibits a constant, deterministic annual increment of "
        "exactly +0.20 MT relative to the corresponding month of the prior financial year (y_t = y_{t-12} + 0.20 MT; verified identically across all 24 observations "
        "from Month 13 to Month 36 with 0.000000 MT sample variance; Fig. 7). The multiplicative SARIMAX specification with seasonal differencing (1 - B)(1 - B^12) y_t "
        "reduces this series identically to zero variance (0.000000 MT across all 23 double-differenced observations), enabling exact algebraic reconstruction. "
        "This 0.00% error is therefore a deterministic reporting artifact of administrative reporting conventions rather than superior stochastic predictive capability. "
        "On genuine stochastic series such as Coal, Pig Iron, and Fertilizer, SARIMAX errors range from 0.35% to 1.56% MAPE.\n"
        "2. Warning Decomposition and Convergence Failure on Short Macroeconomic Series: Across the 110 walk-forward folds attempted per model "
        "(60 fits at h=1, 50 fits at h=3 across 5 commodities), statsmodels emitted 248 total warning events during SARIMAX estimation (135 at h=1, 113 at h=3). "
        "These 248 events are completely accounted for across four distinct categories:\n"
        "• 110 DeprecationWarning events (60 at h=1, 50 at h=3): Emitted in 100% of fits due to internal NumPy 2.5 shape assignment within statsmodels state-space routines.\n"
        "• 110 UserWarning events (60 at h=1, 50 at h=3): Emitted in 100% of fits because sample size N <= 36 is insufficient for seasonal parameter initialization (p + q + s + 1 >= 17).\n"
        "• 18 ConvergenceWarning events (10 at h=1, 8 at h=3): Maximum Likelihood BFGS numerical optimization failed to converge within default iterations.\n"
        "• 10 RuntimeWarning events (5 at h=1, 5 at h=3): Division by zero or invalid floating-point values encountered during Hessian covariance matrix inversion.\n"
        "Thus, while 100% of fits (110/110) emitted at least one warning (primarily sample size and deprecation warnings), exactly 18 fits (16.36%) suffered true MLE non-convergence, "
        "and 10 fits (9.09%) encountered numerical inversion anomalies.\n"
        "3. Convergent Subset Comparison and Three-Part Operational Rationale: To evaluate whether SARIMAX maintains any intrinsic predictive advantage when numerical estimation succeeds, "
        "we evaluated the subset of fits that achieved proven convergence (50 fits at h=1, 42 fits at h=3). On this well-conditioned convergent subset, SARIMAX achieves a mean MAPE of 0.54% "
        "(MAE = 0.088 MT) at h=1, which is numerically identical to Holt-Winters ETS (MAPE = 0.54%, MAE = 0.112 MT). At h=3, convergent SARIMAX achieves 0.82% MAPE (MAE = 0.121 MT) vs. "
        "1.00% for ETS (MAE = 0.204 MT). These empirical findings establish a three-part rationale for designating Holt-Winters ETS as the primary production standard:\n"
        "• Convergence Reliability: ETS converged without exception in 100% of folds (110/110) with zero optimization failures, zero Hessian singularities, and zero sample-size warnings.\n"
        "• Operational Simplicity and Tractability: Holt-Winters ETS with damped trend requires estimating only four smoothing parameters (alpha, beta, gamma, phi) via robust Nelder-Mead optimization, "
        "eliminating Kalman-filter state-space rank deficiencies on short macroeconomic time-series (N <= 36).\n"
        "• Parity on Well-Conditioned Series: When numerical estimation converges, SARIMAX provides no meaningful accuracy advantage at h=1 (both 0.54% MAPE), while introducing severe operational risk "
        "from non-convergent parameter vectors in automated railway decision-support pipelines."
    )

    add_figure("fig7_pol_series_analysis.png", "Fig. 7. Empirical Verification of Deterministic Annual Increment in Petroleum (POL) Loading")

    add_subheading("C", "Computational Latency and Dispatch Scalability")
    add_body(
        "Our experimental results demonstrate low computational latency on the evaluated 23-node graph:\n"
        "• Single-route Dijkstra queries execute in a mean of 82.1 µs (P95 = 142.0 µs).\n"
        "• Multi-route alternative generation (K=3) executes in a mean of 286.0 µs (P95 = 495.0 µs).\n"
        "• Kinematic progression simulation executes in a mean of 26.6 µs (P95 = 30.7 µs).\n"
        "• Medium-scale fleet optimization (W=100) executes in approx 91 ms (SCIP MILP).\n"
        "While these runtimes indicate algorithmic tractability for decision-support prototypes on static networks of this scale, full real-time "
        "dispatch validation with live network signaling, train headways, and dynamically updating track occupancies remains future work."
    )

    # ─────────────────────────────────────────────────────────────────────────
    # SECTION VIII: THREATS TO VALIDITY AND LIMITATIONS
    # ─────────────────────────────────────────────────────────────────────────
    print("Writing Section VIII: Threats to Validity and Limitations...")
    add_heading("VIII", "Threats to Validity and Limitations")
    add_body(
        "To maintain scientific integrity, the findings must be interpreted within their explicit experimental boundaries:\n"
        "1. Subgraph Abstraction vs. National Infrastructure: The 23-hub, 33-corridor network is a simplified topological abstraction of the Indian Railways broad-gauge network. Track distances reflect OpenStreetMap rail alignments between major yard centroids rather than physical track chainage markers. Ruling gradients, track cant, permissible axle loadings (e.g., 22.82 t vs. 25 t axle load), and electric traction territory boundaries were omitted.\n"
        "2. Kinematic Simulation vs. Operational Dispatching: The uniform freight speed v_avg = 25 km/h is an assumed parametric benchmark based on official Indian Railways freight speed statistics [10], rather than a dynamic traction calculation. It deliberately abstracts locomotive tractive effort, acceleration/braking curves, gradient resistance, train precedence overtakes, and block signaling headway. Agreement between production and reference Dijkstra verifies software implementation correctness on the defined graph, not real-world dispatch feasibility.\n"
        "3. Static Fleet Allocation Scope: The OR-Tools SCIP MILP formulation models a single-period static snapshot. While commodity compatibility and yard buffer limits are enforced, dynamic train assembly (rake formation), locomotive power balancing, intermediate marshalling yard dwell times, and destination arrival yard capacity are not represented. The six scenarios evaluate fleet sizes up to 500 wagons and 100 orders, demonstrating combinatorial tractability within 3.2 seconds, but require scaling tests for division-wide deployments exceeding 10,000 wagons.\n"
        "4. Time-Series Horizon and Commodity Scope: Empirical forecasting backtesting was specifically conducted on the 36-month baseline from April 2021 to March 2024 (financial years 2021–22 through 2023–24) across five national commodity categories. While sufficient for proof-of-concept rolling-origin walk-forward backtesting, 36 monthly observations represent a short econometric sample that triggers statistical warnings in seasonal SARIMAX. National aggregates also smooth out station- and division-level volatility. Longitudinal evaluation across expanded multi-year series and division-level disaggregations remains an area for future operational study.\n"
        "5. Absence of Live FOIS/CRIS Telemetry: The framework does not interface with Indian Railways' internal, proprietary FOIS/COA operating networks. Operational tracking relies on operator-entered checkpoint events and deterministic simulation rather than live GPS locomotive transponders."
    )

    # ─────────────────────────────────────────────────────────────────────────
    # SECTION IX: CONCLUSION AND FUTURE WORK
    # ─────────────────────────────────────────────────────────────────────────
    print("Writing Section IX: Conclusion and Future Work...")
    add_heading("IX", "Conclusion and Future Work")
    add_body(
        "This paper presented an empirical, multi-criteria algorithmic evaluation of freight corridor routing, weather disruption mitigation, "
        "rolling stock allocation, and commodity demand forecasting within the Autonomous Freight Intelligence System (AFIS) framework on a "
        "representative 23-node broad-gauge Indian Railways subgraph. Answering our four research questions:\n"
        "• RQ1 (Environmental Routing): Uniform weather alerts preserve route sequence invariance while inflating transit durations (+25.0% and +50.0%); "
        "localized obstruction on the Mumbai–Surat link triggers an analytical cost-equality threshold at multiplier m* approx 2.578, with dynamic detour "
        "via Central Railway (+415 km, +28.35%) verified under severe disruption testing (m=10.0).\n"
        "• RQ2 (Alternative Paths): Yen’s K-shortest paths achieves 286.0 µs mean latency and 99.6% alternative corridor coverage across 506 pairs, "
        "with mean detour ratios of 1.7656 (K=2) and 2.1684 (K=3).\n"
        "• RQ3 (Fleet Allocation): OR-Tools SCIP MILP proves globally optimal across six benchmark scenarios. Under tight yard limits (Scenario F), "
        "the solver deliberately incurs +16.40% more empty repositioning to recover 235.5 additional tonnes of freight across demand priorities "
        "(+56.3 t High, +56.8 t Medium, +122.4 t Low; Critical demand 100% satisfied by both methods), achieving a 24.67% reduction in penalized operational cost.\n"
        "• RQ4 (Forecasting Stability): While SARIMAX achieves lower numerical MAPE (0.47% at h=1), it triggers 248 total warning events across 110 walk-forward fits "
        "(110 DeprecationWarnings, 110 UserWarnings, 18 ConvergenceWarnings, and 10 RuntimeWarnings, with 18 fits failing MLE convergence). "
        "Holt-Winters ETS achieves zero warnings with 100% convergence reliability, establishing it as the robust operational standard for short macroeconomic freight series.\n"
        "Future research will extend the routing model to incorporate ruling track gradients, axle load limits, electric locomotive traction availability, "
        "and multi-depot crew scheduling constraints, and will pursue validation on operational railway dispatching data."
    )

    # ─────────────────────────────────────────────────────────────────────────
    # ACKNOWLEDGMENT, DATA AVAILABILITY & REFERENCES
    # ─────────────────────────────────────────────────────────────────────────
    print("Writing Acknowledgment, Data Availability & References...")
    add_heading("X", "Acknowledgment and Data Availability")
    add_body(
        "Acknowledgment: The authors express their gratitude to Ballari Institute of Technology & Management (BITM) for academic support, "
        "and acknowledge the open-data contributors of OpenStreetMap and the Open Government Data (OGD) Platform India (data.gov.in) "
        "for providing publicly accessible infrastructure and freight statistics.\n"
        "Data and Code Availability: The empirical benchmark datasets, including the 36-month railway freight loading series (OGD Resource ID: "
        "9ef84268-d588-465a-a308-a864a43d0070), the 23-node railway network topology, and the core SCIP MILP allocation routines are available "
        "upon reasonable request from the corresponding author. Test provenance and reproducible experimental logs are archived in the project repository."
    )

    add_heading("XI", "References")
    references = [
        "[1] E. W. Dijkstra, “A note on two problems in connexion with graphs,” Numerische Mathematik, vol. 1, no. 1, pp. 269–271, Dec. 1959.",
        "[2] J. Y. Yen, “Finding the K shortest loopless paths in a network,” Management Science, vol. 17, no. 11, pp. 712–716, Jul. 1971.",
        "[3] J.-F. Cordeau, P. Toth, and D. Vigo, “A survey of optimization models for train routing and scheduling,” Transportation Science, vol. 32, no. 4, pp. 380–404, Nov. 1998.",
        "[4] R. K. Ahuja, T. L. Magnanti, and J. B. Orlin, Network Flows: Theory, Algorithms, and Applications. Englewood Cliffs, NJ: Prentice Hall, 1993.",
        "[5] R. M. Lusby, J. Larsen, M. Ehrgott, and D. Ryan, “Railway track allocation: models and methods,” OR Spectrum, vol. 33, no. 4, pp. 843–883, Oct. 2011.",
        "[6] M. Joborn, T. G. Crainic, M. Gendreau, K. Holmberg, and J. T. Lundgren, “Economies of scale in empty freight car distribution,” Transportation Science, vol. 38, no. 2, pp. 121–134, May 2004.",
        "[7] L. Perron and V. Furnon, “OR-Tools,” Google LLC, 2024. [Online]. Available: https://developers.google.com/optimization",
        "[8] R. J. Hyndman and G. Athanasopoulos, Forecasting: Principles and Practice, 2nd ed. Melbourne, Australia: OTexts, 2018.",
        "[9] G. E. P. Box, G. M. Jenkins, G. C. Reinsel, and G. M. Ljung, Time Series Analysis: Forecasting and Control, 5th ed. Hoboken, NJ: John Wiley & Sons, 2015.",
        "[10] Ministry of Railways, Government of India, Indian Railways Year Book 2022–23. New Delhi: Railway Board, 2023.",
        "[11] M. Haklay and P. Weber, “OpenStreetMap: User-generated street maps,” IEEE Pervasive Computing, vol. 7, no. 4, pp. 12–18, Oct.–Dec. 2008.",
        "[12] A. Caprara, M. Fischetti, and P. Toth, “Modeling and solving the train timetabling problem,” Operations Research, vol. 50, no. 5, pp. 851–861, Oct. 2002.",
        "[13] C. A. Floudas, Nonlinear and Mixed-Integer Optimization: Fundamentals and Applications. New York: Oxford University Press, 1995.",
        "[14] Open Government Data (OGD) Platform India, “Monthly Railway Freight Loading Statistics,” Ministry of Railways, Resource ID: 9ef84268-d588-465a-a308-a864a43d0070, 2024. [Online]. Available: https://data.gov.in",
        "[15] I. A. Hansen and J. Pachl, Eds., Railway Timetable & Traffic: Analysis, Modelling, Simulation. Hamburg, Germany: Eurailpress, 2008.",
        "[16] J. Pachl, Railway Operation and Control, 4th ed. Mountlake Terrace, WA: VTD Rail Publishing, 2018."
    ]

    for ref in references:
        p_ref = add_p(ref, space_before=2, space_after=2)
        p_ref.paragraph_format.left_indent = Inches(0.25)
        p_ref.paragraph_format.first_line_indent = Inches(-0.25)
        md_lines.append(f"{ref}  \n")

    for out_path in DOCX_OUTPUT_PATHS:
        print(f"Saving compiled DOCX to {out_path}...")
        doc.save(out_path)

    md_content = "\n".join(md_lines)
    for md_out in MD_OUTPUT_PATHS:
        print(f"Saving compiled Markdown to {md_out}...")
        with open(md_out, "w") as f:
            f.write(md_content)

    print("Final Corrected Manuscript compilation complete.")

if __name__ == "__main__":
    build_manuscript()
