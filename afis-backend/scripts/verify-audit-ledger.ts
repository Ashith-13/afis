/**
 * verify-audit-ledger.ts
 * AFIS Cryptographic Audit Ledger Verification CLI
 *
 * Verifies the integrity of all sealed AuditLog blocks, continuous hash linkage,
 * record counts, and Merkle root consistency.
 *
 * Usage:
 *   npm run verify:audit
 */

import mongoose from 'mongoose';
import env from '../src/config/env';
import { verifyAuditLedger } from '../src/services/auditLedgerService';

async function main() {
  console.log('===============================================================');
  console.log('AFIS CRYPTOGRAPHIC AUDIT LEDGER VERIFICATION');
  console.log('===============================================================');

  try {
    console.log(`\nConnecting to MongoDB at: ${env.MONGODB_URI.replace(/\/\/[^:]+:[^@]+@/, '//***:***@')}`);
    await mongoose.connect(env.MONGODB_URI);

    console.log('\nRunning cryptographic ledger audit...');
    const result = await verifyAuditLedger();

    console.log('\n---------------------------------------------------------------');
    console.log('VERIFICATION SUMMARY:');
    console.log('---------------------------------------------------------------');
    console.log(`  • Overall Status:           ${result.valid ? 'VALID (PASSED)' : 'TAMPER DETECTED (FAILED)'}`);
    console.log(`  • Total Sealed Blocks:      ${result.totalBlocks}`);
    console.log(`  • Total Verified Records:   ${result.totalVerifiedRecords}`);
    console.log(`  • Unsealed Records Pending: ${result.unsealedRecordsCount}`);
    console.log(`  • Latest Block Index:       #${result.lastVerifiedBlockIndex}`);
    console.log(`  • Latest Block Hash:        ${result.lastVerifiedBlockHash || 'N/A'}`);

    if (result.errors.length > 0) {
      console.log('\nTAMPER / INTEGRITY VIOLATIONS DETECTED:');
      for (const err of result.errors) {
        console.error(`  [!] ${err}`);
      }
      await mongoose.disconnect();
      process.exit(1);
    } else {
      console.log('\nAll sealed audit blocks and record Merkle roots verified successfully.');
      await mongoose.disconnect();
      process.exit(0);
    }
  } catch (err: any) {
    console.error('\nVerification failed with exception:', err);
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
    process.exit(1);
  }
}

if (require.main === module) {
  main();
}
