/**
 * audit-legacy-users-email.ts
 *
 * READ-ONLY audit tool for analyzing email verification status across user accounts.
 *
 * Mandatory Safeguards:
 * 1. STRICTLY READ-ONLY: Never updates, mutates, or deletes database records.
 * 2. PII MINIMIZATION: Never outputs passwords, phone numbers, contact names, or full cleartext emails.
 * 3. Categorizes accounts deterministically into:
 *    - Verified (isEmailVerified === true)
 *    - Unverified (isEmailVerified === false)
 *    - Legacy / Unverified Transition (isEmailVerified missing / undefined)
 */

import mongoose from 'mongoose';
import crypto from 'crypto';
import env from '../src/config/env';
import User from '../src/models/User';

function maskEmailHash(email: string): string {
  const hash = crypto.createHash('sha256').update(email.toLowerCase().trim()).digest('hex');
  return `sha256:${hash.slice(0, 12)}...`;
}

async function runAudit(): Promise<void> {
  console.log('===============================================================');
  console.log('       AFIS 2.0 — Email Verification Audit (Read-Only)         ');
  console.log('===============================================================');
  console.log(`Database: ${env.MONGODB_URI.replace(/\/\/[^:]+:[^@]+@/, '//***:***@')}`);
  console.log(`Timestamp: ${new Date().toISOString()}\n`);

  await mongoose.connect(env.MONGODB_URI, {
    readPreference: 'secondaryPreferred',
  });

  try {
    const totalUsers = await User.countDocuments();
    const verifiedUsers = await User.countDocuments({ isEmailVerified: true });
    const unverifiedUsers = await User.countDocuments({ isEmailVerified: false });
    const legacyUsers = await User.countDocuments({ isEmailVerified: { $exists: false } });

    console.log('--- Account Verification Breakdown ---');
    console.log(`Total User Documents:                    ${totalUsers}`);
    console.log(`Explicitly Verified (isEmailVerified: true):  ${verifiedUsers}`);
    console.log(`Explicitly Unverified (isEmailVerified: false): ${unverifiedUsers}`);
    console.log(`Legacy / Unmigrated (isEmailVerified missing):  ${legacyUsers}`);
    console.log('');

    // Breakdown of legacy users by role
    const legacyByRole = await User.aggregate([
      { $match: { isEmailVerified: { $exists: false } } },
      { $group: { _id: '$role', count: { $sum: 1 } } },
    ]);

    console.log('--- Legacy Accounts by Role ---');
    if (legacyByRole.length === 0) {
      console.log('  No legacy accounts found.');
    } else {
      for (const item of legacyByRole) {
        console.log(`  Role [${item._id || 'unknown'}]: ${item.count}`);
      }
    }
    console.log('');

    // Activity check on legacy accounts (last login within 30 days)
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const activeLegacyCount = await User.countDocuments({
      isEmailVerified: { $exists: false },
      lastLoginAt: { $gte: thirtyDaysAgo },
    });
    const dormantLegacyCount = await User.countDocuments({
      isEmailVerified: { $exists: false },
      $or: [{ lastLoginAt: { $lt: thirtyDaysAgo } }, { lastLoginAt: { $exists: false } }],
    });

    console.log('--- Legacy Accounts Activity Distribution ---');
    console.log(`  Active within last 30 days:            ${activeLegacyCount}`);
    console.log(`  Dormant / No Recorded Login:           ${dormantLegacyCount}`);
    console.log('');

    // Sample list of legacy account IDs with masked identifiers (no cleartext PII)
    const sampleLegacy = await User.find(
      { isEmailVerified: { $exists: false } },
      { _id: 1, email: 1, role: 1, createdAt: 1 }
    ).limit(10).lean();

    if (sampleLegacy.length > 0) {
      console.log('--- Sample Legacy Accounts (PII-Minimizing Identifiers) ---');
      for (const u of sampleLegacy) {
        console.log(
          `  ID: ${u._id} | Role: ${u.role} | Identifier: ${maskEmailHash(u.email || '')} | Created: ${u.createdAt ? new Date(u.createdAt).toISOString() : 'N/A'}`
        );
      }
      if (legacyUsers > 10) {
        console.log(`  ... and ${legacyUsers - 10} more legacy accounts.`);
      }
      console.log('');
    }

    console.log('===============================================================');
    console.log('Policy Status:');
    console.log(`  ENFORCE_LEGACY_EMAIL_VERIFICATION = ${env.ENFORCE_LEGACY_EMAIL_VERIFICATION}`);
    console.log(`  LEGACY_VERIFICATION_CUTOFF_DATE    = ${new Date(env.LEGACY_VERIFICATION_CUTOFF_TIMESTAMP).toISOString()}`);
    console.log('Audit completed successfully. Zero database writes performed.');
    console.log('===============================================================');
  } catch (err: any) {
    console.error('Audit failed with error:', err.message);
    process.exit(1);
  } finally {
    await mongoose.disconnect();
  }
}

if (require.main === module) {
  runAudit().catch(console.error);
}

export { runAudit };
