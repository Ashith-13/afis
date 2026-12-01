/**
 * bookingWindowPolicy.ts
 *
 * Centralized policy and boundary validator for freight booking windows,
 * operating schedules, timezone conversions, and lead-time constraints.
 *
 * Domain: AFIS 2.0 — Task P1-F / IP-18: Configurable Booking Windows & Capacity Guard
 */

import env from '../config/env';

export interface BookingWindowConfig {
  minDaysAhead: number;
  maxDaysAhead: number;
  dailyOpenTime: string; // HH:mm
  dailyCloseTime: string; // HH:mm
  timezone: string;
  maxDailyStationCapacityMt: number;
  enforceInventoryCapacityGuard: boolean;
  minAvailableWagons: number;
}

export interface BookingWindowValidationResult {
  valid: boolean;
  message?: string;
  statusCode?: number;
  code?: 'INVALID_FORMAT' | 'INVALID_DATE' | 'DAILY_WINDOW_CLOSED' | 'PAST_DATE' | 'BEFORE_MIN_WINDOW' | 'EXCEEDS_MAX_WINDOW';
  parsedDate?: Date;
  preferredDateStr?: string;
  details?: Record<string, any>;
}

/**
 * Returns current configuration with fallback defaults.
 */
export function getBookingWindowConfig(): BookingWindowConfig {
  return {
    minDaysAhead: env.BOOKING_WINDOW_MIN_DAYS_AHEAD ?? 0,
    maxDaysAhead: env.BOOKING_WINDOW_MAX_DAYS_AHEAD ?? 90,
    dailyOpenTime: env.BOOKING_DAILY_OPEN_TIME ?? '00:00',
    dailyCloseTime: env.BOOKING_DAILY_CLOSE_TIME ?? '23:59',
    timezone: env.BOOKING_TIMEZONE || 'Asia/Kolkata',
    maxDailyStationCapacityMt: env.BOOKING_MAX_DAILY_STATION_CAPACITY_MT ?? 50000,
    enforceInventoryCapacityGuard: Boolean(env.ENFORCE_INVENTORY_CAPACITY_GUARD),
    minAvailableWagons: env.BOOKING_MIN_AVAILABLE_WAGONS ?? 1,
  };
}

/**
 * Extracts numeric date parts in a specific IANA timezone.
 */
export function getTimezoneDateParts(date: Date, timeZone: string): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });

  const parts = formatter.formatToParts(date);
  const findPart = (type: string) => {
    const p = parts.find((pt) => pt.type === type);
    return p ? parseInt(p.value, 10) : 0;
  };

  return {
    year: findPart('year'),
    month: findPart('month'),
    day: findPart('day'),
    hour: findPart('hour'),
    minute: findPart('minute'),
    second: findPart('second'),
  };
}

/**
 * Formats a Date object to YYYY-MM-DD in the specified timezone.
 */
export function formatTimezoneDate(date: Date, timeZone: string): string {
  const p = getTimezoneDateParts(date, timeZone);
  const mm = String(p.month).padStart(2, '0');
  const dd = String(p.day).padStart(2, '0');
  return `${p.year}-${mm}-${dd}`;
}

/**
 * Converts 'HH:mm' string to total minutes from midnight.
 */
export function timeStringToMinutes(timeStr: string): number {
  const [h, m] = timeStr.split(':').map(Number);
  return h * 60 + m;
}

/**
 * Calculates calendar difference in whole days between two YYYY-MM-DD strings.
 */
export function calendarDayDifference(startDateStr: string, endDateStr: string): number {
  const [sY, sM, sD] = startDateStr.split('-').map(Number);
  const [eY, eM, eD] = endDateStr.split('-').map(Number);

  const startUtc = Date.UTC(sY, sM - 1, sD);
  const endUtc = Date.UTC(eY, eM - 1, eD);

  const MS_PER_DAY = 24 * 60 * 60 * 1000;
  return Math.round((endUtc - startUtc) / MS_PER_DAY);
}

/**
 * Validates whether a booking request falls within the configured operating window.
 */
export function validateBookingWindow(
  preferredDateStr: any,
  options?: {
    now?: Date;
    config?: Partial<BookingWindowConfig>;
  }
): BookingWindowValidationResult {
  const cfg: BookingWindowConfig = {
    ...getBookingWindowConfig(),
    ...(options?.config || {}),
  };

  const now = options?.now || new Date();

  // 1. Format validation
  if (typeof preferredDateStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(preferredDateStr)) {
    return {
      valid: false,
      message: 'Preferred date must be in YYYY-MM-DD format.',
      statusCode: 400,
      code: 'INVALID_FORMAT',
    };
  }

  // 2. Calendar date validation
  const [year, month, day] = preferredDateStr.split('-').map(Number);
  const parsedDate = new Date(Date.UTC(year, month - 1, day, 0, 0, 0));

  if (
    parsedDate.getUTCFullYear() !== year ||
    parsedDate.getUTCMonth() !== month - 1 ||
    parsedDate.getUTCDate() !== day
  ) {
    return {
      valid: false,
      message: 'Preferred date is invalid.',
      statusCode: 400,
      code: 'INVALID_DATE',
    };
  }

  // 3. Timezone and operating hours check
  const nowParts = getTimezoneDateParts(now, cfg.timezone);
  const currentMinutes = nowParts.hour * 60 + nowParts.minute;
  const openMinutes = timeStringToMinutes(cfg.dailyOpenTime);
  const closeMinutes = timeStringToMinutes(cfg.dailyCloseTime);

  if (currentMinutes < openMinutes || currentMinutes > closeMinutes) {
    return {
      valid: false,
      message: `Booking window is closed. Daily booking hours are ${cfg.dailyOpenTime} to ${cfg.dailyCloseTime} (${cfg.timezone}).`,
      statusCode: 400,
      code: 'DAILY_WINDOW_CLOSED',
      details: {
        dailyOpenTime: cfg.dailyOpenTime,
        dailyCloseTime: cfg.dailyCloseTime,
        currentTime: `${String(nowParts.hour).padStart(2, '0')}:${String(nowParts.minute).padStart(2, '0')}`,
        timezone: cfg.timezone,
      },
    };
  }

  // 4. Timezone date comparison
  const todayInTz = formatTimezoneDate(now, cfg.timezone);
  const dayDiff = calendarDayDifference(todayInTz, preferredDateStr);

  if (dayDiff < 0) {
    return {
      valid: false,
      message: 'Preferred date cannot be in the past.',
      statusCode: 400,
      code: 'PAST_DATE',
    };
  }

  // 5. Minimum advance booking window
  if (dayDiff < cfg.minDaysAhead) {
    return {
      valid: false,
      message: `Preferred date ${preferredDateStr} is before the minimum advance booking window (minimum ${cfg.minDaysAhead} day(s) advance required).`,
      statusCode: 400,
      code: 'BEFORE_MIN_WINDOW',
      details: {
        minDaysAhead: cfg.minDaysAhead,
        dayDifference: dayDiff,
        today: todayInTz,
      },
    };
  }

  // 6. Maximum advance booking window
  if (dayDiff > cfg.maxDaysAhead) {
    return {
      valid: false,
      message: `Preferred date ${preferredDateStr} exceeds the maximum advance booking window (${cfg.maxDaysAhead} days in advance).`,
      statusCode: 400,
      code: 'EXCEEDS_MAX_WINDOW',
      details: {
        maxDaysAhead: cfg.maxDaysAhead,
        dayDifference: dayDiff,
        today: todayInTz,
      },
    };
  }

  return {
    valid: true,
    parsedDate,
    preferredDateStr,
  };
}
