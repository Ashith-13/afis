/**
 * createIndexes.ts
 * Database migration script to create production indexes for AFIS
 * Run with: npx ts-node src/migrations/createIndexes.ts
 */

import mongoose from 'mongoose';
import connectDB from '../config/database';
import logger from '../utils/logger';

const createIndexes = async (): Promise<void> => {
  try {
    await connectDB();

    const db = mongoose.connection.db;
    if (!db) throw new Error('Database connection not established');

    // ============================================
    // FREIGHT REQUEST INDEXES
    // ============================================
    await db.collection('freightrequests').createIndexes([
      // User's requests by status
      { key: { userId: 1, status: 1, createdAt: -1 }, name: 'idx_user_status_created' },
      // Route-based queries
      { key: { sourceStation: 1, destinationStation: 1, status: 1 }, name: 'idx_route_status' },
      // Operator dashboard - pending approvals
      { key: { status: 1, createdAt: -1 }, name: 'idx_status_created' },
      // Commodity analytics
      { key: { commodityType: 1, createdAt: -1 }, name: 'idx_commodity_created' },
      // Text search for PNR/tracking
      { key: { 'trackingEvents.event': 'text', operatorNotes: 'text' }, name: 'idx_text_search' },
    ]);
    logger.info('Created FreightRequest indexes');

    // ============================================
    // WAGON INDEXES
    // ============================================
    await db.collection('wagons').createIndexes([
      // Unique wagon number
      { key: { wagonNumber: 1 }, unique: true, name: 'idx_wagon_number_unique' },
      // Location-based queries (for live tracking)
      { key: { currentLocation: 1, status: 1 }, name: 'idx_location_status' },
      // Rake assignment
      { key: { assignedRake: 1, status: 1 }, name: 'idx_rake_status' },
      // Maintenance scheduling
      { key: { nextMaintenance: 1, status: 1 }, name: 'idx_maintenance_status' },
      // Type-based queries
      { key: { wagonType: 1, status: 1 }, name: 'idx_type_status' },
    ]);
    logger.info('Created Wagon indexes');

    // ============================================
    // RAKE INDEXES
    // ============================================
    await db.collection('rakes').createIndexes([
      // Unique rake number
      { key: { rakeNumber: 1 }, unique: true, name: 'idx_rake_number_unique' },
      // Status-based queries
      { key: { status: 1, createdAt: -1 }, name: 'idx_status_created' },
      // Formation queries
      { key: { sourceStation: 1, destinationStation: 1, status: 1 }, name: 'idx_route_status' },
      // Freight request reference
      { key: { freightRequestId: 1 }, name: 'idx_freight_request' },
    ]);
    logger.info('Created Rake indexes');

    // ============================================
    // ROUTE INDEXES
    // ============================================
    await db.collection('routes').createIndexes([
      // Source-destination lookup (most common query)
      { key: { source: 1, destination: 1, isActive: 1 }, unique: true, name: 'idx_route_unique_active' },
      // Active routes by source
      { key: { source: 1, isActive: 1 }, name: 'idx_source_active' },
      // Distance-based queries
      { key: { totalDistance: 1 }, name: 'idx_distance' },
    ]);
    logger.info('Created Route indexes');

    // ============================================
    // ANALYTICS INDEXES
    // ============================================
    await db.collection('analytics').createIndexes([
      // Station + commodity + time series (primary query pattern)
      { key: { station: 1, commodity: 1, year: -1, monthIndex: -1 }, name: 'idx_station_commodity_time' },
      // Source-based queries (data.gov.in, IRCTC, etc.)
      { key: { source: 1, year: -1, monthIndex: -1 }, name: 'idx_source_time' },
      // Commodity trend analysis
      { key: { commodity: 1, year: -1, monthIndex: -1 }, name: 'idx_commodity_time' },
      // Zone/region analysis
      { key: { zone: 1, year: -1 }, name: 'idx_zone_time' },
      // Demand prediction training data
      { key: { actualDemand: 1, predictedDemand: 1 }, name: 'idx_demand_accuracy' },
    ]);
    logger.info('Created Analytics indexes');

    // ============================================
    // ALERT INDEXES
    // ============================================
    await db.collection('alerts').createIndexes([
      // Severity + time (dashboard queries)
      { key: { severity: 1, createdAt: -1 }, name: 'idx_severity_created' },
      // Acknowledgment status
      { key: { acknowledged: 1, createdAt: -1 }, name: 'idx_acknowledged_created' },
      // Related entity (wagon, route, freight)
      { key: { relatedEntityType: 1, relatedEntityId: 1 }, name: 'idx_related_entity' },
      // TTL index - auto-expire acknowledged alerts after 30 days
      { key: { createdAt: 1 }, expireAfterSeconds: 30 * 24 * 60 * 60, name: 'idx_ttl_30d' },
    ]);
    logger.info('Created Alert indexes');

    // ============================================
    // USER INDEXES
    // ============================================
    await db.collection('users').createIndexes([
      // Email unique (already exists from schema)
      // Role-based queries
      { key: { role: 1, isActive: 1 }, name: 'idx_role_active' },
      // Last login for inactive user cleanup
      { key: { lastLogin: 1 }, name: 'idx_last_login' },
    ]);
    logger.info('Created User indexes');

    // ============================================
    // TTL INDEXES FOR TRACKING EVENTS
    // ============================================
    // Auto-expire tracking events older than 90 days
    await db.collection('freightrequests').createIndex(
      { 'trackingEvents.timestamp': 1 },
      { expireAfterSeconds: 90 * 24 * 60 * 60, name: 'idx_tracking_ttl_90d' }
    );
    logger.info('Created FreightRequest tracking events TTL index (90 days)');

    logger.info('All production indexes created successfully!');
  } catch (error) {
    logger.error('Failed to create indexes:', error);
    throw error;
  } finally {
    await mongoose.connection.close();
  }
};

// Run if executed directly
if (require.main === module) {
  createIndexes()
    .then(() => {
      logger.info('Migration completed successfully');
      process.exit(0);
    })
    .catch((err) => {
      logger.error('Migration failed:', err);
      process.exit(1);
    });
}

export default createIndexes;