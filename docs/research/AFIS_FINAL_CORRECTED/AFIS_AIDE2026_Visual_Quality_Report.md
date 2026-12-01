# AFIS AIDE 2026 — Second Visual-Quality Revision Report

**Date:** October 20, 2026  
**Primary Template:** `HR template (2)(2).docx` (Hinweis Research AIDE 2026 Template)  
**Input Manuscript:** `AFIS_FINAL_CORRECTED/AFIS_AIDE2026_Revised_Template_Compliant.docx`  
**Generated Output Manuscript:** `AFIS_FINAL_CORRECTED/AFIS_AIDE2026_Visual_Quality_Revised.docx`  
**Generated Output PDF:** `AFIS_FINAL_CORRECTED/AFIS_AIDE2026_Visual_Quality_Revised.pdf`  
**Companion Markdown:** `AFIS_FINAL_CORRECTED/AFIS_AIDE2026_Visual_Quality_Revised.md`  
**Mirrored Directory:** `docs/research/AFIS_FINAL_CORRECTED/`

---

## 1. Executive Summary & Verification

A second, rigorous visual-quality pass has been performed on the AFIS research manuscript. All 13 pages of the rendered PDF (`AFIS_AIDE2026_Visual_Quality_Revised.pdf`) were converted to high-resolution raster images and visually inspected one by one.

All four specific visual defects shown in the user's screenshots have been completely resolved:
1. **Abnormal word spacing on Page 3:** Eliminated by removing all internal `\n` characters from justified paragraphs and replacing ad-hoc bullet characters with native Word hanging-indent lists.
2. **Crowded equations on Page 6:** Resolved by streamlining the mathematical presentation from 22 equations to **11 essential, high-impact core formulations** and replacing raw LaTeX syntax with clean Unicode mathematical typography.
3. **Dense numerical discussion on Page 8:** Resolved by extracting the complex Scenario F comparison into a clean, dedicated comparison table (**Table V: Scenario F Operational Trade-off: Greedy Baseline vs. OR-Tools SCIP MILP**), paired with a concise narrative.
4. **Reference pagination:** Resolved by tightening vertical margins and eliminating equation crowding, allowing all 16 references to sit together on **Page 13**, completely eliminating the 3-line orphan Page 15.

The original documents (`AFIS_AIDE2026_Final_Corrected.*`) and the first template-compliant version (`AFIS_AIDE2026_Revised_Template_Compliant.*`) remain preserved intact.

---

## 2. Root Cause Analysis & Applied Visual Corrections

### A. Root Cause of Abnormal Word Spacing
* **Mechanism:** In Microsoft Word, when a paragraph is set to `WD_ALIGN_PARAGRAPH.JUSTIFY` and contains newline characters (`\n`), python-docx inserts a soft line break (`<w:br/>`). Word treats soft line breaks as part of the running line and forces **full justification across the entire 15.5 cm margin** on the text preceding the break. A short line containing only 3 or 4 words (e.g., `"and environmental disruption thresholds."`) was stretched across 15.5 cm, creating 1- to 2-inch white spaces between words.
* **Correction Applied:**
  * All internal `\n` and `\r` characters were stripped from paragraph run text.
  * Every logical paragraph, bullet point, and numbered item is now instantiated as its own independent Word paragraph (`<w:p>`), allowing Word to apply natural, left-aligned terminal line breaks.
  * Research questions and contributions are formatted as native lists with `left_indent = 0.25 in` and `first_line_indent = -0.25 in`, with an explicit space separating bold lead-ins from the body text.

---

### B. Mathematical Streamlining (11 Essential Equations)

The previous draft displayed 22 separate equations, causing an overwhelming cluster of 9 raw LaTeX equations on a single page. These have been audited and streamlined into **11 essential equations** required to reproduce the core methods:

| Eq. # | Mathematical Formulation | Role & Operational Meaning |
| :---: | :--- | :--- |
| **(1)** | $w'(e) = w(e) \cdot (1 + \bar{\omega}(e))$ | **Environmental Weather Impedance:** Adjusts physical rail distance by regional severity multiplier. |
| **(2)** | $m^* = 1 + \Delta c / w(e_{\text{obs}})$ | **Analytical Diversion Threshold Multiplier:** Exact closed-form condition triggering corridor detours. |
| **(3)** | $\alpha_{wd} = \mathbb{I}(\text{type}_w \in \mathcal{T}_d) \cdot \mathbb{I}(C_w \le \text{cap}_d) \cdot \mathbb{I}(\text{maint}_w = 0)$ | **Multi-Attribute Compatibility Indicator:** Feasibility filter for rolling stock assignment. |
| **(4)** | $\min Z = \sum (\beta_{\text{dist}} d_{sw, od} + \beta_{\text{type}} W_w) x_{wd} + \sum P_d u_d$ | **Multi-Criteria MILP Objective Function:** Global objective balancing empty haulage against priority penalties. |
| **(5)** | $\sum_{d \in \mathcal{D}} x_{wd} \le 1, \quad \forall w \in \mathcal{W}$ | **Single Wagon Assignment Constraint:** Enforces physical rolling stock indivisibility. |
| **(6)** | $\sum_{w \in \mathcal{W}} C_w x_{wd} + u_d \ge Q_d, \quad \forall d \in \mathcal{D}$ | **Demand Fulfillment Balance Constraint:** Balances allocated wagon payloads against unmet demand slack $u_d$. |
| **(7)** | $\sum_{w: sw \ne s} \sum_{d: od = s} x_{wd} \le \max(0, Y_s - I_s), \quad \forall s \in \mathcal{V}$ | **Station Yard Inbound Buffer Constraint:** Restricts inbound rolling stock to available yard track capacity. |
| **(8)** | $\sum_{w \in \mathcal{W}} C_w x_{wd} \le Q_d + \max_w C_w, \quad \forall d \in \mathcal{D}$ | **Over-Allocation Bound:** Caps discrete payload excess to at most one marginal wagon capacity. |
| **(9)** | $\hat{y}_{t+h} = (\ell_t + h b_t) s_{t+h-m(k+1)}$ | **Holt-Winters Multiplicative ETS:** Production forecasting model (100% convergence across 110 fits). |
| **(10)** | $\Phi_P(B^s)\phi_p(B)(1-B)^d(1-B^s)^D y_t = \Theta_Q(B^s)\theta_q(B)\varepsilon_t$ | **Seasonal Box-Jenkins SARIMAX Specification:** Baseline $(1, 1, 0) \times (0, 1, 1)_{12}$ econometric model. |
| **(11)** | $\text{MAPE} = \frac{100\%}{F} \sum_{f=1}^F \frac{|y_f - \hat{y}_f|}{y_f}$ | **Zero-Safe Mean Absolute Percentage Error:** Standardized error evaluation across walk-forward folds. |

**Routine Formulations Converted to Plain English & Worked Examples:**
- *Dijkstra cumulative path cost & uniform scaling invariance:* Explained in text as a direct consequence of positive scalar multiplication preserving candidate path ordering.
- *Localized link cost expansion:* Explained directly leading into Eq. (2) with the explicit worked example:  
  *Mumbai–Delhi ($1,464\text{ km}$ via Western Railway), Mumbai–Surat link ($263\text{ km}$), alternate mainline via Central Railway ($1,879\text{ km}$), yielding analytical threshold $m^* = 1 + (1,879 - 1,464) / 263 = 2.578$. Any obstruction $m > 2.578$ triggers diversion.*
- *Kinematic travel time & arrival timestamp:* Described inline as $\Delta t = d / v_{\text{nom}}$ with dwell time accumulation.
- *Yen's K-SP spur exclusions:* Described in prose citing Yen (1971) [2].
- *Seasonal-Naive lag:* Described in prose as $\hat{y}_{t+h} = y_{t+h-12}$.
- *Compatibility domain bound:* Described as restricting variable instantiation to compatible pairs ($\alpha_{wd} = 1$).

---

### C. Readability & Scenario F Numerical Table

The dense narrative list on Scenario F has been transformed into a crisp, dedicated table:

**Table V. Scenario F Operational Trade-off: Greedy Baseline vs. OR-Tools SCIP MILP**
| Performance Metric | Greedy Heuristic | OR-Tools SCIP MILP | Operational Impact |
| :--- | :---: | :---: | :--- |
| **Fulfilled Freight Tonnage** | 4,222.2 t | 4,457.7 t | **+235.5 t (+5.58% recovery)** |
| **Unfulfilled Demand Slack ($u$)** | 733.9 t | 498.4 t | **-235.5 t (-32.09% reduction)** |
| • High-Priority Shortage ($\pi=2$) | 254.5 t | 198.2 t | -56.3 t recovered |
| • Medium-Priority Shortage ($\pi=3$) | 309.5 t | 252.7 t | -56.8 t recovered |
| • Low-Priority Shortage ($\pi=4$) | 169.9 t | 47.5 t | -122.4 t recovered |
| • Critical Shortage ($\pi=1$) | 0.0 t | 0.0 t | 100% satisfied by both methods |
| **Empty Repositioning Distance** | 21,622.0 km | 25,167.0 km | **+3,545.0 km (+16.40% haulage)** |
| **Unfulfilled Demand Penalty Cost** | 2,061,400.0 pts | 1,543,900.0 pts | **-517,500.0 pts (-25.10%)** |
| **Total Penalized Objective ($Z$)** | 2,083,022.0 pts | 1,569,067.0 pts | **-513,955.0 pts (-24.67% net savings)** |
| **SCIP Optimality Status** | — | OPTIMAL (0.00% gap) | Proven global optimum in 195.4 ms |

---

### D. Pagination & Orphan Prevention

1. **Heading Orphan Prevention:** All headings and subheadings are configured with `paragraph_format.keep_with_next = True`.
2. **Caption & Object Binding:**
   - Table captions (above tables) have `keep_with_next = True`, ensuring they never appear separated from their tables.
   - Figure image paragraphs have `keep_with_next = True`, keeping them glued to their captions directly below.
   - Table rows are protected with `<w:cantSplit/>`, preventing partial table rows from breaking awkwardly across page bottoms.
3. **Clean Page Transitions:**
   - Section V ("Experimental Setup") begins cleanly on Page 6 with `page_break_before = True`, keeping all 6 setup bullets together.
   - All 16 references are positioned together on **Page 13**, eliminating the trailing 3-reference orphan Page 15.

---

## 3. Page-by-Page Inspection Summary of Generated PDF

| Page # | Primary Content | Visual Status | Notes |
| :---: | :--- | :---: | :--- |
| **1** | Title (20 pt bold), Authors, Abstract (246 words), Index Terms, Section I (Introduction) | **Pristine** | Balanced title wrapping; standard justified body text. |
| **2** | Fig. 1 (System Architecture), Section II (Related Work A, B, C), Section III (RQ1, RQ2) | **Pristine** | Clean figure placement; hanging indents for RQs. |
| **3** | Section III (RQ3, RQ4, Contributions 1, 2, 3), Section IV (System Model, IV.A) | **Pristine** | Zero abnormal word gaps; natural line wrapping throughout. |
| **4** | Fig. 2 (Network Graph), Section IV.B, Eq. (1), Section IV.C, Eq. (2), Worked Example | **Pristine** | Clean centered formulas; sequential right-aligned numbers. |
| **5** | Section IV.D (MILP), Eq. (3), Eq. (4), Eqs. (5–8), Section IV.E, Eqs. (9–11) | **Pristine** | Zero formula crowding; clean Unicode math; no raw LaTeX syntax. |
| **6** | Section V (Experimental Setup: 6 bullets), Section VI (Results VI.A), Table I | **Pristine** | Setup bullets grouped together; Table I cleanly bounded. |
| **7** | Fig. 3 (Execution Latencies), Section VI.B (Weather Detours), Table II | **Pristine** | 5.8-inch figure width; centered table with clear margins. |
| **8** | Fig. 4 (Impedance Detours), Section VI.C (Fleet Allocation), Table III | **Pristine** | Perfectly aligned table columns; no margin spill. |
| **9** | Fig. 5 (Empty-km Comparison), Section VI.D (Forecasting), Table IV | **Pristine** | Full 6-commodity evaluation cleanly displayed. |
| **10** | Fig. 6 (Forecasting Error), Section VII (Discussion VII.A), Table V (Scenario F), Narrative | **Pristine** | Dense text replaced with Table V and clear trade-off analysis. |
| **11** | Table VI (Sensitivity Analysis), Section VII.B (POL Analysis), Fig. 7 (POL Graph) | **Pristine** | Clean table and figure layout for econometric stability audit. |
| **12** | Section VII.C (Scalability), Section VIII (Limitations 1–4), Section IX (Conclusions), Acknowledgment | **Pristine** | Numbered limitations and conclusion bullets cleanly formatted. |
| **13** | Data & Code Availability, References Heading, References [1] through [16] | **Pristine** | All 16 references sit together on Page 13; zero orphan pages. |
