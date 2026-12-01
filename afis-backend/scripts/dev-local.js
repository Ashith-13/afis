/**
 * Runs the backend against the LOCAL stack only.
 *
 * The backend's .env is never read: dotenv.config() is replaced with a no-op
 * before the app loads, so Atlas URIs, cloud credentials and third-party API
 * keys in .env cannot be used. Only the safe local values below are applied;
 * everything else falls back to the defaults in src/config/env.ts.
 *
 *   node scripts/dev-local.js                     # this backend
 *   node scripts/dev-local.js <path-to-backend>   # e.g. a checkpoint copy
 *   node scripts/dev-local.js --seed              # seed demo data, then exit
 *   node scripts/dev-local.js --migrate           # run idempotent migrations, then exit
 *   node scripts/dev-local.js --ingest-network    # load stations + rail edges from hubs.json, then exit
 *   node scripts/dev-local.js --ingest-network --network-file data/network/osm-india-rail-network.json
 *                                                 # load an OpenStreetMap snapshot (afis-ml/tools/osm_rail_network.py)
 *   node scripts/dev-local.js --datasets status|import|publish|verify-api|rollback ...
 *                                                 # dataset registry (scripts/datasets-cli.ts), then exit
 *
 * Isolated browser-test stack (see afis-frontend/playwright.e2e.config.ts):
 *   LOCAL_DB_NAME=afis_e2e LOCAL_BACKEND_PORT=5002 LOCAL_FRONTEND_URL=http://localhost:8081
 * The database name must start with "afis_" and is always on the local replica set.
 *
 * Screenshot comparison stack: set ENABLE_SCHEDULED_JOBS=false so the alert checks and
 * weather polling do not keep changing the data that the baselines were captured from.
 */
const path = require('path');

const allArgs = process.argv.slice(2);
// Everything after --datasets belongs to the dataset command (e.g. "import all").
const datasetsAt = allArgs.indexOf('--datasets');
const datasetArgs = datasetsAt >= 0 ? allArgs.slice(datasetsAt + 1) : null;
const args = datasetsAt >= 0 ? allArgs.slice(0, datasetsAt) : allArgs;
const seedOnly = args.includes('--seed');
const migrateOnly = args.includes('--migrate');
const ingestOnly = args.includes('--ingest-network');
const fileArg = args.indexOf('--network-file');
const networkFile = fileArg >= 0 ? path.resolve(args[fileArg + 1] || '') : null;
if (fileArg >= 0 && !args[fileArg + 1]) {
  console.error('--network-file needs a path to a snapshot JSON file.');
  process.exit(1);
}
const backendDir = path.resolve(args.find((a, i) => !a.startsWith('--') && i !== fileArg + 1) || path.resolve(__dirname, '..'));

const dotenv = require(require.resolve('dotenv', { paths: [backendDir] }));
dotenv.config = () => ({ parsed: {} });

const localPort = process.env.LOCAL_MONGO_PORT || '27018';
const dbName = process.env.LOCAL_DB_NAME || 'afis_local';
if (!/^afis_[a-z0-9_]+$/.test(dbName)) {
  console.error(`LOCAL_DB_NAME must look like afis_<name>; got "${dbName}".`);
  process.exit(1);
}
Object.assign(process.env, {
  NODE_ENV: 'development',
  PORT: process.env.LOCAL_BACKEND_PORT || '5001',
  // Email verification links point at this API.
  APP_BASE_URL: `http://localhost:${process.env.LOCAL_BACKEND_PORT || '5001'}`,
  MONGODB_URI: `mongodb://127.0.0.1:${localPort}/${dbName}?replicaSet=rs0`,
  JWT_SECRET: 'local-dev-only-jwt-secret-not-for-production-use',
  JWT_REFRESH_SECRET: 'local-dev-only-refresh-secret-not-for-production-use',
  JWT_EXPIRES_IN: '15m',
  JWT_REFRESH_EXPIRES_IN: '7d',
  FRONTEND_URL: process.env.LOCAL_FRONTEND_URL || 'http://localhost:8080',
  EMAIL_MODE: 'stub',
  ENABLE_WEBSOCKET: 'true',
  ENABLE_AUDIT_LOG: 'true',
  // Generous limit so automated browser runs are not throttled locally.
  RATE_LIMIT_MAX_REQUESTS: '5000',
});

process.chdir(backendDir);
require('ts-node').register({
  transpileOnly: true,
  project: path.join(backendDir, 'tsconfig.json'),
});

if (seedOnly) {
  require(path.join(backendDir, 'src', 'utils', 'seedData.ts'));
} else if (ingestOnly) {
  const mongoose = require(require.resolve('mongoose', { paths: [backendDir] }));
  const { ingestNetworkTopology, ingestOsmSnapshot } = require(path.join(backendDir, 'scripts', 'ingest-network.ts'));
  console.log(`Ingesting into ${dbName} from ${networkFile || 'hubs.json'}`);
  mongoose
    .connect(process.env.MONGODB_URI)
    .then(() => (networkFile ? ingestOsmSnapshot(networkFile) : ingestNetworkTopology()))
    .then((r) => {
      console.log(`Network ingested: ${JSON.stringify(r)}`);
      return mongoose.disconnect();
    })
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('Network ingestion failed:', err);
      process.exit(1);
    });
} else if (datasetArgs) {
  const mongoose = require(require.resolve('mongoose', { paths: [backendDir] }));
  const { runDatasetsCli } = require(path.join(backendDir, 'scripts', 'datasets-cli.ts'));
  console.log(`Datasets in ${dbName}`);
  mongoose
    .connect(process.env.MONGODB_URI)
    .then(() => runDatasetsCli(datasetArgs))
    .then(async (code) => {
      await mongoose.disconnect();
      process.exit(code);
    })
    .catch(async (err) => {
      console.error('Dataset command failed:', err);
      await mongoose.disconnect().catch(() => {});
      process.exit(1);
    });
} else if (migrateOnly) {
  const mongoose = require(require.resolve('mongoose', { paths: [backendDir] }));
  const { runMigrations } = require(path.join(backendDir, 'src', 'migrations', 'migrate.ts'));
  mongoose
    .connect(process.env.MONGODB_URI)
    .then(() => runMigrations())
    .then((results) => {
      console.log(`Migrations complete across ${results.length} collections.`);
      return mongoose.disconnect();
    })
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('Migration failed:', err);
      process.exit(1);
    });
} else {
  require(path.join(backendDir, 'src', 'app.ts'));
}
