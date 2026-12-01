# AFIS Data Sources & Attribution

Every external data source AFIS uses, how it is accessed, its licence and limits, and what it can
and cannot be used for. The machine-readable version is the dataset registry
(`afis-backend/src/services/datasets/registry.ts`, served at `GET /api/datasets`); the audit and
the dataset-by-dataset findings are in [DATASET_INTEGRATION.md](DATASET_INTEGRATION.md).
Last checked 26 Oct 2026.

| Source | Classification | Status in AFIS |
|---|---|---|
| data.gov.in: Rajya Sabha answers (historical freight statistics) | historical | 5 datasets imported and published from files; 1 staged for review; 2 files not supplied |
| Open-Meteo Forecast API | forecast (model) | in use |
| Open-Meteo Historical Weather API | reanalysis | in use (on request) |
| OpenStreetMap (Geofabrik India extract) | reference infrastructure | in use (hub stations and corridors); national coverage measured |
| IMD API | current / forecast | awaiting access (no account) |
| FOIS / CRIS | operational | not authorised; adapter disabled |
| AFIS records (bookings, wagons, rakes, events) | operational | operator-entered or imported; not FOIS-verified |
| AFIS demo demand (`demands`, from `--seed`) | simulated | demo values, not railway data |

---

## 1. data.gov.in (Open Government Data Platform India)

- **What AFIS uses:** answers to Rajya Sabha questions published as CSV resources (freight loading,
  freight revenue, average train speeds). See the table in DATASET_INTEGRATION.md for each file,
  resource ID, source question, units and coverage.
- **How:** the downloaded CSV files in `data/` are imported with
  `node afis-backend/scripts/dev-local.js --datasets import`, validated, staged in
  `historical_freight_stats` and published with `--datasets publish`. The portals read published
  rows only (`GET /api/datasets/history/freight`).
- **API:** `GET https://api.data.gov.in/resource/<resource id>?api-key=<key>&format=json&offset=&limit=`
  (documented in each resource's OpenAPI specification). Every registered resource says
  "Sourced Webservices/APIs: NA": the API serves the same uploaded table, not a live feed. AFIS
  uses it only to verify an imported file (`--datasets verify-api <id>`), with `DATA_GOV_IN_API_KEY`
  set on the backend. The documented sample key returns at most 10 records.
- **Licence:** Government Open Data License - India (https://www.data.gov.in/Godl). Attribution:
  "Source: Rajya Sabha answers data, Open Government Data (OGD) Platform India (data.gov.in)".
- **Not usable for:** station-level, daily or live decisions. These are national and zone totals.
- **Corrected configuration:** the former default `DATA_GOV_FREIGHT_RESOURCE`
  (`9ef84268-d588-465a-a308-a864a43d0070`) is "Current Daily Price of Various Commodities from
  Various Markets (Mandi)", not railway freight; the analytics dashboard also called
  `63b04cae-fc02-4dce-96d2-9d7d4a2b5ba4`, which has no specification on data.gov.in. Neither is
  used any more; the scheduled commodity-wise sync stays off until a verified resource is configured.

## 2. Open-Meteo

- **Forecast:** `https://api.open-meteo.com/v1/forecast` with `hourly=temperature_2m,precipitation,wind_speed_10m,wind_gusts_10m,weather_code`,
  `timeformat=unixtime`, `timezone=GMT`, `forecast_days=2`. AFIS uses the hour that contains the
  current time (hourly precipitation is the sum over the preceding hour, matching the mm/h risk
  thresholds), at the located OpenStreetMap station (else the hub's city point, and the result says which).
- **Historical:** `https://archive-api.open-meteo.com/v1/archive` with daily
  `precipitation_sum, temperature_2m_max, temperature_2m_min, wind_speed_10m_max, wind_gusts_10m_max, weather_code`,
  `timezone=Asia/Kolkata`; `GET /api/weather/history/:station?start=&end=` (at most 366 days,
  ending yesterday or earlier). ERA5 / ERA5-Land reanalysis (about 5 days behind; recent days from IFS).
- **Licence and limits:** CC BY 4.0, with a link to Open-Meteo wherever the data is shown. The free
  API is for **non-commercial use only**, under 10,000 calls a day, 5,000 an hour and 600 a minute.
  A commercial deployment needs a paid plan: set `OPEN_METEO_API_KEY` and AFIS uses the
  `customer-` hosts.
- **Caching and failures:** 15-minute cache (memory, then `weather_snapshots`, 7-day TTL). On a
  timeout, HTTP 429/5xx or a malformed response the latest snapshot is returned marked
  `stale: true`; with no snapshot the answer is `available: false` with null values and risk
  `UNKNOWN`. Weather risk is applied to routing only when every station on the corridor has fresh data.
- **Not:** observations, track condition, train running status or dispatch authority.

## 3. OpenStreetMap

- **Hub network:** `afis-ml/tools/osm_rail_network.py` → `afis-backend/data/network/osm-india-rail-network.json`
  (23 hub stations, 33 hub corridors). Used by the maps and the planning network.
- **National coverage (measured):** `afis-ml/tools/osm_rail_coverage.py` →
  `afis-backend/data/network/osm-india-coverage.json`. Extract of 25 Oct 2026: 9,529 open stations,
  133,826 km of mapped track (every parallel track counted, not route length), 585 connected
  components with 98.65% of the network in the largest. The AFIS planning network covers 23 of
  those stations (0.24%). Nothing from the national measurement is imported into AFIS.
- **Licence:** ODbL 1.0, "© OpenStreetMap contributors". Mapped infrastructure only, not a verified
  operational route.

## 4. IMD (api.imd.gov.in)

- 20 endpoints are documented under `https://api.imd.gov.in/api/v1/` (e.g. `current_wx`,
  `districtwarning`, `cityforecast`); the authentication scheme is not documented publicly.
- `GET /api/v1/current_wx?id=42182` without credentials answers **401 Unauthorized** (26 Oct 2026).
- **Needed:** a registered and verified account (government users with an official email domain)
  and IMD's instructions for authenticating requests. The adapter
  (`services/providers/imdProvider.ts`) makes no request until that exists.

## 5. FOIS / CRIS

- No public API. AFIS does not call or scrape the FOIS portal.
- **Needed:** written authorisation and a data-sharing agreement with CRIS / Railway Board;
  interface documentation (endpoints, authentication, response schemas, update frequency, error
  behaviour); test (sandbox) access and sample responses; agreed permissions for what AFIS may
  store and show.
- The adapter boundary (`services/providers/operationalFeed.ts`) defines the records AFIS needs
  (wagon positions, rake supply, loading status, restrictions). Only the disabled provider is used;
  the fixture provider exists for tests and marks every record as mock, unverified data.

## 6. Operating boundaries

1. No live FOIS / CRIS feed: wagon positions are operator-entered or imported, and labelled so.
2. Historical aggregates and weather never override operational records or approve anything.
3. Decision support only: human approval is required for every allocation and dispatch.
