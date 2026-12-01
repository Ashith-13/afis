import mongoose from 'mongoose';
import crypto from 'crypto';
import { AuditLog } from '../models/AuditLog';
import { AuditBlock } from '../models/AuditBlock';
import {
  canonicalRecordHash,
  computeMerkleRoot,
  computeBlockHash,
  sealAuditRecords,
  verifyAuditLedger,
  getLedgerStatus,
  reconcileOrphanedSeals,
} from '../services/auditLedgerService';

function makeAuditLogData(overrides: Partial<any> = {}) {
  return {
    correlationId: crypto.randomUUID(),
    action: 'CREATE' as const,
    resource: 'FreightRequest',
    userId: '507f1f77bcf86cd799439011',
    userRole: 'operator',
    retentionCategory: 'standard' as const,
    timestamp: new Date(),
    ...overrides,
  };
}

describe('F13 Correction 10 — Cryptographic Audit Ledger & Tamper Detection', () => {
  beforeEach(async () => {
    await AuditLog.deleteMany({});
    await AuditBlock.deleteMany({});
  });

  describe('Part B.1: Deterministic Canonical Hashing & Merkle Trees', () => {
    it('produces identical canonical hashes regardless of JSON key ordering', () => {
      const fixedId = new mongoose.Types.ObjectId();
      const fixedDate = new Date('2026-10-13T12:00:00.000Z');

      const recordA = {
        _id: fixedId,
        action: 'UPDATE',
        resource: 'Wagon',
        userId: '507f1f77bcf86cd799439011',
        businessContext: { wagonNumber: 'W-100', location: 'NDLS' },
        timestamp: fixedDate,
      };

      const recordB = {
        timestamp: fixedDate,
        businessContext: { location: 'NDLS', wagonNumber: 'W-100' },
        resource: 'Wagon',
        action: 'UPDATE',
        userId: '507f1f77bcf86cd799439011',
        _id: fixedId,
      };

      const hashA = canonicalRecordHash(recordA);
      const hashB = canonicalRecordHash(recordB);

      expect(hashA).toBe(hashB);
      expect(hashA).toMatch(/^[a-f0-9]{64}$/);
    });

    it('excludes Mongoose internal fields (__v, sealedBlockIndex, sealedBlockHash) from hash', () => {
      const fixedId = new mongoose.Types.ObjectId();
      const base = {
        _id: fixedId,
        action: 'CREATE',
        resource: 'FreightRequest',
        resourceId: 'REQ-123',
        timestamp: new Date('2026-10-13T12:00:00.000Z'),
      };

      const withMetadata = {
        ...base,
        __v: 0,
        sealedBlockIndex: 42,
        sealedBlockHash: 'abc123def456',
      };

      expect(canonicalRecordHash(base)).toBe(canonicalRecordHash(withMetadata));
    });

    it('computes Merkle roots deterministically for odd and even leaf counts', () => {
      const leaf1 = crypto.createHash('sha256').update('leaf1').digest('hex');
      const leaf2 = crypto.createHash('sha256').update('leaf2').digest('hex');
      const leaf3 = crypto.createHash('sha256').update('leaf3').digest('hex');

      // 1 leaf
      const root1 = computeMerkleRoot([leaf1]);
      expect(root1).toBe(leaf1);

      // 2 leaves
      const root2 = computeMerkleRoot([leaf1, leaf2]);
      const expectedPair = crypto.createHash('sha256').update(leaf1 + leaf2).digest('hex');
      expect(root2).toBe(expectedPair);

      // 3 leaves (odd count duplicates last leaf)
      const root3 = computeMerkleRoot([leaf1, leaf2, leaf3]);
      expect(root3).toMatch(/^[a-f0-9]{64}$/);
      expect(root3).not.toEqual(root2);
    });
  });

  describe('Part B.2: Idempotent Ledger Sealing', () => {
    it('returns null and does not create blocks when no unsealed records exist', async () => {
      const result = await sealAuditRecords({ batchSize: 50 });
      expect(result).toBeNull();

      const blockCount = await AuditBlock.countDocuments();
      expect(blockCount).toBe(0);
    });

    it('seals unsealed records into a genesis block with 64 zeros as previousBlockHash', async () => {
      // Create 3 audit records
      const logs = await AuditLog.create([
        makeAuditLogData({ action: 'LOGIN', resource: 'User' }),
        makeAuditLogData({ action: 'CREATE', resource: 'FreightRequest', resourceId: 'F-1' }),
        makeAuditLogData({ action: 'LOGOUT', resource: 'User' }),
      ]);

      const block = await sealAuditRecords({ batchSize: 10 });
      expect(block).not.toBeNull();
      expect(block!.blockIndex).toBe(0);
      expect(block!.previousBlockHash).toBe('0'.repeat(64));
      expect(block!.recordCount).toBe(3);
      expect(block!.firstRecordId.toString()).toBe(logs[0]._id.toString());
      expect(block!.lastRecordId.toString()).toBe(logs[2]._id.toString());
      expect(block!.merkleRoot).toMatch(/^[a-f0-9]{64}$/);
      expect(block!.blockHash).toMatch(/^[a-f0-9]{64}$/);

      // Verify AuditLog entries are stamped with sealed metadata
      const updatedLogs = await AuditLog.find().sort({ _id: 1 });
      for (const log of updatedLogs) {
        expect(log.sealedBlockIndex).toBe(0);
        expect(log.sealedBlockHash).toBe(block!.blockHash);
      }
    });

    it('chains subsequent blocks cryptographically with previous block hash', async () => {
      // Batch 1
      await AuditLog.create([
        makeAuditLogData({ action: 'CREATE', resource: 'Wagon', resourceId: 'W1' }),
        makeAuditLogData({ action: 'CREATE', resource: 'Wagon', resourceId: 'W2' }),
      ]);

      const block0 = await sealAuditRecords({ batchSize: 2 });
      expect(block0).not.toBeNull();
      expect(block0!.blockIndex).toBe(0);

      // Batch 2
      await AuditLog.create([
        makeAuditLogData({ action: 'UPDATE', resource: 'Wagon', resourceId: 'W1' }),
        makeAuditLogData({ action: 'UPDATE', resource: 'Wagon', resourceId: 'W2' }),
      ]);

      const block1 = await sealAuditRecords({ batchSize: 2 });
      expect(block1).not.toBeNull();
      expect(block1!.blockIndex).toBe(1);
      expect(block1!.previousBlockHash).toBe(block0!.blockHash); // Chain linkage!

      const blocks = await AuditBlock.find().sort({ blockIndex: 1 });
      expect(blocks.length).toBe(2);
      expect(blocks[1].previousBlockHash).toBe(blocks[0].blockHash);
    });

    it('respects batchSize and leaves surplus records unsealed for the next run', async () => {
      await AuditLog.create([
        makeAuditLogData({ action: 'CREATE', resource: 'Wagon', resourceId: 'W1' }),
        makeAuditLogData({ action: 'CREATE', resource: 'Wagon', resourceId: 'W2' }),
        makeAuditLogData({ action: 'CREATE', resource: 'Wagon', resourceId: 'W3' }),
      ]);

      const block0 = await sealAuditRecords({ batchSize: 2 });
      expect(block0!.recordCount).toBe(2);

      const unsealedCount = await AuditLog.countDocuments({ sealedBlockIndex: { $exists: false } });
      expect(unsealedCount).toBe(1);

      const block1 = await sealAuditRecords({ batchSize: 2 });
      expect(block1!.recordCount).toBe(1);

      const remainingUnsealed = await AuditLog.countDocuments({ sealedBlockIndex: { $exists: false } });
      expect(remainingUnsealed).toBe(0);
    });
  });

  describe('Part B.3: Ledger Verification & Tamper Detection', () => {
    it('validates an intact blockchain successfully', async () => {
      await AuditLog.create([
        makeAuditLogData({ action: 'CREATE', resource: 'FreightRequest' }),
        makeAuditLogData({ action: 'UPDATE', resource: 'FreightRequest' }),
      ]);
      await sealAuditRecords({ batchSize: 5 });

      await AuditLog.create([
        makeAuditLogData({ action: 'APPROVE', resource: 'FreightRequest' }),
        makeAuditLogData({ action: 'UPDATE', resource: 'FreightRequest' }),
      ]);
      await sealAuditRecords({ batchSize: 5 });

      const report = await verifyAuditLedger();
      expect(report.isValid).toBe(true);
      expect(report.tampered).toBe(false);
      expect(report.blocksVerified).toBe(2);
      expect(report.recordsVerified).toBe(4);
      expect(report.errors).toHaveLength(0);
    });

    it('detects tampering when a sealed audit record is modified', async () => {
      const logs = await AuditLog.create([
        makeAuditLogData({ action: 'CREATE', resource: 'Alert', resourceId: 'ALT-1', businessContext: { station: 'NDLS' } }),
        makeAuditLogData({ action: 'UPDATE', resource: 'Alert', resourceId: 'ALT-2', businessContext: { station: 'CNB' } }),
      ]);

      await sealAuditRecords({ batchSize: 10 });

      // Malicious actor tampers with resourceId of sealed record
      await AuditLog.updateOne(
        { _id: logs[0]._id },
        { $set: { resourceId: 'ALT-TAMPERED' } }
      );

      const report = await verifyAuditLedger();
      expect(report.isValid).toBe(false);
      expect(report.tampered).toBe(true);
      expect(report.errors.some((e) => e.includes('Merkle root') || e.includes('Tamper detected'))).toBe(true);
    });

    it('detects tampering when a sealed audit record is deleted', async () => {
      const logs = await AuditLog.create([
        makeAuditLogData({ action: 'CREATE', resource: 'FreightRequest' }),
        makeAuditLogData({ action: 'DELETE', resource: 'FreightRequest' }),
      ]);

      await sealAuditRecords({ batchSize: 10 });

      // Malicious actor deletes record 1 to hide deletion
      await AuditLog.deleteOne({ _id: logs[1]._id });

      const report = await verifyAuditLedger();
      expect(report.isValid).toBe(false);
      expect(report.tampered).toBe(true);
      expect(
        report.errors.some((e) => e.includes('found 1') || e.includes('Record count mismatch'))
      ).toBe(true);
    });

    it('detects tampering when block hash chain is altered or broken', async () => {
      await AuditLog.create([makeAuditLogData({ action: 'CREATE', resource: 'User' })]);
      await sealAuditRecords({ batchSize: 10 });

      await AuditLog.create([makeAuditLogData({ action: 'LOGOUT', resource: 'User' })]);
      await sealAuditRecords({ batchSize: 10 });

      // Malicious actor alters block 1 previousBlockHash
      await AuditBlock.updateOne(
        { blockIndex: 1 },
        { $set: { previousBlockHash: 'deadbeef'.repeat(8) } }
      );

      const report = await verifyAuditLedger();
      expect(report.isValid).toBe(false);
      expect(report.tampered).toBe(true);
      expect(
        report.errors.some((e) => e.includes('Hash chain broken') || e.includes('Block hash mismatch'))
      ).toBe(true);
    });

    it('preserves and distinguishes unsealed/legacy records without failing verification', async () => {
      // Historical legacy records (e.g. before ledger feature was introduced)
      await AuditLog.create([
        makeAuditLogData({ action: 'OTHER', resource: 'LegacySystem' }),
        makeAuditLogData({ action: 'OTHER', resource: 'LegacySystem' }),
      ]);

      // Verification on zero blocks returns valid with 0 blocks verified
      const reportZero = await verifyAuditLedger();
      expect(reportZero.isValid).toBe(true);
      expect(reportZero.blocksVerified).toBe(0);

      // Now create and seal modern records
      await AuditLog.create([
        makeAuditLogData({ action: 'CREATE', resource: 'Wagon' }),
      ]);
      await sealAuditRecords({ batchSize: 10 });

      const status = await getLedgerStatus();
      expect(status.totalBlocks).toBe(1);
      expect(status.sealedRecords).toBe(3); // All 3 available got sealed into block 0
      expect(status.unsealedRecords).toBe(0);
    });

    it('detects tampering when an unauthorized record is fraudulently inserted into a sealed block', async () => {
      await AuditLog.create([
        makeAuditLogData({ action: 'CREATE', resource: 'Wagon', resourceId: 'WAG-1' }),
        makeAuditLogData({ action: 'UPDATE', resource: 'Wagon', resourceId: 'WAG-1' }),
      ]);
      await sealAuditRecords({ batchSize: 10 });

      // Malicious actor inserts a fake record claiming to be part of block 0
      await AuditLog.create(
        makeAuditLogData({
          action: 'DELETE',
          resource: 'Wagon',
          resourceId: 'WAG-1',
          sealedBlockIndex: 0,
          sealedBlockHash: 'fake-hash',
        })
      );

      const report = await verifyAuditLedger();
      expect(report.isValid).toBe(false);
      expect(report.tampered).toBe(true);
      expect(report.errors.some((e) => e.includes('Record count mismatch') || e.includes('boundary mismatch'))).toBe(true);
    });

    it('detects tampering when a block header hash is overwritten directly', async () => {
      await AuditLog.create([
        makeAuditLogData({ action: 'CREATE', resource: 'FreightRequest' }),
      ]);
      await sealAuditRecords({ batchSize: 10 });

      // Malicious actor tampers with stored blockHash
      await AuditBlock.updateOne(
        { blockIndex: 0 },
        { $set: { blockHash: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef' } }
      );

      const report = await verifyAuditLedger();
      expect(report.isValid).toBe(false);
      expect(report.tampered).toBe(true);
      expect(report.errors.some((e) => e.includes('Block header tamper detected'))).toBe(true);
    });
  });

  describe('Part B.4: Transactional Atomicity, Crash Consistency & Recovery', () => {
    it('rolls back record sealing metadata when AuditBlock creation fails (transactional atomicity)', async () => {
      await AuditLog.create([
        makeAuditLogData({ action: 'CREATE', resource: 'FreightRequest' }),
        makeAuditLogData({ action: 'UPDATE', resource: 'FreightRequest' }),
      ]);

      // Force AuditBlock.create to reject, simulating an unhandled disk/database failure
      jest.spyOn(AuditBlock, 'create').mockRejectedValueOnce(new Error('Simulated disk failure during block creation'));

      await expect(sealAuditRecords({ batchSize: 10 })).rejects.toThrow('Simulated disk failure during block creation');

      // Crucial: verify that transaction rolled back record modifications completely
      const logsAfterFailure = await AuditLog.find();
      expect(logsAfterFailure).toHaveLength(2);
      for (const log of logsAfterFailure) {
        expect(log.sealedBlockIndex).toBeUndefined();
        expect(log.sealedBlockHash).toBeUndefined();
      }

      // Zero blocks created
      const blockCount = await AuditBlock.countDocuments();
      expect(blockCount).toBe(0);
    });

    it('handles competing seal workers safely without creating duplicate blocks', async () => {
      await AuditLog.create([
        makeAuditLogData({ action: 'CREATE', resource: 'Wagon', resourceId: 'W1' }),
        makeAuditLogData({ action: 'CREATE', resource: 'Wagon', resourceId: 'W2' }),
      ]);

      // Execute two competing workers simultaneously
      const [res1, res2] = await Promise.all([
        sealAuditRecords({ batchSize: 2 }),
        sealAuditRecords({ batchSize: 2 }),
      ]);

      // Exactly one worker must succeed in sealing block 0; the other detects conflict and returns null
      const successfulBlocks = [res1, res2].filter(Boolean);
      expect(successfulBlocks).toHaveLength(1);
      expect(successfulBlocks[0]!.blockIndex).toBe(0);

      // Verify that database has exactly 1 block and all records belong to that block
      const blocks = await AuditBlock.find();
      expect(blocks).toHaveLength(1);
      expect(blocks[0].recordCount).toBe(2);

      const logs = await AuditLog.find();
      for (const log of logs) {
        expect(log.sealedBlockIndex).toBe(0);
        expect(log.sealedBlockHash).toBe(blocks[0].blockHash);
      }
    });

    it('detects orphaned records, recovers them cleanly, and verifies successfully on retry', async () => {
      // Simulate an unhandled crash from an external process where records have sealedBlockIndex=99
      // but no block #99 exists in AuditBlock
      const orphanedLogs = await AuditLog.create([
        {
          ...makeAuditLogData({ action: 'CREATE', resource: 'Alert' }),
          sealedBlockIndex: 99,
          sealedBlockHash: 'deadbeef'.repeat(8),
        },
        {
          ...makeAuditLogData({ action: 'UPDATE', resource: 'Alert' }),
          sealedBlockIndex: 99,
          sealedBlockHash: 'deadbeef'.repeat(8),
        },
      ]);

      // 1. Verification detects the orphaned records
      const reportBefore = await verifyAuditLedger();
      expect(reportBefore.isValid).toBe(false);
      expect(reportBefore.tampered).toBe(true);
      expect(
        reportBefore.errors.some((e) => e.includes('Orphaned sealed records detected'))
      ).toBe(true);

      // 2. Run reconciliation routine
      const reconciledCount = await reconcileOrphanedSeals();
      expect(reconciledCount).toBe(2);

      // Verify records are unsealed now
      const logsAfterReconcile = await AuditLog.find();
      for (const log of logsAfterReconcile) {
        expect(log.sealedBlockIndex).toBeUndefined();
        expect(log.sealedBlockHash).toBeUndefined();
      }

      // 3. Retry sealing: now succeeds cleanly in creating block #0
      const block = await sealAuditRecords({ batchSize: 10 });
      expect(block).not.toBeNull();
      expect(block!.blockIndex).toBe(0);
      expect(block!.recordCount).toBe(2);

      // 4. Verification passes cleanly after recovery
      const reportAfter = await verifyAuditLedger();
      expect(reportAfter.isValid).toBe(true);
      expect(reportAfter.tampered).toBe(false);
      expect(reportAfter.blocksVerified).toBe(1);
      expect(reportAfter.recordsVerified).toBe(2);
      expect(reportAfter.errors).toHaveLength(0);
    });
  });

  describe('Part B.5: Audit Ledger CLI Verification Contract', () => {
    it('produces complete verification summary metrics for the CLI', async () => {
      // 1. Create and seal 4 records across 2 blocks
      await AuditLog.create([
        makeAuditLogData({ action: 'CREATE', resource: 'Wagon' }),
        makeAuditLogData({ action: 'UPDATE', resource: 'Wagon' }),
      ]);
      await sealAuditRecords({ batchSize: 2 });

      await AuditLog.create([
        makeAuditLogData({ action: 'CREATE', resource: 'FreightRequest' }),
        makeAuditLogData({ action: 'APPROVE', resource: 'FreightRequest' }),
      ]);
      await sealAuditRecords({ batchSize: 2 });

      // Leave 1 record unsealed
      await AuditLog.create([
        makeAuditLogData({ action: 'CREATE', resource: 'Alert' }),
      ]);

      const result = await verifyAuditLedger();

      expect(result.valid).toBe(true);
      expect(result.isValid).toBe(true);
      expect(result.tampered).toBe(false);
      expect(result.totalBlocks).toBe(2);
      expect(result.blocksVerified).toBe(2);
      expect(result.totalVerifiedRecords).toBe(4);
      expect(result.recordsVerified).toBe(4);
      expect(result.unsealedRecordsCount).toBe(1);
      expect(result.lastVerifiedBlockIndex).toBe(1);
      expect(result.lastVerifiedBlockHash).toMatch(/^[a-f0-9]{64}$/);
      expect(result.errors).toHaveLength(0);
    });
  });
});
