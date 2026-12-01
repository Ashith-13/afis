/**
 * Integration tests for AFIS database migrations.
 * Verifies that runMigrations() is fully idempotent:
 * - Creates all collections and schema indexes on first run.
 * - Completes with zero errors or duplicates when executed a second time.
 * - Preserves existing data across runs.
 */
jest.unmock('../models/User');

import mongoose from 'mongoose';
import { runMigrations, backfillBookingRefs, migrateCompanies } from '../migrations/migrate';
import { Station, RailEdge, WeatherSnapshot, RefreshToken, Alert } from '../models';
import FreightRequest from '../models/FreightRequest';
import User from '../models/User';
import Company from '../models/Company';
import { computeCheckChar, isValidBookingRef } from '../utils/bookingRef';

describe('Database Migrations (Idempotence & Indexes)', () => {
  it('should run migrations twice idempotently without errors or duplicate indexes', async () => {
    // 1. First run: create collections & indexes
    const firstRun = await runMigrations();
    expect(firstRun.length).toBeGreaterThanOrEqual(18);

    // Verify key indexes exist after first run
    const stationIndexes = await Station.collection.indexes();
    const has2dsphere = stationIndexes.some((idx) => idx.key && idx.key.location === '2dsphere');
    expect(has2dsphere).toBe(true);

    const weatherIndexes = await WeatherSnapshot.collection.indexes();
    const hasWeatherTTL = weatherIndexes.some((idx) => idx.expireAfterSeconds === 604800);
    expect(hasWeatherTTL).toBe(true);

    const tokenIndexes = await RefreshToken.collection.indexes();
    const hasTokenTTL = tokenIndexes.some((idx) => idx.expireAfterSeconds === 0);
    expect(hasTokenTTL).toBe(true);

    const alertIndexes = await Alert.collection.indexes();
    const hasDedupeKey = alertIndexes.some((idx) => idx.key && idx.key.dedupeKey === 1 && idx.unique && idx.sparse);
    expect(hasDedupeKey).toBe(true);

    // Insert sample data to ensure migrations are non-destructive
    await Station.create({
      name: 'Test Terminal',
      code: 'TTM',
      location: { type: 'Point', coordinates: [72.8777, 19.076] },
      yardCapacity: 50,
      dataSource: 'osm-derived',
    });

    const stationCountBefore = await Station.countDocuments();
    expect(stationCountBefore).toBe(1);

    // 2. Second run: must be completely idempotent and non-destructive
    const secondRun = await runMigrations();
    expect(secondRun.length).toBe(firstRun.length);

    // Verify data was preserved
    const stationCountAfter = await Station.countDocuments();
    expect(stationCountAfter).toBe(1);

    // Verify indexes are still intact and no duplicate index error occurred
    const stationIndexesAfter = await Station.collection.indexes();
    expect(stationIndexesAfter.length).toBe(stationIndexes.length);
  });

  it('backfills booking references once, keeping existing ones and dating them by createdAt', async () => {
    const legacy = await FreightRequest.collection.insertOne({
      userId: new mongoose.Types.ObjectId(),
      commodityType: 'Coal',
      sourceStation: 'BCT',
      destinationStation: 'NDLS',
      quantity: 100,
      preferredDate: new Date('2026-09-02T00:00:00Z'),
      status: 'delivered',
      createdAt: new Date('2026-09-01T06:00:00Z'),
      updatedAt: new Date('2026-09-03T06:00:00Z'),
    });
    const existingRef = 'AFIS-261001-7K3QX9' + computeCheckChar('2610017K3QX9');
    const modern = await FreightRequest.collection.insertOne({
      userId: new mongoose.Types.ObjectId(),
      bookingRef: existingRef,
      commodityType: 'Steel',
      sourceStation: 'BCT',
      destinationStation: 'NDLS',
      quantity: 200,
      preferredDate: new Date('2026-10-02T00:00:00Z'),
      status: 'pending',
      createdAt: new Date('2026-10-01T06:00:00Z'),
    });

    await runMigrations();
    const legacyDoc = await FreightRequest.findById(legacy.insertedId).lean();
    expect(legacyDoc?.bookingRef).toMatch(/^AFIS-260901-/);
    expect(isValidBookingRef(legacyDoc?.bookingRef)).toBe(true);
    // A reference backfill must not look like a business change.
    expect(legacyDoc?.updatedAt?.toISOString()).toBe('2026-09-03T06:00:00.000Z');
    expect((await FreightRequest.findById(modern.insertedId).lean())?.bookingRef).toBe(existingRef);

    expect(await backfillBookingRefs()).toBe(0);
    expect((await FreightRequest.findById(legacy.insertedId).lean())?.bookingRef).toBe(legacyDoc?.bookingRef);
  });

  it('gives each legacy customer a company, links their bookings, never merges by name, and is idempotent', async () => {
    const raw = User.collection; // bypass hooks: these are pre-company legacy records
    const acme = await raw.insertOne({
      name: 'Asha', email: 'asha@acme.test', password: 'x', role: 'industry', company: 'Acme Cement',
      normalizedCompanyName: 'acme cement', customerId: 'AFIS-CUST-00000000A1', businessRegistrationNumber: 'U12345MH2020PLC111111',
      companyVerificationStatus: 'verified', isActive: true, isEmailVerified: true,
      updatedAt: new Date('2026-09-01T00:00:00Z'),
    });
    const solo = await raw.insertOne({
      name: 'Ravi Kumar', email: 'ravi@solo.test', password: 'x', role: 'industry',
      customerId: 'AFIS-CUST-00000000B2', companyVerificationStatus: 'unverified', isActive: true, isEmailVerified: true,
    });
    await raw.insertOne({ name: 'Ops', email: 'ops@rail.test', password: 'x', role: 'operator', isActive: true });
    // A company already registered under the same name must not absorb the legacy account.
    await Company.create({ name: 'Acme Cement', normalizedName: 'acme cement', customerId: 'AFIS-CUST-00000000C3' });
    const bookingIds = await Promise.all([acme.insertedId, acme.insertedId, solo.insertedId].map(async (userId) =>
      (await FreightRequest.collection.insertOne({
        userId, commodityType: 'Coal', sourceStation: 'BCT', destinationStation: 'NDLS', quantity: 100,
        preferredDate: new Date(), status: 'pending', updatedAt: new Date('2026-09-02T00:00:00Z'),
      })).insertedId));

    const first = await migrateCompanies();
    expect(first).toEqual({ companiesCreated: 2, usersLinked: 2, bookingsLinked: 3 });

    const acmeUser = await User.findById(acme.insertedId).lean();
    const acmeCompany = await Company.findById(acmeUser!.companyId).lean();
    expect(acmeUser).toEqual(expect.objectContaining({ companyRole: 'owner', membershipStatus: 'active' }));
    expect(acmeUser!.updatedAt?.toISOString()).toBe('2026-09-01T00:00:00.000Z'); // timestamps untouched
    expect(acmeCompany).toEqual(expect.objectContaining({
      name: 'Acme Cement (AFIS-CUST-00000000A1)', // distinct from the pre-existing "Acme Cement"
      customerId: 'AFIS-CUST-00000000A1',
      businessRegistrationNumber: 'U12345MH2020PLC111111',
      verificationStatus: 'verified',
      kind: 'organisation',
      source: 'migration',
    }));
    const soloCompany = await Company.findOne({ ownerUserId: solo.insertedId }).lean();
    expect(soloCompany).toEqual(expect.objectContaining({ name: 'Ravi Kumar (individual account)', kind: 'individual', verificationStatus: 'unverified' }));

    const bookings = await FreightRequest.find({ _id: { $in: bookingIds } }).lean();
    expect(bookings.map((b) => String(b.companyId)).sort()).toEqual(
      [String(acmeCompany!._id), String(acmeCompany!._id), String(soloCompany!._id)].sort()
    );
    expect(bookings.every((b) => b.updatedAt?.toISOString() === '2026-09-02T00:00:00.000Z')).toBe(true);
    expect(await User.countDocuments({ role: 'operator', companyId: { $exists: true } })).toBe(0);

    // Second run changes nothing and creates no duplicates.
    expect(await migrateCompanies()).toEqual({ companiesCreated: 0, usersLinked: 0, bookingsLinked: 0 });
    expect(await Company.countDocuments()).toBe(3);
  });

  it('reuses the company it already created if a previous run stopped before linking the user', async () => {
    const legacy = await User.collection.insertOne({
      name: 'Meena', email: 'meena@x.test', password: 'x', role: 'industry', company: 'Meena Steels',
      customerId: 'AFIS-CUST-00000000D4', isActive: true, isEmailVerified: true,
    });
    await Company.create({
      name: 'Meena Steels', normalizedName: 'meena steels', customerId: 'AFIS-CUST-00000000D4',
      ownerUserId: legacy.insertedId, source: 'migration',
    });
    expect(await migrateCompanies()).toEqual({ companiesCreated: 0, usersLinked: 1, bookingsLinked: 0 });
    expect(await Company.countDocuments({ ownerUserId: legacy.insertedId })).toBe(1);
  });

  it('safely migrates an existing capped auditlogs collection to standard non-capped collection preserving data', async () => {
    const db = mongoose.connection.db;
    if (!db) throw new Error('Database not connected');

    // 1. Manually create a capped auditlogs collection to simulate legacy deployment
    if ((await db.listCollections({ name: 'auditlogs' }).toArray()).length > 0) {
      await db.collection('auditlogs').drop();
    }
    await db.createCollection('auditlogs', { capped: true, size: 1024 * 1024, max: 100 });
    expect(await db.collection('auditlogs').isCapped()).toBe(true);

    // Insert historical audit logs
    const testLogs = [
      { correlationId: 'corr-hist-1', action: 'LOGIN', resource: 'User', timestamp: new Date(), retentionCategory: 'standard' },
      { correlationId: 'corr-hist-2', action: 'APPROVE', resource: 'OptimizationRun', timestamp: new Date(), retentionCategory: 'permanent' },
    ];
    await db.collection('auditlogs').insertMany(testLogs);
    expect(await db.collection('auditlogs').countDocuments()).toBe(2);

    // 2. Run migration
    const results = await runMigrations();
    expect(results.length).toBeGreaterThan(0);

    // 3. Verify collection is now non-capped
    const isStillCapped = await db.collection('auditlogs').isCapped();
    expect(isStillCapped).toBe(false);

    // 4. Verify all historical records were preserved intact
    const reloadedCount = await db.collection('auditlogs').countDocuments();
    expect(reloadedCount).toBe(2);
    const log1 = await db.collection('auditlogs').findOne({ correlationId: 'corr-hist-1' });
    expect(log1?.action).toBe('LOGIN');
    const log2 = await db.collection('auditlogs').findOne({ correlationId: 'corr-hist-2' });
    expect(log2?.action).toBe('APPROVE');

    // 5. Verify indexes and TTL policies were synchronized
    const auditIndexes = await db.collection('auditlogs').indexes();
    const hasTimestampIdx = auditIndexes.some((idx: any) => idx.key && idx.key.timestamp === -1);
    expect(hasTimestampIdx).toBe(true);
    const hasStandardTTL = auditIndexes.some((idx: any) => idx.expireAfterSeconds === 7 * 365 * 24 * 60 * 60);
    expect(hasStandardTTL).toBe(true);
  });

  it('recovers safely from interrupted migration when crash occurs between collection renames', async () => {
    const db = mongoose.connection.db;
    if (!db) throw new Error('Database not connected');

    // Simulate crash state between renames:
    // auditlogs was renamed to backup, temp collection exists with verified records, but auditlogs does not exist
    if ((await db.listCollections({ name: 'auditlogs' }).toArray()).length > 0) {
      await db.collection('auditlogs').drop();
    }
    if ((await db.listCollections({ name: 'auditlogs_uncapped_migrating' }).toArray()).length > 0) {
      await db.collection('auditlogs_uncapped_migrating').drop();
    }

    const backupName = `auditlogs_capped_backup_${Date.now()}`;
    await db.createCollection(backupName);
    await db.createCollection('auditlogs_uncapped_migrating');

    const historicalLogs = [
      { correlationId: 'crash-recov-1', action: 'LOGIN', resource: 'User', timestamp: new Date() },
      { correlationId: 'crash-recov-2', action: 'CREATE', resource: 'FreightRequest', timestamp: new Date() },
      { correlationId: 'crash-recov-3', action: 'APPROVE', resource: 'OptimizationRun', timestamp: new Date() },
    ];
    await db.collection(backupName).insertMany(historicalLogs);
    await db.collection('auditlogs_uncapped_migrating').insertMany(historicalLogs);

    // Verify auditlogs is currently missing
    expect((await db.listCollections({ name: 'auditlogs' }).toArray()).length).toBe(0);

    // Run migration / recovery
    await runMigrations();

    // Verify auditlogs was restored without creating an empty collection
    const restoredCols = (await db.listCollections({ name: 'auditlogs' }).toArray()).length;
    expect(restoredCols).toBe(1);

    const restoredCount = await db.collection('auditlogs').countDocuments();
    expect(restoredCount).toBe(3);

    const doc = await db.collection('auditlogs').findOne({ correlationId: 'crash-recov-2' });
    expect(doc?.action).toBe('CREATE');
  });

  it('recovers safely from backup if temporary migration collection was lost/corrupted', async () => {
    const db = mongoose.connection.db;
    if (!db) throw new Error('Database not connected');

    // Simulate crash where auditlogs is missing and temp is missing/empty, but backup exists
    if ((await db.listCollections({ name: 'auditlogs' }).toArray()).length > 0) {
      await db.collection('auditlogs').drop();
    }
    if ((await db.listCollections({ name: 'auditlogs_uncapped_migrating' }).toArray()).length > 0) {
      await db.collection('auditlogs_uncapped_migrating').drop();
    }

    const backupName = `auditlogs_capped_backup_${Date.now()}`;
    await db.createCollection(backupName);
    await db.collection(backupName).insertMany([
      { correlationId: 'backup-restore-1', action: 'LOGOUT', resource: 'User', timestamp: new Date() },
    ]);

    // Run migration
    await runMigrations();

    // Verify auditlogs exists and contains backup records
    expect((await db.listCollections({ name: 'auditlogs' }).toArray()).length).toBe(1);
    const count = await db.collection('auditlogs').countDocuments();
    expect(count).toBeGreaterThanOrEqual(1);

    const restoredDoc = await db.collection('auditlogs').findOne({ correlationId: 'backup-restore-1' });
    expect(restoredDoc?.action).toBe('LOGOUT');
  });
});
