/**
 * Idempotent database migration script for AFIS.
 * Creates all collections and synchronizes schema indexes across MongoDB.
 *
 * Safe to run multiple times without data loss, errors, or duplicate indexes.
 *
 * Usage:
 *   npm run migrate
 */

import mongoose from 'mongoose';
import env from '../config/env';
import logger from '../utils/logger';
import { generateBookingRef } from '../utils/bookingRef';

// Import all models to register schemas and indexes
import User from '../models/User';
import RefreshToken from '../models/RefreshToken';
import Station from '../models/Station';
import RailEdge from '../models/RailEdge';
import Wagon from '../models/Wagon';
import Rake from '../models/Rake';
import Route from '../models/Route';
import FreightRequest from '../models/FreightRequest';
import WeatherSnapshot from '../models/WeatherSnapshot';
import FreightStat from '../models/FreightStat';
import Forecast from '../models/Forecast';
import ModelRun from '../models/ModelRun';
import OptimizationRun from '../models/OptimizationRun';
import SimulationRun from '../models/SimulationRun';
import Alert from '../models/Alert';
import AuditLog from '../models/AuditLog';
import JobRun from '../models/JobRun';
import Analytics from '../models/Analytics';
import Notification from '../models/Notification';
import StationDailySlot from '../models/StationDailySlot';
import Company from '../models/Company';
import CompanyInvitation from '../models/CompanyInvitation';
import Payment from '../models/Payment';
import PaymentEvent from '../models/PaymentEvent';
import { normalizeCompanyName } from '../utils/companyPolicy';
import { generateCustomerId } from '../utils/customerId';

export interface MigrationResult {
  collection: string;
  indexes: string[];
  status: 'synced' | 'created' | 'skipped';
}

export async function runMigrations(): Promise<MigrationResult[]> {
  const db = mongoose.connection.db;
  if (!db) {
    throw new Error('Database connection not established');
  }

  const existingCollections = (await db.listCollections().toArray()).map((c) => c.name);
  const results: MigrationResult[] = [];

  const models = [
    { name: 'users', model: User },
    { name: 'refresh_tokens', model: RefreshToken },
    { name: 'stations', model: Station },
    { name: 'rail_edges', model: RailEdge },
    { name: 'wagons', model: Wagon },
    { name: 'rakes', model: Rake },
    { name: 'routes', model: Route },
    { name: 'freightrequests', model: FreightRequest },
    { name: 'weather_snapshots', model: WeatherSnapshot },
    { name: 'freight_stats', model: FreightStat },
    { name: 'forecasts', model: Forecast },
    { name: 'model_runs', model: ModelRun },
    { name: 'optimization_runs', model: OptimizationRun },
    { name: 'simulation_runs', model: SimulationRun },
    { name: 'alerts', model: Alert },
    { name: 'auditlogs', model: AuditLog },
    { name: 'job_runs', model: JobRun },
    { name: 'analytics', model: Analytics },
    { name: 'notifications', model: Notification },
    { name: 'stationdailyslots', model: StationDailySlot },
    { name: 'companies', model: Company },
    { name: 'companyinvitations', model: CompanyInvitation },
    { name: 'payments', model: Payment },
    { name: 'paymentevents', model: PaymentEvent },
  ];

  for (const item of models) {
    if (!item.model) {
      logger.warn(`Model for ${item.name} is not loaded, skipping.`);
      continue;
    }
    const collName = item.model.collection?.name || item.name;

    if (collName === 'auditlogs') {
      await migrateOrRecoverAuditLogs(db);
      if (!existingCollections.includes('auditlogs')) {
        existingCollections.push('auditlogs');
      }
    } else if (!existingCollections.includes(collName)) {
      try {
        await db.createCollection(collName);
        existingCollections.push(collName);
        logger.info(`Created collection: ${collName}`);
      } catch (err: any) {
        // If collection was created concurrently, ignore
        if (err?.codeName !== 'NamespaceExists') {
          logger.warn(`Could not create collection ${collName}: ${err.message}`);
        }
      }
    }

    // 2. Synchronize indexes idempotently
    try {
      if (typeof item.model.syncIndexes === 'function') {
        await item.model.syncIndexes();
      }
      if (typeof item.model.collection?.indexes === 'function') {
        const currentIndexes = await item.model.collection.indexes();
        const indexNames = currentIndexes.map((idx: any) => idx.name || JSON.stringify(idx.key));
        results.push({
          collection: collName,
          indexes: indexNames,
          status: 'synced',
        });
        logger.info(`Synced ${indexNames.length} indexes for ${collName}`);
      } else {
        results.push({
          collection: collName,
          indexes: [],
          status: 'synced',
        });
        logger.info(`Collection ${collName} verified`);
      }
    } catch (err: any) {
      logger.error(`Error syncing indexes for ${collName}: ${err.message}`);
      throw err;
    }
  }

  const backfilled = await backfillBookingRefs();
  if (backfilled > 0) logger.info(`Assigned booking references to ${backfilled} existing freight requests`);

  const companies = await migrateCompanies();
  if (companies.companiesCreated || companies.bookingsLinked) {
    logger.info(`Company migration: ${companies.companiesCreated} companies created, ${companies.usersLinked} users linked, ${companies.bookingsLinked} bookings linked`);
  }

  return results;
}

/**
 * Gives every existing industry user a company record (as its owner) and links their
 * bookings to it. Idempotent and crash-safe:
 *   - users that already have a company are skipped;
 *   - a company previously created for this user by the migration is reused;
 *   - accounts are never merged by name (that could expose one organisation's bookings
 *     to another), so a name clash gets a distinguishing suffix instead;
 *   - users without a company name get an 'individual' company, flagged as such;
 *   - nothing is deleted and updatedAt is not touched.
 */
export async function migrateCompanies(): Promise<{ companiesCreated: number; usersLinked: number; bookingsLinked: number }> {
  let companiesCreated = 0;
  let usersLinked = 0;

  const users = User.find({ role: 'industry', companyId: { $exists: false } })
    .select('_id name company businessRegistrationNumber taxIdentifier customerId companyVerificationStatus companyVerifiedAt companyVerifiedBy companyRejectionReason companyVerificationNotes')
    .lean()
    .cursor();

  for await (const user of users as any) {
    let company = await Company.findOne({ ownerUserId: user._id, source: 'migration' });
    if (!company) {
      const kind: 'organisation' | 'individual' = user.company?.trim() ? 'organisation' : 'individual';
      let name = kind === 'organisation' ? user.company.trim() : `${user.name} (individual account)`;
      if (await Company.exists({ normalizedName: normalizeCompanyName(name) })) {
        name = `${name} (${user.customerId || String(user._id)})`;
      }
      const brn = user.businessRegistrationNumber && !(await Company.exists({ businessRegistrationNumber: user.businessRegistrationNumber }))
        ? user.businessRegistrationNumber : undefined;
      const tax = user.taxIdentifier && !(await Company.exists({ taxIdentifier: user.taxIdentifier }))
        ? user.taxIdentifier : undefined;
      const customerId = user.customerId && !(await Company.exists({ customerId: user.customerId }))
        ? user.customerId : generateCustomerId();
      company = await Company.create({
        name,
        normalizedName: normalizeCompanyName(name),
        businessRegistrationNumber: brn,
        taxIdentifier: tax,
        customerId,
        verificationStatus: user.companyVerificationStatus || 'unverified',
        verifiedAt: user.companyVerifiedAt,
        verifiedBy: user.companyVerifiedBy,
        rejectionReason: user.companyRejectionReason,
        verificationNotes: user.companyVerificationNotes,
        ownerUserId: user._id,
        kind,
        source: 'migration',
      });
      companiesCreated++;
    }
    const linked = await User.updateOne(
      { _id: user._id, companyId: { $exists: false } },
      { $set: { companyId: company._id, companyRole: 'owner', membershipStatus: 'active' } },
      { timestamps: false }
    );
    usersLinked += linked.modifiedCount;
  }

  // Link every booking that still lacks a company to its creator's company.
  let bookingsLinked = 0;
  const owners: any[] = await FreightRequest.distinct('userId', { companyId: { $exists: false } });
  for (const ownerId of owners) {
    const owner = await User.findById(ownerId).select('companyId').lean();
    if (!owner?.companyId) continue;
    const result = await FreightRequest.updateMany(
      { userId: ownerId, companyId: { $exists: false } },
      { $set: { companyId: owner.companyId } },
      { timestamps: false }
    );
    bookingsLinked += result.modifiedCount;
  }

  return { companiesCreated, usersLinked, bookingsLinked };
}

/**
 * Assigns customer-facing booking references to bookings created before they existed.
 * Idempotent: only documents without a bookingRef are touched, and the conditional
 * update never overwrites a reference assigned concurrently.
 */
export async function backfillBookingRefs(): Promise<number> {
  let assigned = 0;
  const cursor = FreightRequest.find({ bookingRef: { $exists: false } }).select('_id createdAt').lean().cursor();
  for await (const doc of cursor) {
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const result = await FreightRequest.updateOne(
          { _id: doc._id, bookingRef: { $exists: false } },
          { $set: { bookingRef: generateBookingRef(doc.createdAt ? new Date(doc.createdAt) : new Date()) } },
          // A reference backfill is not a business change: keep updatedAt as it was.
          { timestamps: false }
        );
        assigned += result.modifiedCount;
        break;
      } catch (err: any) {
        if (err?.code !== 11000 || attempt === 4) throw err;
      }
    }
  }
  return assigned;
}

async function main() {
  try {
    logger.info('Starting AFIS database migrations...');
    await mongoose.connect(env.MONGODB_URI);
    logger.info('Connected to MongoDB database');

    const results = await runMigrations();
    logger.info(`Migrations finished successfully across ${results.length} collections.`);
    for (const r of results) {
      logger.info(`  • ${r.collection}: ${r.indexes.join(', ')}`);
    }

    await mongoose.disconnect();
    process.exit(0);
  } catch (error: any) {
    logger.error('Migration failed:', error);
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
    process.exit(1);
  }
}

/**
 * Crash-safe migration and recovery protocol for the AuditLog collection.
 *
 * Operational & Safety Guarantees:
 * 1. Safely converts capped legacy auditlogs to standard non-capped collection for multi-document transaction support.
 * 2. Recovers from interrupted migrations at any stage:
 *    - If auditlogs is missing but auditlogs_uncapped_migrating exists, promotes it.
 *    - If auditlogs is missing and only auditlogs_capped_backup_* exists, restores from the latest backup.
 * 3. Never silently creates an empty auditlogs collection over recognized migration artifacts.
 * 4. Preserves 100% of historical records with count verification before promotion.
 * 5. Requires maintenance window for production cutover; reconciles writes occurring during copy.
 */
export async function migrateOrRecoverAuditLogs(db: mongoose.mongo.Db): Promise<void> {
  const currentCols = (await db.listCollections().toArray()).map((c) => c.name);
  const tempName = 'auditlogs_uncapped_migrating';
  const backupCols = currentCols
    .filter((name) => name.startsWith('auditlogs_capped_backup_'))
    .sort()
    .reverse();

  const tempExists = currentCols.includes(tempName);
  const activeExists = currentCols.includes('auditlogs');

  // Case 1: Interrupted migration recovery (auditlogs is missing)
  if (!activeExists) {
    if (tempExists) {
      const tempCount = await db.collection(tempName).countDocuments();
      if (tempCount > 0) {
        logger.info(`Recovery: Promoting existing verified temporary collection (${tempCount} records) to 'auditlogs'...`);
        await db.collection(tempName).rename('auditlogs');
        return;
      }
      // If temp is empty but backup exists, restore from backup
      if (backupCols.length > 0) {
        logger.warn(`Recovery: Empty temp collection found. Restoring 'auditlogs' from backup ${backupCols[0]}...`);
        await db.collection(tempName).drop();
        await db.collection(backupCols[0]).rename('auditlogs');
      }
    } else if (backupCols.length > 0) {
      logger.warn(`Recovery: Active 'auditlogs' missing after crash. Restoring from latest backup ${backupCols[0]}...`);
      await db.collection(backupCols[0]).rename('auditlogs');
    } else {
      // Clean initialization: neither active nor backup nor temp exists
      logger.info("Initializing standard non-capped 'auditlogs' collection...");
      await db.createCollection('auditlogs');
      return;
    }
  }

  // Case 2: Active collection exists. Inspect if it requires migration.
  const isCapped = await db.collection('auditlogs').isCapped();
  if (isCapped) {
    logger.info('Migrating capped auditlogs collection to standard non-capped collection for transaction support...');

    // Clean up any stale temp collection from a previously aborted copy attempt
    const refreshedCols = (await db.listCollections().toArray()).map((c) => c.name);
    if (refreshedCols.includes(tempName)) {
      await db.collection(tempName).drop();
    }
    await db.createCollection(tempName);

    const migrationStart = new Date();
    const sourceCount = await db.collection('auditlogs').countDocuments();

    // Copy historical records preserving all fields
    if (sourceCount > 0) {
      await db.collection('auditlogs').aggregate([{ $match: {} }, { $out: tempName }]).toArray();
    }

    // Reconcile any delta writes that arrived during copying (maintenance window verification)
    const deltaDocs = await db.collection('auditlogs').find({ timestamp: { $gte: migrationStart } }).toArray();
    for (const doc of deltaDocs) {
      const alreadyCopied = await db.collection(tempName).findOne({ _id: doc._id });
      if (!alreadyCopied) {
        await db.collection(tempName).insertOne(doc as any);
      }
    }

    const copiedCount = await db.collection(tempName).countDocuments();
    const currentSourceCount = await db.collection('auditlogs').countDocuments();
    if (copiedCount !== currentSourceCount) {
      throw new Error(
        `AuditLog migration verification failed: source has ${currentSourceCount} docs but copied ${copiedCount}. Aborting promotion.`
      );
    }

    // Rename capped collection to timestamped backup and promote non-capped collection
    const backupName = `auditlogs_capped_backup_${Date.now()}`;
    await db.collection('auditlogs').rename(backupName);
    await db.collection(tempName).rename('auditlogs');
    logger.info(
      `Successfully migrated auditlogs to non-capped collection. Preserved ${copiedCount} historical records. Backup retained at ${backupName}.`
    );
  } else {
    // Already non-capped: clean up dangling temp collection if left over from a previous crash
    const refreshedCols = (await db.listCollections().toArray()).map((c) => c.name);
    if (refreshedCols.includes(tempName)) {
      await db.collection(tempName).drop();
      logger.info('Cleaned up dangling temporary migration collection.');
    }
  }
}

if (require.main === module) {
  main();
}

export default runMigrations;
