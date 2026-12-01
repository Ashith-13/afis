# Dataset and data-source integration

Status of every dataset and external data source AFIS uses, how each was verified, and what is
still missing. Audit date: 26 Oct 2026. Sections 1 to 4 record the audit; section 5 is the plan;
the results of the implementation are in section 6.

## 1. Datasets found

All files were read byte by byte (encoding, line endings, row and column counts, totals). The
metadata (title, source question, units, publication date, resource ID) comes from the dataset's
page on data.gov.in and its OpenAPI specification (`/backend/dataapi/v1/swagger/<id>`), which
names the resource.

| File (`data/`) | data.gov.in resource (API ID) | Source | Content as read | Verdict |
|---|---|---|---|---|
| `RS_Session_263_AU_937_D.csv` (170 B) | Year-wise Details of Key Statistics Related to Freight Loading and Revenue from 2020-21 to 2022-23 (`f98534c5-8dcf-42c9-ae7a-d66386100b90`) | Rajya Sabha Session 263, Unstarred Q 937, answered 9 Feb 2024; published 7 May 2024 | 3 rows: FY 2020-21 to 2022-23, loading (million tonnes), revenue from goods (Rs crore) | **Complete.** The portal lists the file as 170 bytes; the 3 rows cover the 3 years in the title. The portal's "Quarterly" granularity is wrong: the rows are financial years |
| `RS_Session_253_AU1417.A.csv` (1290 B) | Month-wise and Zone-wise Freight Loading from March 2020 to January 2021 (`f9ad2360-3f13-42aa-aba7-323a5d95397f`) | RS Session 253, Unstarred Q 1417; published 14 Dec 2021, updated 28 Jan 2022; "Data Figures are in million tonnes" | 16 zones + Total, Mar-20 to Jan-21 (11 months) | **Valid.** Total row = sum of zones in every month. Covers the Covid period only |
| `RS_Session_260_AU_1879_A.csv` (741 B) | Zone-wise Details of Position of Freight Revenue earned by the Indian Railways from 2020-21 to 2022-23 (`444d2a3a-e941-4c43-97f3-bada1685a0d5`) | RS Session 260, Unstarred Q 1879, answered 4 Aug 2023; published 23 Feb 2024; "Data Figures are in Rs. Crore" | 16 zones + Total, FY 2020-21, 2021-22, 2022-23 (provisional) | **Valid.** Totals = sum of zones = revenue in the 263 file, exactly |
| `RS_Session_260_AU_1879_A (1).csv` | same as above | | byte-identical copy (same SHA-256) | **Duplicate**, not imported |
| `RS_Session_267_AU_3956_A_to_D.csv` (202 B) | Year-wise Details of Freight Carried by Indian Railways (IR) from 2020-21 to 2024-25 (`46aa8c1c-2698-417f-b50f-b7de3d752bcf`) | RS Session 267, Unstarred Q 3956, answered 4 Apr 2025; published 19 May 2025 | FY 2020-21 to 2024-25 (last provisional), loading (MT) and revenue (Rs crore), rounded | **Valid.** Loading is 2.06 to 2.90 MT higher than the 263 file for the same years (see section 3) |
| `RS_Session_270_AU_3332_A_to_D.i.csv` (196 B) | Year-wise Details of Freight Loading and Revenue by Indian Railway Several Measures from 2014-15 to 2024-25 (`5fb06c06-5c1e-4a55-86a8-507b089fc748`) | RS Session 270, Unstarred Q 3332, answered 20 Mar 2026; published 23 Sep 2026 | FY 2014-15 to 2024-25, loading (MT) only, despite "Revenue" in the title (the portal lists the same two fields) | **Valid.** Same values as the 267 file where they overlap |
| `RS_Session_262_AU_784_A_to_C.csv` (186 B) | Year-wise Details of Average Speed Achieved by Different Types of Passenger and Freight Trains from 2017-18 to 2023-24 (`2a23be34-2ec3-4251-8910-4e57bfb2c788`) | RS Session 262, Unstarred Q 784, answered 8 Dec 2023; published 9 Aug 2024 | Mail Express, Ordinary and Goods speeds, 7 financial years; 2020-21 to 2022-23 "NA" (portal: "not representative, being affected by Covid"); 2023-24 up to Nov 2023 | **Valid.** The rows are separated by CR only (classic Mac line endings, bytes `0D`), so some tools show the file as one line; the rows are intact. The unit (km/h) is not in the file or on the portal: it comes from the Rajya Sabha statement as indexed by rsdebate.nic.in (the PDF itself now redirects), so publishing it needs your review |

Copies of four of these files are also in `C:\Users\Admin\Downloads` (identical SHA-256).

### Requested but not found

| Dataset | Where it is published | What to do |
|---|---|---|
| C. Month-wise and Zone-wise Freight Revenue Generated from March 2020 to January 2021 | data.gov.in resource `2a4ea206-102e-4d48-954b-dd7aec3141c6` (RS Session 253, Q 1417; "Data Figures are in Crore"; 1.6 KB) | Download the CSV into `data/` |
| D. Freight Traffic - Net tonne kms. (Millions) - Commodity-wise_upto_2013-14 | data.gov.in, catalog "Railway Frieght Operation" (8.6 KB, annual; source: Railway Board Statistical Data Bank; commodity groups revised from October 2007) | Download the CSV into `data/` |
| E. Station, timetable and railway-line datasets | none found on this computer | Tell AFIS where they are |

## 2. Existing integrations (before this work)

| Area | What exists | Finding |
|---|---|---|
| data.gov.in sync (`dataGovInService.ts`, `jobs/govDataSync.ts`) | Daily job, Zod parsing, `freight_stats`, `job_runs` | The default resource `9ef84268-d588-465a-a308-a864a43d0070` is **"Current Daily Price of Various Commodities from Various Markets (Mandi)"** (agricultural market prices), not railway freight. The parser also fills a missing year/month with the current date. `freight_stats` and `analytics` are empty in `afis_local` and `afis_network_dev`: nothing was ever stored |
| Analytics dashboard (`analyticsController.ts`) | `govData` block | Calls the Mandi resource and labels the records "data.gov.in — Indian Railways Official"; also calls `63b04cae-fc02-4dce-96d2-9d7d4a2b5ba4` ("IR Delay Statistics"), which has no specification on data.gov.in. Only runs when a key is configured |
| `importRealData.ts` | One-off import | Deletes earlier `data.gov.in` demand records before inserting; not to be run |
| Open-Meteo (`weatherService.ts`) | Forecast API, 15 min cache, `weather_snapshots` (7-day TTL), corridor risk | Takes **hour 0 of the day** (00:00 GMT) instead of the current hour and parses the GMT time as local time: a snapshot fetched at 11:03 UTC is stored as the forecast for 18:30 UTC the previous evening. With no cache it **returns made-up values** (25 °C, risk 0, "LOW") instead of "unavailable", and fills missing fields with defaults (25 °C, 10 km/h). Uses `hubs.json` city points, not station coordinates. No historical weather |
| Demand forecast (`demandPredictionService.ts`) | Bookings, else data.gov.in, else "IR baseline" | The "IR baseline" is a hard-coded station × commodity table (`REAL_FREIGHT_VOLUMES`) and seasonal factors with no source. The 1,980 `demands` records are seeded demo data with no source field |
| ML service (`afis-ml/services/forecasting.py`) | Seasonal naive, ETS, SARIMAX, rolling-origin backtests | Sound method; no input from the government data |
| IMD | none | — |
| FOIS/CRIS | none; AFIS labels wagon data "operator-entered, not FOIS-verified" | HMAC-signed `POST /api/events/inbound` exists for an authorised producer |
| Railway network | OSM snapshot (23 hubs, 66 corridors), `stations`/`rail_edges` in `afis_network_dev` | Hub corridors only; national coverage has not been measured |

Environment (names only; values not read): the backend `.env` sets `DATA_GOV_IN_API_KEY` and keeps
the Mandi resource ID; there are no IMD or FOIS/CRIS variables. The local launcher
(`scripts/dev-local.js`) never loads `.env`, so the local stack has no data.gov.in key.

## 3. External sources checked

| Source | Check | Result |
|---|---|---|
| data.gov.in OGD API | OpenAPI spec of each resource | `GET https://api.data.gov.in/resource/<id>?api-key=&format=json|xml|csv&offset=&limit=`; licence Government Open Data License - India. Every dataset page above says "Sourced Webservices/APIs: NA" (no live upstream service); the OGD API serves the same uploaded table. The documented sample key returns at most 10 records. Record-level API calls were not made in this audit (see section 6) |
| Open-Meteo | docs and terms | Forecast `api.open-meteo.com/v1/forecast`; historical `archive-api.open-meteo.com/v1/archive` (ERA5/ERA5-Land reanalysis, about 5 days behind; IFS for recent days). Free API **for non-commercial use only**, under 10,000 calls/day, 5,000/hour, 600/minute; CC BY 4.0; commercial use needs a paid plan with an API key on `customer-` hosts |
| IMD (`api.imd.gov.in`) | docs, register page, one unauthenticated call | 20 documented endpoints under `/api/v1/` (e.g. `current_wx`, `districtwarning`, `cityforecast`). `GET /api/v1/current_wx?id=42182` answers **401 Unauthorized**. Access needs a registered, verified account (government users with an official email domain). The authentication scheme is not documented publicly |
| FOIS / CRIS | — | No public API. Authorised access, documentation and a data-sharing agreement are needed from CRIS / Railway Board |

Differences between sources, kept as found:
- **Loading, FY 2020-21 to 2022-23:** the 263 file gives 1230.94 / 1415.87 / 1509.1 MT; the 267 and 270 files give 1233 / 1418 / 1512 MT. A secondary report of a PIB release quotes 1233.22 / 1418.27 / 1512.07 MT. The difference (2 to 3 MT) is not explained in the sources. AFIS shows each series with its own source and never merges them.
- **Revenue:** the 263, 260 and 267 files agree (267 is rounded).

## 4. What the data can and cannot support

- National annual loading: 11 financial years (2014-15 to 2024-25), one value per year. Enough for
  a descriptive trend and year-on-year change, **not** for training or validating a forecasting
  model: too few points, and a structural break around 2020-21.
- Zone monthly loading: 11 months, all inside the Covid disruption (Mar 2020 to Jan 2021). Useful
  as a historical record of that period; not representative of normal seasonality.
- Zone annual revenue: 3 financial years.
- None of these files is station-level, commodity-level or daily. They cannot drive wagon
  allocation, station demand or booking decisions, and AFIS does not use them for that.

## 5. Plan

All database changes are additive: new collections only, nothing existing is modified or
deleted, and each import can be rolled back by dataset ID.

1. **Registry and staging.** `dataset_registry` (one document per dataset: source, resource ID,
   licence, units, coverage, classification, validation, refresh method, consumers),
   `dataset_import_runs` (each run: file hash, row counts, duplicates, errors) and
   `historical_freight_stats` (normalised rows, `stage: staged | published`, unique per dataset
   and row key so re-imports never duplicate). Portals read published rows only.
2. **File importer.** CSV reader (BOM, CRLF/LF/CR, quoted fields; rejects HTML, empty, header-only
   and binary/spreadsheet files), one definition per dataset, validation (headers, numbers, totals,
   duplicates, coverage, cross-dataset checks), `node scripts/dev-local.js --datasets ...`.
3. **data.gov.in.** Stop using the Mandi resource and the unknown "delay" resource; no
   current-date defaults; optional API refresh/verification of registered resources when a key is
   configured.
4. **Open-Meteo.** Current conditions for the current time (GMT handled explicitly), "unavailable"
   instead of made-up values, OSM station coordinates where located, historical (archive)
   endpoint labelled as reanalysis, licence and limits documented.
5. **IMD and FOIS/CRIS.** Provider adapters that stay disabled and say why; FOIS/CRIS tested only
   against fixtures labelled as mock data, never shown as railway data.
6. **Network coverage.** Measure what the OpenStreetMap extract contains nationally (stations, km
   of mapped rail, connected components) against what AFIS's planning network covers, without
   importing anything into operational collections.
7. **Portals.** Operator Analytics: historical freight statistics with source, date and caveats;
   data-source status. Industry dashboard: national trend card with its source. Empty, loading,
   unavailable and stale states.
8. **ML.** No model is retrained: the validated data does not support it (section 4).
9. **Databases.** Import into `afis_network_dev` and the e2e database; `afis_local` (screenshot
   data) only with your approval.

## 6. Results (26 Oct 2026)

### Imported (database `afis_network_dev`; the e2e database is loaded the same way on every run)

| Dataset | Records | Period | Validation | State |
|---|---|---|---|---|
| rs263-q937-national-freight-key-stats | 6 | FY 2020-21 to 2022-23 | valid | published |
| rs253-q1417-zone-monthly-freight-loading | 187 (16 zones × 11 months + 11 totals) | Mar 2020 to Jan 2021 | valid | published |
| rs260-q1879-zone-freight-revenue | 51 (16 zones × 3 years + 3 totals) | FY 2020-21 to 2022-23 | valid with warnings (provisional 2022-23) | published |
| rs267-q3956-national-freight-carried | 10 | FY 2020-21 to 2024-25 | valid with warnings (provisional 2024-25) | published |
| rs270-q3332-national-freight-loading | 11 | FY 2014-15 to 2024-25 | valid | published |
| rs262-q784-average-train-speed | 21 (3 NA years kept as not available) | FY 2017-18 to 2023-24 | valid with warnings | **staged: awaiting your review of the unit** |
| C: zone monthly revenue | — | — | — | file not supplied |
| D: NTKM commodity-wise | — | — | — | file not supplied; parser needs its layout |

Re-importing every file changed nothing (all rows "unchanged", 0 duplicate keys). Cross-checks:
revenue agrees across 263, 260 and 267; loading 267 = 270 for all 5 shared years; loading 263
differs from 267 by 2.06 to 2.90 MT in each year (kept as separate series).

`afis_local` was not changed: no dataset was imported there (the screenshot data). To show the
statistics on the main stack, run the import and publish commands with the default database.

### Providers

| Provider | Verified | State |
|---|---|---|
| Open-Meteo forecast | Live call through the API: the forecast hour containing the request time (fetched 13:56 UTC → hour ending 14:00 UTC), at the located Mumbai Central OSM station | working |
| Open-Meteo archive | Live call: 7 days for Mumbai, labelled reanalysis; a range ending today is refused (400) | working |
| data.gov.in files | Every resource ID confirmed against data.gov.in's OpenAPI specification | working |
| data.gov.in API | Client tested with recorded response shapes; **not run against the live API** (no key in the local stack; using the published sample key from the web page was not permitted) | ready, needs your key |
| IMD | 401 without credentials | awaiting access |
| FOIS / CRIS | no public API | not authorised |

### National network coverage (measured, `afis-backend/data/network/osm-india-coverage.json`)

OSM India extract of 25 Oct 2026: 133,826 km of mapped active track (every parallel track
counted; 110,366 km of broad or untagged-gauge running lines), 585 connected components with
98.65% of the network in the largest, 9,529 open stations (9,245 with a code; 67 codes appear on
more than one station; 381 stations are more than 2 km from broad-gauge track). The AFIS planning
network covers 23 of those stations (0.24%) and 33 hub corridors. Nothing from this measurement
was imported into AFIS.

### Also found and corrected

- The analytics dashboard's "Network Velocity Trend" was a hard-coded curve; removed (no live
  train-speed source exists).
- "Delay Patterns (This Week)" labelled the first 7 days of a 30-day booking trend Mon to Sun and
  called "bookings minus approvals" delays; replaced by bookings created per day with real dates.
- The demand chart drew the demand service's fallback "IR baseline estimate" (a hard-coded table
  with no source) as actual demand; it now draws AFIS booking figures only. In `afis_network_dev`,
  16 of 18 commodity-months had no bookings.
- `runGovSyncNow.ts` printed the full `MONGODB_URI`, including credentials; it now masks them.
- Pagination of the data.gov.in client now advances by the records actually returned.

### Not changed (needs your decision)

- **Research manuscripts** (`AFIS_*` folders, `docs/research/…`) cite resource
  `9ef84268-d588-465a-a308-a864a43d0070` as "Monthly Railway Freight Loading Statistics, 36 months
  (April 2021 to March 2024)". data.gov.in's specification names that resource "Current Daily Price
  of Various Commodities from Various Markets (Mandi)". The forecasting benchmark
  (`docs/research/benchmarks/scripts/benchmark_forecasting.py`) uses a hard-coded 36-month series
  attributed to it, so the origin of those numbers is unverified.
- The demand service's hard-coded "IR baseline" table and seasonal factors (no source).
- The 1,980 seeded `demands` records carry no source field (they are demo data).
- Your backend `.env` still sets `DATA_GOV_FREIGHT_RESOURCE` to the Mandi resource; clear that line.
- No ML model was retrained: 11 annual national values and 11 Covid-period months cannot support a
  validated forecasting model (section 4).
