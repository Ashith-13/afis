import mongoose from 'mongoose';
import logger from '../utils/logger';
import env from './env';

interface MongoDBConfig {
  uri: string;
  options: mongoose.ConnectOptions;
}

function extractDatabaseName(uri: string): string | null {
  try {
    const parsed = new URL(uri);
    const db = parsed.pathname.replace(/^\//, '').split('?')[0].trim();
    return db.length > 0 ? db : null;
  } catch {
    return null;
  }
}

function getMongoDBConfig(): MongoDBConfig {
  const isProduction = env.NODE_ENV === 'production';
  const mongoUri = env.MONGODB_URI;

  // Base options for all environments
  const baseOptions: mongoose.ConnectOptions = {
    // Connection Pooling
    maxPoolSize: isProduction ? 50 : 10,
    minPoolSize: isProduction ? 10 : 2,
    maxIdleTimeMS: 30000, // Close connections after 30s of inactivity

    // Timeouts
    serverSelectionTimeoutMS: 10000, // How long to try selecting a server
    socketTimeoutMS: 45000, // How long a send/receive can take before timing out
    connectTimeoutMS: 10000, // Initial connection timeout

    // Retry Logic
    retryWrites: true,
    retryReads: true,

    // Compression (reduces network bandwidth)
    compressors: ['zlib'], // or 'snappy', 'zstd'

    // Write Concern
    w: 'majority',
    wtimeoutMS: 5000,

    // Read Preference (for replica sets)
    readPreference: isProduction ? 'secondaryPreferred' : 'primary',

    // Heartbeat
    heartbeatFrequencyMS: 10000, // Check server health every 10s
  };

  // Ensure database name is explicitly configured so connections never default to 'test'
  const specifiedDb = extractDatabaseName(mongoUri);
  if (!specifiedDb) {
    const defaultDb = process.env.MONGODB_DATABASE || 'afis_dev';
    (baseOptions as any).dbName = defaultDb;
    logger.warn(`No MongoDB database specified in MONGODB_URI path; defaulting database to "${defaultDb}".`);
  }

  // Production-specific options
  if (isProduction) {
    // TLS/SSL Configuration for Atlas or self-hosted with TLS
    if (env.MONGODB_TLS === 'true' || mongoUri.includes('mongodb+srv://')) {
      (baseOptions as any).tls = true;
      (baseOptions as any).tlsAllowInvalidCertificates = false;
      (baseOptions as any).tlsAllowInvalidHostnames = false;

      // If using certificate files
      if (env.MONGODB_TLS_CA_FILE) {
        const fs = require('fs');
        (baseOptions as any).tlsCAFile = env.MONGODB_TLS_CA_FILE;
      }
      if (env.MONGODB_TLS_CERT_FILE && env.MONGODB_TLS_KEY_FILE) {
        (baseOptions as any).tlsCertificateKeyFile = env.MONGODB_TLS_CERT_FILE;
      }
    }

    // Replica Set Configuration
    if (env.MONGODB_REPLICA_SET) {
      (baseOptions as any).replicaSet = env.MONGODB_REPLICA_SET;
    }

    // Authentication Database (if different from default)
    if (env.MONGODB_AUTH_SOURCE) {
      (baseOptions as any).authSource = env.MONGODB_AUTH_SOURCE;
    }

    // Max Staleness for secondary reads (90 seconds default, can increase)
    (baseOptions as any).maxStalenessSeconds = 120;
  }

  // Development-specific options
  if (!isProduction) {
    // More verbose logging in development
    mongoose.set('debug', env.MONGODB_DEBUG === true);

    // Allow invalid certificates in dev (for local MongoDB with self-signed certs)
    if (mongoUri.includes('mongodb+srv://') || env.MONGODB_TLS === 'true') {
      (baseOptions as any).tlsAllowInvalidCertificates = true;
    }
  }

  return { uri: mongoUri, options: baseOptions };
}

// Ensure all Mongoose sessions default transactions to readPreference: 'primary',
// preventing MongoTransactionError when connection-level readPreference is 'secondaryPreferred'.
const originalStartSession = mongoose.Connection.prototype.startSession;
(mongoose.Connection.prototype as any).startSession = function (options?: any) {
  const mergedOptions = {
    ...options,
    defaultTransactionOptions: {
      readPreference: 'primary',
      ...options?.defaultTransactionOptions,
    },
  };
  return originalStartSession.call(this, mergedOptions);
};

export class UnsupportedTopologyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsupportedTopologyError';
  }
}

/**
 * Validate that the connected MongoDB deployment supports multi-document ACID transactions.
 * Uses a safe, minimal capability probe compatible with Replica Sets and Sharded Clusters (mongos).
 * Does not rely on administrative commands like replSetGetStatus which fail under restricted roles.
 * Never modifies or persists business data.
 */
export const validateTransactionTopology = async (
  connection: mongoose.Connection = mongoose.connection
): Promise<void> => {
  let session: mongoose.ClientSession | null = null;
  try {
    session = await connection.startSession({
      defaultTransactionOptions: {
        readPreference: 'primary',
      },
    });
    session.startTransaction({ readPreference: 'primary' });

    let timeoutId: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        connection.collection('users').findOne({}, { session, readPreference: 'primary' }),
        new Promise((_, reject) => {
          timeoutId = setTimeout(
            () => reject(new Error('Transaction topology probe timed out after 5000ms')),
            5000
          );
        }),
      ]);
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }

    await session.abortTransaction();
  } catch (error: any) {
    const isTxUnsupported =
      error.code === 20 ||
      error.message?.includes('Transaction numbers are only allowed') ||
      error.message?.includes('transactions are not supported') ||
      error.message?.includes('replica set member or mongos');

    if (isTxUnsupported) {
      const diagnostic =
        'FATAL: MongoDB deployment topology does not support multi-document ACID transactions. ' +
        'AFIS production requires a replica set or sharded cluster to guarantee transactional safety ' +
        'for wagon allocations and audit logging.';
      logger.error(diagnostic);
      throw new UnsupportedTopologyError(diagnostic);
    }

    logger.error(`Failed to validate MongoDB transaction capability: ${error.message}`);
    throw error;
  } finally {
    if (session) {
      try {
        if (session.inTransaction()) {
          await session.abortTransaction();
        }
      } catch {
        // Safe ignore on cleanup
      }
      try {
        await session.endSession();
      } catch {
        // Safe ignore on cleanup
      }
    }
  }
};

const connectDB = async (): Promise<void> => {
  try {
    const { uri, options } = getMongoDBConfig();

    const conn = await mongoose.connect(uri, options);

    logger.info(`MongoDB Connected: ${conn.connection.host}`);
    logger.info(`Database: ${conn.connection.name}`);
    logger.info(`Ready State: ${conn.connection.readyState}`);
    logger.info(`Pool Size: ${options.maxPoolSize}`);

    // Connection Event Handlers
    mongoose.connection.on('connected', () => {
      logger.info('Mongoose connected to MongoDB');
    });

    mongoose.connection.on('error', (err) => {
      logger.error(`MongoDB connection error: ${err}`);
    });

    mongoose.connection.on('disconnected', () => {
      logger.warn('Mongoose disconnected from MongoDB');
    });

    mongoose.connection.on('reconnected', () => {
      logger.info('Mongoose reconnected to MongoDB');
    });

    // Handle process termination
    process.on('SIGINT', async () => {
      await mongoose.connection.close();
      logger.info('Mongoose connection closed due to app termination');
      process.exit(0);
    });

    // Validate transaction topology in production before accepting traffic or starting jobs
    if (env.NODE_ENV === 'production') {
      await validateTransactionTopology();
      logger.info('MongoDB transaction topology validated successfully: Replica Set multi-document transactions enabled.');
    }

    // Monitor connection pool (production only)
    if (env.NODE_ENV === 'production') {
      setInterval(() => {
        const pool = (mongoose.connection as any).client?.topology?.s?.connectionPool;
        if (pool) {
          const available = pool.availableConnections?.length || 0;
          const inUse = pool.inUseConnections?.length || 0;
          const waiting = pool.waitQueue?.length || 0;
          logger.debug(`MongoDB connection pool status - Available: ${available}, InUse: ${inUse}, Waiting: ${waiting}`);
        }
      }, 60000); // Log every minute
    }

  } catch (error) {
    logger.error('Failed to connect to MongoDB:', error);
    process.exit(1);
  }
};

// Graceful shutdown helper
export const gracefulShutdown = async (): Promise<void> => {
  try {
    await mongoose.connection.close();
    logger.info('MongoDB connection closed gracefully');
  } catch (error) {
    logger.error('Error closing MongoDB connection:', error);
  }
};

// Health check for MongoDB
export const checkMongoHealth = async (): Promise<{ healthy: boolean; latency?: number; error?: string; replicaSet?: any }> => {
  try {
    const start = Date.now();
    await mongoose.connection.db?.admin().ping();
    const latency = Date.now() - start;

    // Get replica set status
    let replicaSetStatus = null;
    try {
      const rsStatus = await mongoose.connection.db?.admin().command({ replSetGetStatus: 1 });
      replicaSetStatus = {
        set: rsStatus?.set,
        myState: rsStatus?.myState,
        members: rsStatus?.members?.map((m: any) => ({
          name: m.name,
          stateStr: m.stateStr,
          health: m.health,
          optimeDate: m.optimeDate,
          lastHeartbeat: m.lastHeartbeat,
        })) || [],
      };
    } catch {
      // Not a replica set or command failed
    }

    return { healthy: true, latency, replicaSet: replicaSetStatus };
  } catch (error: any) {
    return { healthy: false, error: error.message };
  }
};

// Connection pool statistics
export const getConnectionPoolStats = async (): Promise<{ available: number; inUse: number; waiting: number; maxPoolSize: number } | null> => {
  try {
    const pool = (mongoose.connection as any).client?.topology?.s?.connectionPool;
    if (pool) {
      const available = pool.availableConnections?.length || 0;
      const inUse = pool.inUseConnections?.length || 0;
      const waiting = pool.waitQueue?.length || 0;
      const maxPoolSize = pool.maxPoolSize || 50;
      return { available, inUse, waiting, maxPoolSize };
    }
    return null;
  } catch (error) {
    logger.warn('Failed to get connection pool stats:', error);
    return null;
  }
};

export default connectDB;