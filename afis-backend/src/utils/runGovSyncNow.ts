/**
 * runGovSyncNow.ts
 * Runs the data.gov.in freight sync ONE TIME, immediately, regardless of
 * whether the cron job in jobs/govDataSync.ts is wired into app.ts or not.
 *
 * Use this to actually SEE whether real government data flows end-to-end
 * (fetch -> parse -> store in MongoDB) right now, instead of waiting for
 * a daily 2 AM cron trigger.
 *
 * Run with:  npx ts-node src/utils/runGovSyncNow.ts
 */
import env from '../config/env';
import mongoose from 'mongoose';
import { runGovDataSync } from '../jobs/govDataSync';
import Analytics from '../models/Analytics';
import logger from './logger';

async function main() {
  const uri = env.MONGODB_URI;
  // Never print credentials embedded in the connection string.
  console.log(`\nConnecting to MongoDB: ${uri.replace(/\/\/[^@/]*@/, '//<credentials>@')}`);
  await mongoose.connect(uri);
  console.log('Connected.\n');

  const before = await Analytics.countDocuments({ source: 'data.gov.in' });
  console.log(`Analytics docs with source="data.gov.in" BEFORE sync: ${before}\n`);

  console.log('Running runGovDataSync() now — watch for [info]/[warn]/[error] lines below.\n');
  await runGovDataSync();

  const after = await Analytics.countDocuments({ source: 'data.gov.in' });
  console.log(`\nAnalytics docs with source="data.gov.in" AFTER sync: ${after}`);

  if (after > before) {
    console.log(`\n✅ SUCCESS — ${after - before} new real government-sourced records were written to MongoDB.`);
    const sample = await Analytics.findOne({ source: 'data.gov.in' }).sort({ createdAt: -1 }).lean();
    console.log('\nSample stored record:');
    console.log(JSON.stringify(sample, null, 2));
  } else if (after === before && after > 0) {
    console.log(`\n⚠️  No NEW records this run (all ${after} already existed as duplicates). That's expected on a 2nd run.`);
  } else {
    console.log(`\n❌ Still 0 records after sync. Scroll up and read the [warn]/[error] log lines above —`);
    console.log(`   they now tell you exactly which step failed (missing key, 0 raw records from the API,`);
    console.log(`   or every raw record got rejected by the station/commodity matching logic).`);
  }

  await mongoose.disconnect();
  process.exit(0);
}

main().catch((err) => {
  console.error('Script crashed:', err);
  process.exit(1);
});