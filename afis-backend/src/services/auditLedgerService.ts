/**
 * auditLedgerService.ts
 * Cryptographic Audit Ledger Service for AFIS
 *
 * Provides tamper-evident Merkle-tree block sealing, continuous cryptographic hash chaining,
 * and historical integrity verification for MongoDB AuditLog records.
 *
 * ARCHITECTURAL INTEGRITY:
 * 1. Business operations continue writing AuditLog records inside their ACID transactions
 *    without blocking or acquiring global locks.
 * 2. Background sealing operates asynchronously and idempotently over unsealed records.
 * 3. Competing seal workers are safely synchronized using atomic conditional updates.
 * 4. Verification traverses all blocks and verifies continuous block linkage, record counts,
 *    order, and bitwise Merkle roots to detect any modification, deletion, insertion, or reordering.
 */

import crypto from 'crypto';
import mongoose from 'mongoose';
import AuditLog, { IAuditLog } from '../models/AuditLog';
import AuditBlock, { IAuditBlock } from '../models/AuditBlock';
import logger from '../utils/logger';

export const GENESIS_BLOCK_HASH = '0'.repeat(64);

export interface AuditVerificationResult {
  valid: boolean;
  isValid: boolean;
  tampered: boolean;
  totalBlocks: number;
  blocksVerified: number;
  totalVerifiedRecords: number;
  recordsVerified: number;
  unsealedRecordsCount: number;
  lastVerifiedBlockIndex: number;
  lastVerifiedBlockHash: string | null;
  errors: string[];
}

/**
 * Deterministically serialize any object with alphabetically sorted keys
 * to guarantee bitwise hash reproducibility across environments and architectures.
 */
export function deterministicStringify(obj: any): string {
  if (obj === null || typeof obj !== 'object') {
    return JSON.stringify(obj);
  }
  if (obj instanceof Date) {
    return JSON.stringify(obj.toISOString());
  }
  if (Array.isArray(obj)) {
    return `[${obj.map((item) => deterministicStringify(item)).join(',')}]`;
  }
  const keys = Object.keys(obj).sort();
  const entries = keys.map((key) => `${JSON.stringify(key)}:${deterministicStringify(obj[key])}`);
  return `{${entries.join(',')}}`;
}

/**
 * Compute the canonical SHA-256 hash of a single audit log document.
 */
export function canonicalRecordHash(record: any): string {
  const recordId = record._id ? record._id.toString() : (record.id ? String(record.id) : '');
  let ts = '';
  if (record.timestamp instanceof Date) {
    ts = record.timestamp.toISOString();
  } else if (record.timestamp) {
    const d = new Date(record.timestamp);
    ts = isNaN(d.getTime()) ? '' : d.toISOString();
  }

  const payload = {
    id: recordId,
    timestamp: ts,
    action: record.action || '',
    resource: record.resource || '',
    resourceId: record.resourceId ? String(record.resourceId) : '',
    userId: record.userId ? String(record.userId) : '',
    userRole: record.userRole ? String(record.userRole) : '',
    before: record.before || null,
    after: record.after || null,
    changedFields: Array.isArray(record.changedFields) ? [...record.changedFields].sort() : [],
    businessContext: record.businessContext || null,
    correlationId: record.correlationId || '',
  };
  return crypto.createHash('sha256').update(deterministicStringify(payload)).digest('hex');
}

/**
 * Compute the Merkle tree root hash for an ordered list of record hashes.
 */
export function computeMerkleRoot(hashes: string[]): string {
  if (hashes.length === 0) return GENESIS_BLOCK_HASH;
  if (hashes.length === 1) return hashes[0];

  let currentLevel = [...hashes];
  while (currentLevel.length > 1) {
    const nextLevel: string[] = [];
    for (let i = 0; i < currentLevel.length; i += 2) {
      const left = currentLevel[i];
      const right = i + 1 < currentLevel.length ? currentLevel[i + 1] : left;
      const combined = crypto.createHash('sha256').update(left + right).digest('hex');
      nextLevel.push(combined);
    }
    currentLevel = nextLevel;
  }
  return currentLevel[0];
}

/**
 * Compute the deterministic block hash from the block header fields.
 */
export function computeBlockHash(header: {
  blockIndex: number;
  previousBlockHash: string;
  merkleRoot: string;
  recordCount: number;
  firstRecordId: string;
  lastRecordId: string;
  firstRecordTimestamp: string;
  lastRecordTimestamp: string;
}): string {
  return crypto.createHash('sha256').update(deterministicStringify(header)).digest('hex');
}

/**
 * Create an HMAC-SHA256 checkpoint signature over a block hash for external storage.
 */
export function createCheckpointSignature(blockHash: string, secretKey = 'afis-default-checkpoint-secret'): string {
  return crypto.createHmac('sha256', secretKey).update(blockHash).digest('hex');
}

/**
 * Reconcile any orphaned audit logs whose sealedBlockIndex does not exist in AuditBlock.
 * This recovers the database state in the event of an unhandled crash or external corruption.
 */
export async function reconcileOrphanedSeals(session?: mongoose.ClientSession): Promise<number> {
  const distinctIndexes = await AuditLog.distinct('sealedBlockIndex', {
    sealedBlockIndex: { $exists: true, $ne: null },
  }).session(session || null);

  if (!distinctIndexes || distinctIndexes.length === 0) return 0;

  const existingBlocks = await AuditBlock.find({
    blockIndex: { $in: distinctIndexes },
  })
    .session(session || null)
    .select('blockIndex');
  const existingSet = new Set(existingBlocks.map((b) => b.blockIndex));

  const orphanedIndexes = distinctIndexes.filter((idx) => !existingSet.has(idx));
  if (orphanedIndexes.length === 0) return 0;

  logger.warn(
    `Found orphaned audit logs sealed with missing block indexes: [${orphanedIndexes.join(', ')}]. Reconciling...`
  );
  const result = await AuditLog.updateMany(
    { sealedBlockIndex: { $in: orphanedIndexes } },
    { $unset: { sealedBlockIndex: '', sealedBlockHash: '' } },
    session ? { session } : {}
  );
  return result.modifiedCount;
}

/**
 * Core transactional seal execution inside an active ClientSession.
 */
async function executeSealInSession(
  session: mongoose.ClientSession,
  options: {
    maxRecords?: number;
    batchSize?: number;
    sealedBy?: string;
    checkpointSecret?: string;
  }
): Promise<IAuditBlock | null> {
  const maxRecords = options.batchSize || options.maxRecords || 100;
  const sealedBy = options.sealedBy || 'system-ledger-sealer';

  // 1. Find unsealed records ordered deterministically by _id inside the session
  const unsealedQuery = {
    $or: [
      { sealedBlockIndex: { $exists: false } },
      { sealedBlockIndex: null },
    ],
  };

  const records = await AuditLog.find(unsealedQuery)
    .session(session)
    .sort({ _id: 1 })
    .limit(maxRecords);

  if (records.length === 0) {
    return null;
  }

  // 2. Fetch the latest sealed block within the session
  const latestBlock = await AuditBlock.findOne()
    .session(session)
    .sort({ blockIndex: -1 });
  const blockIndex = latestBlock ? latestBlock.blockIndex + 1 : 0;
  const previousBlockHash = latestBlock ? latestBlock.blockHash : GENESIS_BLOCK_HASH;

  // 3. Compute record hashes and Merkle root in exact deterministic order
  const recordHashes = records.map((rec) => canonicalRecordHash(rec));
  const merkleRoot = computeMerkleRoot(recordHashes);

  const firstRecord = records[0];
  const lastRecord = records[records.length - 1];

  const header = {
    blockIndex,
    previousBlockHash,
    merkleRoot,
    recordCount: records.length,
    firstRecordId: firstRecord._id.toString(),
    lastRecordId: lastRecord._id.toString(),
    firstRecordTimestamp: firstRecord.timestamp.toISOString(),
    lastRecordTimestamp: lastRecord.timestamp.toISOString(),
  };

  const blockHash = computeBlockHash(header);
  const checkpointSignature = createCheckpointSignature(blockHash, options.checkpointSecret);

  // 4. Atomically persist the block and mark records sealed within the session
  const recordIds = records.map((r) => r._id);

  // Atomic update guard against competing workers: only seal records that are STILL unsealed
  const updateResult = await AuditLog.updateMany(
    {
      _id: { $in: recordIds },
      $or: [
        { sealedBlockIndex: { $exists: false } },
        { sealedBlockIndex: null },
      ],
    },
    {
      $set: {
        sealedBlockIndex: blockIndex,
        sealedBlockHash: blockHash,
      },
    },
    { session }
  );

  // Concurrency check: if another worker sealed any of these records concurrently, abort transaction
  if (updateResult.modifiedCount !== records.length) {
    logger.warn(
      `Audit seal conflict: expected to seal ${records.length} records, but only ${updateResult.modifiedCount} were unsealed.`
    );
    throw new Error(
      `Audit seal conflict: expected ${records.length} records, but only ${updateResult.modifiedCount} were available.`
    );
  }

  try {
    const [createdBlock] = await AuditBlock.create(
      [
        {
          blockIndex,
          blockHash,
          previousBlockHash,
          merkleRoot,
          recordCount: records.length,
          firstRecordId: firstRecord._id,
          lastRecordId: lastRecord._id,
          firstRecordTimestamp: firstRecord.timestamp,
          lastRecordTimestamp: lastRecord.timestamp,
          sealedAt: new Date(),
          sealedBy,
          checkpointSignature,
        },
      ],
      { session }
    );

    logger.info(
      `Audit Ledger: Sealed block #${blockIndex} (${records.length} records). Hash: ${blockHash.substring(0, 16)}...`
    );

    return createdBlock;
  } catch (err: any) {
    // Compensatory rollback: unsets partial tags if transaction abort does not automatically revert
    await AuditLog.updateMany(
      { _id: { $in: recordIds }, sealedBlockIndex: blockIndex },
      { $unset: { sealedBlockIndex: '', sealedBlockHash: '' } }
    ).catch(() => {});
    throw err;
  }
}

/**
 * Seal a batch of unsealed audit records into an immutable, cryptographically chained AuditBlock.
 *
 * Idempotent, Atomic, & Concurrency-Safe:
 * - Executes within a multi-document MongoDB ACID transaction (ClientSession).
 * - Deterministically selects unsealed records ordered by _id ascending.
 * - Atomically commits both the AuditLog sealing metadata and AuditBlock document together.
 * - Any failure, competing worker conflict, or aborted transaction rolls back all metadata cleanly.
 */
export async function sealAuditRecords(options: {
  maxRecords?: number;
  batchSize?: number;
  sealedBy?: string;
  checkpointSecret?: string;
  session?: mongoose.ClientSession;
} = {}): Promise<IAuditBlock | null> {
  if (options.session) {
    return await executeSealInSession(options.session, options);
  }

  const session = await mongoose.startSession();
  let createdBlock: IAuditBlock | null = null;
  try {
    await session.withTransaction(async () => {
      createdBlock = await executeSealInSession(session, options);
    });
    return createdBlock;
  } catch (err: any) {
    if (err.message && err.message.includes('Audit seal conflict')) {
      return null; // Concurrency conflict: safe abort & retry
    }
    throw err;
  } finally {
    await session.endSession();
  }
}

/**
 * Perform a full verification of the cryptographic audit ledger.
 *
 * Verifies:
 * 1. Monotonic block index sequence (1, 2, 3...)
 * 2. Unbroken cryptographic block hash linkage (previousBlockHash -> blockHash)
 * 3. Exact record count per block (detects missing/deleted/inserted records)
 * 4. Exact first/last record boundary matching
 * 5. Deterministic canonical record hash and Merkle root parity (detects record modification or reordering)
 * 6. Block header hash integrity
 */
export async function verifyAuditLedger(): Promise<AuditVerificationResult> {
  const blocks = await AuditBlock.find().sort({ blockIndex: 1 });
  const errors: string[] = [];
  let totalVerifiedRecords = 0;
  let lastVerifiedBlockIndex = 0;
  let lastVerifiedBlockHash: string | null = null;

  let expectedPreviousHash = GENESIS_BLOCK_HASH;

  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    const expectedIndex = i;

    // 1. Check block sequence index
    if (block.blockIndex !== expectedIndex) {
      errors.push(`Block sequence error: Expected block #${expectedIndex}, found #${block.blockIndex}`);
    }

    // 2. Check continuous block hash linkage
    if (block.previousBlockHash !== expectedPreviousHash) {
      errors.push(
        `Hash chain broken at block #${block.blockIndex}: Expected previousBlockHash '${expectedPreviousHash.substring(0, 12)}...', got '${block.previousBlockHash.substring(0, 12)}...'`
      );
    }

    // 3. Fetch all records associated with this block
    const records = await AuditLog.find({ sealedBlockIndex: block.blockIndex }).sort({ _id: 1 });

    // 4. Verify record count
    if (records.length !== block.recordCount) {
      errors.push(
        `Record count mismatch at block #${block.blockIndex}: Block header declares ${block.recordCount} records, but found ${records.length} in database`
      );
    }

    if (records.length > 0) {
      // 5. Verify first and last record IDs
      const firstId = records[0]._id.toString();
      const lastId = records[records.length - 1]._id.toString();

      if (firstId !== block.firstRecordId.toString()) {
        errors.push(
          `Record boundary mismatch at block #${block.blockIndex}: Expected firstRecordId ${block.firstRecordId}, got ${firstId}`
        );
      }
      if (lastId !== block.lastRecordId.toString()) {
        errors.push(
          `Record boundary mismatch at block #${block.blockIndex}: Expected lastRecordId ${block.lastRecordId}, got ${lastId}`
        );
      }

      // 6. Recompute record hashes and Merkle root
      const recomputedHashes = records.map((r) => canonicalRecordHash(r));
      const recomputedMerkleRoot = computeMerkleRoot(recomputedHashes);

      if (recomputedMerkleRoot !== block.merkleRoot) {
        errors.push(
          `Tamper detected in block #${block.blockIndex}: Recomputed Merkle root does not match block header. One or more records modified or reordered.`
        );
      }

      // 7. Recompute block hash
      const recomputedHeader = {
        blockIndex: block.blockIndex,
        previousBlockHash: block.previousBlockHash,
        merkleRoot: block.merkleRoot,
        recordCount: block.recordCount,
        firstRecordId: block.firstRecordId.toString(),
        lastRecordId: block.lastRecordId.toString(),
        firstRecordTimestamp: block.firstRecordTimestamp.toISOString(),
        lastRecordTimestamp: block.lastRecordTimestamp.toISOString(),
      };
      const recomputedHash = computeBlockHash(recomputedHeader);

      if (recomputedHash !== block.blockHash) {
        errors.push(
          `Block header tamper detected at block #${block.blockIndex}: Recomputed blockHash '${recomputedHash}' != stored '${block.blockHash}'`
        );
      }

      totalVerifiedRecords += records.length;
    }

    expectedPreviousHash = block.blockHash;
    lastVerifiedBlockIndex = block.blockIndex;
    lastVerifiedBlockHash = block.blockHash;
  }

  // Check for orphaned records with sealedBlockIndex that has no corresponding AuditBlock
  const sealedBlockIndexes = blocks.map((b) => b.blockIndex);
  const orphanedRecordsCount = await AuditLog.countDocuments({
    sealedBlockIndex: { $exists: true, $ne: null, $nin: sealedBlockIndexes },
  });
  if (orphanedRecordsCount > 0) {
    errors.push(
      `Orphaned sealed records detected: ${orphanedRecordsCount} audit logs have sealedBlockIndex referencing non-existent blocks.`
    );
  }

  // Count unsealed historical / pending records
  const unsealedRecordsCount = await AuditLog.countDocuments({
    $or: [
      { sealedBlockIndex: { $exists: false } },
      { sealedBlockIndex: null },
    ],
  });

  const isValid = errors.length === 0;
  return {
    valid: isValid,
    isValid,
    tampered: !isValid,
    totalBlocks: blocks.length,
    blocksVerified: blocks.length,
    totalVerifiedRecords,
    recordsVerified: totalVerifiedRecords,
    unsealedRecordsCount,
    lastVerifiedBlockIndex,
    lastVerifiedBlockHash,
    errors,
  };
}

/**
 * Get a status summary of the audit ledger
 */
export async function getLedgerStatus() {
  const totalBlocks = await AuditBlock.countDocuments();
  const latestBlock = await AuditBlock.findOne().sort({ blockIndex: -1 });
  const sealedRecords = await AuditLog.countDocuments({
    sealedBlockIndex: { $exists: true, $ne: null },
  });
  const unsealedRecords = await AuditLog.countDocuments({
    $or: [{ sealedBlockIndex: { $exists: false } }, { sealedBlockIndex: null }],
  });

  return {
    totalBlocks,
    latestBlockIndex: latestBlock ? latestBlock.blockIndex : null,
    latestBlockHash: latestBlock ? latestBlock.blockHash : null,
    sealedRecords,
    unsealedRecords,
  };
}

