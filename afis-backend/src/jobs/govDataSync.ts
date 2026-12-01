/**
 * govDataSync.ts
 * Scheduled job to fetch and sync government data from data.gov.in
 * Runs daily at 2 AM to update freight statistics
 */
import cron from 'node-cron';
import { syncFreightData, syncStationLoadingData } from '../services/dataGovInService';
import { retrainDemandModel } from '../services/demandPredictionService';
import logger from '../utils/logger';
import env from '../config/env';

let syncInProgress = false;

/**
 * Run the full government data sync
 */
export async function runGovDataSync(): Promise<void> {
  if (syncInProgress) {
    logger.warn('Government data sync already in progress, skipping');
    return;
  }

  syncInProgress = true;
  const startTime = Date.now();

  try {
    logger.info('=== Starting scheduled government data sync ===');

    // Sync freight traffic data
    const freightResult = await syncFreightData();
    logger.info(`Freight data sync: ${freightResult.fetched} fetched, ${freightResult.stored} stored`);

    // Sync station loading data (if resource configured)
    const stationResult = await syncStationLoadingData();
    logger.info(`Station loading sync: ${stationResult.fetched} fetched, ${stationResult.stored} stored`);

    // Trigger demand prediction model retraining with new data
    if (freightResult.stored > 0 || stationResult.stored > 0) {
      logger.info('New data available, triggering demand model retraining...');
      await retrainDemandModel();
      logger.info('Demand model retraining completed');
    }

    const duration = Date.now() - startTime;
    logger.info(`=== Government data sync completed in ${duration}ms ===`);
  } catch (error: any) {
    // FIX: never pass a raw Error/axios-error object straight into the logger.
    // axios errors carry a reference to Node's http.Agent, which contains
    // circular references (agent -> sockets -> request -> agent -> ...).
    // Winston's printf format JSON.stringifies its metadata, which throws
    // "TypeError: Converting circular structure to JSON" and crashes the
    // whole process — silently swallowing the real error in the process.
    // Log only the safe, serializable parts instead.
    logger.error('Government data sync failed:', {
      message: error?.message,
      status: error?.response?.status,
      code: error?.code,
      stack: error?.stack,
    });
  } finally {
    syncInProgress = false;
  }
}

/**
 * Manual sync trigger (for API endpoint)
 */
export async function triggerManualSync(): Promise<{ success: boolean; message: string }> {
  if (syncInProgress) {
    return { success: false, message: 'Sync already in progress' };
  }

  // Run async, don't await
  runGovDataSync().catch(err => logger.error('Manual sync failed:', { message: err?.message, stack: err?.stack }));

  return { success: true, message: 'Sync triggered successfully' };
}

/**
 * Initialize the scheduled cron job
 * Runs daily at 2:00 AM
 */
export function initGovDataSyncJob(): void {
  // Schedule: "0 2 * * *" = daily at 2:00 AM
  const cronExpression = env.GOV_DATA_SYNC_CRON;

  cron.schedule(cronExpression, async () => {
    await runGovDataSync();
  }, {
    scheduled: true,
    timezone: 'Asia/Kolkata',
  });

  logger.info(`Government data sync job scheduled: ${cronExpression} (Asia/Kolkata)`);
}

/**
 * Run sync immediately on startup (optional)
 */
export async function runInitialSync(): Promise<void> {
  logger.info('Running initial government data sync on startup...');
  await runGovDataSync();
}

export default {
  runGovDataSync,
  triggerManualSync,
  initGovDataSyncJob,
  runInitialSync,
};