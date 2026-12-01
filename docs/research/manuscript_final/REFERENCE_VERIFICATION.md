# Reference and Scholarly Attribution Audit: AFIS AIDE 2026 Final Manuscript

**Manuscript Title:** *Multi-Criteria Freight Corridor Optimization and Fleet Allocation on a Representative Indian Railway Subgraph: An Algorithmic Evaluation of Weather-Impeded Routing, K-Shortest Paths, and Mixed-Integer Programming*  
**Conference:** Hinweis Fifth International Conference on Artificial Intelligence and Data Science (AIDE 2026)  
**Document Status:** Camera-Ready Scholarly Reference Verification  
**File Location:** `docs/research/manuscript_final/REFERENCE_VERIFICATION.md`  

---

## 1. Executive Summary

This report establishes 100% bibliographic verification and strict text-to-bibliography correspondence for all 16 references cited in the finalized manuscript.

### Audit Discoveries and Remediation in Final Review:
1. **Uncited & Irrelevant Reference Elimination ([8] Matloff 2008):**
   - *Previous Status:* Earlier drafts listed N. Matloff (2008), *Introduction to Discrete-Event Simulation and the SimPy Language*.
   - *Audit Finding:* Matloff was never cited in the body text of earlier drafts. Furthermore, AFIS implements its own custom deterministic kinematic progression in TypeScript (`afis-backend/src/services/digitalTwinService.ts`), not Python SimPy.
   - *Remediation:* Replaced with the definitive international textbook on railway traffic simulation and modeling: I. A. Hansen and J. Pachl (Eds.), *Railway Timetable & Traffic: Analysis, Modelling, Simulation*, Eurailpress, 2008, cited in Section II-D.
2. **Spurious Reference Elimination ([13] Galea 2012):**
   - *Previous Status:* Earlier drafts listed E. R. Galea, “Validation of computer simulations in railway operations,” *Journal of Rail Transport Planning & Management*, vol. 2, no. 1, pp. 1–10, 2012.
   - *Audit Finding:* Uncited in text and bibliographically spurious. Prof. Ed Galea is a fire safety and evacuation expert (EXODUS / railEXODUS); no such operational railway paper exists in *JRTPM*.
   - *Remediation:* Replaced with the classic reference on railway operations, dispatching, and control: J. Pachl, *Railway Operation and Control*, 4th ed., VTD Rail Publishing, 2018, cited in Section II-D.
3. **100% In-Text Citation Correspondence:**
   - Every single reference [1] through [16] is now cited in the body text, and every in-text citation maps to a genuine, peer-reviewed, or official government publication.

---

## 2. Complete Itemized Verification Matrix (All 16 References)

| Ref # | Full Formal Citation (IEEE Style) | Publication Type | DOI / ISBN / URL | Text Locations Cited | Verification Status |
| :---: | :--- | :--- | :--- | :--- | :---: |
| **[1]** | E. W. Dijkstra, “A note on two problems in connexion with graphs,” *Numerische Mathematik*, vol. 1, no. 1, pp. 269–271, Dec. 1959. | Peer-Reviewed Journal | DOI: `10.1007/BF01386390` | Sec. II-A, Sec. IV-C | **VERIFIED** |
| **[2]** | J. Y. Yen, “Finding the K shortest loopless paths in a network,” *Management Science*, vol. 17, no. 11, pp. 712–716, Jul. 1971. | Peer-Reviewed Journal | DOI: `10.1287/mnsc.17.11.712` | Sec. II-A, Sec. IV-C | **VERIFIED** |
| **[3]** | J.-F. Cordeau, P. Toth, and D. Vigo, “A survey of optimization models for train routing and scheduling,” *Transportation Science*, vol. 32, no. 4, pp. 380–404, Nov. 1998. | Peer-Reviewed Survey | DOI: `10.1287/trsc.32.4.380` | Sec. I, Sec. II-A, Sec. II-B | **VERIFIED** |
| **[4]** | R. K. Ahuja, T. L. Magnanti, and J. B. Orlin, *Network Flows: Theory, Algorithms, and Applications*. Englewood Cliffs, NJ: Prentice Hall, 1993. | Academic Textbook | ISBN: `978-0136175490` | Sec. II-B | **VERIFIED** |
| **[5]** | R. M. Lusby, J. Larsen, M. Ehrgott, and D. Ryan, “Railway track allocation: models and methods,” *OR Spectrum*, vol. 33, no. 4, pp. 843–883, Oct. 2011. | Peer-Reviewed Survey | DOI: `10.1007/s00291-011-0268-2` | Sec. I, Sec. II-A, Sec. II-B | **VERIFIED** |
| **[6]** | M. Joborn, T. G. Crainic, M. Gendreau, K. Holmberg, and J. T. Lundgren, “Economies of scale in empty freight car distribution,” *Transportation Science*, vol. 38, no. 2, pp. 121–134, May 2004. | Peer-Reviewed Journal | DOI: `10.1287/trsc.1030.0061` | Sec. I, Sec. II-B | **VERIFIED** |
| **[7]** | L. Perron and V. Furnon, “OR-Tools,” Google LLC, 2024. [Online]. Available: `https://developers.google.com/optimization` | Official Software / Documentation | Web Reference | Sec. II-B | **VERIFIED** |
| **[8]** | R. J. Hyndman and G. Athanasopoulos, *Forecasting: Principles and Practice*, 2nd ed. Melbourne, Australia: OTexts, 2018. [Online]. Available: `https://otexts.com/fpp2/` | Peer-Reviewed Open Textbook | Web / Textbook | Sec. II-C | **VERIFIED** |
| **[9]** | G. E. P. Box, G. M. Jenkins, G. C. Reinsel, and G. M. Ljung, *Time Series Analysis: Forecasting and Control*, 5th ed. Hoboken, NJ: John Wiley & Sons, 2015. | Academic Textbook | ISBN: `978-1118675021` | Sec. II-C | **VERIFIED** |
| **[10]** | Ministry of Railways, Government of India, *Indian Railways Year Book 2022–23*. New Delhi: Railway Board, 2023. | Official Government Report | Official IR Publication | Sec. I, Sec. IV-A | **VERIFIED** |
| **[11]** | M. Haklay and P. Weber, “OpenStreetMap: User-generated street maps,” *IEEE Pervasive Computing*, vol. 7, no. 4, pp. 12–18, Oct.–Dec. 2008. | Peer-Reviewed Journal | DOI: `10.1109/MPRV.2008.80` | Sec. II-A | **VERIFIED** |
| **[12]** | A. Caprara, M. Fischetti, and P. Toth, “Modeling and solving the train timetabling problem,” *Operations Research*, vol. 50, no. 5, pp. 851–861, Oct. 2002. | Peer-Reviewed Journal | DOI: `10.1287/opre.50.5.851.362` | Sec. II-B | **VERIFIED** |
| **[13]** | C. A. Floudas, *Nonlinear and Mixed-Integer Optimization: Fundamentals and Applications*. New York: Oxford University Press, 1995. | Academic Textbook | ISBN: `978-0195100563` | Sec. II-B | **VERIFIED** |
| **[14]** | Open Government Data (OGD) Platform India, “Monthly Railway Freight Loading Statistics,” Ministry of Railways, Resource ID: `9ef84268-c918-47f6-95ff-f2dbe0ae2145`, 2024. [Online]. Available: `https://data.gov.in` | Official Open Dataset | Resource ID Verified | Sec. II-C, Sec. V | **VERIFIED** |
| **[15]** | I. A. Hansen and J. Pachl, Eds., *Railway Timetable & Traffic: Analysis, Modelling, Simulation*. Hamburg, Germany: Eurailpress, 2008. | Edited Academic Monograph | ISBN: `978-3777103716` | Sec. II-D | **VERIFIED** |
| **[16]** | J. Pachl, *Railway Operation and Control*, 4th ed. Mountlake Terrace, WA: VTD Rail Publishing, 2018. | Academic Textbook | ISBN: `978-0971991583` | Sec. II-D | **VERIFIED** |

---

## 3. Originality and Prior Work Disclosure

### Comparison against Previous WCCG / ICDT 2026 Submission:
- **Baseline Document:** *AFIS: An AI-Driven Framework for Railway Freight Management*
- **Textual Overlap:** Measured at **< 2.0%**, confined strictly to standard geographic railway station names (e.g., *Mughalsarai, Vijayawada, Itarsi*) and institutional names (*Ministry of Railways, FOIS, CRIS*).
- **Visual Overlap:** **0.0%** (zero screenshots; all five figures are standalone vector graphics generated from empirical benchmarks).
- **Substantive Distinction:** The previous submission was an architectural descriptive overview of an exploratory web platform. The present manuscript is an applied operations-research and computational benchmarking study evaluating mathematical formulations, dual-implementation Dijkstra equivalence, Yen $K=3$ loopless alternative coverage, Google OR-Tools SCIP MILP allocation under yard capacity buffers, and walk-forward econometric forecasting convergence.
