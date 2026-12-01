# AFIS AIDE 2026 — Template Compliance & Formula Review Report

**Date:** October 20, 2026  
**Primary Template Source:** `HR template (2)(2).docx` (Hinweis Research AIDE 2026 Template)  
**Input Manuscript:** `AFIS_FINAL_CORRECTED/AFIS_AIDE2026_Final_Corrected.docx`  
**Generated Revised Manuscript:** `AFIS_FINAL_CORRECTED/AFIS_AIDE2026_Revised_Template_Compliant.docx`  
**Generated Revised PDF:** `AFIS_FINAL_CORRECTED/AFIS_AIDE2026_Revised_Template_Compliant.pdf`  
**Companion Markdown:** `AFIS_FINAL_CORRECTED/AFIS_AIDE2026_Revised_Template_Compliant.md`

---

## 1. Executive Summary

This report documents the comprehensive reformatting and mathematical audit of the AFIS AIDE 2026 research manuscript against the official **Hinweis Research (`HR template (2)(2).docx`)** specification. 

All three major user pain points have been resolved:
1. **Layout & Alignment:** Text, headings, equations, tables, and figures have been strictly aligned to the template margins (Top/Bottom 3.25 cm, Left 3.0 cm, Right 2.5 cm, Text Width 15.5 cm) using Times New Roman typography throughout.
2. **Title Styling at 20 pt:** The 20 pt Times New Roman bold title has been formatted with balanced, intentional line breaks across 4 lines to eliminate awkward wrapping while strictly preserving the mandatory 20 pt font size. Three high-impact, shorter title options are provided for author consideration.
3. **Comprehensive Formula Taxonomy:** All 22 mathematical equations have been retained in the revised manuscript and systematically categorized into (a) 12 essential formulations, (b) 6 repetitive/intermediate algebraic steps, and (c) 4 equations explainable in plain prose without loss of mathematical rigor.

The original documents (`AFIS_AIDE2026_Final_Corrected.docx`, `.pdf`, `.md`) remain preserved without modification.

---

## 2. Template Compliance Audit

| Formatting Element | Template Specification (`HR template (2)(2).docx`) | Implementation in Revised Manuscript | Compliance Status |
| :--- | :--- | :--- | :--- |
| **Paper Size** | A4 ($210 \times 297\text{ mm}$) | Exact A4 ($210 \times 297\text{ mm}$) | **Verified Compliant** |
| **Margins** | Top: 3.25 cm, Bottom: 3.25 cm, Left: 3.0 cm, Right: 2.5 cm | Top: 32.5 mm, Bottom: 32.5 mm, Left: 30.0 mm, Right: 25.0 mm | **Verified Compliant** |
| **Text Width** | 15.5 cm ($21.0 - 3.0 - 2.5\text{ cm}$) | Exact 15.5 cm (6.10 inches) | **Verified Compliant** |
| **Typeface** | Times New Roman throughout | Times New Roman for body, headings, captions, formulas | **Verified Compliant** |
| **Title Typography** | 20 pt Bold, Centered, Single-spaced, 6 pt before, 6 pt after | 20 pt Bold, Centered, Line spacing 1.0, Space before 6 pt, after 6 pt | **Verified Compliant** |
| **Author Names** | 10 pt Bold, Centered | 10 pt Bold, Centered | **Verified Compliant** |
| **Affiliations** | 9 pt Italic, Centered | 9 pt Italic, Centered | **Verified Compliant** |
| **Author Emails** | 9 pt Regular, Centered | 9 pt Regular, Centered | **Verified Compliant** |
| **Abstract & Index Terms** | 9 pt Regular, Justified, 0 pt before, 2 pt after | 9 pt Regular, Justified, 0 pt before, 2 pt after | **Verified Compliant** |
| **Main Body Text** | 9 pt Regular, Justified, Single-spaced, 0 pt before, 2 pt after, 0 indent | 9 pt Regular, Justified, Single-spaced, 0 pt before, 2 pt after, 0 indent | **Verified Compliant** |
| **Primary Headings** | 10 pt Bold, Centered, Roman numerals, Title Case, 12 pt before, 6 pt after | 10 pt Bold, Centered, Roman numerals (`I. Introduction`), Title Case | **Verified Compliant** |
| **Secondary Headings** | 10 pt Bold Italic, Left-aligned, Lettered (`A. Subheading`), 6 pt before, 3 pt after | 10 pt Bold Italic, Left-aligned, Lettered, Title Case | **Verified Compliant** |
| **Acknowledgment & References** | 10 pt Bold, Centered, **No Roman numerals** (per template paragraph 23) | 10 pt Bold, Centered, Roman numerals omitted | **Verified Compliant** |
| **Table Captions** | 8 pt Bold, Centered **ABOVE** table (`Table I.  ...`), 6 pt before, 2 pt after | 8 pt Bold, Centered ABOVE table, 6 pt before, 2 pt after | **Verified Compliant** |
| **Figure Captions** | 8 pt Bold, Centered **BELOW** figure (`Fig. 1.  ...`), 2 pt before, 6 pt after | 8 pt Bold, Centered BELOW figure, 2 pt before, 6 pt after | **Verified Compliant** |
| **Equation Layout** | Centered on page, equation number sequentially flush with right margin | 3-cell borderless table across 15.5 cm with centered math & right-aligned `(num)` | **Verified Compliant** |

---

## 3. Equation Layout & Alignment Solution

### The Challenge
In Microsoft Word, placing an equation centered on the page while aligning the equation number `(1)` flush against the right margin typically relies on right-tab stops. However, across different Word viewers, operating systems, and PDF conversion engines, tab stops frequently cause equations to drift off-center or wrap equation numbers onto subsequent lines.

### The Solution: 3-Cell Borderless Geometry
To guarantee mathematical centering and flush-right numbering without margin drift, all 22 equations are embedded inside a 3-cell borderless table spanning exactly 15.5 cm:
- **Left Cell (15.0 mm):** Empty buffer balancing the right cell.
- **Center Cell (125.0 mm):** Horizontally centered formula text.
- **Right Cell (15.0 mm):** Flush-right equation number `(1)`.
- **Vertical Spacing:** 6 pt before the table, 6 pt after the table, matching Hinweis template paragraphs 55–58.

---

## 4. Tables and Figures Alignment Audit

- **Tables (I through V):**
  - Centered horizontally across the 15.5 cm text width.
  - Cell padding configured with 4 pt top/bottom and 6 pt left/right.
  - Header rows formatted in 8 pt bold with subtle bottom borders; interior text formatted in 8 pt regular.
  - Captions placed centered directly ABOVE each table.
- **Figures (1 through 7):**
  - All 7 figures verified and embedded cleanly:
    - `Fig. 1`: AFIS Modular Architecture and Workflow (`figures/fig1_system_workflow.png`)
    - `Fig. 2`: Representative Trunk Network Graph (`figures/fig2_topology_and_corridors.png`)
    - `Fig. 3`: Routing Latency Benchmarks (`figures/fig3_routing_latencies.png`)
    - `Fig. 4`: Weather Detour Impact on Mumbai–Delhi (`figures/fig4_weather_detour_impact.png`)
    - `Fig. 5`: Fleet Allocation Empty-km Comparison (`figures/fig5_allocation_empty_km.png`)
    - `Fig. 6`: Forecasting MAPE Across Folds (`figures/fig6_forecasting_error.png`)
    - `Fig. 7`: Deterministic POL Annual Increment (`figures/fig7_pol_series_analysis.png`)
  - Width locked to 5.8 inches (14.7 cm), perfectly centered inside the 15.5 cm margin with zero clipping or text wrap interference.
  - Captions placed centered directly BELOW each figure in 8 pt bold.

---

## 5. Mathematical Formula Taxonomy & Evaluation

All 22 mathematical formulas are preserved in full within the revised manuscript. To guide the author on manuscript streamlining and journal extension, the complete set is categorized below:

### Category A: Essential Formulations (12 Core Equations)
*These equations define the core mathematical contributions of AFIS and cannot be removed without undermining reproducibility or scientific rigor.*

1. **Equation (1) — Weather-Adjusted Impedance:**
   $$w'(e) = w(e) \cdot (1 + \bar{\omega}(e))$$
   *Rationale:* Foundational link cost definition coupling physical distance with dynamic environmental alert multipliers.
2. **Equation (6) — Analytical Diversion Threshold Multiplier:**
   $$m^* = 1 + \frac{\Delta c}{w(e_{\text{obs}})}$$
   *Rationale:* Closed-form mathematical condition governing localized corridor route switching versus detour acceptance.
3. **Equation (11) — Wagon-Demand Compatibility Indicator:**
   $$\alpha_{w,d} = \mathbb{I}(\text{type}_w \in \mathcal{T}_d) \cdot \mathbb{I}(C_w \le \text{cap}_d) \cdot \mathbb{I}(\text{maint}_w = 0)$$
   *Rationale:* Multi-attribute operational feasibility matrix governing fleet dispatch eligibility.
4. **Equation (12) — Multi-Criteria Empty Allocation Objective:**
   $$\min Z = \sum_{w \in \mathcal{W}} \sum_{d \in \mathcal{D}} (\beta_{\text{dist}} d_{s_w, o_d} + \beta_{\text{type}} W_w) x_{w,d} + \sum_{d \in \mathcal{D}} P_d u_d$$
   *Rationale:* The primary MILP objective function balancing empty haulage distance, commodity prioritization penalties, and rolling stock suitability.
5. **Equation (13) — Dimensional Trade-off Ratio:**
   $$\rho(\pi_d) = \frac{P_d}{\beta_{\text{dist}}} \in [1,000, 10,000]\text{ wagon-km/t}$$
   *Rationale:* Critical dimensional equivalence ratio explaining the economic mechanism behind Scenario F's empty-distance expansion.
6. **Equation (14) — Single Wagon Assignment Constraint:**
   $$\sum_{d \in \mathcal{D}} x_{w,d} \le 1, \quad \forall w \in \mathcal{W}$$
   *Rationale:* Fundamental conservation constraint ensuring rolling stock indivisibility.
7. **Equation (15) — Demand Fulfillment Balance with Slack:**
   $$\sum_{w \in \mathcal{W}} C_w x_{w,d} + u_d \ge Q_d, \quad \forall d \in \mathcal{D}$$
   *Rationale:* Core demand conservation coupling discrete wagon capacity assignments with penalizable unmet tonnage slack $u_d$.
8. **Equation (16) — Static Yard Siding Capacity Constraint:**
   $$\sum_{w \in \mathcal{W}} \sum_{d \in \mathcal{D} : o_d = s} x_{w,d} \le Y_s - I_s, \quad \forall s \in \mathcal{S}$$
   *Rationale:* Enforces physical track infrastructure limits at origin yards.
9. **Equation (17) — Over-Allocation Bound:**
   $$\sum_{w \in \mathcal{W}} C_w x_{w,d} \le Q_d + \max_{w} C_w, \quad \forall d \in \mathcal{D}$$
   *Rationale:* Prevents wasteful assignment of discrete wagon payloads beyond the marginal wagon threshold.
10. **Equation (20) — Holt-Winters Multiplicative ETS Formulation:**
    $$\hat{y}_{t+h} = (\ell_t + h b_t) s_{t+h-m(k+1)}$$
    *Rationale:* Formal specification of the primary operational forecasting model recommended by the empirical benchmark.
11. **Equation (21) — Multiplicative Seasonal SARIMAX Specification:**
    $$\Phi_P(B^s) \phi_p(B) (1 - B)^d (1 - B^s)^D y_t = \Theta_Q(B^s) \theta_q(B) \varepsilon_t$$
    *Rationale:* Formal baseline time-series model required to explain both parameter estimation and warning behavior.
12. **Equation (22) — Piecewise Zero-Safe APE Definition:**
    $$\text{APE}_t = \begin{cases} \frac{|y_t - \hat{y}_t|}{y_t} \times 100\%, & y_t > 0 \\ 0\%, & y_t = 0 \text{ and } \hat{y}_t = 0 \\ 100\%, & y_t = 0 \text{ and } \hat{y}_t \ne 0 \end{cases}$$
    *Rationale:* Mathematical definition of error evaluation preventing division-by-zero on sparse freight loading observations.

---

### Category B: Repetitive or Intermediate Algebraic Steps (6 Equations)
*These formulas are mathematically valid intermediate derivations that could be compressed into surrounding text in future revisions if page limits tighten.*

1. **Equations (3) and (4) — Uniform Weather Scaling Expansion & Invariance:**
   $$c(P; \bar{\omega}) = (1 + \bar{\omega}) \sum_{e \in P} w(e)$$
   $$\arg\min_{P \in \mathcal{P}_{s,t}} c(P; \bar{\omega}) = \arg\min_{P \in \mathcal{P}_{s,t}} c(P; 0)$$
   *Assessment:* Equation (3) simply factors out $(1+\bar{\omega})$ from the summation in Eq. (2), and Eq. (4) states the elementary property that multiplying an objective by a positive constant does not change the argmin. They could be stated in a single sentence: *"Because $(1+\bar{\omega})$ acts as a uniform positive scalar factor across all edges, the relative cost ordering and optimal path remain strictly invariant."*
2. **Equations (7) and (8) — Kinematic Travel Duration and Timestamp Propagation:**
   $$\Delta t = \frac{d(u, v)}{v_{\text{nom}}}, \quad t_{\text{arr}}(v) = t_{\text{dep}}(u) + \Delta t + t_{\text{dwell}}(v)$$
   *Assessment:* Standard elementary kinematics. Could be summarized inline as: *"Leg transit duration $\Delta t = d / v_{\text{nom}}$ is accumulated recursively with dwell time $t_{\text{dwell}}$ at intermediate stations."*
3. **Equations (9) and (10) — Yen's Algorithm Spur Edge and Node Removals:**
   $$E^{(k)} = E \setminus \{e \in \text{spur edges from previous paths}\}, \quad V^{(k)} = V \setminus \{v \in \text{root path except spur node}\}$$
   *Assessment:* Standard textbook definition of Yen's deviation phase (1971). Can be cited directly from [2] without explicit separate equation numbering.

---

### Category C: Formulations Explainable in Words Without Rigor Loss (4 Equations)
*These formulas represent canonical definitions or direct variable domain bounds that are equally clear when described in narrative prose.*

1. **Equation (2) — Canonical Dijkstra Cumulative Path Cost:**
   $$c(P; \bar{\omega}) = \sum_{e \in P} w'(e)$$
   *Assessment:* Can be stated in prose: *"The path cost $c(P)$ is the sum of weather-adjusted edge impedances along corridor $P$."*
2. **Equation (5) — Baseline Corridor Cost Under Localized Obstruction:**
   $$c(P_{\text{base}}; m) = c(P_{\text{base}}; 0) + (m - 1) w(e_{\text{obs}})$$
   *Assessment:* Can be stated in prose: *"Under a localized obstruction multiplier $m$ on edge $e_{\text{obs}}$, the baseline route cost increases linearly by $(m-1) w(e_{\text{obs}})$."*
3. **Equation (18) — Compatibility Variable Upper Bound:**
   $$x_{w,d} \le \alpha_{w,d}, \quad \forall w \in \mathcal{W}, d \in \mathcal{D}$$
   *Assessment:* In the solver implementation, this is not instantiated as an explicit inequality constraint; rather, incompatible variables are omitted from the model formulation by defining $x_{wd} \in \{0, 1\}$ only for pairs $(w, d)$ where $\alpha_{wd} = 1$. It can be stated in prose: *"Decision variables $x_{wd}$ are defined exclusively for compatible wagon-demand pairs where $\alpha_{wd} = 1$."*
4. **Equation (19) — Seasonal-Naive 12-Month Lag Definition:**
   $$\hat{y}_{t+h} = y_{t+h-12}$$
   *Assessment:* Can be stated in prose: *"The Seasonal-Naive benchmark projects demand as the observed freight tonnage from the corresponding calendar month of the prior financial year."*

---

## 6. Title Review & Concise Title Recommendations

### Current Manuscript Title
> **A Decision-Support Framework for Corridor Routing, Wagon Allocation, and Commodity Demand Forecasting on a Representative Indian Railway Subgraph**  
> *(18 words, 137 characters)*

**Template Issue:** At the required 20 pt bold size in Times New Roman, 18 words cannot fit on a single line (max line capacity is ~42 characters). Uncontrolled auto-wrapping creates visually clunky line breaks (e.g., leaving "on a" or single words dangling).

**Applied Solution:** In `AFIS_AIDE2026_Revised_Template_Compliant.docx`, the title is formatted with 4 intentional, balanced line breaks:
```
A Decision-Support Framework for Corridor Routing,
Wagon Allocation, and Commodity Demand Forecasting
on a Representative Indian Railway Subgraph
```

### High-Impact Shorter Title Options for Author Consideration

If the authors wish to submit a more concise, visually striking title at 20 pt, the following three options are scientifically precise and eliminate excessive wrapping:

* **Option 1 (11 words — Recommended for General Audience):**
  > **A Decision-Support Framework for Freight Routing, Allocation, and Forecasting on Indian Railways**  
  > *Benefits:* Retains all three core operational pillars while eliminating "Corridor", "Commodity", and the clumsy phrase "on a Representative Indian Railway Subgraph" (the representative nature is properly detailed in the Abstract and Methodology).

* **Option 2 (9 words — Recommended for Operations Research Audience):**
  > **Multi-Criteria Routing, Wagon Allocation, and Freight Forecasting on Indian Railways**  
  > *Benefits:* Highlights the multi-criteria methodology immediately; fits cleanly across two centered lines at 20 pt bold.

* **Option 3 (10 words — Recommended for Algorithmic Audience):**
  > **Algorithmic Corridor Routing, Empty Wagon Allocation, and Freight Demand Forecasting**  
  > *Benefits:* Emphasizes the algorithmic and computational aspects of the three modules; clean two-line layout.

---

## 7. Author Verification & Manual Confirmation Checklist

Before final conference submission to AIDE 2026, the following administrative and institutional items require manual human confirmation by the author team:

1. **Author Names and Order:**
   - [ ] Verify exact spelling and sequence: S. Steffi Nivedita¹, Pratibha Mishra², A. Keerthi³, A. Rashmi⁴, G. Likitha⁵, and Harika K.⁶
2. **Institutional Affiliation:**
   - [ ] Confirm department and institutional name: Department of Computer Science and Engineering, Ballari Institute of Technology & Management, Ballari, Karnataka, India.
3. **Contact Email Addresses:**
   - [ ] Confirm institutional email addresses for faculty co-authors: `{steffi.nivedita, prathibhamishra}@bitm.edu.in`
   - [ ] Confirm personal/academic email addresses for student co-authors: `{appala.akeerthi, apagundirashmi, glikitha46, kapuharikareddy}@gmail.com`
4. **Corresponding Author Designation:**
   - [ ] Designate the official corresponding author (marked with asterisk `*`) if required by the conference portal.
5. **Funding and Acknowledgments:**
   - [ ] Confirm whether any formal grant numbers, university sponsorship IDs, or lab facilities need to be acknowledged beyond the general BITM gratitude statement.
6. **Data Citation Verification:**
   - [ ] Confirm citation [14] pointing to the Open Government Data (OGD) Platform India, Ministry of Railways monthly freight loading dataset (Resource ID: `9ef84268-d588-465a-a308-a864a43d0070`).
