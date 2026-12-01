import mongoose from 'mongoose';
import User from '../src/models/User';
import FreightRequest from '../src/models/FreightRequest';
import { generateCustomerId, isValidCustomerId } from '../src/utils/customerId';
import logger from '../src/utils/logger';
import env from '../src/config/env';

export interface BackfillResult {
  dryRun: boolean;
  totalEligibleUsers: number;
  assignedUsers: number;
  updatedFreightRequests: number;
  assignments: Array<{
    userId: string;
    email: string;
    company?: string;
    customerId: string;
    linkedFreightRequests: number;
  }>;
}

/**
 * Idempotently and safely backfills stable AFIS Customer IDs for eligible accounts.
 * Also backfills historical freight requests to link them to the customer identifier.
 */
export async function backfillCustomerIds(options: { dryRun?: boolean } = {}): Promise<BackfillResult> {
  const dryRun = options.dryRun !== false; // Defaults to safe dry-run unless explicitly false

  const eligibleUsers = await User.find({
    role: 'industry',
    $or: [{ customerId: { $exists: false } }, { customerId: null }, { customerId: '' }],
  });

  const result: BackfillResult = {
    dryRun,
    totalEligibleUsers: eligibleUsers.length,
    assignedUsers: 0,
    updatedFreightRequests: 0,
    assignments: [],
  };

  logger.info(`[CUSTOMER-ID-BACKFILL] Found ${eligibleUsers.length} eligible industry users needing customerId (dryRun: ${dryRun})`);

  for (const user of eligibleUsers) {
    let customerId = generateCustomerId();

    // Verify uniqueness
    while (await User.findOne({ customerId })) {
      customerId = generateCustomerId();
    }

    const linkedCount = await FreightRequest.countDocuments({
      userId: user._id,
      $or: [{ customerId: { $exists: false } }, { customerId: null }, { customerId: '' }],
    });

    if (!dryRun) {
      const updateResult = await User.updateOne(
        {
          _id: user._id,
          $or: [{ customerId: { $exists: false } }, { customerId: null }, { customerId: '' }],
        },
        { $set: { customerId } }
      );

      if (updateResult.modifiedCount > 0) {
        result.assignedUsers++;
        const freightUpdateResult = await FreightRequest.updateMany(
          {
            userId: user._id,
            $or: [{ customerId: { $exists: false } }, { customerId: null }, { customerId: '' }],
          },
          { $set: { customerId } }
        );
        result.updatedFreightRequests += freightUpdateResult.modifiedCount || 0;
      }
    } else {
      result.assignedUsers++;
      result.updatedFreightRequests += linkedCount;
    }

    result.assignments.push({
      userId: user._id.toString(),
      email: user.email,
      company: user.company,
      customerId,
      linkedFreightRequests: linkedCount,
    });
  }

  logger.info(
    `[CUSTOMER-ID-BACKFILL] Complete (dryRun: ${dryRun}): ${result.assignedUsers} users processed, ${result.updatedFreightRequests} freight requests linked`
  );

  return result;
}

// CLI execution entry point
if (require.main === module) {
  const isExecute = process.argv.includes('--execute');
  const dryRun = !isExecute;

  (async () => {
    try {
      await mongoose.connect(env.MONGODB_URI);
      const res = await backfillCustomerIds({ dryRun });
      console.log(JSON.stringify(res, null, 2));
      await mongoose.disconnect();
      process.exit(0);
    } catch (err) {
      console.error('Backfill script failed:', err);
      process.exit(1);
    }
  })();
}
