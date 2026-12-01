# AFIS AIDE 2026 — Scientific Change Log & Revision History

**Conference:** Hinweis Fifth International Conference on Artificial Intelligence and Data Science (AIDE 2026)  
**Authoritative Manuscript:** `docs/research/AFIS_AIDE2026_Revised_FinalReview.docx` & `.pdf` & `.md`  
**Base Template:** `media_1792409738896_547afad0.docx` (Hinweis Research AIDE 2026 Conference Template)  
**Auditor:** Senior Research Scientist, Optimization Specialist, and Proceedings Editor  
**Date:** October 20, 2026  

---

## 1. Evolution of the Manuscript

The manuscript has progressed through four distinct versions in the repository:
1. **Stage C / D Initial Drafts (`docs/research/manuscript_stage_c/`, `manuscript_stage_d/`):**
   - Established the foundational structure and benchmark experiments.
   - Contained preliminary claims, including conflating Scenario F recovery as exclusively "high-priority cargo", lacking the analytical derivation of the weather detour threshold, and incorrectly citing OpenStreetMap for the $25\text{ km/h}$ average freight train speed.
2. **First Revision Pass (`docs/research/manuscript_revisions/AFIS_AIDE2026_Manuscript_Revised.*`):**
   - Added initial mathematical derivations for the weather threshold ($m^* \approx 2.578$) and disclosed static yard buffer limitations.
   - Replaced some overclaims, but left Table IV in markdown unsynchronized with raw benchmark outputs and retained author details as concrete text rather than editable placeholders.
3. **Claim Precision & Camera-Ready Pass (`docs/research/manuscript_final/`):**
   - Built `build_final_docx.py` incorporating Scenario F breakdown (+235.5 t across priorities) and updated Table IV in the docx generator.
   - However, the paper title stripped "AFIS" (*Multi-Criteria Freight Corridor Optimization...*), turning it into a generic paper without naming AFIS as the framework under evaluation, and `AFIS_AIDE2026_Final.md` markdown was not completely updated in Table IV.
4. **Authoritative Final Review Pass (`docs/research/AFIS_AIDE2026_Revised_FinalReview.*`):**
   - Fully re-centers AFIS as the overarching evaluation framework.
   - Rectifies Title: *Autonomous Freight Intelligence System (AFIS): Multi-Criteria Corridor Optimization, Fleet Allocation, and Demand Forecasting on a Representative Indian Railway Subgraph*.
   - Preserves clear, designated author placeholders: `[Author 1 Name]`, `Department of Computer Science and Engineering`, `[Institution Name Placeholder — To Be Confirmed by Author]`, `[City, State, Country]`, `Email: [author.email@institution.org]`.
   - Corrects Reference [10] vs [11] for the $25\text{ km/h}$ freight speed across all text, code, and bibliography entries.
   - Fully synchronizes Table IV across markdown, builder, docx, and pdf with `forecasting_benchmark_summary.csv`.
   - Compiles and renders flawless 12-page DOCX and PDF artifacts using Microsoft Word Quartz PDFContext.

---

## 2. Detailed Substantive Corrections

### Correction 1: Scenario F Cargo Priority Breakdown
- **Prior Claim:** Stated that Scenario F recovered "235.5 tonnes of high-priority cargo".
- **Evidence:** Inspection of raw allocation outputs (`allocation_benchmark_raw.json` and `benchmark_allocation.py` run) reveals:
  - Critical demand ($501.6\text{ t}$): 100% fulfilled by both Greedy ($501.6\text{ t}$) and MILP ($501.6\text{ t}$); difference = $0.0\text{ t}$.
  - High demand ($956.5\text{ t}$): Greedy fulfilled $702.0\text{ t}$ ($254.5\text{ t}$ unmet); MILP fulfilled $758.3\text{ t}$ ($198.2\text{ t}$ unmet); recovery = $+56.3\text{ t}$.
  - Medium demand ($1890.0\text{ t}$): Greedy fulfilled $1580.5\text{ t}$ ($309.5\text{ t}$ unmet); MILP fulfilled $1637.3\text{ t}$ ($252.7\text{ t}$ unmet); recovery = $+56.8\text{ t}$.
  - Low demand ($1608.0\text{ t}$): Greedy fulfilled $1438.1\text{ t}$ ($169.9\text{ t}$ unmet); MILP fulfilled $1560.5\text{ t}$ ($47.5\text{ t}$ unmet); recovery = $+122.4\text{ t}$.
  - Total recovered tonnage: $56.3 + 56.8 + 122.4 = +235.5\text{ t}$.
- **Revision:** Replaced all instances in Abstract, Contributions, Results, Discussion, and Conclusion with:
  *"recover 235.5 additional tonnes of freight across demand priorities (+56.3 t High, +56.8 t Medium, +122.4 t Low; Critical demand 100% satisfied by both methods)"*.

### Correction 2: Weather Impedance Threshold and Detour
- **Prior Claim:** Blended the analytical cost-equality multiplier with an experimentally verified switching point.
- **Evidence:** The benchmark suite executes a severe obstruction test at $m=10.0$, observing an executed dynamic detour across Central Railway (+415 km, +28.35%). The value $m^* \approx 2.578$ is an analytical derivation:
  $$1,464 + 263(m^* - 1) = 1,879 \implies 263(m^* - 1) = 415 \implies m^* = 1 + \frac{415}{263} \approx 2.5779$$
- **Revision:** Clarified that $m^* \approx 2.578$ is the theoretical cost-equality threshold where both corridors have identical total cost ($1,879\text{ km}$), noting that exact path choice at the boundary depends on tie-breaking logic. Separated this analytical derivation from the empirical disruption test ($m=10.0$).

### Correction 3: Freight Train Speed Parameter and Citation
- **Prior Claim:** In `build_final_docx.py` line 415, the text stated `v_avg = 25 km/h [11]`, citing Haklay & Weber (OpenStreetMap) for train speed.
- **Evidence:** OpenStreetMap maps geospatial physical infrastructure, not train operating speeds. Indian Railways official planning statistics (Ministry of Railways Year Book 2022–23 and Comptroller & Auditor General Report No. 19 of 2021) document average commercial broad-gauge freight speeds between $23.5\text{ km/h}$ and $26.0\text{ km/h}$.
- **Revision:** Updated the citation in Section IV-A to Reference [10] (*Ministry of Railways Year Book 2022–23*), and explicitly designated $v_{\text{avg}} = 25\ \text{km/h}$ as an assumed parametric kinematic baseline rather than an active throttle limit. Preserved Reference [11] for OpenStreetMap rail centerline physical track distances.

### Correction 4: Station Yard Capacity Buffer Semantics
- **Prior Claim:** Described station yard constraints in terms that could imply dynamic, time-indexed yard occupancy.
- **Evidence:** In `afis-ml/services/allocation.py` lines 381–391, the constraint is formulated as:
  $$\sum_{w \in W: s_w \ne s} \sum_{d \in D: o_d = s} x_{w,d} \le \max(0, Y_s - I_s)$$
  This is a static single-period buffer constraint on incoming empty wagons repositioned into yard $s$ from external yards. It does not track loaded arrivals terminating at $s$, does not credit departing wagons with freeing yard space, and does not model time-indexed yard occupancy.
- **Revision:** Explicitly disclosed the exact semantics of Eq. (16) in Section IV-D and Section VIII (Threats to Validity).

### Correction 5: Objective Function Units and Trade-Off Ratio
- **Prior Claim:** Potential confusion over whether objective savings represented financial monetary costs or rupee savings.
- **Evidence:** The objective function $\mathcal{Z} = \sum (\beta_{\text{dist}} d^{\text{empty}} + \beta_{\text{weather}} W) x + \sum P(\pi) u$ evaluates in dimensionless penalty points.
- **Revision:** Formally defined $\mathcal{Z}$ in dimensionless penalty points; defined the dimensional trade-off ratio $\rho(\pi) = P(\pi)/\beta_{\text{dist}} \in [1,000, 10,000]\ \text{wagon-km/t}$; eliminated any monetary or currency terminology.

### Correction 6: Demand Forecasting Metrics & Table IV Synchronization
- **Prior Claim:** `AFIS_AIDE2026_Final.md` markdown had outdated individual commodity values in Table IV; POL 0.00% error lacked mathematical explanation; warning count was reported as 135 instead of full 248 events.
- **Evidence:**
  - `forecasting_benchmark_summary.csv` and `forecasting_benchmark_raw.json` contain the exact authoritative metrics.
  - POL raw loading series: Year 1 $[3.7 \dots 4.4]$, Year 2 $[3.9 \dots 4.6]$, Year 3 $[4.1 \dots 4.8]$. Every month is exactly $+0.2\text{ MT}$ over the preceding year. The $(1-B)(1-B^{12})$ differencing structure reduces this to a zero-variance constant.
  - SARIMAX warnings: 135 at $h=1$ + 113 at $h=3$ = 248 total warning events across 110 fits.
- **Revision:** Table IV synchronized 100% with `forecasting_benchmark_summary.csv`; mathematical derivation of POL differencing added to Section VII-B; full 248 warning count (including 18 non-convergence warnings) transparently documented.

### Correction 7: Central AFIS Identity and Scope Precision
- **Prior Claim:** Recent draft title omitted AFIS; operational claims could be misconstrued as deployment on live railway infrastructure.
- **Revision:** Re-centered title: *Autonomous Freight Intelligence System (AFIS): Multi-Criteria Corridor Optimization, Fleet Allocation, and Demand Forecasting on a Representative Indian Railway Subgraph*. Formally positioned AFIS as a modular research decision-support framework; clarified that operational tracking is evaluated via kinematic simulation; added explicit boundaries in Section VIII.

### Correction 8: Author Placeholders
- **Prior State:** Concrete author names were hardcoded with partial placeholders.
- **Revision:** Preserved clean, designated placeholders:
  `[Author 1 Name]`, `Department of Computer Science and Engineering`, `[Institution Name Placeholder — To Be Confirmed by Author]`, `[City, State, Country]`, `Email: [author.email@institution.org]`.

---

## 3. Inventory of Touched and Generated Files

| File Path | Nature of File | Role and Description |
|---|---|---|
| `docs/research/build_revised_manuscript.py` | Python Script (NEW) | Authoritative builder script assembling the revised manuscript into DOCX applying Hinweis template formatting. |
| `docs/research/AFIS_AIDE2026_Revised_FinalReview.docx` | Document (NEW) | Complete editable revised manuscript conforming to `media_1792409738896_547afad0.docx`. |
| `docs/research/AFIS_AIDE2026_Revised_FinalReview.pdf` | Document (NEW) | 12-page camera-ready PDF rendered via Microsoft Word Quartz PDFContext. |
| `docs/research/AFIS_AIDE2026_Revised_FinalReview.md` | Markdown (NEW) | Authoritative markdown matching the DOCX word-for-word. |
| `docs/research/manuscript_revisions/AFIS_AIDE2026_Revised_FinalReview.docx` | Document (COPY) | Synchronized revision copy in `manuscript_revisions/`. |
| `docs/research/manuscript_revisions/AFIS_AIDE2026_Revised_FinalReview.pdf` | Document (COPY) | Synchronized 12-page PDF copy in `manuscript_revisions/`. |
| `docs/research/AFIS_AIDE2026_Senior_Reviewer_Audit.md` | Audit Report (NEW) | Full senior-reviewer evaluation answering all 10 reviewer questions with structured severity ratings. |
| `docs/research/AFIS_AIDE2026_Claim_Evidence_Matrix.md` | Audit Report (NEW) | Complete mapping of 16 scientific claims directly to raw benchmark outputs, code, and datasets. |
| `docs/research/AFIS_AIDE2026_Change_Log.md` | Documentation (NEW) | This file: detailed record of substantive changes, rationale, and file touchpoints. |
| `docs/research/AFIS_AIDE2026_Final_Validation_Report.md` | Audit Report (NEW) | Reproduction commands, test suite verification, formatting audit, and Final Acceptance Gate. |

---

## 4. Verification and Non-Regression Guarantee

- **Pre-existing files preserved:** All original files in `manuscript_stage_c/`, `manuscript_stage_d/`, `manuscript_revisions/`, and `manuscript_final/` remain completely intact.
- **Zero data tampering:** Raw benchmark outputs in `docs/research/benchmarks/data/` remain untouched and authentic.
- **Visual baselines untouched:** Frontend test baselines in `afis-frontend/tests/visual-baseline/` were not modified.
- **Git safety maintained:** No destructive commands (`reset`, `clean`, `checkout`, `stash`, `revert`) were executed; no commits, pushes, or deployments were triggered.
