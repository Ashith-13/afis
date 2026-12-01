# AIDE 2026 Final Author Submission Checklist & Pre-Flight Roadmap

**Conference:** Hinweis 5th International Conference on Artificial Intelligence and Data Science (AIDE 2026)  
**Conference Dates:** November 28–29, 2026 | Bengaluru, India (Hybrid: In-Person & Virtual)  
**Official Submission Deadline:** **20th October 2026**  
**Notification of Acceptance:** 25th October 2026  
**Primary Manuscript File:** [`docs/research/manuscript_stage_d/AFIS_AIDE2026_Manuscript.docx`](file:///Users/ashithshankaravula/Downloads/afis/docs/research/manuscript_stage_d/AFIS_AIDE2026_Manuscript.docx)  

---

## 1. Submission Portals & Submission Channels

The conference organizers accept papers through two parallel submission channels:
1. **Microsoft CMT Portal (Primary):**  
   URL: [https://cmt3.research.microsoft.com/ICAIDE2026](https://cmt3.research.microsoft.com/ICAIDE2026)  
   - If you do not have a Microsoft CMT account, create one using your submission email: `ashithshankaravula@gmail.com`.
   - Select track: *Artificial Intelligence, Machine Learning & Operations Research* (or primary conference track).
2. **Official Submission Email (Secondary / Backup):**  
   Email Address: `papers.aids@gmail.com`  
   - Subject Line Recommended: `AIDE 2026 Paper Submission — Ashith Shankar Avula — Freight Corridor Optimization`  
   - Attachments: Both the `.docx` manuscript and exported `.pdf`.

---

## 2. Immediate Author Actions Required Before Submitting

Please complete the following checklist prior to submitting through CMT or email:

- [ ] **1. Institutional Affiliation Update:**
  Open `AFIS_AIDE2026_Manuscript.docx` in Microsoft Word and update the header block:
  ```text
  Ashith Shankar Avula
  Department of Computer Science and Engineering
  [Replace with your actual University / College / Organization Name]
  [Replace with City, State, Country]
  Email: ashithshankaravula@gmail.com
  ```
- [ ] **2. Co-Author Confirmation:**
  Confirm whether any faculty advisors, research mentors, or departmental collaborators are to be included. If so, add their names, institutional affiliations, and email addresses directly below the lead author in Word.
- [ ] **3. Visual Inspection in Microsoft Word:**
  Open the document in Word to verify that:
  - Margins remain intact ($3.25\ \text{cm}$ top/bottom, $3.0\ \text{cm}$ left, $2.5\ \text{cm}$ right).
  - All 4 tables are centered and legible.
  - All 5 embedded figures appear crisp at 300 DPI resolution without distortion.
  - Page count settles cleanly within 7 to 8 A4 pages.
- [ ] **4. Export PDF Copy:**
  While `HR template.docx` requires `.docx` submission, Microsoft CMT portals often request a `.pdf` version as well.
  - In Word: Select `File -> Save As... -> PDF` (or `File -> Export -> Create PDF/XPS Document`).
  - Save as `docs/research/manuscript_stage_d/AFIS_AIDE2026_Manuscript.pdf`.

---

## 3. Scientific Integrity & Content Pre-Flight Verification

Every item below has been audited and verified in Stage D:

| Verification Dimension | Audit Finding | Status |
| :--- | :--- | :---: |
| **Title Consistency** | *“Multi-Criteria Freight Corridor Optimization and Fleet Allocation on the Indian Railway Network: An Algorithmic Evaluation of Weather-Impeded Routing, K-Shortest Paths, and Mixed-Integer Programming”* | **PASSED** |
| **Empirical Routing Metrics** | Dijkstra: $82.1\ \mu\text{s}$ mean latency; Yen K=3: $286.0\ \mu\text{s}$ mean latency; Digital Twin: $26.6\ \mu\text{s}$ mean latency. 100% agreement with reference Dijkstra solver across 506 pairs. | **PASSED** |
| **Alternative Path Coverage** | 504/506 pairs (99.6%) return 3 loopless paths; the 2 pairs lacking a 3rd path terminate at degree-1 stub spurs (Chandigarh/Agra spurs). | **PASSED** |
| **Weather Disruption Detour** | Mumbai–Surat disruption detours via Pune/Bhopal: $1,464\text{ km} \to 1,879\text{ km}$ (**$+415\text{ km}$ / $+28.35\%$ detour**). | **PASSED** |
| **Fleet Allocation (MILP vs. Greedy)** | Scenarios A–E: Empty-km savings of $+15.15\%$ (A), $+5.42\%$ (B), $+10.44\%$ (C), $+5.74\%$ (D), $+14.91\%$ (E). All 6 scenarios solved to `OPTIMAL`. | **PASSED** |
| **Scenario F Trade-off Explained** | Under tight yard limits, MILP incurred $-16.40\%$ higher empty mileage to fulfill $+235.5\text{ t}$ more commercial cargo, avoiding heavy unfulfilled demand penalties. | **PASSED** |
| **Forecasting Errors (36-mo MoR Data)** | Horizon $h=1$: Seasonal-Naive $5.93\%$, ETS $0.53\%$, SARIMAX $0.47\%$ MAPE. Horizon $h=3$: Seasonal-Naive $5.95\%$, ETS $1.00\%$, SARIMAX $0.78\%$ MAPE. | **PASSED** |
| **POL 0.00% Error Limitation** | Documented linear annual step of $+0.2\text{ MT/yr}$ in administrative statistics and $(1-B)(1-B^{12})$ double differencing. | **PASSED** |
| **SARIMAX Convergence Warning** | Documented on short series ($N=36$); Holt-Winters ETS recommended as the robust operational standard. | **PASSED** |
| **Telemetry Boundaries** | Zero claims of live FOIS/CRIS integration or hardware GPS locomotive transponders. Clearly framed as an operations-research prototype. | **PASSED** |
| **Scholarly Citations** | 16 genuine peer-reviewed publications with authentic DOIs, strictly numbered `[1]` to `[16]`. Zero fabricated citations. | **PASSED** |
| **Originality & Novelty** | $< 2\%$ textual overlap with previous WCCG paper; 0.0% visual overlap; zero UI screenshots. | **PASSED** |

---

## 4. Stage D File Inventory

All generated artifacts are saved in [`docs/research/manuscript_stage_d/`](file:///Users/ashithshankaravula/Downloads/afis/docs/research/manuscript_stage_d):

```
docs/research/manuscript_stage_d/
├── AFIS_AIDE2026_Manuscript.docx    # The primary camera-ready submission file (5,031 words, 4 tables, 5 embedded figures)
├── FINAL_VALIDATION_REPORT.md       # Comprehensive quality assurance and evidence audit report
├── SUBMISSION_CHECKLIST.md          # This pre-flight submission checklist
├── build_aide2026_docx.py           # Automated compilation script from HR template
├── render_figures_png.py            # High-resolution 300 DPI Matplotlib figure rendering script
└── figures/
    ├── fig1_topology_and_corridors.png  # Embedded in Section VI-A
    ├── fig2_routing_latencies.png       # Embedded in Section VI-A
    ├── fig3_weather_detour_impact.png   # Embedded in Section VI-C
    ├── fig4_allocation_empty_km.png     # Embedded in Section VI-D
    └── fig5_forecasting_error.png       # Embedded in Section VI-E
```

---

## 5. Summary of Next Actions for the Author

1. Review [`FINAL_VALIDATION_REPORT.md`](file:///Users/ashithshankaravula/Downloads/afis/docs/research/manuscript_stage_d/FINAL_VALIDATION_REPORT.md) for full audit details.
2. Open [`AFIS_AIDE2026_Manuscript.docx`](file:///Users/ashithshankaravula/Downloads/afis/docs/research/manuscript_stage_d/AFIS_AIDE2026_Manuscript.docx), replace the institution placeholder with your affiliation, and save.
3. Submit the `.docx` (and exported `.pdf`) to Microsoft CMT ([https://cmt3.research.microsoft.com/ICAIDE2026](https://cmt3.research.microsoft.com/ICAIDE2026)) or via email to `papers.aids@gmail.com` before the **October 20, 2026** deadline.
