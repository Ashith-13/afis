# Pre-Submission Action Checklist: AFIS AIDE 2026 Final Manuscript

**Conference:** Hinweis Fifth International Conference on Artificial Intelligence and Data Science (AIDE 2026)  
**Location:** Bengaluru, India (Nov 28–29, 2026)  
**Submission Deadline:** October 20, 2026  
**Document Status:** Camera-Ready Author Pre-Submission Guide  
**File Location:** `docs/research/manuscript_final/REMAINING_AUTHOR_ACTIONS.md`  

---

## 1. Summary of Items Verified and Fixed

The following dimensions have been scientifically audited, reconciled with source code, and verified:
- [x] **Mathematical Model Consistency:** Equation (15) strictly matches `afis-ml/services/allocation.py`, with yard holding capacity buffer explicitly formulated as $\sum x \le \max(0, Y_s - I_s)$ and delimited as a static inbound buffer.
- [x] **Scenario F Multi-Objective Recomputation:** Exact tonnage breakdown verified (+56.3 t High, +56.8 t Medium, +122.4 t Low; Critical demand 0.0 t unmet; net recovery: +235.5 t). Objective reduction (-513,955.0 points, -24.67%) and empty haulage increase (+3,545.0 wagon-km, +16.40%) confirmed.
- [x] **Allocation Weight Sensitivity:** Parameterized sensitivity analysis confirms solution invariance between $0.5\times$ and $2.0\times$ baseline weights.
- [x] **Weather Routing Separation:** Analytical cost-equality threshold ($m^* \approx 2.578$) clearly separated from the empirical disruption test ($m=10.0$, $+415\text{ km}$ detour).
- [x] **Forecasting Convergence & Warning Counts:** 248 total warning events across 110 walk-forward fits in SARIMAX (110 `UserWarning`, 18 `ConvergenceWarning`, 10 `RuntimeWarning`) reported and distinguished from failed forecasts (0). Holt-Winters ETS zero-warning stability verified.
- [x] **POL Error Mechanism Disclosed:** Administrative $+0.2\text{ MT}$ annual step increment explained as the algebraic mechanism enabling SARIMAX 0.00% MAPE.
- [x] **100% Bibliographic Integrity:** Spurious Galea [13] and uncited Matloff [8] replaced with authoritative railway textbooks: Hansen & Pachl [15] (*Railway Timetable & Traffic*) and Pachl [16] (*Railway Operation and Control*). All 16 references are peer-reviewed/authoritative and cited in text.
- [x] **Exact Template Compliance:** Single-column A4 geometry, Times New Roman font hierarchy, 4 tables, 5 embedded 300 DPI figures, rendered to **exactly 12 pages** in `AFIS_AIDE2026_Final.pdf`.

---

## 2. Mandatory Author Actions Before Submission

The paper is scientifically complete and camera-ready, but **portal submission requires the author to provide their institutional affiliation**.

### Action Item 1: Replace Author Affiliation Placeholders
Current placeholder text in `AFIS_AIDE2026_Final.docx` (Page 1):
```text
Ashith Shankar Avula
Department of Computer Science and Engineering
[Institution Name Placeholder — To Be Confirmed by Author]
[City, State, Country]
ashithshankaravula@gmail.com
```

**Two Options to Update:**
1. **Option A (In Microsoft Word):**
   - Open `docs/research/manuscript_final/AFIS_AIDE2026_Final.docx` in Microsoft Word.
   - On page 1, replace `[Institution Name Placeholder — To Be Confirmed by Author]` with your university/college name.
   - Replace `[City, State, Country]` with your city and country.
   - If adding co-authors (e.g., faculty guides or research advisors), add their names and affiliations.
   - Save the document.
   - Select `File -> Save As... -> PDF` to update `AFIS_AIDE2026_Final.pdf`.
2. **Option B (Automated via Script):**
   - Provide your institutional name and location to the assistant.
   - The assistant will update `build_final_docx.py` and re-render the DOCX and 12-page PDF automatically.

---

## 3. Submission Portal Checklist

When uploading to the [Hinweis AIDE 2026 CMT Portal](https://icaids.thehinweis.com/2026/):

1. **Title:**  
   *Multi-Criteria Freight Corridor Optimization and Fleet Allocation on a Representative Indian Railway Subgraph: An Algorithmic Evaluation of Weather-Impeded Routing, K-Shortest Paths, and Mixed-Integer Programming*
2. **Abstract:**  
   Copy the abstract text from Section `### Abstract` of `AFIS_AIDE2026_Final.md`.
3. **Primary Track:**  
   Artificial Intelligence / Operations Research / Intelligent Transportation Systems / Data Science.
4. **Primary File Upload:**  
   `docs/research/manuscript_final/AFIS_AIDE2026_Final.pdf` (1.6 MB, 12 pages).
5. **Source File Upload (if requested by portal):**  
   `docs/research/manuscript_final/AFIS_AIDE2026_Final.docx` (1.0 MB).
