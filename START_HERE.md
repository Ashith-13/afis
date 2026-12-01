# Run AFIS on this computer

Local development and demo use only. Nothing here connects to production, Atlas, FOIS/CRIS or any
shared service.

1. Install **Node.js LTS** (https://nodejs.org) and **Python 3.10 or newer** (https://www.python.org,
   tick "Add python.exe to PATH"). Tested with Node.js 24.21.0 and Python 3.14.8 on Windows 10.
2. Double-click **`start-afis.cmd`** (or run `powershell -ExecutionPolicy Bypass -File .\start-afis.ps1`).
3. When the browser opens http://localhost:8080, choose Industry User or Railway Operator and sign
   in with a demo account. The accounts are listed in `afis-backend/src/utils/seedData.ts` (around
   lines 381-383), and the first run prints them in its window.

The first run takes a while and needs internet access. It:
- installs the Node packages (`npm ci`) and the Python packages (`afis-ml/requirements-lock.txt`);
- downloads MongoDB 8.2.2 (about 600 MB);
- creates a new local database `afis_local` with demo data;
- loads the OpenStreetMap railway network snapshot that ships in this folder.

Later runs only start the services. Each service runs in its own window (MongoDB :27018, API :5001,
ML service :8000, UI :8080); close those windows to stop AFIS. Use `-MongoPort`, `-ApiPort`,
`-MlPort` and `-UiPort` if those ports are already taken.

**Maps.** Every map in both portals is a real geographic map:
- The station positions and railway track come from `afis-backend/data/network/osm-india-rail-network.json`, which ships in this folder. They work without any API key.
- The background map tiles come from OpenStreetMap (`tile.openstreetmap.org`) and need an internet connection. Without one, the stations and track are still drawn on a blank background.

Not included, for security: the `.env` files with live credentials, the local database, logs, and
the dependency folders (they are recreated). The demo database is new on every computer, so its
records differ from the original machine's.

Full guide, tests and the optional OpenStreetMap re-extraction: [docs/SETUP_WINDOWS.md](docs/SETUP_WINDOWS.md).
