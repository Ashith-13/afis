/**
 * Local single-node MongoDB replica set for development and browser tests.
 *
 * Transactions require a replica set, so a plain mongod is not enough. This
 * keeps data on disk between runs (default: <repo>/.local-data/mongo) and never
 * touches Atlas or any shared database.
 *
 *   node scripts/local-mongo.js            # port 27018, replica set rs0
 *   LOCAL_MONGO_PORT=27019 node scripts/local-mongo.js
 *   LOCAL_MONGO_EPHEMERAL=1 ...            # temporary data dir, deleted on stop (tests)
 *
 * When started with an IPC channel (child_process.fork), it reports
 * { ready, uri } to the parent and stops cleanly on the 'stop' message, so
 * mongod is never left orphaned on Windows.
 */
const path = require('path');
const fs = require('fs');
const { MongoMemoryReplSet } = require('mongodb-memory-server');

const port = Number(process.env.LOCAL_MONGO_PORT || 27018);
const ephemeral = process.env.LOCAL_MONGO_EPHEMERAL === '1';
const dbPath = ephemeral
  ? undefined
  : process.env.LOCAL_MONGO_DBPATH || path.resolve(__dirname, '..', '..', '.local-data', 'mongo');

async function main() {
  if (dbPath) fs.mkdirSync(dbPath, { recursive: true });
  const replSet = await MongoMemoryReplSet.create({
    // Same version the test suite pins in package.json, so one binary serves both.
    binary: { version: process.env.MONGOMS_VERSION || '8.2.2' },
    replSet: { name: 'rs0', count: 1, storageEngine: 'wiredTiger' },
    instanceOpts: [{ port, ip: '127.0.0.1', ...(dbPath ? { dbPath } : {}) }],
  });
  const uri = `mongodb://127.0.0.1:${port}/?replicaSet=rs0`;
  console.log(`Local MongoDB replica set ready: ${uri}`);
  console.log(`Data directory: ${dbPath || '(temporary)'}`);

  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    await replSet.stop({ doCleanup: ephemeral, force: ephemeral });
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  if (process.send) {
    process.on('message', (msg) => { if (msg === 'stop') stop(); });
    process.on('disconnect', stop);
    process.send({ ready: true, uri });
  }
}

main().catch((err) => {
  console.error('Failed to start local MongoDB:', err);
  if (process.send) process.send({ ready: false, error: String(err?.message || err) });
  process.exit(1);
});
