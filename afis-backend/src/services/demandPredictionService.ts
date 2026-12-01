/**
 * Demand Prediction Service
 *
 * Priority:
 *
 * 1. Real MongoDB freight bookings
 * 2. Previously synchronized data.gov.in analytics
 * 3. Official/static IR baseline data
 *
 * Historical data is never randomly fabricated.
 *
 * Forecasting uses a simple linear regression + seasonal factor.
 * This is a forecasting baseline, not a trained ML model.
 */

import FreightRequest from '../models/FreightRequest';
import Analytics from '../models/Analytics';

const REAL_FREIGHT_VOLUMES: Record<string, Record<string, number>> = {
  Coal:       { Kolkata:4850000, Howrah:4200000, Raipur:3900000, Nagpur:3200000, Mumbai:2800000, Delhi:2600000, Patna:2400000, Vizag:2100000, Hyderabad:1900000, Bhopal:1700000 },
  Steel:      { Mumbai:3200000, Kolkata:2800000, Delhi:2400000, Bengaluru:1900000, Hyderabad:1700000, Chennai:1600000, Howrah:2100000, Nagpur:1400000, Vizag:1300000 },
  Petroleum:  { Mumbai:5100000, Chennai:4200000, Kolkata:3100000, Delhi:2900000, Vizag:2400000, Hyderabad:2100000, Ahmedabad:1800000, Bengaluru:1600000, Pune:1200000 },
  Cement:     { Mumbai:2900000, Delhi:2400000, Chennai:1900000, Hyderabad:1700000, Bengaluru:1500000, Ahmedabad:1400000, Jaipur:1200000, Nagpur:1100000, Raipur:1000000 },
  Fertilizer: { Chennai:1800000, Mumbai:1600000, Kolkata:1400000, Vizag:1300000, Delhi:1200000, Hyderabad:1100000, Bengaluru:900000 },
  Grains:     { Delhi:2100000, Lucknow:1800000, Patna:1600000, Kolkata:1400000, Mumbai:1300000, Jaipur:1100000, Bhopal:900000 },
};

const SEASONAL_FACTORS: Record<number, number> = {
  1:0.92, 2:0.95, 3:1.02, 4:0.98, 5:0.96,
  6:0.90, 7:0.88, 8:0.89, 9:0.95, 10:1.05, 11:1.08, 12:1.10,
};

import logger from '../utils/logger';

export interface DemandEntry {
  month: string;
  station: string;
  commodity: string;
  actualDemand: number;
  predictedDemand: number;
  confidence: number;
  dataSource?: string;
}

function escapeRegex(
  value: string
): string {
  return value.replace(
    /[.*+?^${}()|[\]\\]/g,
    '\\$&'
  );
}

function getMonthLabel(
  date: Date
): string {
  return date.toLocaleString(
    'default',
    {
      month: 'long',
      year: 'numeric',
    }
  );
}

/**
 * Get historical MongoDB booking demand.
 */
async function getBookingDemand(
  station: string,
  commodity: string,
  monthStart: Date,
  monthEnd: Date
): Promise<number> {
  const stationRegex =
    new RegExp(
      escapeRegex(station),
      'i'
    );

  const commodityRegex =
    new RegExp(
      escapeRegex(commodity),
      'i'
    );

  const aggregation =
    await FreightRequest.aggregate([
      {
        $match: {
          sourceStation:
            stationRegex,

          commodityType:
            commodityRegex,

          status: {
            $in: ['pending', 'approved', 'in-transit', 'delivered', 'closed'],
          },

          createdAt: {
            $gte: monthStart,
            $lt: monthEnd,
          },
        },
      },

      {
        $group: {
          _id: null,

          totalQuantity: {
            $sum: '$quantity',
          },

          count: {
            $sum: 1,
          },
        },
      },
    ]);

  return Number(
    aggregation?.[0]
      ?.totalQuantity
  ) || 0;
}

/**
 * Get synchronized data.gov.in demand.
 */
async function getGovernmentDemand(
  station: string,
  commodity: string,
  monthStart: Date,
  monthEnd: Date
): Promise<number> {
  try {
    const aggregation =
      await Analytics.aggregate([
        {
          $match: {
            station,
            commodity,

            year: {
              $gte:
                monthStart.getFullYear(),
              $lte:
                monthEnd.getFullYear(),
            },

            monthIndex: {
              $gte:
                monthStart.getMonth() + 1,

              $lte:
                monthStart.getMonth() + 1,
            },

            source:
              'data.gov.in',
          },
        },

        {
          $group: {
            _id: null,

            totalDemand: {
              $sum: '$actualDemand',
            },
          },
        },
      ]);

    return Number(
      aggregation[0]
        ?.totalDemand
    ) || 0;
  } catch (error: any) {
    logger.warn(
      `Government demand lookup failed: ${error?.message || 'unknown error'}`
    );

    return 0;
  }
}

function getIRBaseline(
  station: string,
  commodity: string
): number {
  if (!station || !commodity) return 0;
  const normCommodity = Object.keys(REAL_FREIGHT_VOLUMES).find(
    (c) => c.toLowerCase() === commodity.toLowerCase()
  );
  if (!normCommodity) return 0;
  const stationMap = REAL_FREIGHT_VOLUMES[normCommodity];
  if (stationMap[station]) return Number(stationMap[station]);

  const normStation = Object.keys(stationMap).find(
    (s) =>
      s.toLowerCase() === station.toLowerCase() ||
      (station.toUpperCase() === 'NDLS' && s === 'Delhi') ||
      (station.toUpperCase() === 'HWH' && s === 'Howrah') ||
      (station.toUpperCase() === 'BCT' && s === 'Mumbai')
  );
  return normStation ? Number(stationMap[normStation]) : 0;
}

/**
 * Get 12 months of historical demand.
 *
 * Real booking data is used first.
 * If no booking exists for a month, synchronized government data is used.
 * If neither exists, the static IR baseline is used only as a clearly
 * labelled fallback.
 */
export const getHistoricalDemand =
  async (
    station: string,
    commodity: string
  ): Promise<DemandEntry[]> => {
    const now = new Date();

    const results: DemandEntry[] =
      [];

    const baseline =
      getIRBaseline(
        station,
        commodity
      );

    for (
      let i = 11;
      i >= 0;
      i--
    ) {
      const monthStart =
        new Date(
          now.getFullYear(),
          now.getMonth() - i,
          1
        );

      const monthEnd =
        new Date(
          now.getFullYear(),
          now.getMonth() - i + 1,
          1
        );

      const monthIndex =
        monthStart.getMonth() + 1;

      /**
       * 1. Real booking data.
       */
      const bookingDemand =
        await getBookingDemand(
          station,
          commodity,
          monthStart,
          monthEnd
        );

      if (
        bookingDemand > 0
      ) {
        results.push({
          month:
            getMonthLabel(
              monthStart
            ),

          station,
          commodity,

          actualDemand:
            bookingDemand,

          predictedDemand:
            bookingDemand,

          confidence: 92,

          dataSource:
            'MongoDB bookings',
        });

        continue;
      }

      /**
       * 2. data.gov.in synchronized data.
       */
      const governmentDemand =
        await getGovernmentDemand(
          station,
          commodity,
          monthStart,
          monthEnd
        );

      if (
        governmentDemand > 0
      ) {
        results.push({
          month:
            getMonthLabel(
              monthStart
            ),

          station,
          commodity,

          actualDemand:
            governmentDemand,

          predictedDemand:
            governmentDemand,

          confidence: 85,

          dataSource:
            'data.gov.in',
        });

        continue;
      }

      /**
       * 3. Static IR baseline.
       *
       * This is not claimed to be a measured monthly value.
       * It is a fallback planning estimate.
       */
      if (baseline > 0) {
        const seasonal =
          SEASONAL_FACTORS[
            monthIndex
          ] || 1;

        const monthlyBaseline =
          Math.round(
            (baseline / 12) *
              seasonal
          );

        results.push({
          month:
            getMonthLabel(
              monthStart
            ),

          station,
          commodity,

          actualDemand: 0,

          predictedDemand:
            monthlyBaseline,

          confidence: 45,

          dataSource:
            'IR baseline estimate',
        });

        continue;
      }

      results.push({
        month:
          getMonthLabel(
            monthStart
          ),

        station,
        commodity,

        actualDemand: 0,
        predictedDemand: 0,

        confidence: 20,

        dataSource:
          'no data',
      });
    }

    return results;
  };

/**
 * Linear regression.
 */
function linearRegression(
  values: number[]
): {
  slope: number;
  intercept: number;
} {
  const n =
    values.length;

  if (n === 0) {
    return {
      slope: 0,
      intercept: 0,
    };
  }

  if (n === 1) {
    return {
      slope: 0,
      intercept: values[0],
    };
  }

  const xMean =
    (n - 1) / 2;

  const yMean =
    values.reduce(
      (sum, value) =>
        sum + value,
      0
    ) / n;

  let numerator = 0;
  let denominator = 0;

  for (
    let i = 0;
    i < n;
    i++
  ) {
    numerator +=
      (i - xMean) *
      (values[i] - yMean);

    denominator +=
      (i - xMean) ** 2;
  }

  const slope =
    denominator !== 0
      ? numerator /
        denominator
      : 0;

  const intercept =
    yMean -
    slope * xMean;

  return {
    slope,
    intercept,
  };
}

/**
 * Future demand prediction.
 */
export const predictDemand =
  async (
    station: string,
    commodity: string,
    monthsAhead = 3
  ): Promise<DemandEntry[]> => {
    const historical =
      await getHistoricalDemand(
        station,
        commodity
      );

    const values =
      historical.map(
        item =>
          item.actualDemand
      );

    const validValues =
      values.filter(
        value =>
          Number.isFinite(
            value
          ) &&
          value > 0
      );

    const safeMonthsAhead =
      Math.min(
        12,
        Math.max(
          1,
          Math.floor(
            Number(
              monthsAhead
            ) || 3
          )
        )
      );

    const now =
      new Date();

    if (
      validValues.length === 0
    ) {
      const baseline =
        getIRBaseline(
          station,
          commodity
        );

      const predictions: DemandEntry[] = [];

      for (
        let i = 0;
        i < safeMonthsAhead;
        i++
      ) {
        const futureDate =
          new Date(
            now.getFullYear(),
            now.getMonth() +
              i +
              1,
            1
          );

        const monthIndex =
          futureDate.getMonth() +
          1;

        const seasonal =
          SEASONAL_FACTORS[
            monthIndex
          ] || 1;

        const monthlyBaseline =
          baseline > 0
            ? Math.round(
                (baseline / 12) *
                  seasonal
              )
            : 0;

        predictions.push({
          month:
            getMonthLabel(
              futureDate
            ),

          station,
          commodity,

          actualDemand: 0,

          predictedDemand:
            monthlyBaseline,

          confidence: 45,

          dataSource:
            'IR baseline estimate (seasonal)',
        });
      }

      return predictions;
    }

    const regressionInput =
      validValues.length >= 2
        ? validValues
        : values;

    const {
      slope,
      intercept,
    } =
      linearRegression(
        regressionInput
      );

    const hasRealBookings =
      historical.some(
        item =>
          item.dataSource ===
          'MongoDB bookings'
      );

    const hasGovData =
      historical.some(
        item =>
          item.dataSource ===
          'data.gov.in'
      );

    const predictions: DemandEntry[] =
      [];

    for (
      let i = 0;
      i < safeMonthsAhead;
      i++
    ) {
      const futureDate =
        new Date(
          now.getFullYear(),
          now.getMonth() +
            i +
            1,
          1
        );

      const monthIndex =
        futureDate.getMonth() +
        1;

      const seasonal =
        SEASONAL_FACTORS[
          monthIndex
        ] || 1;

      const regressionValue =
        intercept +
        slope *
          (regressionInput.length + i);

      const prediction =
        Math.max(
          0,
          Math.round(
            regressionValue *
              seasonal
          )
        );

      const confidence =
        hasRealBookings
          ? Math.max(
              60,
              90 - i * 7
            )
          : hasGovData
            ? Math.max(
                50,
                78 - i * 8
              )
            : Math.max(
                40,
                62 - i * 8
              );

      predictions.push({
        month:
          getMonthLabel(
            futureDate
          ),

        station,
        commodity,

        actualDemand: 0,

        predictedDemand:
          prediction,

        confidence,

        dataSource:
          hasRealBookings
            ? 'MongoDB + regression'
            : hasGovData
              ? 'data.gov.in + regression'
              : 'IR baseline + regression',
      });
    }

    return predictions;
  };

/**
 * Validate prediction model against historical data.
 *
 * Note:
 * This is an evaluation utility, not actual ML retraining.
 */
export const retrainDemandModel =
  async (): Promise<{
    success: boolean;
    accuracy: number;
    message: string;
  }> => {
    try {
      const stations = [
        'Delhi',
        'Mumbai',
        'Chennai',
        'Kolkata',
        'Nagpur',
        'Hyderabad',
        'Raipur',
        'Vizag',
      ];

      const commodities = [
        'Coal',
        'Steel',
        'Cement',
        'Petroleum',
        'Fertilizer',
        'Grains',
      ];

      let totalAccuracy = 0;
      let evaluations = 0;

      for (const station of stations) {
        for (const commodity of commodities) {
          const historical =
            await getHistoricalDemand(
              station,
              commodity
            );

          const realHistory =
            historical.filter(
              item =>
                item.dataSource ===
                  'MongoDB bookings' ||
                item.dataSource ===
                  'data.gov.in'
            );

          if (
            realHistory.length <
            4
          ) {
            continue;
          }

          const values =
            realHistory.map(
              item =>
                item.actualDemand
            );

          const {
            slope,
            intercept,
          } =
            linearRegression(
              values
            );

          const lastIndex =
            values.length - 1;

          const predicted =
            Math.max(
              0,
              intercept +
                slope *
                  lastIndex
            );

          const actual =
            values[lastIndex];

          if (
            actual <= 0
          ) {
            continue;
          }

          const errorPercent =
            Math.abs(
              predicted -
                actual
            ) /
            actual *
            100;

          const accuracy =
            Math.max(
              0,
              100 -
                errorPercent
            );

          totalAccuracy +=
            accuracy;

          evaluations++;
        }
      }

      const accuracy =
        evaluations > 0
          ? totalAccuracy /
            evaluations
          : 0;

      return {
        success: true,

        accuracy:
          Math.round(
            accuracy * 100
          ) / 100,

        message:
          `Model evaluated on ${evaluations} station-commodity pairs. ` +
          `Average historical fit accuracy: ${Math.round(
            accuracy * 100
          ) / 100}%`,
      };
    } catch (error: any) {
      logger.error(
        `Demand model validation failed: ${error?.message || 'unknown error'}`
      );

      return {
        success: false,
        accuracy: 0,
        message:
          `Model validation failed: ${
            error?.message ||
            'unknown error'
          }`,
      };
    }
  };

export const getTopDemandStations =
  async (): Promise<
    Array<{
      station: string;
      totalDemand: number;
      dataSource: string;
    }>
  > => {
    const aggregation =
      await FreightRequest.aggregate([
        {
          $match: {
            status: {
              $in: ['pending', 'approved', 'in-transit', 'delivered', 'closed'],
            },
          },
        },

        {
          $group: {
            _id:
              '$sourceStation',

            totalDemand: {
              $sum: '$quantity',
            },
          },
        },

        {
          $match: {
            _id: {
              $nin: [
                null,
                '',
              ],
            },
          },
        },

        {
          $sort: {
            totalDemand: -1,
          },
        },

        {
          $limit: 10,
        },
      ]);

    if (
      aggregation.length > 0
    ) {
      return aggregation.map(
        (item: any) => ({
          station:
            item._id,

          totalDemand:
            Number(
              item.totalDemand
            ) || 0,

          dataSource:
            'MongoDB bookings',
        })
      );
    }

    const stationVolumes: Record<
      string,
      number
    > = {};

    for (const [
      ,
      stations,
    ] of Object.entries(
      REAL_FREIGHT_VOLUMES
    )) {
      for (const [
        station,
        volume,
      ] of Object.entries(
        stations
      )) {
        stationVolumes[
          station
        ] =
          (stationVolumes[
            station
          ] || 0) +
          Number(volume);
      }
    }

    return Object.entries(
      stationVolumes
    )
      .sort(
        ([, a], [, b]) =>
          b - a
      )
      .slice(0, 10)
      .map(
        ([
          station,
          totalDemand,
        ]) => ({
          station,
          totalDemand,
          dataSource:
            'IR baseline data',
        })
      );
  };

export default {
  getHistoricalDemand,
  predictDemand,
  retrainDemandModel,
  getTopDemandStations,
};
