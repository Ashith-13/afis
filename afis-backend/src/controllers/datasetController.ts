/**
 * /api/datasets: the dataset registry, the published historical freight statistics and the
 * availability of external providers. Read-only; imports and publication are done with the
 * dataset CLI (scripts/datasets-cli.ts), not over HTTP.
 */
import { Request, Response, NextFunction } from 'express';
import DatasetImportRun from '../models/DatasetImportRun';
import { sendError, sendSuccess } from '../utils/apiResponse';
import { listDatasets } from '../services/datasets/importer';
import { findDataset } from '../services/datasets/registry';
import { freightHistory } from '../services/datasets/history';
import { nationalCoverage, providerStatuses } from '../services/providers';

const privateCache = (res: Response, seconds: number) => res.set('Cache-Control', `private, max-age=${seconds}`);

/** GET /api/datasets — every registered dataset and data source with its state in this database. */
export const listDatasetsController = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    privateCache(res, 60);
    sendSuccess(res, { datasets: await listDatasets() });
  } catch (e) { next(e); }
};

/** GET /api/datasets/history/freight — published historical freight series with their sources. */
export const freightHistoryController = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    privateCache(res, 300);
    sendSuccess(res, await freightHistory());
  } catch (e) { next(e); }
};

/** GET /api/datasets/providers — availability of the external data providers (no secrets). */
export const providersController = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    privateCache(res, 60);
    sendSuccess(res, { providers: await providerStatuses(), nationalCoverage: nationalCoverage(), checkedAt: new Date().toISOString() });
  } catch (e) { next(e); }
};

/** GET /api/datasets/:id/runs — import and verification history (operators). */
export const datasetRunsController = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    if (!findDataset(req.params.id)) { sendError(res, 'Unknown dataset.', 404); return; }
    const runs = await DatasetImportRun.find({ datasetId: req.params.id }).sort({ startedAt: -1 }).limit(20).lean();
    sendSuccess(res, {
      runs: runs.map((r) => ({
        id: String(r._id), kind: r.kind, trigger: r.trigger, status: r.status, startedAt: r.startedAt, finishedAt: r.finishedAt,
        file: r.file, counts: r.counts, errors: r.errorMessages, warnings: r.warnings,
      })),
    });
  } catch (e) { next(e); }
};
