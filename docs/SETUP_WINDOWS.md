# AFIS on a new Windows computer

Local development and testing only. Nothing here connects to Atlas, production, FOIS/CRIS or any
shared service, and no step needs `afis-backend/.env` (the local launcher disables it and sets
local-only values). Never copy a production `.env` onto a development machine.

Commands are for **Windows PowerShell**, run from the repository root (`C:\...\afis`) unless a
step says otherwise. Each service runs in its own PowerShell window and keeps running.

## 0. Quick start

`start-afis.cmd` (or `powershell -ExecutionPolicy Bypass -File .\start-afis.ps1`) does sections 2 to 4 in one go:
- installs the missing dependencies;
- starts MongoDB, the ML service, the API and the UI, each in its own window;
- opens http://localhost:8080.

The first time it runs in a folder without a local database (`.local-data\mongo` absent), it also does the following in the new `afis_local`:
- creates the demo data (`--seed`, `--migrate`);
- loads the OpenStreetMap network snapshot (`-NoRailNetwork` skips this);
- imports the historical datasets in `data/` and publishes those that pass validation (section 7).

It never seeds, migrates or changes a database that already exists. It stops without changing anything if another MongoDB already uses the port while this folder's database is still new. Other parameters: `-MongoPort`, `-ApiPort`, `-MlPort`, `-UiPort`, `-ScheduledJobs` (alert and weather jobs, off by default) and `-NoBrowser`.

The sections below are the same steps done by hand.

## 1. Install

| Tool | Tested version | Notes |
|---|---|---|
| Node.js (LTS) + npm | 24.21.0 / 11.19.0 | includes `npx` |
| Python | 3.14.8 | from python.org; tick "Add python.exe to PATH" or use the `py` launcher |
| Git | any recent | |

Disk: about 6 GB free (OpenStreetMap extract 1.7 GB, MongoDB binary about 600 MB downloaded on
first start, `node_modules`, Playwright browser).

## 2. Dependencies

```powershell
cd afis-backend;  npm ci;  cd ..
cd afis-frontend; npm ci; npx playwright install chromium; cd ..
cd afis-ml
py -3.14 -m venv .venv-win
.\.venv-win\Scripts\python.exe -m pip install -r requirements-lock.txt   # tested versions; requirements.txt has the ranges
# Only for extracting the railway network from OpenStreetMap (section 5):
.\.venv-win\Scripts\python.exe -m pip install -r requirements-network.txt
cd ..
```

`requirements-network.txt` pins `osmium==4.3.2` (pyosmium, prebuilt wheels for Windows). The ML
service itself does not need it.

## 3. Database (local MongoDB replica set)

Window 1, leave it running:

```powershell
node afis-backend/scripts/local-mongo.js
```

Port 27018, replica set `rs0`, data kept in `.local-data\mongo` (git-ignored). The first start
downloads the MongoDB 8.2.2 binary.

Databases used on this replica set:

| Database | Used by | Notes |
|---|---|---|
| `afis_local` | the app on :5001/:8080 and the screenshot comparison | baselines were captured from it; leave its data as it is |
| `afis_network_dev` | network-aware allocation on :5021 | a copy of `afis_local` plus the OpenStreetMap network (section 5) |
| `afis_e2e` | browser workflow tests | **dropped and re-seeded on every e2e run** |

On a **new, empty** machine only, create the demo data once (window 2):

```powershell
node afis-backend/scripts/dev-local.js --seed
node afis-backend/scripts/dev-local.js --migrate
```

`--seed` **deletes** users, bookings, wagons, alerts, demand and rakes in the target database
before inserting demo records. Never run it on a database whose data you want to keep. Sign in with
the demo accounts listed in `afis-backend/src/utils/seedData.ts` (around lines 381-383; `--seed`
also prints them).

Before any change to an existing database, back it up (read-only export, verified counts):

```powershell
node afis-backend/scripts/backup-local-db.js afis_local C:\afis_backups\afis_local_<date>
```

The backup contains password hashes and refresh tokens: keep it private.

## 4. Start AFIS

Window 2: API on :5001 (`afis_local`). `ENABLE_SCHEDULED_JOBS=false` keeps the alert and weather
jobs from changing the data the screenshot baselines were taken from.

```powershell
$env:ENABLE_SCHEDULED_JOBS = 'false'; node afis-backend/scripts/dev-local.js
```

Window 3: ML service on :8000 (OR-Tools allocation, forecasts).

```powershell
cd afis-ml; .\.venv-win\Scripts\python.exe -m uvicorn main:app --port 8000
```

Window 4: UI on :8080, then open http://localhost:8080.

```powershell
cd afis-frontend; npm run dev
```

`afis_local` has no rail network loaded. Planning and the request analysis then use the hubs.json
corridors (and say so), and the network-wide OR-Tools run reports `NO_NETWORK`. To allocate on
the mapped network, use `afis_network_dev` (section 5).

## 5. Railway network from OpenStreetMap (optional)

1. Download the India extract (`india-latest.osm.pbf`, about 1.7 GB) from Geofabrik:
   https://download.geofabrik.de/asia/india.html, and keep it **outside** the repository, e.g.
   `C:\data\osm\india-latest.osm.pbf`. OpenStreetMap data is © OpenStreetMap contributors, ODbL 1.0.
2. Extract the hub-to-hub network (about 2 minutes). The path comes from `--pbf` or the
   `AFIS_OSM_PBF` environment variable:

   ```powershell
   cd afis-ml
   $env:AFIS_OSM_PBF = 'C:\data\osm\india-latest.osm.pbf'
   .\.venv-win\Scripts\python.exe tools\osm_rail_network.py
   cd ..
   ```

   It writes `afis-backend/data/network/osm-india-rail-network.json` (`--out` to change). The log
   ends with corridor count, unreachable corridors, hubs mapped and corridors flagged (more than 15%
   from hubs.json). Check them before loading.
3. Create the network database once, as a copy of `afis_local` (refuses a non-empty target):

   ```powershell
   node afis-backend/scripts/backup-local-db.js afis_local --clone afis_network_dev
   ```

4. Load the snapshot into it (idempotent upsert; an invalid file is rejected as a whole and nothing
   is written):

   ```powershell
   $env:LOCAL_DB_NAME = 'afis_network_dev'; node afis-backend/scripts/dev-local.js --ingest-network --network-file afis-backend/data/network/osm-india-rail-network.json
   ```

5. Run an API on it (port 5021) and a second UI for it (port 8083; the API only accepts browser
   calls from the UI origin it is given):

   ```powershell
   $env:LOCAL_DB_NAME = 'afis_network_dev'; $env:LOCAL_BACKEND_PORT = '5021'; $env:LOCAL_FRONTEND_URL = 'http://localhost:8083'; $env:ENABLE_SCHEDULED_JOBS = 'false'; node afis-backend/scripts/dev-local.js
   ```

   ```powershell
   cd afis-frontend; $env:VITE_API_URL = 'http://localhost:5021/api'; npx vite --port 8083
   ```

What the loaded network is, and is not: mapped railway infrastructure from OpenStreetMap
(broad-gauge or untagged-gauge `railway=rail`, data date from the extract). It is **not** a verified
operational route: line capacity, possessions, train paths and permissions are not represented, and
no wagon position comes from it. Every edge is stored with `operationalRouteVerified: false`.

## 6. Geographic maps (tiles and data sources)

Every map in both portals uses one Leaflet foundation (`afis-frontend/src/components/map`), loaded lazily on the pages that show a map. It needs no API key.

Map data comes from the backend:
- `GET /api/geo/stations`, `/api/geo/track?bbox=&zoom=` and `/api/geo/path`: any signed-in user. The track is filtered to the viewport and simplified for the zoom.
- `GET /api/geo/activity/operations`: operators only.
- `GET /api/geo/activity/mine`: industry users, their own company's bookings only.

| Layer | Source | Notes |
|---|---|---|
| Basemap | OpenStreetMap standard tiles, `https://tile.openstreetmap.org/{z}/{x}/{y}.png`; shown dark by a client-side filter | Interactive viewing only, attribution always visible, valid Referer (OSMF tile usage policy). Set `VITE_MAP_TILE_URL` and `VITE_MAP_TILE_ATTRIBUTION` for a self-hosted or contracted tile server in production |
| Railway track | AFIS's own OpenStreetMap extract: the stored rail edges, else `afis-backend/data/network/osm-india-rail-network.json` | Mapped infrastructure only, not route permission |
| Station positions | Located OpenStreetMap stations: this database's records, else the same snapshot | A hub without a located station is listed as unmapped; the city point in `hubs.json` is never used |
| OpenRailwayMap overlay | `https://tiles.openrailwaymap.org/standard/{z}/{x}/{y}.png` | **Off.** Its terms allow non-public applications only for development with few requests; enable with `VITE_ENABLE_OPENRAILWAYMAP=true` only in development |

`VITE_MAP_TILES=off` starts the map without a basemap; the browser workflow config sets it so automated runs never fetch OSM tiles. The backend snapshot path can be changed with `NETWORK_SNAPSHOT_FILE`. Never prefetch or bulk-download tiles.

## 7. Historical datasets and external data sources

Sources, licences and limits: [DATA_SOURCES.md](DATA_SOURCES.md). The audit and each dataset's
findings: [DATASET_INTEGRATION.md](DATASET_INTEGRATION.md).

The downloaded data.gov.in files live in `data/`. Commands (`LOCAL_DB_NAME` selects the database,
default `afis_local`; only the three dataset collections are written):

```powershell
node afis-backend/scripts/dev-local.js --datasets status            # registry, files, validation, cross-checks
node afis-backend/scripts/dev-local.js --datasets import            # validate and stage every file present
node afis-backend/scripts/dev-local.js --datasets publish all       # publish staged datasets that passed validation
node afis-backend/scripts/dev-local.js --datasets publish rs262-q784-average-train-speed --reviewed
```

- Re-importing is safe: rows are keyed by dataset and period, unchanged rows stay as they are, a
  changed value goes back to staging and must be published again.
- A file that fails validation (HTML page, header only, wrong columns, unknown zone, …) stages
  nothing and leaves earlier rows in place.
- Verify an imported file against data.gov.in's API (needs your key in the shell, never in a file
  the frontend can read): `$env:DATA_GOV_IN_API_KEY = '<key>'; node afis-backend/scripts/dev-local.js --datasets verify-api rs270-q3332-national-freight-loading`
- **Rollback** (removes that dataset's rows from `historical_freight_stats` only):
  `node afis-backend/scripts/dev-local.js --datasets rollback <dataset id> --confirm`.
  To remove the feature's data entirely, roll back each dataset; the collections
  `dataset_registry`, `dataset_import_runs` and `historical_freight_stats` are used by nothing else.
- Missing files: save "Month-wise and Zone-wise Freight Revenue Generated from March 2020 to
  January 2021" as `data/RS_Session_253_AU1417_revenue.csv`, then import. The NTKM commodity-wise
  table needs a parser after its layout is reviewed.

National railway coverage of an OpenStreetMap extract (about 2 minutes; writes
`afis-backend/data/network/osm-india-coverage.json`, imports nothing):

```powershell
cd afis-ml; .\.venv-win\Scripts\python.exe -m tools.osm_rail_coverage --pbf C:\data\osm\india-latest.osm.pbf; cd ..
```

Backend settings (all optional, backend only): `DATA_GOV_IN_API_KEY` (API verification),
`DATA_GOV_FREIGHT_RESOURCE` (leave empty unless you have a verified commodity-wise monthly freight
resource), `OPEN_METEO_API_KEY` (commercial plan), `DATASETS_DIR`, `NETWORK_COVERAGE_FILE`.

## 8. Tests

| Suite | Command | Notes |
|---|---|---|
| Backend (Jest) | `cd afis-backend; npx jest` | in-memory MongoDB; about 8 minutes; the real-Redis suite is skipped unless Redis runs |
| Backend types | `cd afis-backend; npx tsc --noEmit -p .` | |
| Frontend (Vitest) | `cd afis-frontend; npx vitest run` | |
| Frontend types | `cd afis-frontend; npx tsc --noEmit -p tsconfig.app.json` | legacy files under `src/config`, `src/models`, `src/utils` and `src/hooks/useWebSocket.ts` have known type errors |
| ML (pytest) | `cd afis-ml; .\.venv-win\Scripts\python.exe -m pytest -q` | the OSM extractor test is skipped if `osmium` is not installed |
| Browser workflows | `cd afis-frontend; $env:E2E_API_PORT='5012'; $env:E2E_UI_PORT='8082'; npx playwright test -c playwright.e2e.config.ts` | needs the replica set; drops and re-seeds `afis_e2e` |
| Screenshots | `cd afis-frontend; npx playwright test -c playwright.win32.config.ts` | needs :5001, :8080 and :8000 running on `afis_local` |

To compare screens before deciding on a baseline change, capture to a separate folder (never the
baselines) and compare region by region:

```powershell
cd afis-frontend; $env:CAPTURE_DIR = 'C:\afis_captures\run1'; npx playwright test -c playwright.capture.config.ts --update-snapshots
```

Some dashboard figures count bookings in the last 30 days of real time, so a screenshot can drift
as the date moves even when nothing in the code or the data changed.

The baselines in `tests/visual-baseline-win32` were captured from the original development
machine's `afis_local`. `--seed` creates random demo records with dates relative to the day it
runs, so on another computer the screenshot suite reports differences that come from the data, not
the code. There, capture to a separate folder as above and review the result before deciding on
any baseline.
