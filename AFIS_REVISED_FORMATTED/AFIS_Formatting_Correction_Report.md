# AFIS AIDE 2026: Comprehensive Manuscript Formatting and Visual Correction Audit Report

**Target Conference:** Artificial Intelligence and Data Engineering (AIDE 2026)  
**Publisher / Template Source:** Hinweis Research Official Word Template (`media_1792409738896_547afad0.docx`)  
**Revised Paper Title:** *AFIS: An AI-Driven Framework for Railway Freight Management*  
**Date of Completion:** October 20, 2026  
**Primary Deliverables:**
- Editable Manuscript (Word): [`AFIS_REVISED_FORMATTED/AFIS_Railway_Freight_Paper.docx`](file:///Users/ashithshankaravula/Downloads/afis/AFIS_REVISED_FORMATTED/AFIS_Railway_Freight_Paper.docx)
- Submission PDF (Word Native Engine): [`AFIS_REVISED_FORMATTED/AFIS_Railway_Freight_Paper.pdf`](file:///Users/ashithshankaravula/Downloads/afis/AFIS_REVISED_FORMATTED/AFIS_Railway_Freight_Paper.pdf)
- Complete Markdown Manuscript: [`AFIS_REVISED_FORMATTED/AFIS_Railway_Freight_Paper.md`](file:///Users/ashithshankaravula/Downloads/afis/AFIS_REVISED_FORMATTED/AFIS_Railway_Freight_Paper.md)
- Mirror Copies: [`docs/research/AFIS_REVISED_FORMATTED/`](file:///Users/ashithshankaravula/Downloads/afis/docs/research/AFIS_REVISED_FORMATTED/)
- Automated Builder Script: [`docs/research/build_revised_formatted_manuscript.py`](file:///Users/ashithshankaravula/Downloads/afis/docs/research/build_revised_formatted_manuscript.py)

---

## 1. Executive Summary

This audit and formatting pass resolved the visual, typographical, and structural deficiencies present in previous iterations of the AFIS research manuscript while rigorously preserving 100% of the underlying scientific data, experimental findings, mathematical models, and author details.

All modifications directly adhered to the official Hinweis Research AIDE 2026 Word template. Crucially, the manuscript was compiled into an entirely separate, clean output folder (`AFIS_REVISED_FORMATTED/`) without modifying or overwriting any baseline files. The resulting document was converted directly via Microsoft Word's native typography engine into a publication-ready, 12-page PDF and verified through page-by-page visual rasterization.

---

## 2. Detailed Task-by-Task Implementation Summary

### Task 1: Conference Template Inspection and Adherence
- **Template Analyzed:** Extracted and parsed the underlying OpenXML specifications of `media_1792409738896_547afad0.docx`.
- **Page Geometry:** A4 Paper ($210 \times 297\text{ mm}$), Top Margin = $3.25\text{ cm}$ ($1.28\text{ in}$), Bottom Margin = $3.25\text{ cm}$ ($1.28\text{ in}$), Left Margin = $3.00\text{ cm}$ ($1.18\text{ in}$), Right Margin = $2.50\text{ cm}$ ($0.98\text{ in}$). Printable text width is exactly $15.50\text{ cm}$ ($6.10\text{ in}$).
- **Typographical Hierarchy:**
  - Paper Title: $20\text{ pt}$ Bold, Centered, single-spaced ($6\text{ pt}$ before, $6\text{ pt}$ after).
  - Author Names: $10\text{ pt}$ Bold, Centered ($0\text{ pt}$ before, $2\text{ pt}$ after).
  - Department / Affiliation: $9\text{ pt}$ Italic, Centered ($0\text{ pt}$ before, $2\text{ pt}$ after).
  - Author Emails: $9\text{ pt}$ Regular, Centered ($0\text{ pt}$ before, $8\text{ pt}$ after).
  - Abstract & Index Terms: $9\text{ pt}$ Justified, bold label prefix with em-dash (`Abstract—` / `Index Terms—`).
  - Section Headings (Level 1): $10\text{ pt}$ Bold, Centered, Roman numerals in Title Case (`I.  Introduction`, `12\text{ pt}$ before, $6\text{ pt}$ after). Non-numbered sections: `Acknowledgment`, `References`.
  - Subheadings (Level 2): $10\text{ pt}$ Bold Italic, Left-aligned, Lettered (`A.  Railway Routing...`, `6\text{ pt}$ before, $3\text{ pt}$ after).
  - Main Body Text: $9\text{ pt}$ Times New Roman, Justified, Single-spaced ($0\text{ pt}$ before, $2\text{ pt}$ after, $0\text{ in}$ first-line indent).
  - Table Captions: $8\text{ pt}$ Bold, Centered, placed **above** tables (`Table I.  Algorithmic Execution...`).
  - Figure Captions: $8\text{ pt}$ Bold, Centered, placed **below** figures (`Fig. 1.  AFIS Modular...`).

### Task 2: Elimination of Abnormal Word Spacing and Justification Gaps
- **Root Cause Analysis:** In python-docx, text containing newline escape sequences (`\n` or `\r`) placed inside justified paragraphs creates soft line break runs (`<w:br/>`). Microsoft Word treats soft line breaks as continuous running text and stretches the preceding words across the full $15.5\text{ cm}$ line width, causing 1- to 2-inch blank gaps between words.
- **Remediation:** 
  1. Sanitized all text streams by removing all raw internal line break characters.
  2. Implemented dedicated Word bullet lists using OpenXML paragraph formatting with strict hanging indents (`w:left="360"` dxa / $0.25\text{ in}$, `w:hanging="360"` dxa / $-0.25\text{ in}$).
  3. Formatted list bold lead-ins (`Hardware Platform: `, `Software Runtime: `, etc.) as inline runs within distinct paragraphs, preventing justification distortion.

### Task 3: Title-Page Layout and Header Correction
- **Updated Title:** Implemented the exact user-specified title:
  $$\textbf{AFIS: An AI-Driven Framework for Railway Freight Management}$$
- **Visual Presentation:** Centered across two balanced lines at $20\text{ pt}$ Bold Times New Roman, completely eliminating the unwieldy four-line wrapping of the previous draft.
- **Author Block:** All six authors from the verified IEEE paper (`S. Steffi Nivedita`, `Pratibha Mishra`, `A. Keerthi`, `A. Rashmi`, `G. Likitha`, and `Harika K.`) preserved with verified institutional affiliations at Ballari Institute of Technology & Management (BITM).

### Task 4: Structural and Sectional Consistency
- All major headings (`I` through `IX`), subheadings (`A`, `B`, `C`, `D`, `E`), and unnumbered end sections (`Acknowledgment and Data Availability`, `References`) adhere strictly to the Hinweis template.
- Section V ("Experimental Setup") leads smoothly into Section VI ("Results") on Page 5 without artificial white space.
- All 16 bibliographic references fit cohesively on Page 12, eliminating orphan entries.

### Task 5: Mathematical Formulation Streamlining and Overlap Elimination
- Audited the previous 22 mathematical equations and streamlined them into **11 essential, core equations**:
  - **Eq. (1):** Edge weather impedance $w'(e) = w(e) \cdot (1 + \bar{\omega}(e))$.
  - **Eq. (2):** Localized disruption analytical detour threshold $m^* = 1 + \Delta c / w(e_{\text{obs}})$.
  - **Eq. (3):** Wagon-demand mechanical compatibility indicator $\alpha_{wd}$.
  - **Eq. (4):** Multi-objective penalized operational objective function $\min Z$.
  - **Eq. (5):** Indivisible single-wagon allocation assignment constraint ($\sum x_{wd} \le 1$).
  - **Eq. (6):** Demand fulfillment and shortage slack balance ($\sum C_w x_{wd} + u_d \ge Q_d$).
  - **Eq. (7):** Station yard buffer capacity limit ($\sum x_{wd} \le \max(0, Y_s - I_s)$).
  - **Eq. (8):** Wagon over-allocation bound ($\sum C_w x_{wd} \le Q_d + \max C_w$).
  - **Eq. (9):** Multiplicative Holt-Winters Exponential Smoothing forecasting equation.
  - **Eq. (10):** Seasonal Box-Jenkins SARIMAX formulation with lag operators.
  - **Eq. (11):** Zero-safe Mean Absolute Percentage Error (MAPE).
- **Prose Simplification:** Routine kinematic calculations ($v_{\text{nom}} = 25\text{ km/h}$, recursive arrival time propagation) and the analytical diversion threshold were translated into concise prose, accompanied by a concrete worked example on the Mumbai–Delhi corridor ($m^* = 2.578$).
- **Formatting:** Every equation is centered with its sequential equation number flush-right (`(1)` to `(11)`).

### Task 6: Figure and Table Margin Alignment
- **Tables (I to VI):** Sized exactly to $15.5\text{ cm}$ ($6.10\text{ in}$), centered, featuring custom light gray grid borders (`#D3D3D3`), shaded header rows (`#F2F4F7`, $8\text{ pt}$ bold), and centered/left-aligned data rows ($8\text{ pt}$ regular).
- **Figures (1 to 7):** Standard landscape charts scaled to width $5.75\text{ in}$ ($14.6\text{ cm}$), and Figure 2 (network topology, aspect ratio 1.08:1) scaled to width $4.80\text{ in}$ ($12.2\text{ cm}$) to achieve balanced vertical flow on Page 3.
- All figures are centered and accompanied by bold $8\text{ pt}$ captions below.

### Task 7: Single-Column Layout Preservation
- The template's single-column format is strictly maintained throughout all 12 pages.
- Full justification is clean, uniform, and natural across all paragraphs without stretched words.

### Task 8: Dedicated Output Directory Isolation
- Output files are stored exclusively in:
  - `/Users/ashithshankaravula/Downloads/afis/AFIS_REVISED_FORMATTED/`
  - `/Users/ashithshankaravula/Downloads/afis/docs/research/AFIS_REVISED_FORMATTED/`
- Zero changes were made to `AFIS_FINAL_CORRECTED/`, `docs/research/AFIS_FINAL_CORRECTED/`, or any preexisting baseline documents.

### Task 9: Clean PDF Delivery and Verification
- Rendered using AppleScript via Microsoft Word's native Quartz PDF engine on macOS.
- Page geometry verified via `pdfinfo`: exactly 12 pages, A4 ($595.2 \times 841.92\text{ pts}$).
- All 12 pages rendered to 150 DPI PNG images and visually inspected via high-resolution image viewing tools.

### Task 10: Numerical and Scientific Integrity Confirmation
- **100% Data Fidelity:** All routing latencies (Production Dijkstra mean $82.1\ \mu\text{s}$, P95 $142.0\ \mu\text{s}$; Yen's mean $286.0\ \mu\text{s}$, P95 $495.0\ \mu\text{s}$; Kinematic mean $26.6\ \mu\text{s}$), coverage percentages ($99.6\%$, 504/506 pairs), fleet allocation figures (Scenarios A through F), and econometric forecasting error rates match the raw experimental logs identically.
- **Scenario F Arithmetic Preserved:** Clear distinction maintained between the reduction in unmet-demand penalties ($517,500$ points) and net objective improvement ($513,955.0$ points, $24.67\%$ reduction), with the $+3,545.0\text{ km}$ ($+16.40\%$) empty repositioning trade-off clearly detailed in Table V.
- **Forecasting Warning Audit:** Documented exact warning breakdown across 110 SARIMAX fits (248 total warning events: 110 DeprecationWarnings, 110 UserWarnings, 18 ConvergenceWarnings, 10 RuntimeWarnings), establishing Holt-Winters ETS ($100\%$ convergence, 0 warnings) as the robust operational choice.

---

## 3. Output File Inventory

| File Path | Format | Size | Description |
|:---|:---:|:---:|:---|
| [`AFIS_REVISED_FORMATTED/AFIS_Railway_Freight_Paper.docx`](file:///Users/ashithshankaravula/Downloads/afis/AFIS_REVISED_FORMATTED/AFIS_Railway_Freight_Paper.docx) | DOCX | ~2.5 MB | Complete editable manuscript formatted to Hinweis AIDE 2026 specifications |
| [`AFIS_REVISED_FORMATTED/AFIS_Railway_Freight_Paper.pdf`](file:///Users/ashithshankaravula/Downloads/afis/AFIS_REVISED_FORMATTED/AFIS_Railway_Freight_Paper.pdf) | PDF | ~2.4 MB | Submission-ready, 12-page compiled PDF exported directly via Microsoft Word |
| [`AFIS_REVISED_FORMATTED/AFIS_Railway_Freight_Paper.md`](file:///Users/ashithshankaravula/Downloads/afis/AFIS_REVISED_FORMATTED/AFIS_Railway_Freight_Paper.md) | Markdown | ~45 KB | Synchronized Markdown source code of the complete paper |
| [`AFIS_REVISED_FORMATTED/AFIS_Formatting_Correction_Report.md`](file:///Users/ashithshankaravula/Downloads/afis/AFIS_REVISED_FORMATTED/AFIS_Formatting_Correction_Report.md) | Markdown | ~15 KB | Comprehensive audit, formatting, and mathematical reconciliation report |
| [`docs/research/build_revised_formatted_manuscript.py`](file:///Users/ashithshankaravula/Downloads/afis/docs/research/build_revised_formatted_manuscript.py) | Python | ~70 KB | Fully automated script to reproduce the DOCX and Markdown documents |

---

## 4. Page-by-Page Content Map (12-Page Submission PDF)

- **Page 1:** Paper Title, Author Names, Institutional Affiliation, Contact Emails, Abstract ($246\text{ words}$), Index Terms, Section I (Introduction).
- **Page 2:** Figure 1 (Modular Architecture & Computational Workflow), Section II (Related Work: Subsections A, B, C), Section III (Research Questions RQ1–RQ3).
- **Page 3:** RQ4, Contributions 1–3, Section IV (System Model and Methodology: Subsection A), Figure 2 (Representative 23-Node Railway Network Topology), Subsection B (Weather Impedance).
- **Page 4:** Equation (1), Subsection C (Detour Threshold & Worked Example), Equation (2), Subsection D (Empty Wagon Allocation Formulation), Equations (3)–(8), Allocation constraints discussion, Subsection E (Demand Forecasting Methods intro).
- **Page 5:** Equations (9)–(11), Section V (Experimental Setup: 6 platform bullets), Section VI (Results: Subsection A), Table I (All-Pairs Routing Latency & Scalability Statistics).
- **Page 6:** Figure 3 (Routing Latency Bar Chart), Subsection B (Corridor Weather Impedance & Detour Routing), Table II (Mumbai–Delhi Detour Scenarios).
- **Page 7:** Figure 4 (Environmental Weather Detour & Transit Dilatation), Subsection C (Fleet Allocation Across Scenarios A–F), Table III (Empty Wagon Allocation Benchmark Across Scenarios A–F).
- **Page 8:** Figure 5 (Fleet Allocation Empty-km Comparison), Subsection D (Rolling-Origin Walk-Forward Forecasting), Table IV (Commodity Demand Forecasting MAPE Across Folds).
- **Page 9:** Figure 6 (Forecasting Error Bar Chart: $h=1$ vs. $h=3$), Section VII (Discussion: Subsection A - Scenario F Operational Trade-off), Table V (Scenario F Greedy vs. SCIP MILP Trade-off Breakdown).
- **Page 10:** Table VI (Sensitivity Analysis Across Penalty Scaling Multipliers), Subsection B (Econometric Stability: Holt-Winters vs. SARIMAX), Figure 7 (POL Annual Loading & Seasonal Differencing Analysis).
- **Page 11:** Subsection C (Computational Scalability for Live Dispatch), Section VIII (Threats to Validity and Limitations: 4 boundaries), Section IX (Conclusions and Future Work), Acknowledgment.
- **Page 12:** Data and Code Availability Statement, References ($[1]$ through $[16]$ complete).

---

## 5. Visual Quality and Formatting Checklist Verification

- [x] **Word Spacing:** Zero abnormal justification gaps or stretched text across the entire manuscript.
- [x] **Title Proportions:** Title rendered at exactly $20\text{ pt}$ Bold, visually balanced over two centered lines.
- [x] **Margins:** Strict compliance with A4 dimensions ($3.25\text{ cm}$ top/bottom, $3.0\text{ cm}$ left, $2.5\text{ cm}$ right).
- [x] **Typography:** Times New Roman applied universally across all styles, with exact point sizes matching the official template.
- [x] **Headings:** Centered Roman numerals in Title Case for Section headings; left-aligned bold italic for Subheadings.
- [x] **Equations:** 11 core equations cleanly rendered, centered, numbered sequentially `(1)` to `(11)` flush right, with zero overlapping characters or raw LaTeX syntax.
- [x] **Captions:** Table captions centered above tables in $8\text{ pt}$ bold; figure captions centered below figures in $8\text{ pt}$ bold.
- [x] **Figures & Tables:** All elements comfortably fit within the $15.5\text{ cm}$ text column.
- [x] **Scientific Integrity:** $100\%$ preserved without altering or inventing empirical results.
- [x] **PDF Deliverable:** Compiled directly via Microsoft Word and visually verified across all 12 pages.
