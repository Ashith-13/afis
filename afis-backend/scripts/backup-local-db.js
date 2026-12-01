/**
 * Read-only backup of one local AFIS database (local replica set only) to Extended JSON files.
 *
 *   node scripts/backup-local-db.js <dbName> <outDir>
 *   node scripts/backup-local-db.js <dbName> --clone <targetDb>   # copy into a NEW empty database
 *
 * Every collection is written as <collection>.ejson (one canonical EJSON document per line) with
 * its index definitions and a manifest of document counts, so the backup can be verified and
 * restored with mongoimport or the restore helper. The source database is never written to.
 * --clone refuses to write into a database that already has collections.
 */
const fs = require('fs');
const path = require('path');
const { MongoClient } = require('mongodb');
const { EJSON } = require('bson');

const NAME = /^afis_[a-z0-9_]+$/;

async function main() {
  const [dbName, ...rest] = process.argv.slice(2);
  if (!dbName || !NAME.test(dbName)) throw new Error('First argument must be a local AFIS database name (afis_<name>).');
  const cloneIdx = rest.indexOf('--clone');
  const target = cloneIdx >= 0 ? rest[cloneIdx + 1] : null;
  const outDir = cloneIdx >= 0 ? null : rest[0];
  if (cloneIdx >= 0 && (!target || !NAME.test(target) || target === dbName)) throw new Error('--clone needs a different target name (afis_<name>).');
  if (cloneIdx < 0 && !outDir) throw new Error('Give an output directory or --clone <targetDb>.');

  const client = await MongoClient.connect(`mongodb://127.0.0.1:${process.env.LOCAL_MONGO_PORT || '27018'}/?directConnection=true`);
  try {
    const db = client.db(dbName);
    const collections = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name).filter((n) => !n.startsWith('system.')).sort();
    const manifest = { database: dbName, startedAt: new Date().toISOString(), collections: {} };

    if (target) {
      const tdb = client.db(target);
      const existing = await tdb.listCollections({}, { nameOnly: true }).toArray();
      if (existing.length) throw new Error(`Target database ${target} already has ${existing.length} collection(s); refusing to overwrite.`);
      for (const name of collections) {
        const docs = await db.collection(name).find().toArray();
        if (docs.length) await tdb.collection(name).insertMany(docs, { ordered: true });
        else await tdb.createCollection(name);
        const indexes = (await db.collection(name).indexes()).filter((i) => i.name !== '_id_');
        for (const { key, v, ns, ...options } of indexes) await tdb.collection(name).createIndex(key, options);
        const copied = await tdb.collection(name).countDocuments();
        if (copied !== docs.length) throw new Error(`${name}: copied ${copied} of ${docs.length}`);
        manifest.collections[name] = { documents: docs.length, indexes: indexes.length };
      }
      manifest.clonedTo = target;
    } else {
      fs.mkdirSync(outDir, { recursive: true });
      for (const name of collections) {
        const file = path.join(outDir, `${name}.ejson`);
        const out = fs.createWriteStream(file);
        let n = 0;
        for await (const doc of db.collection(name).find()) {
          out.write(`${EJSON.stringify(doc, { relaxed: false })}\n`);
          n++;
        }
        await new Promise((r) => out.end(r));
        const indexes = await db.collection(name).indexes();
        fs.writeFileSync(path.join(outDir, `${name}.indexes.json`), JSON.stringify(indexes, null, 2));
        const live = await db.collection(name).countDocuments();
        if (live !== n) throw new Error(`${name}: wrote ${n} but the collection now has ${live}`);
        manifest.collections[name] = { documents: n, indexes: indexes.length, file: path.basename(file) };
      }
    }
    manifest.finishedAt = new Date().toISOString();
    if (outDir) fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
    console.log(JSON.stringify(manifest, null, 2));
  } finally {
    await client.close();
  }
}

main().catch((e) => { console.error(e.message || e); process.exit(1); });
