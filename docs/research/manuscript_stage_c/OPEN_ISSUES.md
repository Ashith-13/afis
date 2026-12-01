# Open Issues, Author Checklist, and Pre-Submission Roadmap

**Manuscript Title:** *Multi-Criteria Freight Corridor Optimization and Fleet Allocation on the Indian Railway Network: An Algorithmic Evaluation of Weather-Impeded Routing, K-Shortest Paths, and Mixed-Integer Programming*  
**Conference:** Hinweis 5th International Conference on Artificial Intelligence and Data Science (AIDE 2026)  
**Document Status:** Stage C Deliverable  
**File Location:** `docs/research/manuscript_stage_c/OPEN_ISSUES.md`  

---

## 1. Author Identification & Affiliation Check (Action Required from User)

The manuscript currently designates the verified repository owner and primary engineer as lead author:
- **Lead Author:** `Ashith Shankar Avula`
- **Email:** `ashithshankaravula@gmail.com`
- **Current Author Header in Draft:**
  ```markdown
  Ashith Shankar Avula
  Department of Computer Science and Engineering
  [Institution Name Placeholder — To Be Confirmed by Author]
  [City, State, Country]
  Email: ashithshankaravula@gmail.com
  ```

### Author Actions Required Prior to Stage D (.docx Generation):
1. **Confirm Exact Institution Name:** Provide the official university, college, or organizational department, institution name, city, and country.
2. **Co-Authors (If Applicable):** If research advisors, department faculty, or industry co-authors are to be added, provide their full legal names, institutional affiliations, and email addresses.
3. **Corresponding Author Designation:** Confirm whether Ashith Shankar Avula is the sole corresponding author.

---

## 2. AIDE 2026 Conference Logistics & Deadlines

- **Official Conference Website:** https://icaids.thehinweis.com/2026/
- **Target Submission Deadline:** **20th October 2026**
- **Notification of Acceptance:** 25th October 2026
- **Camera-Ready & Registration Deadline:** 20th November 2026
- **Conference Dates:** 28th – 29th November 2026 (Bengaluru, India — Hybrid In-Person & Virtual)
- **Official Submission Portals:**
  - Microsoft CMT: https://cmt3.research.microsoft.com/ICAIDE2026
  - Official Submission Email: `papers.aids@gmail.com`
- **Publication Terms:** Conference Proceedings published with ISSN. The conference CFP states proceedings are "planned for submission to Scopus for indexing consideration". The manuscript accurately describes this as under consideration rather than making unwarranted promises of guaranteed indexing.

---

## 3. Formatting Parameters for Stage D (.docx Packaging)

The complete draft in [`AFIS_AIDE2026_Draft.md`](file:///Users/ashithshankaravula/Downloads/afis/docs/research/manuscript_stage_c/AFIS_AIDE2026_Draft.md) conforms strictly to the extracted `HR template.docx` specifications:
- **Paper Dimensions:** Standard A4 ($210 \times 297\ \text{mm}$, $8.27 \times 11.69\ \text{in}$).
- **Page Margins:**
  - Top Margin: $3.25\ \text{cm}$
  - Bottom Margin: $3.25\ \text{cm}$
  - Left Margin: $3.0\ \text{cm}$
  - Right Margin: $2.5\ \text{cm}$
- **Header & Footer Placement:**
  - Header from top: $1.27\ \text{cm}$
  - Footer from bottom: $2.89\ \text{cm}$
- **Layout:** Single-column layout throughout, single line spacing, no paragraph indents, 0 pt space between paragraphs.
- **Font Hierarchy (Times New Roman):**
  - Title: 20 pt, Title Case, Centered, 6 pt before / 6 pt after.
  - Author Names: 10 pt Regular, Centered.
  - Affiliations: 9 pt Regular, Centered.
  - Abstract & Index Terms Headings: 9 pt Bold; body in 9 pt Regular.
  - Headings (Roman numerals `I.`, `II.`, etc.): 10 pt Centered, Title Case initial letter with remaining letters in 8 pt Small Capitals, 12 pt before / 6 pt after.
  - Subheadings (`A.`, `B.`, etc.): 10 pt Italic, Left-justified, 6 pt before / 3 pt after.
  - Body Text: 9 pt Regular.
  - Table Captions: 8 pt Regular, Centered Above table.
  - Figure Captions: 8 pt Regular, Centered Below figure (abbreviated as "Fig. 1", "Fig. 2" in text and captions).
  - Equations: Centered in page, equation numbers in parentheses flush right, 6 pt before / 6 pt after.
  - References: 9 pt Regular, numbered consecutive `[1]` to `[16]`.

---

## 4. Scientific Issues Resolved in Stage C

1. **Dual-Implementation Dijkstra Equivalence:** Formally confirmed 0 mismatches across all 506 pairs against an independent binary min-heap reference implementation.
2. **Yen K=3 Coverage & Detour Monotonicity:** Confirmed 504/506 (99.6%) coverage with 0 monotonicity failures, documenting the two degree-1 stub pairs (tree spurs) as a topological property.
3. **Scenario F Optimization Rationale:** Formulated the mathematical trade-off between unfulfilled demand penalties ($P = 1,000–10,000/\text{t}$) and empty repositioning haulage ($1.0/\text{km}$), explaining the $-16.40\%$ empty-km outcome.
4. **POL SARIMAX 0.00% MAPE Investigation:** Investigated the raw data to discover that the official POL series exhibits a constant annual step ($+0.2\text{ MT/yr}$), which $(1-B)(1-B^{12})$ differencing eliminates completely.
5. **SARIMAX Convergence Warning & ETS Recommendation:** Documented maximum likelihood convergence warnings on short series ($N=36$), justifying Holt-Winters ETS as the robust operational recommendation.
6. **Telemetry & GPS Boundary:** Explicitly framed the prototype as an operations-research model without live FOIS/CRIS or hardware GPS transponders.

---

## 5. Next Steps for Stage D (Camera-Ready Generation)

Upon user review of this Stage C manuscript package and confirmation of institutional affiliations:
1. **Automated DOCX Generation Script:** Develop a Python script using `python-docx` to compile `AFIS_AIDE2026_Draft.md` into `AFIS_AIDE2026_CameraReady.docx` using the exact layout, margins, fonts, and styles of `HR template.docx`.
2. **Figure Conversion & Embedding:** Convert the 5 vector SVG figures into high-resolution PNG/EMF assets and embed them at the top/bottom of pages with exact captions.
3. **Visual & Formatting Quality Gate:** Inspect generated document for target page count (aiming for 6–8 camera-ready pages), table formatting, equation alignment, and reference numbering.
4. **Final Submission Package Assembly:** Produce a submission bundle containing `.docx`, exported `.pdf`, and reproducibility scripts.
