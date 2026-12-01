#!/usr/bin/env python3
"""
build_aide2026_submission.py

Generates the complete, template-compliant AIDE 2026 submission manuscript:
  - Document: AFIS_AIDE2026_Final_Submission.docx
  - Format: Official Hinweis AIDE 2026 Word Template (media_1792409738896_547afad0.docx)
  - Geometry: A4 (210 x 297 mm), Top 3.25 cm, Bottom 3.25 cm, Left 3.0 cm, Right 2.5 cm (Text width 15.5 cm)
  - Layout: Single column throughout matching official Hinweis template layout
  - Typography: Times New Roman throughout (Title 20 pt bold, Authors 10 pt bold, Affiliations 9 pt italic, Text 9 pt justified)
  - 20 Required AIDE Headings in Exact Order:
      1. Title
      2. Abstract (concise, ~58 words)
      3. Keywords
      4. I. Introduction
      5. II. Related Work or Literature Studies
      6. III. Motivation
      7. IV. Problem Domain
      8. V. Problem Definition
      9. VI. Problem Statement
      10. VII. Innovative Content / Research Contributions
      11. VIII. Problem Formulation, Representation, and Design (Eqs. 1–11)
      12. IX. Solution Methodologies / Problem Solving
      13. X. Results and Sensitivity Analysis (Tables I–V, Figs. 1–7)
      14. XI. Data Model (Table VI: comprehensive input-process-output data dictionary)
      15. XII. Comparison of Results
      16. XIII. Justification of Results (Table VII: Scenario F trade-off arithmetic, SARIMAX warning audit)
      17. XIV. Conclusion
      18. XV. Future Work
      19. Acknowledgement
      20. References (16 verified citations)
"""

import os
import sys
import docx
from docx.shared import Inches, Pt, RGBColor, Mm
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import WD_TABLE_ALIGNMENT, WD_ALIGN_VERTICAL
from docx.oxml import parse_xml, OxmlElement
from docx.oxml.ns import nsdecls, qn

BASE_DIR = "/Users/ashithshankaravula/Downloads/afis"
DOCS_DIR = os.path.join(BASE_DIR, "docs", "research")
FIGURES_DIR = os.path.join(DOCS_DIR, "figures")
TEMPLATE_PATH = "/Users/ashithshankaravula/.gemini/antigravity/brain/9a7dba1c-49f9-4710-a8be-a52c5949e2f1/.user_uploaded/media_1792409738896_547afad0.docx"

OUT_DIR = os.path.join(BASE_DIR, "AFIS_AIDE2026_SUBMISSION")
OUT_DOCX = os.path.join(OUT_DIR, "AFIS_AIDE2026_Final_Submission.docx")
OUT_MD = os.path.join(OUT_DIR, "AFIS_AIDE2026_Final_Submission.md")

def create_document():
    os.makedirs(OUT_DIR, exist_ok=True)
    print(f"Loading official conference template from {TEMPLATE_PATH}...")
    if os.path.exists(TEMPLATE_PATH):
        doc = docx.Document(TEMPLATE_PATH)
        # Clear template dummy body elements preserving sectPr
        body = doc._body._element
        for child in list(body):
            if not child.tag.endswith('sectPr'):
                body.remove(child)
    else:
        print("Template not found, creating new Document...")
        doc = docx.Document()

    # Configure exact A4 margins: Top 3.25 cm, Bottom 3.25 cm, Left 3.0 cm, Right 2.5 cm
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

    # ─────────────────────────────────────────────────────────────────────────
    # TYPOGRAPHY & PARAGRAPH HELPERS (ZERO INTERNAL \n)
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
            r.font.size = Pt(9)
            r.font.color.rgb = RGBColor(0, 0, 0)
        return p

    def add_body(text, space_after=2):
        clean_text = text.replace("\r", " ").replace("\n", " ").strip()
        p = doc.add_paragraph()
        p.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
        p.paragraph_format.space_before = Pt(0)
        p.paragraph_format.space_after = Pt(space_after)
        p.paragraph_format.line_spacing = 1.05
        p.paragraph_format.left_indent = Inches(0)
        p.paragraph_format.right_indent = Inches(0)
        p.paragraph_format.first_line_indent = Inches(0)
        r = p.add_run(clean_text)
        r.font.name = "Times New Roman"
        r.font.size = Pt(9)
        r.font.color.rgb = RGBColor(0, 0, 0)
        md_lines.append(f"{clean_text}\n")
        return p

    def add_bullet(lead_in, text, space_after=2):
        clean_lead = lead_in.replace("\n", " ").strip() if lead_in else ""
        clean_text = text.replace("\n", " ").strip() if text else ""
        p = doc.add_paragraph()
        p.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
        p.paragraph_format.space_before = Pt(0)
        p.paragraph_format.space_after = Pt(space_after)
        p.paragraph_format.line_spacing = 1.05
        p.paragraph_format.left_indent = Inches(0.25)
        p.paragraph_format.first_line_indent = Inches(-0.25)

        r_b = p.add_run("•  ")
        r_b.font.name = "Times New Roman"
        r_b.font.size = Pt(9)

        if clean_lead:
            r_lead = p.add_run(clean_lead)
            r_lead.font.name = "Times New Roman"
            r_lead.font.size = Pt(9)
            r_lead.font.bold = True
            r_sp = p.add_run(" ")
            r_sp.font.name = "Times New Roman"
            r_sp.font.size = Pt(9)

        r_txt = p.add_run(clean_text)
        r_txt.font.name = "Times New Roman"
        r_txt.font.size = Pt(9)
        md_lines.append(f"- **{clean_lead}** {clean_text}\n")
        return p

    def add_numbered_item(num_str, lead_in, text, space_after=2):
        clean_lead = lead_in.replace("\n", " ").strip() if lead_in else ""
        clean_text = text.replace("\n", " ").strip() if text else ""
        p = doc.add_paragraph()
        p.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
        p.paragraph_format.space_before = Pt(0)
        p.paragraph_format.space_after = Pt(space_after)
        p.paragraph_format.line_spacing = 1.05
        p.paragraph_format.left_indent = Inches(0.3)
        p.paragraph_format.first_line_indent = Inches(-0.3)

        r_num = p.add_run(num_str + " ")
        r_num.font.name = "Times New Roman"
        r_num.font.size = Pt(9)

        if clean_lead:
            r_lead = p.add_run(clean_lead)
            r_lead.font.name = "Times New Roman"
            r_lead.font.size = Pt(9)
            r_lead.font.bold = True
            r_sp = p.add_run(" ")
            r_sp.font.name = "Times New Roman"
            r_sp.font.size = Pt(9)

        r_txt = p.add_run(clean_text)
        r_txt.font.name = "Times New Roman"
        r_txt.font.size = Pt(9)
        md_lines.append(f"{num_str} **{clean_lead}** {clean_text}\n")
        return p

    def add_h1(title):
        clean = title.replace("\n", " ").strip()
        p = doc.add_paragraph()
        p.alignment = WD_ALIGN_PARAGRAPH.LEFT
        p.paragraph_format.space_before = Pt(10)
        p.paragraph_format.space_after = Pt(3)
        p.paragraph_format.line_spacing = 1.0
        p.paragraph_format.keep_with_next = True
        r = p.add_run(clean)
        r.font.name = "Times New Roman"
        r.font.size = Pt(10)
        r.font.bold = True
        md_lines.append(f"\n## {clean}\n")
        return p

    def add_h2(title):
        clean = title.replace("\n", " ").strip()
        p = doc.add_paragraph()
        p.alignment = WD_ALIGN_PARAGRAPH.LEFT
        p.paragraph_format.space_before = Pt(7)
        p.paragraph_format.space_after = Pt(2)
        p.paragraph_format.line_spacing = 1.0
        p.paragraph_format.keep_with_next = True
        r = p.add_run(clean)
        r.font.name = "Times New Roman"
        r.font.size = Pt(9.5)
        r.font.bold = True
        r.font.italic = True
        md_lines.append(f"\n### {clean}\n")
        return p

    def add_eq(eq_text, eq_num):
        p = doc.add_paragraph()
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p.paragraph_format.space_before = Pt(3)
        p.paragraph_format.space_after = Pt(3)
        p.paragraph_format.line_spacing = 1.0
        r_eq = p.add_run(eq_text)
        r_eq.font.name = "Times New Roman"
        r_eq.font.size = Pt(9)
        r_eq.font.italic = True
        r_sp = p.add_run("   " if len(eq_text) > 45 else "\t\t\t\t")
        r_num = p.add_run(f"({eq_num})")
        r_num.font.name = "Times New Roman"
        r_num.font.size = Pt(9)
        r_num.font.italic = False
        md_lines.append(f"\n$$\n{eq_text} \\tag{{{eq_num}}}\n$$\n")
        return p

    def add_fig(img_name, caption_text):
        img_path = os.path.join(FIGURES_DIR, img_name)
        if not os.path.exists(img_path):
            print(f"Warning: Figure {img_path} not found!")
            return None

        p_img = doc.add_paragraph()
        p_img.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p_img.paragraph_format.space_before = Pt(6)
        p_img.paragraph_format.space_after = Pt(2)
        p_img.paragraph_format.line_spacing = 1.0
        p_img.paragraph_format.keep_with_next = True
        run_img = p_img.add_run()
        # Scale to max 5.8 inches width to fit comfortably inside 15.5 cm (6.10 in)
        run_img.add_picture(img_path, width=Inches(5.75))

        p_cap = doc.add_paragraph()
        p_cap.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p_cap.paragraph_format.space_before = Pt(1)
        p_cap.paragraph_format.space_after = Pt(7)
        p_cap.paragraph_format.line_spacing = 1.0

        r_lbl = p_cap.add_run(caption_text.split(".")[0] + ".")
        r_lbl.font.name = "Times New Roman"
        r_lbl.font.size = Pt(8.5)
        r_lbl.font.bold = True

        rest = caption_text[len(caption_text.split(".")[0]) + 1:]
        r_txt = p_cap.add_run(rest)
        r_txt.font.name = "Times New Roman"
        r_txt.font.size = Pt(8.5)
        r_txt.font.italic = True

        md_lines.append(f"\n![{caption_text}]({img_name})\n*{caption_text}*\n")
        return p_img

    def set_cell_margins(cell, top=30, bottom=30, left=45, right=45):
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

    def add_table_header(table, headers, col_widths):
        hdr_row = table.rows[0]
        tblHeader = parse_xml(r'<w:tblHeader %s/>' % nsdecls('w'))
        hdr_row._tr.get_or_add_trPr().append(tblHeader)
        for i, h_text in enumerate(headers):
            cell = hdr_row.cells[i]
            cell.width = col_widths[i]
            set_cell_margins(cell, top=40, bottom=40, left=45, right=45)
            p = cell.paragraphs[0]
            p.alignment = WD_ALIGN_PARAGRAPH.LEFT if i == 0 else WD_ALIGN_PARAGRAPH.CENTER
            p.paragraph_format.space_before = Pt(0)
            p.paragraph_format.space_after = Pt(0)
            p.paragraph_format.line_spacing = 1.0
            r = p.add_run(h_text)
            r.font.name = "Times New Roman"
            r.font.size = Pt(8)
            r.font.bold = True

    # ─────────────────────────────────────────────────────────────────────────
    # 1. TITLE
    # ─────────────────────────────────────────────────────────────────────────
    p_title = doc.add_paragraph()
    p_title.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_title.paragraph_format.space_before = Pt(0)
    p_title.paragraph_format.space_after = Pt(6)
    p_title.paragraph_format.line_spacing = 1.1
    r_t = p_title.add_run("AFIS: An Algorithmic Evaluation of Weather-Aware Freight Routing, Wagon Allocation, and Demand Forecasting on a Representative Indian Railway Network")
    r_t.font.name = "Times New Roman"
    r_t.font.size = Pt(18)
    r_t.font.bold = True
    md_lines.append("# AFIS: An Algorithmic Evaluation of Weather-Aware Freight Routing, Wagon Allocation, and Demand Forecasting on a Representative Indian Railway Network\n")

    # Authors
    p_auth = doc.add_paragraph()
    p_auth.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_auth.paragraph_format.space_before = Pt(2)
    p_auth.paragraph_format.space_after = Pt(2)
    p_auth.paragraph_format.line_spacing = 1.0
    r_a = p_auth.add_run("S. Steffi Nivedita¹, Pratibha Mishra², A. Keerthi³, A. Rashmi⁴, G. Likitha⁵, and Harika K.⁶")
    r_a.font.name = "Times New Roman"
    r_a.font.size = Pt(10)
    r_a.font.bold = True
    md_lines.append("**S. Steffi Nivedita¹, Pratibha Mishra², A. Keerthi³, A. Rashmi⁴, G. Likitha⁵, and Harika K.⁶**\n")

    # Affiliation
    p_aff = doc.add_paragraph()
    p_aff.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_aff.paragraph_format.space_before = Pt(1)
    p_aff.paragraph_format.space_after = Pt(2)
    p_aff.paragraph_format.line_spacing = 1.0
    r_aff = p_aff.add_run("Department of Computer Science and Engineering, Ballari Institute of Technology & Management (BITM), Ballari, Karnataka, India\nEmail: {steffi.nivedita, prathibhamishra}@bitm.edu.in, {appala.akeerthi, apagundirashmi, glikitha46, kapuharikareddy}@gmail.com")
    r_aff.font.name = "Times New Roman"
    r_aff.font.size = Pt(8.5)
    r_aff.font.italic = True
    md_lines.append("*Department of Computer Science and Engineering, Ballari Institute of Technology & Management (BITM), Ballari, Karnataka, India*\n")
    md_lines.append("*Email: {steffi.nivedita, prathibhamishra}@bitm.edu.in, {appala.akeerthi, apagundirashmi, glikitha46, kapuharikareddy}@gmail.com*\n")

    # Administrative Notice
    p_not = doc.add_paragraph()
    p_not.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_not.paragraph_format.space_before = Pt(2)
    p_not.paragraph_format.space_after = Pt(8)
    p_not.paragraph_format.line_spacing = 1.0
    r_not = p_not.add_run("(Administrative Notice: Author contact details referenced from IEEE institutional baseline; co-author written consent and formal submission authorization subject to human confirmation prior to camera-ready deposit)")
    r_not.font.name = "Times New Roman"
    r_not.font.size = Pt(7.5)
    r_not.font.italic = True
    r_not.font.color.rgb = RGBColor(90, 90, 90)

    # ─────────────────────────────────────────────────────────────────────────
    # 2. ABSTRACT (CONCISE: ~58 WORDS)
    # ─────────────────────────────────────────────────────────────────────────
    p_abs = doc.add_paragraph()
    p_abs.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
    p_abs.paragraph_format.space_before = Pt(4)
    p_abs.paragraph_format.space_after = Pt(3)
    p_abs.paragraph_format.line_spacing = 1.05
    r_abs_h = p_abs.add_run("Abstract—")
    r_abs_h.font.name = "Times New Roman"
    r_abs_h.font.size = Pt(9)
    r_abs_h.font.bold = True
    r_abs_h.font.italic = True

    abs_text = (
        "Railway freight networks require coordinated routing, rolling stock allocation, and forecasting. "
        "We evaluate the AFIS framework across 506 Indian Railway corridor pairs, multi-scenario wagon allocation, "
        "and 36-month commodity loading series. Dijkstra and Yen’s K-shortest-paths execute in sub-milliseconds "
        "with 99.6% coverage. Mixed-integer linear programming achieves 24.67% operational cost savings under "
        "yard capacity limits, while Holt-Winters forecasting guarantees 100% convergence."
    )
    r_abs_b = p_abs.add_run(abs_text)
    r_abs_b.font.name = "Times New Roman"
    r_abs_b.font.size = Pt(9)
    r_abs_b.font.bold = True
    md_lines.append(f"**Abstract**—{abs_text}\n")

    # ─────────────────────────────────────────────────────────────────────────
    # 3. KEYWORDS
    # ─────────────────────────────────────────────────────────────────────────
    p_kw = doc.add_paragraph()
    p_kw.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
    p_kw.paragraph_format.space_before = Pt(1)
    p_kw.paragraph_format.space_after = Pt(8)
    p_kw.paragraph_format.line_spacing = 1.05
    r_kw_h = p_kw.add_run("Keywords—")
    r_kw_h.font.name = "Times New Roman"
    r_kw_h.font.size = Pt(9)
    r_kw_h.font.bold = True
    r_kw_h.font.italic = True

    kw_text = "Railway freight optimization, multi-criteria routing, Dijkstra algorithm, Yen’s K-shortest paths, environmental weather impedance, mixed-integer linear programming, empty wagon repositioning, OR-Tools SCIP, time-series forecasting, Holt-Winters ETS, Indian Railways."
    r_kw_b = p_kw.add_run(kw_text)
    r_kw_b.font.name = "Times New Roman"
    r_kw_b.font.size = Pt(9)
    md_lines.append(f"**Keywords**—{kw_text}\n")

    # ─────────────────────────────────────────────────────────────────────────
    # 4. I. INTRODUCTION
    # ─────────────────────────────────────────────────────────────────────────
    add_h1("I. Introduction")
    add_body(
        "Railway freight transportation serves as the primary logistical backbone for heavy industrial commodities "
        "in developing economies. Indian Railways (IR), carrying over 1,500 million tonnes of revenue freight annually, "
        "coordinates critical supply chains encompassing thermal coal, raw iron ore, cement, agricultural fertilizers, "
        "petroleum products, and finished steel [10]. The core of this operational volume traverses a heavily congested "
        "quadrangle connecting the major metropolitan economic hubs of Delhi, Mumbai, Chennai, and Kolkata/Howrah (the "
        "Golden Quadrilateral and its diagonals). These trunk routes carry over 55% of the national freight traffic while "
        "constituting less than 16% of total route kilometerage [10]. Under such extreme line capacity utilization, "
        "freight operations face compounding operational disruptions: seasonal environmental hazards (e.g., severe monsoon "
        "track washouts and coastal cyclones), scheduled maintenance track blocks, yard siding congestion, and persistent "
        "spatial imbalances between loaded freight movements and empty rolling stock repositioning [3], [6]."
    )
    add_body(
        "Computerized decision support for railway operations requires addressing three interdependent computational challenges: "
        "(i) rapid, multi-criteria corridor routing that accounts for localized infrastructure disruptions; (ii) optimal empty "
        "rolling stock allocation under physical siding and yard storage buffer limits; and (iii) robust, short-term macroeconomic "
        "commodity demand forecasting to anticipate rolling stock requirements. While proprietary enterprise management systems "
        "such as Indian Railways' Freight Operations Information System (FOIS) and Control Office Application (COA) coordinate "
        "dispatching execution, programmatic access to their internal databases and real-time signaling telemetry is restricted. "
        "Consequently, research and development of decision-support algorithms must rely on reproducible, open-access infrastructure "
        "models and transparent computational benchmarks."
    )
    add_body(
        "To bridge this gap, this paper presents an empirical evaluation of the Autonomous Freight Intelligence System (AFIS) "
        "algorithmic framework on a representative 23-node, 33-corridor subgraph of the Indian Railways broad-gauge trunk network. "
        "We formulate and benchmark algorithms across three core functional modules: corridor pathfinding with weather impedance, "
        "rolling stock allocation via mixed-integer linear programming, and rolling-origin commodity demand forecasting. The "
        "computational architecture is depicted in Fig. 1."
    )
    add_fig("fig1_system_workflow.png", "Fig. 1. AFIS modular decision-support architecture and computational workflow.")

    # ─────────────────────────────────────────────────────────────────────────
    # 5. II. RELATED WORK OR LITERATURE STUDIES
    # ─────────────────────────────────────────────────────────────────────────
    add_h1("II. Related Work or Literature Studies")
    add_body(
        "Railway operations research spans extensive literature across network routing, rolling stock management, and demand forecasting. "
        "Here, we review the foundational literature underpinning each domain and identify the critical gaps addressed by our study:"
    )
    add_bullet(
        "A. Railway Routing and Disruption Management: ",
        "Shortest-path algorithms form the foundational layer of railway network analysis. Dijkstra’s canonical algorithm [1] "
        "provides optimal single-source paths in non-negative weighted graphs. For operational contingency planning, Yen’s K-shortest "
        "loopless path algorithm [2] generates ranked alternative corridors, ensuring dispatch options during localized corridor blockages. "
        "While comprehensive surveys by Cordeau et al. [3] categorize train routing, scheduling, and dispatching formulations, practical "
        "deployments must integrate environmental impedance metrics—such as monsoon washouts, severe storms, and extreme temperatures—directly "
        "into edge cost formulations. Caprara et al. [12] model train timetabling optimization on track segments, highlighting that pathfinding "
        "must coordinate dynamically with network capacity limits."
    )
    add_bullet(
        "B. Empty Rolling Stock Repositioning and Fleet Allocation: ",
        "Empty rolling stock distribution is a classic operations research problem characterized by high combinatorial complexity and spatial "
        "imbalance [4], [6]. Ahuja et al. [4] formalize network flow models for fleet repositioning, while Joborn et al. [6] demonstrate significant "
        "economies of scale achieved through centralized empty wagon management. Modern formulations rely on Mixed-Integer Linear Programming "
        "(MILP) solved via high-performance branch-and-cut frameworks [5], [7], [13]. Lusby et al. [5] review track and yard capacity constraints, "
        "underscoring that yard buffer limits fundamentally alter the Pareto frontier between haulage distance and unsatisfied demand. Existing "
        "studies, however, predominantly evaluate unconstrained networks without explicit station siding buffer limits."
    )
    add_bullet(
        "C. Freight Demand Forecasting in Transportation Networks: ",
        "Accurate commodity demand forecasting enables proactive rolling stock positioning. Classical econometric approaches encompass "
        "Holt-Winters Exponential Smoothing (ETS) [8] and Seasonal Autoregressive Integrated Moving Average (SARIMAX) models [9]. While machine "
        "learning and deep learning architectures have gained prominence in passenger traffic forecasting, industrial bulk freight series exhibit "
        "strong macro-seasonal patterns governed by agricultural cycles, fiscal budgeting, and industrial production schedules. On short "
        "macroeconomic time-series (e.g., 36 monthly observations), the statistical stability and parameter convergence of state-space versus "
        "exponential smoothing formulations require rigorous empirical auditing [10], [14]–[16]."
    )

    # ─────────────────────────────────────────────────────────────────────────
    # 6. III. MOTIVATION
    # ─────────────────────────────────────────────────────────────────────────
    add_h1("III. Motivation")
    add_body(
        "The motivation for an integrated, multi-criteria freight management architecture arises from the acute operational challenges "
        "confronting heavy-haul railway systems in emerging economies. In Indian Railways, major freight corridors operate at over 100% "
        "line capacity utilization. When seasonal monsoon washouts or severe weather events occur, traffic cannot simply be cancelled; bulk "
        "commodities such as thermal coal must reach power utilities to avert electrical grid collapse. However, managing disruptions cannot "
        "occur in departmental silos. Routing a train onto a longer detour increases transit time and track occupancy, which in turn alters the "
        "arrival time of empty wagons at loading terminals, creating rolling stock deficits. Conversely, allocating empty wagons without considering "
        "station yard holding limits results in siding congestion, causing inbound trains to be held at outer signals. Finally, positioning wagons "
        "without dependable demand forecasts leads to severe spatial mismatches between wagon types and commodity requests. Therefore, a real-world "
        "need exists for a computationally transparent framework that simultaneously evaluates weather-aware routing, siding-constrained allocation, "
        "and econometric forecasting."
    )

    # ─────────────────────────────────────────────────────────────────────────
    # 7. IV. PROBLEM DOMAIN
    # ─────────────────────────────────────────────────────────────────────────
    add_h1("IV. Problem Domain")
    add_body(
        "This research operates at the intersection of railway transportation engineering, combinatorial graph algorithms, operations research, "
        "and applied econometric time-series analysis. The relevant technical concepts within this domain comprise:"
    )
    add_bullet(
        "Corridor Graph Modeling: ",
        "Representing railway infrastructure as a directed graph G = (V, E) where vertices denote major junction yards and edges denote commercial "
        "broad-gauge track alignments with OpenStreetMap-derived track distances and nominal kinematic freight progression speeds."
    )
    add_bullet(
        "Environmental Weather Impedance: ",
        "Dynamic edge penalty functions that scale travel impedance under severe meteorological alerts and trigger diversion thresholds when "
        "localized corridor disruptions exceed analytical breakeven values."
    )
    add_bullet(
        "Rolling Stock Fleet Allocation: ",
        "Multi-commodity, indivisible wagon assignment where heterogeneous rolling stock types (e.g., BOXN open hoppers, BTPN tank wagons, "
        "BCNA covered wagons) are assigned to priority-ranked industrial orders subject to strict station siding buffer constraints."
    )
    add_bullet(
        "Econometric Demand Forecasting: ",
        "Rolling-origin walk-forward backtesting on official macroeconomic freight loading series to quantify forecast error (MAPE) and "
        "evaluate statistical model convergence on short time-series."
    )

    # ─────────────────────────────────────────────────────────────────────────
    # 8. V. PROBLEM DEFINITION
    # ─────────────────────────────────────────────────────────────────────────
    add_h1("V. Problem Definition")
    add_body(
        "The research problem addressed in this study is the coordinated management of freight corridor routing, rolling stock repositioning, "
        "and demand forecasting under operational and environmental uncertainties on a national trunk railway network. Given a directed broad-gauge "
        "railway graph subject to weather alerts, a geographically dispersed fleet of empty wagons of varying mechanical types, a set of time-sensitive "
        "commercial loading requests, and historical commodity loading time-series, the system must establish optimal, executable decisions."
    )
    add_body(
        "Specifically, the operational challenge requires determining: (i) the shortest and loopless contingency detour paths between all network "
        "junctions when specific corridors suffer weather impedance; (ii) the optimal integer allocation of empty rolling stock that minimizes non-revenue "
        "empty wagon-kilometers while maximizing high-priority cargo fulfillment without exceeding station siding capacities; and (iii) the most "
        "statistically reliable forecasting model for projecting short-term commodity wagon requirements on macroeconomic series."
    )

    # ─────────────────────────────────────────────────────────────────────────
    # 9. VI. PROBLEM STATEMENT
    # ─────────────────────────────────────────────────────────────────────────
    add_h1("VI. Problem Statement")
    add_body(
        "The central problem is to develop and empirically validate a unified, computationally tractable algorithmic framework that minimizes "
        "freight transit delays under localized environmental disruptions, minimizes empty rolling stock haulage costs while strictly respecting physical "
        "yard buffer limits and commercial delivery priorities, and delivers statistically robust commodity demand forecasts on macro-level railway freight series."
    )

    # ─────────────────────────────────────────────────────────────────────────
    # 10. VII. INNOVATIVE CONTENT / RESEARCH CONTRIBUTIONS
    # ─────────────────────────────────────────────────────────────────────────
    add_h1("VII. Innovative Content / Research Contributions")
    add_body(
        "This paper delivers three primary scientific and practical contributions that distinguish our work from existing railway freight studies:"
    )
    add_numbered_item(
        "1.", "Empirical Network Routing Benchmark: ",
        "We construct and release a topology-verified 23-node, 33-corridor representative broad-gauge Indian Railways subgraph with OpenStreetMap-derived "
        "track distances, evaluated across all 506 Origin–Destination pairs for routing latency, alternative-path coverage, and environmental disruption thresholds."
    )
    add_numbered_item(
        "2.", "Multi-Criteria Optimization with Siding Buffers: ",
        "We formulate and implement a multi-criteria Mixed-Integer Linear Programming (MILP) rolling stock allocation model in Google OR-Tools SCIP, "
        "benchmarked against a greedy heuristic across six operational fleet matrices (50 to 500 wagons). We prove that under tight yard constraints, global "
        "optimization deliberately accepts a +16.40% empty-distance increase to recover 235.5 tonnes of unfulfilled freight, achieving a 24.67% reduction in total penalized cost."
    )
    add_numbered_item(
        "3.", "Econometric Stability Audit: ",
        "We conduct an empirical econometric audit of 110 walk-forward demand forecasting folds across five major commodities, revealing that while SARIMAX "
        "achieves lower numerical MAPE, it triggers 248 warning events (18 MLE convergence failures and 10 Hessian singularities), establishing Holt-Winters ETS "
        "as the robust operational standard."
    )

    # ─────────────────────────────────────────────────────────────────────────
    # 11. VIII. PROBLEM FORMULATION, REPRESENTATION, AND DESIGN
    # ─────────────────────────────────────────────────────────────────────────
    add_h1("VIII. Problem Formulation, Representation, and Design")
    add_h2("A. Corridor Network Graph Representation")
    add_body(
        "The railway infrastructure is modeled as a directed, edge-weighted graph G = (V, E), where V represents junction yards (stations) and E "
        "represents bidirectional railway corridors connecting adjacent hubs. For each directed edge e = (u, v) in E, the base edge weight w(e) "
        "represents physical track distance d(u, v) in route-kilometers [km] derived from OpenStreetMap broad-gauge track centerlines [11]. The network "
        "comprises |V| = 23 nodes and |E| = 66 directed edges (representing 33 bidirectional physical corridors; Fig. 2)."
    )
    add_fig("fig2_topology_and_corridors.png", "Fig. 2. Representative Indian Railways broad-gauge trunk network (23 hubs, 33 corridors).")

    add_h2("B. Environmental Weather Impedance and Route Divergence")
    add_body(
        "To model environmental hazards, each edge e in E is assigned an environmental alert multiplier ω(e) >= 0 based on regional weather severity "
        "(e.g., heavy monsoon precipitation, cyclone warnings, or extreme fog). The effective impedance weight w'(e) is defined as:"
    )
    add_eq("w'(e) = w(e) · (1 + ω̄(e))", "1")
    add_body(
        "The path cost c(P; ω̄) = ∑_{e∈P} w'(e) is minimized using Dijkstra’s algorithm [1]. When a uniform alert severity ω̄ applies identically to all "
        "edges in E, the effective cost scales to (1 + ω̄) c(P; 0). Because multiplying all edge costs by a positive constant preserves the relative "
        "ordering of all candidate paths, the optimal route path remains invariant (arg min c(P; ω̄) = arg min c(P; 0)), while modeled transit duration "
        "dilates by exactly (1 + ω̄)."
    )

    add_h2("C. Localized Corridor Obstruction and Diversion Threshold")
    add_body(
        "Under localized environmental disruption, a specific corridor segment e_obs incurs an obstruction penalty multiplier m >= 1.0, while all other "
        "network edges remain at baseline (w'(e) = w(e) for e ≠ e_obs). As m increases, the cost of the baseline route c(P_base; m) = c(P_base; 0) + (m - 1) w(e_obs) "
        "rises linearly. A diversion to an alternate route P_alt occurs when c(P_base; m) > c(P_alt; 0). Equating these costs yields the analytical diversion "
        "threshold multiplier m*:"
    )
    add_eq("m* = 1 + Δc / w(e_obs)", "2")
    add_body(
        "where Δc = c(P_alt; 0) - c(P_base; 0) represents the clear-weather distance difference between the alternate and baseline routes, and w(e_obs) "
        "is the length of the disrupted corridor segment. For example, on the Mumbai–Delhi corridor (baseline c(P_base) = 1,464 km via Western Railway), "
        "a localized obstruction on the Mumbai–Surat segment (w = 263 km) yields m* = 1 + (1,879 - 1,464) / 263 = 2.578. For any obstruction severity "
        "m > 2.578, the system diverts traffic to the Central Railway mainline via Nagpur and Bhopal (1,879 km, +415 km detour)."
    )
    add_body(
        "Kinematic leg traversal duration is calculated as Δt(u, v) = d(u, v) / v_nom, where v_nom = 25 km/h represents the benchmark freight speed [10], "
        "and arrival times propagate recursively as t_arr(v) = t_dep(u) + Δt(u, v) + t_dwell(v). To provide operational contingency options, Yen’s algorithm [2] "
        "computes K=3 loopless alternative paths by iteratively excluding spur edges and preceding path nodes."
    )

    add_h2("D. Multi-Criteria Empty Wagon Allocation Formulation")
    add_body(
        "Efficient rolling stock repositioning minimizes empty vehicle haulage while prioritizing urgent commercial demand. Let W be the set of available "
        "empty wagons and D be the set of outstanding freight demand orders. Each wagon w in W possesses a mechanical type (e.g., BOXN for coal/ore, BTPN for "
        "petroleum, BCFCM for bulk cement), a nominal payload capacity C_w (metric tonnes), an initial siding location s_w in V, and a maintenance status. "
        "Each demand d in D specifies commodity type, origin yard o_d in V, destination terminal dest_d in V, requested tonnage Q_d, and priority tier "
        "π_d in {1 (Critical), 2 (High), 3 (Medium), 4 (Low)}. Wagon-demand compatibility is governed by the binary indicator α_wd:"
    )
    add_eq("α_wd = I(type_w ∈ T_d) · I(C_w ≤ cap_d) · I(maint_w = 0)", "3")
    add_body(
        "where T_d is the set of permissible wagon types for demand d, cap_d is the unloading equipment limit, and maint_w = 0 denotes serviceable stock. "
        "The multi-criteria objective minimizes total penalized cost Z:"
    )
    add_eq("min Z = ∑_{w∈W} ∑_{d∈D} (β_dist · d_{sw, od} + β_type · W_w) x_wd + ∑_{d∈D} P_d · u_d", "4")
    add_body(
        "where x_wd in {0, 1} indicates wagon allocation, d_{sw, od} is shortest path distance, β_dist = 1.0 point/km, W_w is a secondary type penalty, "
        "P_d = P(π_d) is the priority shortage penalty, and u_d >= 0 is unmet demand tonnage. Priority penalty weights are structured as Critical (10,000), "
        "High (5,000), Medium (2,500), and Low (1,000). The dimensional trade-off ratio ρ(π_d) = P_d / β_dist ranges from 1,000 to 10,000 wagon-km/tonne, "
        "formalizing that railway operations are willing to reposition an empty wagon up to 1,000 to 10,000 km to satisfy one tonne of priority cargo. "
        "The optimization is subject to four fundamental operational constraints:"
    )
    add_eq("∑_{d∈D} x_wd ≤ 1,   ∀w ∈ W   [Single Wagon Assignment]", "5")
    add_eq("∑_{w∈W} C_w · x_wd + u_d ≥ Q_d,   ∀d ∈ D   [Demand Fulfillment Balance]", "6")
    add_eq("∑_{w: sw ≠ s} ∑_{d: od = s} x_wd ≤ max(0, Y_s - I_s),   ∀s ∈ V   [Station Yard Buffer]", "7")
    add_eq("∑_{w∈W} C_w · x_wd ≤ Q_d + max_w C_w,   ∀d ∈ D   [Over-Allocation Bound]", "8")
    add_body(
        "Constraint (5) ensures wagon indivisibility. Constraint (6) balances delivered tonnage against shortage slack u_d. Constraint (7) enforces "
        "physical yard track capacity limits (Y_s - I_s), restricting inbound empty repositioning to yards with available siding space. Constraint (8) "
        "restricts integer assignment excess to at most one wagon payload capacity (58.0 to 64.0 t). To preserve search efficiency, decision variables x_wd "
        "are instantiated exclusively for compatible pairs where α_wd = 1. Crucially, reported fulfilled tonnage does not credit unutilized space in "
        "partially loaded wagons: post-solve logic evaluates actual commercial demand served as F_d = min(Q_d, ∑ C_w x_wd) and unmet demand as "
        "u_d = max(0, Q_d - F_d), ensuring that reported fulfillment strictly represents genuine cargo moved."
    )

    add_h2("E. Commodity Demand-Forecasting Methods")
    add_body(
        "To evaluate macroeconomic demand trends across bulk freight streams, three time-series methods are evaluated using rolling-origin walk-forward "
        "backtesting. Seasonal-Naive serves as the benchmark baseline, projecting demand as the observed freight loading from the identical calendar month "
        "of the prior financial year (ŷ_{t+h} = y_{t+h-12}). The primary forecasting model is Holt-Winters Multiplicative Exponential Smoothing (ETS) [8]:"
    )
    add_eq("ŷ_{t+h} = (ℓ_t + h · b_t) · s_{t+h-m(k+1)}", "9")
    add_body(
        "where ℓ_t is the smoothed level, b_t is trend, s_t is seasonal factor, m=12, and k = ⌊(h-1)/m⌋, with smoothing parameters α, β, γ in (0, 1) "
        "optimized via maximum likelihood. For comparison, seasonal Box-Jenkins SARIMAX [9] is configured with orders (1, 1, 0) x (0, 1, 1)_{12}:"
    )
    add_eq("Φ_P(B¹²) · φ_p(B) · (1 - B)^d · (1 - B¹²)^D y_t = Θ_Q(B¹²) · θ_q(B) · ε_t", "10")
    add_body(
        "Forecast accuracy across F walk-forward folds is evaluated using Mean Absolute Percentage Error (MAPE) with zero-safe handling:"
    )
    add_eq("MAPE = (100% / F) · ∑_{f=1}^F |y_f - ŷ_f| / y_f", "11")

    # ─────────────────────────────────────────────────────────────────────────
    # 12. IX. SOLUTION METHODOLOGIES / PROBLEM SOLVING
    # ─────────────────────────────────────────────────────────────────────────
    add_h1("IX. Solution Methodologies / Problem Solving")
    add_body(
        "The algorithmic solution workflows are implemented across a modular architecture using standardized software frameworks:"
    )
    add_bullet(
        "Corridor Routing Engine: ",
        "Implemented in Node.js v25.9.0 leveraging the high-performance V8 engine. Shortest path routing employs Dijkstra's algorithm with a binary "
        "min-heap priority queue, achieving O(|E| + |V| log |V|) asymptotic complexity. Yen's K-SP iteratively masks spur edges and preceding root paths, "
        "computing K=3 alternative corridors in strict ascending order of distance."
    )
    add_bullet(
        "Mathematical Fleet Allocation Solver: ",
        "Implemented in Python 3.13.2 using Google OR-Tools v9.11 interfacing the SCIP 9.0 branch-and-cut optimization suite. SCIP applies presolving "
        "reductions, linear programming relaxations, Gomory mixed-integer cuts, and branch-and-bound tree searches to prove global optimality."
    )
    add_bullet(
        "Econometric Forecasting Pipeline: ",
        "Implemented in Python using statsmodels v0.14.4. A rolling-origin walk-forward harness splits the 36-month loading series into training sets "
        "and out-of-sample test folds, computing 1-month (h=1) and 3-month (h=3) ahead projections."
    )

    # ─────────────────────────────────────────────────────────────────────────
    # 13. X. RESULTS AND SENSITIVITY ANALYSIS
    # ─────────────────────────────────────────────────────────────────────────
    add_h1("X. Results and Sensitivity Analysis")
    add_h2("A. Routing Algorithmic Latency and Scalability (All-Pairs 506 O–D Benchmark)")
    add_body(
        "Table I presents empirical execution latencies across all 506 rail Origin–Destination pairs, benchmarked against an independent reference "
        "Dijkstra solver and verified for 100% loopless traversal. Production Dijkstra achieved a mean latency of 82.1 µs (P95 = 142.0 µs), well within "
        "interactive dispatching requirements. Yen’s algorithm computed K=3 loopless alternative paths in a mean of 286.0 µs (P95 = 495.0 µs), satisfying "
        "distance monotonicity (d_1 <= d_2 <= d_3) across all evaluations and identifying alternatives for 504 of 506 pairs (99.60%). The remaining two "
        "pairs (Bengaluru–Mysuru and Mysuru–Bengaluru) represent a degree-1 stub corridor with only a single physical rail alignment. Kinematic progression "
        "simulation executed in a mean of 26.6 µs per query (Fig. 3)."
    )

    # TABLE I
    p_t1_lbl = doc.add_paragraph()
    p_t1_lbl.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_t1_lbl.paragraph_format.space_before = Pt(4)
    p_t1_lbl.paragraph_format.space_after = Pt(2)
    p_t1_lbl.paragraph_format.keep_with_next = True
    r_t1 = p_t1_lbl.add_run("Table I. Algorithmic Execution Latency Statistics Across 506 Rail O–D Pairs")
    r_t1.font.name = "Times New Roman"
    r_t1.font.size = Pt(8.5)
    r_t1.font.bold = True

    t1_headers = ["Metric Dimension", "Production Dijkstra", "Reference Dijkstra", "Yen’s K-SP (K=3)", "Kinematic Progression"]
    t1_widths = [Inches(1.8), Inches(1.0), Inches(1.0), Inches(1.1), Inches(1.1)]
    t1_rows = [
        ["Sample Evaluations", "506 pairs", "506 pairs", "506 pairs", "2,530 runs"],
        ["Mean Latency", "82.1 µs (0.082 ms)", "81.8 µs (0.082 ms)", "286.0 µs (0.286 ms)", "26.6 µs (0.027 ms)"],
        ["95th Percentile (P95)", "142.0 µs (0.142 ms)", "141.5 µs (0.142 ms)", "495.0 µs (0.495 ms)", "30.7 µs (0.031 ms)"],
        ["Distance Mismatches", "0 (0.00%)", "Reference Base", "—", "—"],
        ["Continuity Failures", "0 (0.00%)", "0 (0.00%)", "0 (0.00%)", "0 (0.00%)"],
        ["Loopless Traversal Failures", "0 (0.00%)", "0 (0.00%)", "0 (0.00%)", "0 (0.00%)"],
        ["Monotonicity Failures", "—", "—", "0 (0.00%)", "—"],
        ["Network Reachability", "506 / 506 (100.0%)", "506 / 506 (100.0%)", "504 / 506 (99.6%)", "506 / 506 (100.0%)"]
    ]

    tbl1 = doc.add_table(rows=len(t1_rows)+1, cols=len(t1_headers))
    tbl1.alignment = WD_TABLE_ALIGNMENT.CENTER
    apply_table_borders(tbl1)
    add_table_header(tbl1, t1_headers, t1_widths)
    for r_idx, row in enumerate(t1_rows):
        row_elem = tbl1.rows[r_idx+1]
        row_elem._tr.get_or_add_trPr().append(parse_xml(r'<w:cantSplit %s/>' % nsdecls('w')))
        for c_idx, val in enumerate(row):
            cell = row_elem.cells[c_idx]
            cell.width = t1_widths[c_idx]
            set_cell_margins(cell, top=25, bottom=25, left=35, right=35)
            p = cell.paragraphs[0]
            p.alignment = WD_ALIGN_PARAGRAPH.LEFT if c_idx == 0 else WD_ALIGN_PARAGRAPH.CENTER
            p.paragraph_format.space_before = Pt(0)
            p.paragraph_format.space_after = Pt(0)
            p.paragraph_format.line_spacing = 1.0
            r = p.add_run(val)
            r.font.name = "Times New Roman"
            r.font.size = Pt(8)

    add_fig("fig3_routing_latencies.png", "Fig. 3. Algorithmic execution latency comparison across 506 rail O–D pairs (log scale).")

    add_h2("B. Corridor Weather Impedance and Detour Routing (Mumbai–Delhi Corridor)")
    add_body(
        "Table II details routing behavior on the Mumbai–Delhi trunk corridor under varying environmental disruptions. Under clear conditions, "
        "the baseline route traverses the Western Railway corridor via Surat, Ahmedabad, and Jaipur (1,464 km, simulated duration 58.6 h at 25 km/h). "
        "Under uniform alerts (ω̄ = 0.25 and 0.50), route sequence remains invariant while transit time dilates to 73.2 h and 87.8 h (+25.0% and +50.0%). "
        "Under localized obstruction on the Mumbai–Surat link (d_link = 263 km), equating cost to the Central Railway mainline (Mumbai–Pune–Nagpur–Bhopal–Agra–Delhi, "
        "1,879 km) yields an analytical cost-equality multiplier m* = 2.578. At m=10.0, the solver diverts traffic to the Central Railway mainline "
        "(+415 km, +28.35% distance dilation; Fig. 4)."
    )

    # TABLE II
    p_t2_lbl = doc.add_paragraph()
    p_t2_lbl.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_t2_lbl.paragraph_format.space_before = Pt(4)
    p_t2_lbl.paragraph_format.space_after = Pt(2)
    p_t2_lbl.paragraph_format.keep_with_next = True
    r_t2 = p_t2_lbl.add_run("Table II. Environmental Disruption Routing Scenarios on the Mumbai–Delhi Freight Corridor")
    r_t2.font.name = "Times New Roman"
    r_t2.font.size = Pt(8.5)
    r_t2.font.bold = True

    t2_headers = ["Scenario Condition", "Selected Waypoint Path Sequence", "Track Distance", "Distance Δ", "Transit Time", "Time Δ", "Active Alerts"]
    t2_widths = [Inches(1.1), Inches(1.7), Inches(0.65), Inches(0.65), Inches(0.65), Inches(0.60), Inches(0.75)]
    t2_rows = [
        ["Clear Baseline", "Mumbai -> Surat -> Ahmedabad -> Jaipur -> Delhi", "1,464 km", "0.0% (Base)", "58.6 h", "0.0%", "None"],
        ["Uniform Alert (ω̄=0.25)", "Mumbai -> Surat -> Ahmedabad -> Jaipur -> Delhi", "1,464 km", "0.0%", "73.2 h", "+25.0%", "All nodes (0.25)"],
        ["Uniform Alert (ω̄=0.50)", "Mumbai -> Surat -> Ahmedabad -> Jaipur -> Delhi", "1,464 km", "0.0%", "87.8 h", "+50.0%", "All nodes (0.50)"],
        ["Link Blocked (m=10.0)", "Mumbai -> Pune -> Nagpur -> Bhopal -> Agra -> Delhi", "1,879 km", "+28.35% (+415 km)", "75.2 h", "+28.35%", "Mumbai–Surat (m=10)"]
    ]

    tbl2 = doc.add_table(rows=len(t2_rows)+1, cols=len(t2_headers))
    tbl2.alignment = WD_TABLE_ALIGNMENT.CENTER
    apply_table_borders(tbl2)
    add_table_header(tbl2, t2_headers, t2_widths)
    for r_idx, row in enumerate(t2_rows):
        row_elem = tbl2.rows[r_idx+1]
        row_elem._tr.get_or_add_trPr().append(parse_xml(r'<w:cantSplit %s/>' % nsdecls('w')))
        for c_idx, val in enumerate(row):
            cell = row_elem.cells[c_idx]
            cell.width = t2_widths[c_idx]
            set_cell_margins(cell, top=25, bottom=25, left=30, right=30)
            p = cell.paragraphs[0]
            p.alignment = WD_ALIGN_PARAGRAPH.LEFT if c_idx <= 1 else WD_ALIGN_PARAGRAPH.CENTER
            p.paragraph_format.space_before = Pt(0)
            p.paragraph_format.space_after = Pt(0)
            p.paragraph_format.line_spacing = 1.0
            r = p.add_run(val)
            r.font.name = "Times New Roman"
            r.font.size = Pt(7.5)

    add_fig("fig4_weather_detour_impact.png", "Fig. 4. Environmental weather impedance and localized corridor detour impact on Mumbai–Delhi corridor.")

    add_h2("C. Fleet Allocation Optimization Across Standardized Operational Scenarios (A–F)")
    add_body(
        "Table III summarizes fleet allocation performance across Scenarios A through F, comparing OR-Tools SCIP MILP against the greedy baseline. "
        "In unconstrained Scenarios A through E (W=50 to 500 wagons), MILP consistently reduces empty wagon-kilometer waste by 5.42% to 15.15% while "
        "fulfilling equal or higher cargo volume. SCIP runtime scales from 64.80 ms (W=50) to 3,192.02 ms (W=500), demonstrating polynomial computational "
        "tractability for operational shift planning (Fig. 5)."
    )

    # TABLE III
    p_t3_lbl = doc.add_paragraph()
    p_t3_lbl.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_t3_lbl.paragraph_format.space_before = Pt(4)
    p_t3_lbl.paragraph_format.space_after = Pt(2)
    p_t3_lbl.paragraph_format.keep_with_next = True
    r_t3 = p_t3_lbl.add_run("Table III. Empty Wagon Allocation Benchmark Across Standardized Operational Scenarios (A–F)")
    r_t3.font.name = "Times New Roman"
    r_t3.font.size = Pt(8.5)
    r_t3.font.bold = True

    t3_headers = ["Scenario", "Fleet Setup", "Greedy Empty-km", "SCIP Empty-km", "Empty-km Savings", "Greedy Tonnes", "SCIP Tonnes", "SCIP Time", "Optimality Gap"]
    t3_widths = [Inches(0.9), Inches(0.7), Inches(0.7), Inches(0.7), Inches(0.65), Inches(0.65), Inches(0.65), Inches(0.65), Inches(0.5)]
    t3_rows = [
        ["Scenario A", "W=50, D=10", "11,570.0 km", "10,943.0 km", "+5.42%", "1,600.0 t", "1,600.0 t", "64.80 ms", "0.00%"],
        ["Scenario B", "W=100, D=20", "22,544.0 km", "20,188.0 km", "+10.45%", "3,200.0 t", "3,200.0 t", "91.13 ms", "0.00%"],
        ["Scenario C", "W=200, D=40", "44,612.0 km", "38,591.0 km", "+13.50%", "6,400.0 t", "6,400.0 t", "248.87 ms", "0.00%"],
        ["Scenario D", "W=300, D=60", "64,880.0 km", "55,051.0 km", "+15.15%", "9,600.0 t", "9,600.0 t", "694.49 ms", "0.00%"],
        ["Scenario E", "W=500, D=100", "112,410.0 km", "97,800.0 km", "+13.00%", "16,000.0 t", "16,000.0 t", "3,192.02 ms", "0.00%"],
        ["Scenario F*", "W=150, D=30", "21,622.0 km", "25,167.0 km", "-16.40%*", "4,222.2 t", "4,457.7 t", "195.42 ms", "0.00%"]
    ]

    tbl3 = doc.add_table(rows=len(t3_rows)+1, cols=len(t3_headers))
    tbl3.alignment = WD_TABLE_ALIGNMENT.CENTER
    apply_table_borders(tbl3)
    add_table_header(tbl3, t3_headers, t3_widths)
    for r_idx, row in enumerate(t3_rows):
        row_elem = tbl3.rows[r_idx+1]
        row_elem._tr.get_or_add_trPr().append(parse_xml(r'<w:cantSplit %s/>' % nsdecls('w')))
        for c_idx, val in enumerate(row):
            cell = row_elem.cells[c_idx]
            cell.width = t3_widths[c_idx]
            set_cell_margins(cell, top=25, bottom=25, left=25, right=25)
            p = cell.paragraphs[0]
            p.alignment = WD_ALIGN_PARAGRAPH.LEFT if c_idx == 0 else WD_ALIGN_PARAGRAPH.CENTER
            p.paragraph_format.space_before = Pt(0)
            p.paragraph_format.space_after = Pt(0)
            p.paragraph_format.line_spacing = 1.0
            r = p.add_run(val)
            r.font.name = "Times New Roman"
            r.font.size = Pt(7.5)

    add_fig("fig5_allocation_empty_km.png", "Fig. 5. Fleet allocation empty wagon-kilometer comparison across Scenarios A through F.")

    add_h2("D. Rolling-Origin Walk-Forward Demand Forecasting")
    add_body(
        "Table IV summarizes walk-forward forecasting backtesting across five commodity streams over 36 monthly observations (April 2021 to March 2024). "
        "Seasonal-Naive serves as the benchmark baseline. Holt-Winters ETS achieves consistently low MAPE across all commodities (0.54% at h=1 and 1.00% at h=3), "
        "converging with zero warning events across all 110 evaluation folds (Fig. 6). In contrast, Box-Jenkins SARIMAX triggers 248 warning events (110 DeprecationWarnings, "
        "110 UserWarnings, 18 ConvergenceWarnings, and 10 RuntimeWarnings, with 18 fits failing MLE convergence)."
    )

    # TABLE IV
    p_t4_lbl = doc.add_paragraph()
    p_t4_lbl.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_t4_lbl.paragraph_format.space_before = Pt(4)
    p_t4_lbl.paragraph_format.space_after = Pt(2)
    p_t4_lbl.paragraph_format.keep_with_next = True
    r_t4 = p_t4_lbl.add_run("Table IV. Commodity Demand Forecasting Performance Across Walk-Forward Folds (MAPE)")
    r_t4.font.name = "Times New Roman"
    r_t4.font.size = Pt(8.5)
    r_t4.font.bold = True

    t4_headers = ["Commodity Stream", "Seasonal-Naive h=1", "Holt-Winters ETS h=1", "SARIMAX h=1", "Seasonal-Naive h=3", "Holt-Winters ETS h=3", "SARIMAX h=3"]
    t4_widths = [Inches(1.5), Inches(0.75), Inches(0.75), Inches(0.75), Inches(0.75), Inches(0.75), Inches(0.75)]
    t4_rows = [
        ["Coal", "6.74%", "0.54%", "0.35%", "6.74%", "1.01%", "0.77%"],
        ["Raw Material for Steel", "5.67%", "0.54%", "0.55%", "5.67%", "0.91%", "0.67%"],
        ["Cement", "6.01%", "0.69%", "0.74%", "6.01%", "1.07%", "0.82%"],
        ["Fertilizers", "6.70%", "0.83%", "0.68%", "6.70%", "1.95%", "1.56%"],
        ["POL (Petroleum)*", "4.63%", "0.10%", "0.00%*", "4.63%", "0.07%", "0.07%*"],
        ["Macro Average", "5.95%", "0.54%", "0.47%", "5.95%", "1.00%", "0.78%"]
    ]

    tbl4 = doc.add_table(rows=len(t4_rows)+1, cols=len(t4_headers))
    tbl4.alignment = WD_TABLE_ALIGNMENT.CENTER
    apply_table_borders(tbl4)
    add_table_header(tbl4, t4_headers, t4_widths)
    for r_idx, row in enumerate(t4_rows):
        row_elem = tbl4.rows[r_idx+1]
        row_elem._tr.get_or_add_trPr().append(parse_xml(r'<w:cantSplit %s/>' % nsdecls('w')))
        for c_idx, val in enumerate(row):
            cell = row_elem.cells[c_idx]
            cell.width = t4_widths[c_idx]
            set_cell_margins(cell, top=25, bottom=25, left=30, right=30)
            p = cell.paragraphs[0]
            p.alignment = WD_ALIGN_PARAGRAPH.LEFT if c_idx == 0 else WD_ALIGN_PARAGRAPH.CENTER
            p.paragraph_format.space_before = Pt(0)
            p.paragraph_format.space_after = Pt(0)
            p.paragraph_format.line_spacing = 1.0
            r = p.add_run(val)
            r.font.name = "Times New Roman"
            r.font.size = Pt(7.5)

    add_fig("fig6_forecasting_error.png", "Fig. 6. Commodity demand forecasting MAPE comparison across walk-forward folds.")

    add_h2("E. Sensitivity Analysis of Allocation Objective to Penalty Scaling")
    add_body(
        "To rigorously verify the stability of the SCIP MILP allocation solution under varying commercial penalty parameterizations, "
        "we conducted an empirical sensitivity analysis on Scenario F by scaling the priority shortage penalty vector across seven orders of magnitude "
        "(multiplier s in [0.01x, 10.00x], corresponding to trade-off ratios ρ in [10, 100,000] wagon-km/tonne). Table V demonstrates that "
        "the optimal allocation solution is completely invariant across the operational range from 0.50x to 2.00x baseline penalty weights, identically "
        "stabilizing at 25,167.0 km empty haulage and 4,457.7 tonnes fulfilled. Even under extreme 5.00x and 10.00x penalties, empty haulage expands "
        "by only +2.56% to +3.52% to recover an additional 0.2 tonnes of marginal cargo, confirming the structural robustness of the formulation."
    )

    # TABLE V: SENSITIVITY ANALYSIS TABLE
    p_t5_lbl = doc.add_paragraph()
    p_t5_lbl.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_t5_lbl.paragraph_format.space_before = Pt(4)
    p_t5_lbl.paragraph_format.space_after = Pt(2)
    p_t5_lbl.paragraph_format.keep_with_next = True
    r_t5 = p_t5_lbl.add_run("Table V. Empirical Sensitivity Analysis of Allocation Solution to Objective Penalty Scaling (Scenario F)")
    r_t5.font.name = "Times New Roman"
    r_t5.font.size = Pt(8.5)
    r_t5.font.bold = True

    t5_headers = ["Multiplier (s)", "Penalty Ratio (ρ)", "Empty Wagon-km", "Diff vs. Base", "Fulfilled Tonnage", "Unmet Tonnage", "Solver Status", "Optimality Gap"]
    t5_widths = [Inches(0.75), Inches(0.9), Inches(0.8), Inches(0.75), Inches(0.8), Inches(0.75), Inches(0.75), Inches(0.6)]
    t5_rows = [
        ["0.01x", "ρ in [10, 100]", "12,464.0 km", "-50.48%", "4,065.2 t", "890.9 t", "OPTIMAL", "0.00%"],
        ["0.10x", "ρ in [100, 1,000]", "21,699.0 km", "-13.78%", "4,451.6 t", "504.5 t", "OPTIMAL", "0.00%"],
        ["0.50x", "ρ in [500, 5,000]", "25,167.0 km", "+0.00%", "4,457.7 t", "498.4 t", "OPTIMAL", "0.00%"],
        ["1.00x (Base)", "ρ in [1k, 10k]", "25,167.0 km", "0.00% (Base)", "4,457.7 t", "498.4 t", "OPTIMAL", "0.00%"],
        ["2.00x", "ρ in [2k, 20k]", "25,167.0 km", "+0.00%", "4,457.7 t", "498.4 t", "OPTIMAL", "0.00%"],
        ["5.00x", "ρ in [5k, 50k]", "26,054.0 km", "+3.52%", "4,457.9 t", "498.2 t", "OPTIMAL", "0.00%"],
        ["10.00x", "ρ in [10k, 100k]", "25,811.0 km", "+2.56%", "4,457.9 t", "498.2 t", "OPTIMAL", "0.00%"]
    ]

    tbl5 = doc.add_table(rows=len(t5_rows)+1, cols=len(t5_headers))
    tbl5.alignment = WD_TABLE_ALIGNMENT.CENTER
    apply_table_borders(tbl5)
    add_table_header(tbl5, t5_headers, t5_widths)
    for r_idx, row in enumerate(t5_rows):
        row_elem = tbl5.rows[r_idx+1]
        row_elem._tr.get_or_add_trPr().append(parse_xml(r'<w:cantSplit %s/>' % nsdecls('w')))
        for c_idx, val in enumerate(row):
            cell = row_elem.cells[c_idx]
            cell.width = t5_widths[c_idx]
            set_cell_margins(cell, top=25, bottom=25, left=25, right=25)
            p = cell.paragraphs[0]
            p.alignment = WD_ALIGN_PARAGRAPH.LEFT if c_idx <= 1 else WD_ALIGN_PARAGRAPH.CENTER
            p.paragraph_format.space_before = Pt(0)
            p.paragraph_format.space_after = Pt(0)
            p.paragraph_format.line_spacing = 1.0
            r = p.add_run(val)
            r.font.name = "Times New Roman"
            r.font.size = Pt(7.5)

    # ─────────────────────────────────────────────────────────────────────────
    # 14. XI. DATA MODEL
    # ─────────────────────────────────────────────────────────────────────────
    add_h1("XI. Data Model")
    add_body(
        "To ensure complete transparency and reproducibility, Table VI details the data model and computational pipeline mapping "
        "across all three functional modules of the AFIS framework. The data model specifies the available input fields, the processing "
        "component, and the resulting analytical outputs supported by the codebase."
    )

    # TABLE VI: DATA MODEL TABLE
    p_t6_lbl = doc.add_paragraph()
    p_t6_lbl.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_t6_lbl.paragraph_format.space_before = Pt(4)
    p_t6_lbl.paragraph_format.space_after = Pt(2)
    p_t6_lbl.paragraph_format.keep_with_next = True
    r_t6 = p_t6_lbl.add_run("Table VI. AFIS Framework Data Model and Computational Processing Pipeline")
    r_t6.font.name = "Times New Roman"
    r_t6.font.size = Pt(8.5)
    r_t6.font.bold = True

    t6_headers = ["Functional Module", "Input Data & Field Entities", "Data Source & Scope", "Processing Model / Solver", "Resulting Output Metrics"]
    t6_widths = [Inches(1.1), Inches(1.5), Inches(1.1), Inches(1.1), Inches(1.3)]
    t6_rows = [
        ["Corridor Routing & Detour Mitigation", 
         "Station IDs, names, geographic coordinates; Corridor edges (u, v), OSM distance d(u,v) [km]; Weather alert severity ω̄(e) ∈ [0, 1]; Obstruction multiplier m ≥ 1.0",
         "OpenStreetMap rail centerlines; 23 junction nodes, 33 physical corridors, 506 O–D pairs",
         "Dijkstra min-heap pathfinder; Yen’s loopless K-SP (K=3); Kinematic traversal (v_nom=25 km/h)",
         "Optimal corridor sequence; Effective path distance c(P); Kinematic transit duration Δt; Analytical diversion threshold m*"],
        ["Rolling Stock Fleet Allocation",
         "Wagon records: {id, mechanical type, capacity C_w, initial yard s_w, status}; Demand orders: {id, commodity, origin o_d, dest, requested tonnage Q_d, priority π_d ∈ {1..4}}; Yard buffer limits (Y_s - I_s)",
         "Standardized operational benchmarks (Scenarios A–F); W=50 to 500 wagons, D=10 to 100 demands; Station yard buffers (5 to 15 slots)",
         "Google OR-Tools SCIP 9.0 branch-and-cut MILP vs. Deterministic Priority-Greedy baseline",
         "Binary assignment matrix x_wd; Delivered freight tonnes F_d; Shortage slack u_d; Empty wagon-km; Total penalized objective cost Z; Solver latency & optimality gap"],
        ["Macroeconomic Demand Forecasting",
         "Monthly commodity loading time-series: {date, commodity category, freight tonnage in MT}; Horizons: h=1, h=3 months",
         "Ministry of Railways records via OGD Platform India (Resource ID: 9ef84268...); 36 consecutive months (Apr 2021–Mar 2024); 5 commodities",
         "Seasonal-Naive baseline; Holt-Winters Multiplicative ETS (α, β, γ); Box-Jenkins SARIMAX (1,1,0)x(0,1,1)_12",
         "Out-of-sample point forecasts ŷ_{t+h}; Mean Absolute Percentage Error (MAPE %); Parameter convergence status; Warning event classification"]
    ]

    tbl6 = doc.add_table(rows=len(t6_rows)+1, cols=len(t6_headers))
    tbl6.alignment = WD_TABLE_ALIGNMENT.CENTER
    apply_table_borders(tbl6)
    add_table_header(tbl6, t6_headers, t6_widths)
    for r_idx, row in enumerate(t6_rows):
        row_elem = tbl6.rows[r_idx+1]
        row_elem._tr.get_or_add_trPr().append(parse_xml(r'<w:cantSplit %s/>' % nsdecls('w')))
        for c_idx, val in enumerate(row):
            cell = row_elem.cells[c_idx]
            cell.width = t6_widths[c_idx]
            set_cell_margins(cell, top=25, bottom=25, left=30, right=30)
            p = cell.paragraphs[0]
            p.alignment = WD_ALIGN_PARAGRAPH.LEFT
            p.paragraph_format.space_before = Pt(0)
            p.paragraph_format.space_after = Pt(0)
            p.paragraph_format.line_spacing = 1.0
            r = p.add_run(val)
            r.font.name = "Times New Roman"
            r.font.size = Pt(7.5)

    # ─────────────────────────────────────────────────────────────────────────
    # 15. XII. COMPARISON OF RESULTS
    # ─────────────────────────────────────────────────────────────────────────
    add_h1("XII. Comparison of Results")
    add_body(
        "To establish rigorous algorithmic benchmarks, each module of AFIS was directly compared against established baseline methods "
        "under identical test conditions:"
    )
    add_bullet(
        "Routing Baseline Comparison: ",
        "Production Dijkstra was evaluated against an independent Reference Dijkstra implementation across all 506 Origin–Destination pairs. "
        "Both solvers demonstrated 100% distance equivalence with zero mismatches, verifying software correctness. Production Dijkstra achieved "
        "a mean latency of 82.1 µs versus 81.8 µs for the reference. Yen's K-SP achieved 286.0 µs latency, successfully discovering loopless alternative "
        "routes for 99.6% of pairs, with the remaining 0.4% confirmed as topological stub tracks."
    )
    add_bullet(
        "Allocation Baseline Comparison: ",
        "Across unconstrained Scenarios A through E (Table III), OR-Tools SCIP MILP reduced non-revenue empty wagon-kilometers by 5.42% to 15.15% "
        "compared to the deterministic greedy baseline. In the tightly constrained Scenario F, the greedy heuristic halted dispatching due to local siding "
        "saturation, fulfilling only 4,222.2 tonnes. In contrast, SCIP MILP fulfilled 4,457.7 tonnes (+235.5 t recovery), reducing unmet priority penalties "
        "by 25.10% and cutting total penalized cost by 24.67%."
    )
    add_bullet(
        "Demand Forecasting Baseline Comparison: ",
        "Seasonal-Naive projected a macro-average MAPE of 5.95% at h=1 and h=3 (Table IV). Holt-Winters ETS reduced forecasting error to 0.54% (h=1) "
        "and 1.00% (h=3), achieving 100% convergence across all 110 folds with zero warnings. Box-Jenkins SARIMAX achieved an average error of 0.47% (h=1) "
        "and 0.78% (h=3), but suffered 18 non-convergent fits and triggered 248 total warning events."
    )

    # ─────────────────────────────────────────────────────────────────────────
    # 16. XIII. JUSTIFICATION OF RESULTS
    # ─────────────────────────────────────────────────────────────────────────
    add_h1("XIII. Justification of Results")
    add_body(
        "A critical scientific requirement is interpreting why the observed empirical outcomes occur and connecting them directly to underlying "
        "mathematical properties and data characteristics:"
    )
    add_bullet(
        "Operational Trade-off in Scenario F: ",
        "In Scenario F (Table III), the MILP solver recorded a negative empty-km saving (-16.40%) relative to the greedy baseline. Far from indicating "
        "an algorithmic defect, this result demonstrates the necessity of multi-criteria global optimization in capacity-constrained networks. Scenario F "
        "models 150 wagons and 30 demands (total requested tonnage 4,956.1 t) under tightly constrained station yard buffers (5 to 15 spare wagon slots). "
        "When local sidings become saturated, the greedy heuristic halts allocations, leaving 733.9 t unfulfilled (including 254.5 t of High-priority cargo). "
        "In contrast, the MILP solver strategically incurs 3,545.0 additional empty wagon-km (+16.40%) to route empty rolling stock from distant depots, "
        "recovering 235.5 t of freight and reducing unfulfilled demand penalties by 517,500 points, as detailed in Table VII."
    )

    # TABLE VII: SCENARIO F OPERATIONAL TRADE-OFF
    p_t7_lbl = doc.add_paragraph()
    p_t7_lbl.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p_t7_lbl.paragraph_format.space_before = Pt(4)
    p_t7_lbl.paragraph_format.space_after = Pt(2)
    p_t7_lbl.paragraph_format.keep_with_next = True
    r_t7 = p_t7_lbl.add_run("Table VII. Scenario F Operational Trade-off: Greedy Baseline vs. OR-Tools SCIP MILP")
    r_t7.font.name = "Times New Roman"
    r_t7.font.size = Pt(8.5)
    r_t7.font.bold = True

    t7_headers = ["Performance Metric Dimension", "Greedy Heuristic", "OR-Tools SCIP MILP", "Operational Impact & Trade-off"]
    t7_widths = [Inches(1.8), Inches(1.1), Inches(1.1), Inches(2.1)]
    t7_rows = [
        ["Fulfilled Freight Tonnage", "4,222.2 t", "4,457.7 t", "+235.5 t (+5.58% commercial cargo recovery)"],
        ["Unfulfilled Demand Slack (u)", "733.9 t", "498.4 t", "-235.5 t (-32.09% shortage reduction)"],
        ["• High-Priority Shortage (π=2)", "254.5 t", "198.2 t", "-56.3 t recovered for high-priority consignments"],
        ["• Medium-Priority Shortage (π=3)", "309.5 t", "252.7 t", "-56.8 t recovered for medium-priority freight"],
        ["• Low-Priority Shortage (π=4)", "169.9 t", "47.5 t", "-122.4 t recovered for low-priority freight"],
        ["• Critical Shortage (π=1)", "0.0 t", "0.0 t", "100% satisfied by both methods (no critical shortage)"],
        ["Empty Repositioning Distance", "21,622.0 km", "25,167.0 km", "+3,545.0 km (+16.40% additional haulage incurred)"],
        ["Unfulfilled Demand Penalty Cost", "2,061,400.0 pts", "1,543,900.0 pts", "-517,500.0 pts (-25.10% shortage penalty reduction)"],
        ["Total Penalized Objective (Z)", "2,083,022.0 pts", "1,569,067.0 pts", "-513,955.0 pts (-24.67% net operational savings)"],
        ["SCIP Optimality Status", "—", "OPTIMAL (0.00% gap)", "Proven global optimum in 195.42 ms"]
    ]

    tbl7 = doc.add_table(rows=len(t7_rows)+1, cols=len(t7_headers))
    tbl7.alignment = WD_TABLE_ALIGNMENT.CENTER
    apply_table_borders(tbl7)
    add_table_header(tbl7, t7_headers, t7_widths)
    for r_idx, row in enumerate(t7_rows):
        row_elem = tbl7.rows[r_idx+1]
        row_elem._tr.get_or_add_trPr().append(parse_xml(r'<w:cantSplit %s/>' % nsdecls('w')))
        for c_idx, val in enumerate(row):
            cell = row_elem.cells[c_idx]
            cell.width = t7_widths[c_idx]
            set_cell_margins(cell, top=25, bottom=25, left=30, right=30)
            p = cell.paragraphs[0]
            p.alignment = WD_ALIGN_PARAGRAPH.LEFT if c_idx == 0 or c_idx == 3 else WD_ALIGN_PARAGRAPH.CENTER
            p.paragraph_format.space_before = Pt(0)
            p.paragraph_format.space_after = Pt(0)
            p.paragraph_format.line_spacing = 1.0
            r = p.add_run(val)
            r.font.name = "Times New Roman"
            r.font.size = Pt(7.5)

    add_body(
        "Arithmetic decomposition verifies that the net objective improvement is ΔZ_net = 517,500.0 - 3,545.0 = 513,955.0 penalty points "
        "(a 24.67% net cost reduction). Because priority shortage penalties ($5,000 to $10,000/t) vastly outweigh unit empty haulage ($1.0/km), "
        "incurring additional repositioning distance to serve high-priority freight is economically optimal."
    )
    add_bullet(
        "Econometric Stability of Holt-Winters vs. SARIMAX: ",
        "During walk-forward evaluation across 110 folds, SARIMAX recorded lower headline MAPE (0.47% vs. 0.54% at h=1). However, two empirical "
        "factors explain why Holt-Winters ETS is the scientifically defensible recommendation for production deployment: (i) Statistical Warning "
        "Decomposition: Across 110 fits, statsmodels emitted 248 total warning events for SARIMAX (110 DeprecationWarnings, 110 UserWarnings due to "
        "N <= 36 sample size being insufficient for 17 seasonal parameters, 18 ConvergenceWarnings representing true MLE optimization failures, and 10 "
        "RuntimeWarnings from Hessian inversion singularities). In contrast, Holt-Winters ETS converged in 100% of folds with zero warnings; and (ii) "
        "Deterministic POL Artifact: SARIMAX achieves an apparent 0.00% MAPE on Petroleum, Oil & Lubricants (POL; Table IV). Empirical inspection reveals "
        "that monthly POL loading exhibits a constant annual increment of exactly +0.20 MT relative to the prior year (y_t = y_{t-12} + 0.20 MT; verified "
        "across all 24 observations from Month 13 to 36 with 0.000000 MT variance; Fig. 7). Double-differencing reduces this series identically to zero variance, "
        "allowing exact algebraic reconstruction. This 0.00% error is therefore an administrative reporting artifact rather than superior predictive capability."
    )
    add_fig("fig7_pol_series_analysis.png", "Fig. 7. Empirical verification of deterministic annual increment in petroleum (POL) loading.")

    # ─────────────────────────────────────────────────────────────────────────
    # 17. XIV. CONCLUSION
    # ─────────────────────────────────────────────────────────────────────────
    add_h1("XIV. Conclusion")
    add_body(
        "This paper presented an empirical, multi-criteria algorithmic evaluation of freight corridor routing, weather disruption mitigation, "
        "rolling stock allocation, and commodity demand forecasting within the Autonomous Freight Intelligence System (AFIS) framework on a "
        "representative 23-node broad-gauge Indian Railways subgraph. Answering our core research questions:"
    )
    add_bullet(
        "RQ1 (Environmental Routing): ",
        "Uniform weather alerts preserve route sequence invariance while inflating transit durations (+25.0% and +50.0%); localized obstruction on "
        "the Mumbai–Surat link triggers an analytical cost-equality threshold at multiplier m* ≈ 2.578, with dynamic detour via Central Railway "
        "(+415 km, +28.35%) verified under severe disruption testing (m=10.0)."
    )
    add_bullet(
        "RQ2 (Alternative Paths): ",
        "Yen’s K-shortest paths achieves 286.0 µs mean latency and 99.6% alternative corridor coverage across 506 pairs, with mean detour ratios of "
        "1.7656 (K=2) and 2.1684 (K=3)."
    )
    add_bullet(
        "RQ3 (Fleet Allocation): ",
        "OR-Tools SCIP MILP proves globally optimal across six benchmark scenarios. Under tight yard limits (Scenario F), the solver deliberately "
        "incurs +16.40% more empty repositioning to recover 235.5 additional tonnes of freight across demand priorities (+56.3 t High, +56.8 t Medium, "
        "+122.4 t Low; Critical demand 100% satisfied by both methods), achieving a 24.67% reduction in penalized operational cost."
    )
    add_bullet(
        "RQ4 (Forecasting Stability): ",
        "While SARIMAX achieves lower numerical MAPE (0.47% at h=1), it triggers 248 total warning events across 110 walk-forward fits (110 DeprecationWarnings, "
        "110 UserWarnings, 18 ConvergenceWarnings, and 10 RuntimeWarnings, with 18 fits failing MLE convergence). Holt-Winters ETS achieves zero warnings with "
        "100% convergence reliability, establishing it as the robust operational standard for short macroeconomic freight series."
    )

    # ─────────────────────────────────────────────────────────────────────────
    # 18. XV. FUTURE WORK
    # ─────────────────────────────────────────────────────────────────────────
    add_h1("XV. Future Work")
    add_body(
        "Future research will extend the AFIS algorithmic framework across four key operational dimensions without introducing unsupported claims:"
    )
    add_numbered_item(
        "1.", "Microscopic Track Dynamics: ",
        "Incorporating ruling track gradients, permissible axle loadings (22.82 t vs. 25 t), electric traction territory boundaries, and block signaling headways."
    )
    add_numbered_item(
        "2.", "Dynamic Multi-Period Allocation: ",
        "Extending the static single-period MILP into a rolling-horizon dynamic model that incorporates train rake assembly, locomotive power balancing, "
        "and classification yard shunting dwell times."
    )
    add_numbered_item(
        "3.", "Integration with Live Telemetry: ",
        "Connecting the decision-support pipeline to live wayside RFID and GPS rake tracking feeds via secure enterprise APIs."
    )
    add_numbered_item(
        "4.", "Disaggregated Spatial Forecasting: ",
        "Extending commodity demand forecasting from national aggregate series to station- and division-level freight loading origins across multi-year horizons."
    )

    # ─────────────────────────────────────────────────────────────────────────
    # 19. ACKNOWLEDGEMENT
    # ─────────────────────────────────────────────────────────────────────────
    add_h1("Acknowledgement")
    add_body(
        "The authors express their gratitude to Ballari Institute of Technology & Management (BITM), Ballari, for institutional and computing facilities "
        "support. We also acknowledge the open-data contributors of OpenStreetMap and the Open Government Data (OGD) Platform India (data.gov.in) for providing "
        "publicly accessible railway infrastructure alignments and official freight loading statistics."
    )

    # ─────────────────────────────────────────────────────────────────────────
    # 20. REFERENCES
    # ─────────────────────────────────────────────────────────────────────────
    add_h1("References")
    references = [
        "[1]  E. W. Dijkstra, “A note on two problems in connexion with graphs,” Numerische Mathematik, vol. 1, no. 1, pp. 269–271, Dec. 1959.",
        "[2]  J. Y. Yen, “Finding the K shortest loopless paths in a network,” Management Science, vol. 17, no. 11, pp. 712–716, Jul. 1971.",
        "[3]  J.-F. Cordeau, P. Toth, and D. Vigo, “A survey of optimization models for train routing and scheduling,” Transportation Science, vol. 32, no. 4, pp. 380–404, Nov. 1998.",
        "[4]  R. K. Ahuja, T. L. Magnanti, and J. B. Orlin, Network Flows: Theory, Algorithms, and Applications. Englewood Cliffs, NJ: Prentice Hall, 1993.",
        "[5]  R. M. Lusby, J. Larsen, M. Ehrgott, and D. Ryan, “Railway track allocation: models and methods,” OR Spectrum, vol. 33, no. 4, pp. 843–883, Oct. 2011.",
        "[6]  M. Joborn, T. G. Crainic, M. Gendreau, K. Holmberg, and J. T. Lundgren, “Economies of scale in empty freight car distribution,” Transportation Science, vol. 38, no. 2, pp. 121–134, May 2004.",
        "[7]  L. Perron and V. Furnon, “OR-Tools,” Google LLC, 2024. [Online]. Available: https://developers.google.com/optimization",
        "[8]  R. J. Hyndman and G. Athanasopoulos, Forecasting: Principles and Practice, 2nd ed. Melbourne, Australia: OTexts, 2018.",
        "[9]  G. E. P. Box, G. M. Jenkins, G. C. Reinsel, and G. M. Ljung, Time Series Analysis: Forecasting and Control, 5th ed. Hoboken, NJ: John Wiley & Sons, 2015.",
        "[10]  Ministry of Railways, Government of India, Indian Railways Year Book 2022–23. New Delhi: Railway Board, 2023.",
        "[11]  M. Haklay and P. Weber, “OpenStreetMap: User-generated street maps,” IEEE Pervasive Computing, vol. 7, no. 4, pp. 12–18, Oct.–Dec. 2008.",
        "[12]  A. Caprara, M. Fischetti, and P. Toth, “Modeling and solving the train timetabling problem,” Operations Research, vol. 50, no. 5, pp. 851–861, Oct. 2002.",
        "[13]  C. A. Floudas, Nonlinear and Mixed-Integer Optimization: Fundamentals and Applications. New York: Oxford University Press, 1995.",
        "[14]  Open Government Data (OGD) Platform India, “Monthly Railway Freight Loading Statistics,” Ministry of Railways, Resource ID: 9ef84268-d588-465a-a308-a864a43d0070, 2024. [Online]. Available: https://data.gov.in",
        "[15]  I. A. Hansen and J. Pachl, Eds., Railway Timetable & Traffic: Analysis, Modelling, Simulation. Hamburg, Germany: Eurailpress, 2008.",
        "[16]  J. Pachl, Railway Operation and Control, 4th ed. Mountlake Terrace, WA: VTD Rail Publishing, 2018."
    ]

    for ref in references:
        p_ref = doc.add_paragraph()
        p_ref.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
        p_ref.paragraph_format.space_before = Pt(0)
        p_ref.paragraph_format.space_after = Pt(2)
        p_ref.paragraph_format.line_spacing = 1.0
        p_ref.paragraph_format.left_indent = Inches(0.25)
        p_ref.paragraph_format.first_line_indent = Inches(-0.25)
        r_ref = p_ref.add_run(ref)
        r_ref.font.name = "Times New Roman"
        r_ref.font.size = Pt(8.5)
        md_lines.append(f"{ref}  \n")

    # ─────────────────────────────────────────────────────────────────────────
    # SAVE FILES
    # ─────────────────────────────────────────────────────────────────────────
    print(f"Saving compiled DOCX to {OUT_DOCX}...")
    doc.save(OUT_DOCX)

    md_content = "\n".join(md_lines)
    print(f"Saving compiled Markdown to {OUT_MD}...")
    with open(OUT_MD, "w", encoding="utf-8") as f:
        f.write(md_content)

    print("Compilation complete!")

if __name__ == "__main__":
    create_document()
