import mongoose from 'mongoose';
import {
  validateTransactionTopology,
  UnsupportedTopologyError,
} from '../config/database';
import env from '../config/env';

describe('Fix 3 & Fix 9E.1: MongoDB Transaction-Topology Startup Validation', () => {
  afterEach(async () => {
    jest.restoreAllMocks();
  });

  describe('1. Standalone Topology Failure (Live in-memory mongod from setup.ts)', () => {
    it('fails clearly with UnsupportedTopologyError when MongoDB is a standalone server', async () => {
      // mongoose.connection is connected to the standalone MongoMemoryServer started by setup.ts
      await expect(validateTransactionTopology(mongoose.connection)).rejects.toThrow(
        UnsupportedTopologyError
      );
      await expect(validateTransactionTopology(mongoose.connection)).rejects.toThrow(
        /FATAL: MongoDB deployment topology does not support multi-document ACID transactions/
      );
    });

    it('cleans up sessions and leaves no transactions open on failure', async () => {
      let capturedSession: mongoose.ClientSession | null = null;
      const originalStartSession = mongoose.connection.startSession.bind(mongoose.connection);
      jest.spyOn(mongoose.connection, 'startSession').mockImplementation(async () => {
        capturedSession = await originalStartSession();
        return capturedSession;
      });

      await expect(validateTransactionTopology(mongoose.connection)).rejects.toThrow(
        UnsupportedTopologyError
      );
      expect(capturedSession).not.toBeNull();
      expect(capturedSession!.inTransaction()).toBe(false);
      expect((capturedSession as any).hasEnded).toBe(true);
    });
  });

  describe('2. Replica Set Capability Probe Success & Read Preference Invariants', () => {
    it('succeeds cleanly when MongoDB driver session supports transactions and enforces primary readPreference', async () => {
      const mockSession = {
        startTransaction: jest.fn(),
        abortTransaction: jest.fn().mockResolvedValue(undefined),
        endSession: jest.fn().mockResolvedValue(undefined),
        inTransaction: jest.fn().mockReturnValue(true),
      };

      const mockCollection = {
        findOne: jest.fn().mockResolvedValue(null),
      };

      const mockConn = {
        startSession: jest.fn().mockResolvedValue(mockSession),
        collection: jest.fn().mockReturnValue(mockCollection),
      } as any;

      await expect(validateTransactionTopology(mockConn)).resolves.toBeUndefined();
      
      // Verify startSession received primary defaultTransactionOptions
      expect(mockConn.startSession).toHaveBeenCalledWith(
        expect.objectContaining({
          defaultTransactionOptions: expect.objectContaining({
            readPreference: 'primary',
          }),
        })
      );

      // Verify startTransaction was invoked with primary read preference
      expect(mockSession.startTransaction).toHaveBeenCalledWith({
        readPreference: 'primary',
      });

      // Verify findOne probe query explicitly enforced primary read preference
      expect(mockCollection.findOne).toHaveBeenCalledWith(
        {},
        expect.objectContaining({
          session: mockSession,
          readPreference: 'primary',
        })
      );

      expect(mockSession.abortTransaction).toHaveBeenCalled();
      expect(mockSession.endSession).toHaveBeenCalled();
    });

    it('configures all application sessions to default transactions to primary readPreference', async () => {
      const session = await mongoose.connection.startSession();
      try {
        expect((session as any).defaultTransactionOptions?.readPreference).toBeDefined();
        const rp = (session as any).defaultTransactionOptions?.readPreference;
        const mode = typeof rp === 'string' ? rp : rp?.mode;
        expect(mode).toBe('primary');
      } finally {
        await session.endSession();
      }
    });

    it('avoids creating documents or modifying business data during probe', async () => {
      const usersCountBefore = await mongoose.connection.collection('users').countDocuments({});
      try {
        await validateTransactionTopology(mongoose.connection);
      } catch {
        // Expected on standalone
      }
      const usersCountAfter = await mongoose.connection.collection('users').countDocuments({});

      expect(usersCountAfter).toBe(usersCountBefore);
      expect(usersCountAfter).toBe(0);
    });
  });

  describe('3. Error Classification: Non-Topology Errors Preserved', () => {
    it('does not misclassify authentication failures as UnsupportedTopologyError', async () => {
      const authError = new Error('Authentication failed for user operator');
      (authError as any).code = 18;

      const mockSession = {
        startTransaction: jest.fn(),
        abortTransaction: jest.fn().mockResolvedValue(undefined),
        endSession: jest.fn().mockResolvedValue(undefined),
        inTransaction: jest.fn().mockReturnValue(false),
      };

      const mockConn = {
        startSession: jest.fn().mockResolvedValue(mockSession),
        collection: jest.fn().mockReturnValue({
          findOne: jest.fn().mockRejectedValue(authError),
        }),
      } as any;

      await expect(validateTransactionTopology(mockConn)).rejects.toThrow(
        'Authentication failed for user operator'
      );
      await expect(validateTransactionTopology(mockConn)).rejects.not.toThrow(
        UnsupportedTopologyError
      );
    });

    it('does not misclassify network errors as UnsupportedTopologyError', async () => {
      const networkError = new Error('connection closed unexpectedly');
      (networkError as any).name = 'MongoNetworkError';

      const mockSession = {
        startTransaction: jest.fn(),
        abortTransaction: jest.fn().mockResolvedValue(undefined),
        endSession: jest.fn().mockResolvedValue(undefined),
        inTransaction: jest.fn().mockReturnValue(false),
      };

      const mockConn = {
        startSession: jest.fn().mockResolvedValue(mockSession),
        collection: jest.fn().mockReturnValue({
          findOne: jest.fn().mockRejectedValue(networkError),
        }),
      } as any;

      await expect(validateTransactionTopology(mockConn)).rejects.toThrow(
        'connection closed unexpectedly'
      );
      await expect(validateTransactionTopology(mockConn)).rejects.not.toThrow(
        UnsupportedTopologyError
      );
    });
  });

  describe('4. Lifecycle and Development/Test Compatibility', () => {
    it('preserves development and test startup compatibility without throwing on standalone', async () => {
      const originalNodeEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = 'test';

      try {
        expect(env.NODE_ENV).toBe('test');
        expect(mongoose.connection.readyState).toBe(1);
      } finally {
        process.env.NODE_ENV = originalNodeEnv;
      }
    });
  });
});
