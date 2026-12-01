import { Request, Response, NextFunction } from 'express';
import FreightRequest from '../models/FreightRequest';
import HistoricalFreightStat from '../models/HistoricalFreightStat';
import { findDataset } from '../services/datasets/registry';
import Wagon from '../models/Wagon';
import Route from '../models/Route';
import Alert from '../models/Alert';
import Rake from '../models/Rake';
import { sendSuccess } from '../utils/apiResponse';

/**
 * @openapi
 * /api/analytics/dashboard:
 *   get:
 *     tags:
 *       - Analytics
 *     summary: Get comprehensive dashboard analytics
 *     description: Returns KPIs and trends from AFIS records, plus the latest published historical Indian Railways statistics (data.gov.in files; not live)
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Dashboard analytics retrieved
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/ApiResponse'
 *                 - type: object
 *                   properties:
 *                     data:
 *                       type: object
 *                       properties:
 *                         kpi:
 *                           type: object
 *                           properties:
 *                             totalFreightRequests:
 *                               type: integer
 *                             pendingApprovals:
 *                               type: integer
 *                             activeShipments:
 *                               type: integer
 *                             approvedShipments:
 *                               type: integer
 *                             deliveredThisMonth:
 *                               type: integer
 *                               description: Delivered freight requests with verified delivery within the current calendar month (Asia/Kolkata)
 *                             wagonUtilizationRate:
 *                               type: string
 *                             totalWagons:
 *                               type: integer
 *                             activeAlerts:
 *                               type: integer
 *                             criticalAlerts:
 *                               type: integer
 *                             onTimeDeliveryRate:
 *                               type: string
 *                               nullable: true
 *                               description: On-time delivery rate percentage measured against the operator-assigned estimatedDelivery deadline (null if zero eligible completed deliveries exist). Reflects operational performance against scheduled deadlines rather than an immutable legal SLA contract.
 *                             eligibleDeliveries:
 *                               type: integer
 *                               description: Count of completed deliveries with both actual delivery timestamp and promised deadline
 *                             onTimeDeliveries:
 *                               type: integer
 *                               description: Count of eligible deliveries completed on or before promised deadline
 *                             excludedDeliveriesMissingEvidence:
 *                               type: integer
 *                               description: Count of completed deliveries excluded due to missing delivery timestamp or missing deadline
 *                             routeHealthRate:
 *                               type: string
 *                               nullable: true
 *                               description: Percentage of active vs delayed routes (separate from freight delivery rate)
 *                         freightStatusBreakdown:
 *                           type: array
 *                         wagonUtilization:
 *                           type: object
 *                         routeStats:
 *                           type: array
 *                         alertSeverityBreakdown:
 *                           type: array
 *                         monthlyTrend:
 *                           type: array
 *                         topCommodities:
 *                           type: array
 *                         govData:
 *                           type: object
 *                         dataSource:
 *                           type: string
 *                         generatedAt:
 *                           type: string
 *                           format: date-time
 *       401:
 *         description: Unauthorized
 *       500:
 *         description: Internal server error
 */
// ─── Published historical freight statistics (data.gov.in files) ───────────────
// The dashboard used to call data.gov.in resource 9ef84268-… (the Mandi commodity-price dataset,
// not railway data) and 63b04cae-… (no specification on data.gov.in), labelling the answers as
// official IR statistics. It now reports the latest published national figures that were imported
// and validated from registered files, with their source; historical, never live.
async function publishedFreightStats(): Promise<{ records: any[]; source: string } | null> {
  const rows = await HistoricalFreightStat.find({
    stage: 'published', scope: 'national', metric: { $in: ['freight_loading', 'freight_revenue'] },
  }).sort({ periodStart: -1 }).lean();
  if (!rows.length) return null;
  const latest = new Map<string, (typeof rows)[number]>();
  for (const r of rows) {
    const k = `${r.datasetId}|${r.metric}|${r.isPublishedTotal}`;
    if (!latest.has(k)) latest.set(k, r);
  }
  return {
    records: [...latest.values()].map((r) => {
      const d = findDataset(r.datasetId);
      return {
        datasetId: r.datasetId, title: d?.title, reference: d?.source.reference, metric: r.metric, unit: r.unit,
        period: r.periodLabel, value: r.value, valueStatus: r.valueStatus,
      };
    }),
    source: 'Rajya Sabha answers on data.gov.in, imported from registered files (historical, not live)',
  };
}

// ─── Operational KPI Helpers ──────────────────────────────────────────────────

/**
 * Calculate the half-open interval [startOfMonth, startOfNextMonth) for a given reference date
 * in the application's target timezone (default Asia/Kolkata, UTC+05:30).
 */
export function getCalendarMonthBounds(
  referenceDate: Date = new Date(),
  timeZone: string = 'Asia/Kolkata'
): { startOfMonth: Date; startOfNextMonth: Date } {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
  });
  const parts = formatter.formatToParts(referenceDate);
  const year = parseInt(parts.find((p) => p.type === 'year')!.value, 10);
  const month = parseInt(parts.find((p) => p.type === 'month')!.value, 10); // 1-12

  // Asia/Kolkata is UTC+05:30 with no daylight saving time (offset = 330 minutes)
  const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

  const startOfMonthUtcMs = Date.UTC(year, month - 1, 1, 0, 0, 0, 0) - IST_OFFSET_MS;
  const startOfNextMonthUtcMs =
    Date.UTC(month === 12 ? year + 1 : year, month === 12 ? 0 : month, 1, 0, 0, 0, 0) - IST_OFFSET_MS;

  return {
    startOfMonth: new Date(startOfMonthUtcMs),
    startOfNextMonth: new Date(startOfNextMonthUtcMs),
  };
}

/**
 * Conservative allowlist validator for verified physical/terminal delivery events.
 *
 * Supported operational events in AFIS:
 * - 'Delivered' (exact or with destination, e.g. 'Delivered to Delhi', 'Delivered at Mumbai')
 * - 'Terminal delivery completed'
 * - 'Arrived at <station>' (from seedData / operational terminal arrival, e.g. 'Arrived at Delhi', 'Arrived at destination')
 * - 'Arrived' (exact)
 *
 * Explicitly rejected:
 * - Non-terminal operational notices: 'delivery_delayed', 'arrival_expected', 'ETA updated',
 *   'In transit via ...', 'Departed from ...', 'Booking created', 'Approved by operator', etc.
 */
export function isTerminalDeliveryEvent(eventName?: string): boolean {
  if (!eventName || typeof eventName !== 'string') return false;

  const trimmed = eventName.trim();
  const lower = trimmed.toLowerCase();

  // Reject any event containing negative, estimated, or in-transit indicators
  const nonTerminalPattern = /\b(delay|delayed|expected|expect|eta|estimated|estimate|transit|depart|departed|booking|approved|rejected|created|notified|scheduled|rescheduled)\b/i;
  if (nonTerminalPattern.test(lower) || lower.includes('_delayed') || lower.includes('_expected')) {
    return false;
  }

  // 1. Explicit terminal delivery events: 'delivered', 'delivered to ...', 'delivered at ...', 'terminal delivery completed'
  if (/^delivered(\s+(to|at)\s+.+)?$/i.test(trimmed)) {
    return true;
  }
  if (/^terminal delivery completed$/i.test(trimmed)) {
    return true;
  }

  // 2. Terminal destination arrival events: 'arrived at ...', 'arrived'
  if (/^arrived(\s+at\s+.+)?$/i.test(trimmed)) {
    return true;
  }

  return false;
}

/**
 * Extract trustworthy actual delivery timestamp from a FreightRequest.
 * Returns null if the shipment is not delivered or has no verified terminal delivery event timestamp.
 *
 * Rules:
 * 1. freight.status must be 'delivered'.
 * 2. trackingEvents must contain an event matching the conservative terminal delivery allowlist.
 * 3. The terminal delivery event must have a valid, parseable Date timestamp.
 * 4. Intermediate, non-terminal, or estimated events (e.g. delivery_delayed, arrival_expected, ETA updated)
 *    are strictly rejected.
 * 5. There is NO fallback to the last arbitrary tracking event or to updatedAt.
 */
export function getActualDeliveryTimestamp(freight: {
  status?: string;
  trackingEvents?: Array<{ event?: string; timestamp?: Date | string | number }>;
}): Date | null {
  if (!freight || (freight.status !== 'delivered' && freight.status !== 'closed')) {
    return null;
  }

  if (Array.isArray(freight.trackingEvents) && freight.trackingEvents.length > 0) {
    const terminalDeliveryEvents = freight.trackingEvents.filter((e) => {
      if (!e || e.timestamp === undefined || e.timestamp === null) return false;
      const d = new Date(e.timestamp);
      if (isNaN(d.getTime())) return false;
      return isTerminalDeliveryEvent(e.event);
    });

    if (terminalDeliveryEvents.length > 0) {
      const latest = terminalDeliveryEvents[terminalDeliveryEvents.length - 1];
      return new Date(latest.timestamp!);
    }
  }

  // Without a verified terminal delivery event, return null.
  // We strictly do NOT fall back to arbitrary last events or to updatedAt.
  return null;
}

// ─── Controller ───────────────────────────────────────────────────────────────
export const getDashboardAnalytics = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const now = new Date();
    const d30 = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const d7  = new Date(now.getTime() -  7 * 24 * 60 * 60 * 1000);

    // Run MongoDB queries + gov API calls in parallel
    const [
      fStats, wStats, rStats, aStats, rakeStats, monthly, weekly,
      deliveredRequests,
      govFreight,
    ] = await Promise.all([
      FreightRequest.aggregate([
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
      Wagon.aggregate([
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
      Route.aggregate([
        { $group: { _id: '$status', count: { $sum: 1 }, avgDelay: { $avg: '$delayMinutes' } } },
      ]),
      Alert.aggregate([
        { $match: { isResolved: false } },
        { $group: { _id: '$severity', count: { $sum: 1 } } },
      ]),
      Rake.aggregate([
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
      FreightRequest.aggregate([
        { $match: { createdAt: { $gte: d30 } } },
        {
          $group: {
            _id:      { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
            bookings: { $sum: 1 },
            approved: { $sum: { $cond: [{ $eq: ['$status', 'approved'] }, 1, 0] } },
            quantity: { $sum: '$quantity' },
          },
        },
        { $sort: { _id: 1 } },
      ]),
      FreightRequest.aggregate([
        { $match: { createdAt: { $gte: d7 } } },
        {
          $group: {
            _id:           '$commodityType',
            count:         { $sum: 1 },
            totalQuantity: { $sum: '$quantity' },
          },
        },
        { $sort: { totalQuantity: -1 } },
        { $limit: 5 },
      ]),
      FreightRequest.find({ status: { $in: ['delivered', 'closed'] } }),
      publishedFreightStats(),
    ]);

    // Build summary maps
    const wMap    = Object.fromEntries(wStats.map((w: any) => [w._id, w.count]));
    const fMap    = Object.fromEntries(fStats.map((f: any) => [f._id, f.count]));
    const aMap    = Object.fromEntries(aStats.map((a: any) => [a._id, a.count]));
    const rakeMap = Object.fromEntries(rakeStats.map((r: any) => [r._id, r.count]));
    const activeRakes = ((rakeMap['active'] || 0) as number) + ((rakeMap['en-route'] || 0) as number);
    const total       = Object.values(wMap).reduce((a: number, b) => a + (b as number), 0) as number;
    const assigned    = ((wMap['assigned'] || 0) as number) + ((wMap['in-transit'] || 0) as number);
    const available   = (wMap['available'] || 0) as number;
    const maintenance = (wMap['maintenance'] || 0) as number;
    const serviceable = available + assigned;
    const totalF      = Object.values(fMap).reduce((a: number, b) => a + (b as number), 0) as number;

    // Month bounds for deliveredThisMonth (Asia/Kolkata calendar month)
    const { startOfMonth, startOfNextMonth } = getCalendarMonthBounds(now, 'Asia/Kolkata');

    let deliveredThisMonthCount = 0;
    let eligibleDeliveriesCount = 0;
    let onTimeDeliveriesCount = 0;
    let excludedDeliveriesCount = 0;

    for (const freight of deliveredRequests) {
      const actualDelivery = getActualDeliveryTimestamp(freight);

      // deliveredThisMonth: only count deliveries verified within the current calendar month
      if (actualDelivery) {
        const dTime = actualDelivery.getTime();
        if (dTime >= startOfMonth.getTime() && dTime < startOfNextMonth.getTime()) {
          deliveredThisMonthCount += 1;
        }
      }

      // onTimeDeliveryRate: evaluate only completed requests with verified delivery time AND promised deadline
      const estimatedDelivery = freight.estimatedDelivery ? new Date(freight.estimatedDelivery) : null;
      const hasValidEstimated = estimatedDelivery !== null && !isNaN(estimatedDelivery.getTime());

      if (actualDelivery && hasValidEstimated) {
        eligibleDeliveriesCount += 1;
        if (actualDelivery.getTime() <= estimatedDelivery.getTime()) {
          onTimeDeliveriesCount += 1;
        }
      } else {
        excludedDeliveriesCount += 1;
      }
    }

    const onTimeDeliveryRate = eligibleDeliveriesCount > 0
      ? (((onTimeDeliveriesCount / eligibleDeliveriesCount) * 100).toFixed(1))
      : null;

    // Route status health and congestion calculation
    const delayedRoutes   = (rStats.find((r: any) => r._id === 'delayed')?.count  || 0) as number;
    const activeRoutes    = (rStats.find((r: any) => r._id === 'active')?.count   || 0) as number;
    const totalRoutes     = activeRoutes + delayedRoutes;
    const delayedGroup    = rStats.find((r: any) => r._id === 'delayed');
    const avgDelayMinutes = delayedGroup ? Math.round(delayedGroup.avgDelay || 0) : 0;

    // Derived network congestion index on a 0.0 - 10.0 scale:
    // 70% delayed corridor proportion + 30% average delay severity (normalized to 120 mins)
    const congestionIndex = totalRoutes > 0
      ? (Math.min(10, ((delayedRoutes / totalRoutes) * 7) + (Math.min(avgDelayMinutes, 120) / 120 * 3))).toFixed(1)
      : null;

    const routeHealthRate = totalRoutes > 0
      ? (((totalRoutes - delayedRoutes) / totalRoutes) * 100).toFixed(1)
      : null;

    sendSuccess(res, {
      kpi: {
        totalFreightRequests:              totalF,
        pendingApprovals:                  fMap['pending']    || 0,
        activeShipments:                   fMap['in-transit'] || 0,
        approvedShipments:                 fMap['approved']   || 0,
        activeRakes:                       activeRakes,
        activeTrainsLive:                  null,
        activeTrainsStatus:                'Not Connected',
        deliveredThisMonth:                deliveredThisMonthCount,
        wagonUtilizationRate:              total > 0 ? ((assigned / total) * 100).toFixed(1) : '0.0',
        serviceableUtilizationRate:        serviceable > 0 ? ((assigned / serviceable) * 100).toFixed(1) : '0.0',
        totalWagons:                       total,
        assignedWagons:                    assigned,
        availableWagons:                   available,
        maintenanceWagons:                 maintenance,
        serviceableWagons:                 serviceable,
        activeAlerts:                      Object.values(aMap).reduce((a: number, b) => a + (b as number), 0),
        criticalAlerts:                    aMap['critical'] || 0,
        congestionIndex:                   congestionIndex,
        congestionDetails: {
          score: congestionIndex,
          total: totalRoutes,
          delayed: delayedRoutes,
          avgDelay: avgDelayMinutes,
        },
        onTimeDeliveryRate:                onTimeDeliveryRate,
        eligibleDeliveries:                eligibleDeliveriesCount,
        onTimeDeliveries:                  onTimeDeliveriesCount,
        excludedDeliveriesMissingEvidence: excludedDeliveriesCount,
        routeHealthRate:                   routeHealthRate,
        dataProvenance: {
          activeTrains:      'SOURCE NOT CONNECTED (FOIS)',
          wagonUtilization:  'DATABASE-BACKED (MongoDB wagons)',
          congestionIndex:   'DERIVED (Route delay ratio)',
          activeAlerts:      'DATABASE-BACKED (MongoDB alerts)',
          networkOverview:   'CONFIG-BASED (22 hubs)',
          velocityTelemetry: 'DATA UNAVAILABLE (No onboard GPS feed)',
        },
        lastUpdated:                       now.toISOString(),
      },
      freightStatusBreakdown: fStats,
      wagonUtilization: {
        ...wMap,
        utilizationRate: total > 0 ? ((assigned / total) * 100).toFixed(1) : '0.0',
      },
      routeStats:            rStats,
      alertSeverityBreakdown: aStats,
      monthlyTrend:          monthly,
      topCommodities:        weekly,

      // Historical Indian Railways statistics (published registered datasets; not live)
      govData: {
        freightStats: govFreight
          ? { records: govFreight.records, source: govFreight.source }
          : { records: [], source: 'Historical freight statistics unavailable: no published dataset in this database' },
        delayStats: { records: [], source: 'Delay statistics unavailable: no verified data.gov.in resource is registered' },
      },

      dataSource: [
        'MongoDB (bookings, wagons, routes, alerts)',
        govFreight ? 'historical Indian Railways statistics (data.gov.in files)' : null,
      ].filter(Boolean).join(' + '),

      generatedAt: new Date().toISOString(),
    });
  } catch (e) { next(e); }
};