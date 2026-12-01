# AFIS AIDE 2026 — Final Submission Blockers & Author Action Checklist

**Manuscript Title:** *Multi-Criteria Freight Corridor Optimization and Fleet Allocation on the Indian Railway Network: An Algorithmic Evaluation of Weather-Impeded Routing, K-Shortest Paths, and Mixed-Integer Programming*  
**Conference:** Hinweis Fifth International Conference on Artificial Intelligence and Data Science (AIDE 2026)  
**Conference Dates:** November 28–29, 2026 | Bengaluru, India  
**Official Conference Website:** https://icaids.thehinweis.com/2026/  
**Reported Submission Deadline:** October 20, 2026  
**Compiled Manuscript File:** `docs/research/manuscript_revisions/AFIS_AIDE2026_Manuscript_Revised.docx`  

---

## 1. Executive Status: Ready for Author Review & Submission

All scientific, mathematical, dimensional, and numerical issues have been audited and corrected. The revised Word manuscript (`AFIS_AIDE2026_Manuscript_Revised.docx`) conforms strictly to the official `HR template.docx` geometry, layout, typography, and styling rules.

There are **zero remaining technical or scientific blockers**. The remaining items require only author-specific administrative confirmation (institutional affiliation and optional co-authors) prior to final upload to the conference submission portal.

---

## 2. Author Pre-Submission Action Items

### Action 1: Confirm Institutional Affiliation Placeholder
In `docs/research/manuscript_revisions/AFIS_AIDE2026_Manuscript_Revised.docx`, open the document in Microsoft Word and locate the author block beneath the title:

```text
Ashith Shankar Avula
Department of Computer Science and Engineering
[Institution Name Placeholder — To Be Confirmed by Author]
[City, State, Country]
Email: ashithshankaravula@gmail.com
```

- [ ] **Action:** Replace `[Institution Name Placeholder — To Be Confirmed by Author]` with your university, college, research institute, or organizational affiliation.
- [ ] **Action:** Replace `[City, State, Country]` with the city, state, and country of your institution (e.g., `Bengaluru, Karnataka, India`).

### Action 2: Confirm Co-Authorship & Mentorship
- [ ] **Action:** Determine whether any academic advisors, faculty mentors, department heads, or research collaborators should be named as co-authors on the submission.
- If co-authors are added:
  - Format their names in **Times New Roman 10 pt Bold**.
  - Format their departments and institutions in *Times New Roman 9 pt Italic*.
  - Include their institutional email addresses directly below their affiliation.
- If single-authored: Keep `Ashith Shankar Avula` as the sole author.

### Action 3: Visual Inspection in Microsoft Word
Open `AFIS_AIDE2026_Manuscript_Revised.docx` in Microsoft Word on macOS or Windows and verify that:
- [ ] Page margins match the Hinweis specification:
  - Top margin: $3.25\ \text{cm}$ ($1.28\ \text{in}$)
  - Bottom margin: $3.25\ \text{cm}$ ($1.28\ \text{in}$)
  - Left margin: $3.00\ \text{cm}$ ($1.18\ \text{in}$)
  - Right margin: $2.50\ \text{cm}$ ($0.98\ \text{in}$)
- [ ] All 4 tables are centered, legible, and formatted with light horizontal divider lines and shaded headers.
- [ ] All 5 embedded figures appear crisp at 300 DPI resolution without horizontal clipping or distortion.
- [ ] Total document length settles cleanly between 7 and 9 pages.

### Action 4: Export a Clean PDF Copy
While Hinweis accepts `.docx` submissions directly, the Microsoft CMT conference portal typically requests a `.pdf` version as well:
- [ ] In Microsoft Word, navigate to: `File -> Save As... -> PDF` (or `File -> Export -> Create PDF/XPS Document`).
- [ ] Save the exported file as:
  `docs/research/manuscript_revisions/AFIS_AIDE2026_Manuscript_Revised.pdf`.

---

## 3. Pre-Flight Scientific Integrity Checklist (All Passed)

The following verification matrix confirms that all scientific repair objectives have been achieved:

| Dimension | Verification Item | Audit Status | Evidence Reference |
| :--- | :--- | :---: | :--- |
| **Title Consistency** | Title matches across draft, docx, audit report, and checklists without truncated words. | **PASSED** | Section Title |
| **Graph Provenance** | Removed "authoritative surveyed track data". Stated OpenStreetMap-derived track distances for 23-node, 33-corridor representative subgraph. | **PASSED** | `hubs.json`, Section IV-A |
| **Software Equivalence** | 100% agreement with reference Dijkstra confirms code implementation correctness against an independent priority-queue solver. | **PASSED** | Table I |
| **Weather Invariance** | Included mathematical proof explaining why uniform weather scaling preserves shortest path sequence ($\arg\min \sum \mu d \equiv \arg\min \sum d$). | **PASSED** | Equation (6) |
| **Detour Sensitivity** | Derived analytical threshold multiplier ($m \ge 2.58$) triggering dynamic Western-to-Central rerouting (+415 km / +28.35% detour). | **PASSED** | Equation (8), Table II |
| **MILP Dimensions** | Formulated objective as a scalarized multi-criteria penalty function $\mathcal{Z}$ with explicit dimensional weights ($\beta_{\text{dist}} = 1.0\ \text{pts/wagon-km}$, $P(\pi_d) \in \{1000, 2000, 5000, 10000\}\ \text{pts/t}$). | **PASSED** | Equation (12) |
| **Trade-Off Ratio** | Defined operational trade-off ratio $\rho = P / \beta_{\text{dist}} \in [1000, 10000]\ \text{wagon-km/t}$. | **PASSED** | Equation (13) |
| **Currency Symbols** | Purged all fictitious `$` symbols from prose, equations, and tables. | **PASSED** | Section VII-A |
| **Scenario F Accounting** | Corrected numbers: Total demand = 4,956.1 t; Greedy unmet = 733.9 t; MILP unmet = 498.4 t; Net freight recovered = +235.5 t. | **PASSED** | Table III, Section VII-A |
| **Scenario F Optimality** | Proved that MILP incurs +3,545 wagon-km (+16.40%) to reduce unfulfilled demand penalties by 517,500 points, yielding a **24.67% total objective cost reduction**. | **PASSED** | Section VII-A |
| **POL 0.00% Error** | Fully explained that POL 0.00% MAPE is an algebraic cancellation artifact of a constant $+0.2\text{ MT/yr}$ data increment. | **PASSED** | Section VII-B |
| **Forecasting Stability** | Disclosed statsmodels convergence warnings on 24-point training folds, establishing Holt-Winters ETS as the robust production model. | **PASSED** | Section VII-B |
| **Telemetry Boundaries** | Explicitly declared the absence of live FOIS/CRIS network connections and physical on-train GPS transponders. | **PASSED** | Section I, IV, VIII |

---

## 4. Submission Package Manifest

All final submission deliverables are located under `docs/research/manuscript_revisions/`:

| File Name | Purpose / Contents | Format |
| :--- | :--- | :---: |
| `AFIS_AIDE2026_Manuscript_Revised.docx` | **Primary Conference Submission Document** conforming strictly to `HR template.docx` | DOCX |
| `AFIS_AIDE2026_Manuscript_Revised.md` | Complete Markdown manuscript with all corrected equations, tables, and discussions | Markdown |
| `build_revised_docx.py` | Standalone Python script used to compile the Word document | Python |
| `SCIENTIFIC_CORRECTION_REPORT.md` | Detailed scientific audit and repair report covering all 5 phases | Markdown |
| `CLAIM_EVIDENCE_AUDIT.md` | Complete 22-point claim-to-evidence matrix mapping every claim to raw data | Markdown |
| `FINAL_BLOCKERS.md` | Author action checklist and submission pre-flight verification | Markdown |
| `figures/` | Directory containing all 5 high-resolution 300 DPI figures (Fig 1 through Fig 5) | PNG |

---

## 5. Instructions for Uploading to AIDE 2026 Portal

1. Visit the official submission page or Microsoft CMT portal for AIDE 2026 (via https://icaids.thehinweis.com/2026/).
2. Create or log in to your author account.
3. Select **Submit New Paper**.
4. Enter the verified title:
   *Multi-Criteria Freight Corridor Optimization and Fleet Allocation on the Indian Railway Network: An Algorithmic Evaluation of Weather-Impeded Routing, K-Shortest Paths, and Mixed-Integer Programming*
5. Paste the revised abstract from `AFIS_AIDE2026_Manuscript_Revised.md` into the abstract field.
6. Enter the index terms:
   *Railway freight optimization, multi-criteria routing, Dijkstra algorithm, Yen’s K-shortest paths, mixed-integer linear programming, empty wagon repositioning, OR-Tools SCIP, time-series forecasting, Holt-Winters ETS, Indian Railways.*
7. Upload `AFIS_AIDE2026_Manuscript_Revised.docx` (and the exported `.pdf` copy).
8. Confirm submission before the October 20, 2026 deadline.
