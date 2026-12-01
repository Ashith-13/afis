/**
 * Backend for browser end-to-end tests, on its own database.
 *
 * Browser tests create bookings, companies and payments. They must never share a
 * database with the screenshot comparison (afis_local), so this script:
 *   1. drops and re-seeds the afis_e2e database on the local replica set,
 *   2. loads stations and rail edges from hubs.json (network ingestion),
 *   3. runs the idempotent migrations (company records for the seeded users),
 *   4. imports the historical datasets in data/ and publishes those that pass validation,
 *   5. starts the API on port 5002 with the dev mail catcher enabled.
 *
 * Requires the local replica set (node scripts/local-mongo.js). Started by
 * afis-frontend/playwright.e2e.config.ts; never point it at a shared database.
 */
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const backendDir = path.resolve(__dirname, '..');
const DB_NAME = 'afis_e2e';
const env = {
  ...process.env,
  LOCAL_DB_NAME: DB_NAME,
  LOCAL_BACKEND_PORT: process.env.E2E_BACKEND_PORT || '5002',
  LOCAL_FRONTEND_URL: process.env.E2E_FRONTEND_URL || 'http://localhost:8081',
  ENABLE_DEV_OUTBOX: 'true',
};
const devLocal = path.join(__dirname, 'dev-local.js');

async function resetDatabase() {
  const mongoose = require(require.resolve('mongoose', { paths: [backendDir] }));
  const port = process.env.LOCAL_MONGO_PORT || '27018';
  const conn = await mongoose.createConnection(`mongodb://127.0.0.1:${port}/${DB_NAME}?replicaSet=rs0`).asPromise();
  if (conn.db.databaseName !== DB_NAME) throw new Error(`Refusing to drop ${conn.db.databaseName}`);
  await conn.dropDatabase();
  await conn.close();
}

function step(...args) {
  const r = spawnSync(process.execPath, [devLocal, ...args], { env, stdio: 'inherit' });
  if (r.status !== 0) {
    console.error(`e2e backend: "${args.join(' ')}" failed`);
    process.exit(r.status || 1);
  }
}

resetDatabase()
  .then(() => {
    step('--seed');
    step('--ingest-network');
    step('--migrate');
    step('--datasets', 'import', 'all');
    step('--datasets', 'publish', 'all');
    const server = spawn(process.execPath, [devLocal], { env, stdio: 'inherit' });
    const stop = () => server.kill();
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    server.on('exit', (code) => process.exit(code || 0));
  })
  .catch((err) => {
    console.error('e2e backend: could not reset the e2e database:', err.message);
    process.exit(1);
  });
