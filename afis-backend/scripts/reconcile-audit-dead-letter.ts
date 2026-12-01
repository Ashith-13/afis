/**
 * reconcile-audit-dead-letter.ts
 *
 * Operational utility for reconciling dead-letter audit entries from local disk
 * back into the primary MongoDB AuditLog collection.
 */

import fs from 'fs';
import path from 'path';
import readline from 'readline';
import mongoose from 'mongoose';
import env from '../src/config/env';
import AuditLog from '../src/models/AuditLog';

const DEAD_LETTER_PATH = path.resolve(__dirname, '../logs/audit-dead-letter.jsonl');

async function reconcile(): Promise<void> {
  console.log('Starting AuditLog dead-letter reconciliation...');
  if (!fs.existsSync(DEAD_LETTER_PATH)) {
    console.log(`No dead-letter file found at ${DEAD_LETTER_PATH}. Nothing to reconcile.`);
    return;
  }

  await mongoose.connect(env.MONGODB_URI);

  const fileStream = fs.createReadStream(DEAD_LETTER_PATH, { encoding: 'utf8' });
  const rl = readline.createInterface({ input: fileStream, crlfDelay: Infinity });

  const validEntries: any[] = [];
  let lineCount = 0;
  let errorCount = 0;

  for await (const line of rl) {
    if (!line.trim()) continue;
    lineCount++;
    try {
      const parsed = JSON.parse(line);
      // Remove temporary dead-letter metadata before inserting to AuditLog
      delete parsed.error;
      validEntries.push(parsed);
    } catch (err: any) {
      errorCount++;
      console.error(`Line ${lineCount}: Failed to parse JSON - ${err.message}`);
    }
  }

  console.log(`Read ${lineCount} total lines (${validEntries.length} valid, ${errorCount} malformed).`);

  if (validEntries.length > 0) {
    try {
      const result = await AuditLog.insertMany(validEntries, { ordered: false });
      console.log(`Successfully reconciled ${result.length} audit entries into MongoDB.`);

      // Rename reconciled file with timestamp
      const archivePath = `${DEAD_LETTER_PATH}.processed.${Date.now()}`;
      fs.renameSync(DEAD_LETTER_PATH, archivePath);
      console.log(`Archived dead-letter file to: ${archivePath}`);
    } catch (insertErr: any) {
      console.error('Failed to insert audit entries into MongoDB:', insertErr.message);
    }
  }

  await mongoose.disconnect();
  console.log('Reconciliation complete.');
}

if (require.main === module) {
  reconcile().catch(console.error);
}

export { reconcile };
