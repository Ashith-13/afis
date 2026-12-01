/**
 * bookingWindowPolicy.test.ts
 *
 * Comprehensive unit tests for booking windows, operating hours,
 * timezone boundary calculations, and advance horizon constraints.
 *
 * Spec: AFIS 2.0 — Task P1-F / IP-18: Configurable Booking Windows & Capacity Guard
 */

import {
  validateBookingWindow,
  getBookingWindowConfig,
  formatTimezoneDate,
  getTimezoneDateParts,
  calendarDayDifference,
  timeStringToMinutes,
  BookingWindowConfig,
} from './bookingWindowPolicy';

describe('BookingWindowPolicy (IP-18)', () => {
  const baseConfig: BookingWindowConfig = {
    minDaysAhead: 1,
    maxDaysAhead: 30,
    dailyOpenTime: '06:00',
    dailyCloseTime: '22:00',
    timezone: 'Asia/Kolkata',
    maxDailyStationCapacityMt: 50000,
    enforceInventoryCapacityGuard: false,
    minAvailableWagons: 1,
  };

  // Fixed reference point: 2026-10-19 at 12:00 PM IST (06:30 AM UTC)
  const referenceNow = new Date('2026-10-19T06:30:00.000Z');

  describe('Configuration & Default Values', () => {
    it('should return valid default configuration', () => {
      const config = getBookingWindowConfig();
      expect(config.timezone).toBeDefined();
      expect(typeof config.minDaysAhead).toBe('number');
      expect(typeof config.maxDaysAhead).toBe('number');
      expect(config.dailyOpenTime).toMatch(/^\d{2}:\d{2}$/);
      expect(config.dailyCloseTime).toMatch(/^\d{2}:\d{2}$/);
      expect(config.maxDailyStationCapacityMt).toBeGreaterThan(0);
    });

    it('should convert time strings to minutes from midnight', () => {
      expect(timeStringToMinutes('00:00')).toBe(0);
      expect(timeStringToMinutes('06:00')).toBe(360);
      expect(timeStringToMinutes('12:30')).toBe(750);
      expect(timeStringToMinutes('23:59')).toBe(1439);
    });

    it('should calculate calendar day differences accurately across month boundaries', () => {
      expect(calendarDayDifference('2026-10-19', '2026-10-19')).toBe(0);
      expect(calendarDayDifference('2026-10-19', '2026-10-20')).toBe(1);
      expect(calendarDayDifference('2026-10-19', '2026-11-01')).toBe(13);
      expect(calendarDayDifference('2026-10-19', '2026-10-18')).toBe(-1);
    });
  });

  describe('Timezone Date Utilities', () => {
    it('should format date correctly in Asia/Kolkata timezone', () => {
      // 2026-10-19 23:00 UTC is 2026-10-20 04:30 AM IST
      const lateUtc = new Date('2026-10-19T23:00:00.000Z');
      expect(formatTimezoneDate(lateUtc, 'Asia/Kolkata')).toBe('2026-10-20');
      expect(formatTimezoneDate(lateUtc, 'UTC')).toBe('2026-10-19');
    });

    it('should extract correct time parts in target timezone', () => {
      // 06:30 UTC is 12:00 in Asia/Kolkata (UTC+5:30)
      const parts = getTimezoneDateParts(referenceNow, 'Asia/Kolkata');
      expect(parts.year).toBe(2026);
      expect(parts.month).toBe(10);
      expect(parts.day).toBe(19);
      expect(parts.hour).toBe(12);
      expect(parts.minute).toBe(0);
    });
  });

  describe('Daily Operating Hours Boundaries', () => {
    it('should permit bookings submitted inside daily operating hours', () => {
      // 12:00 PM IST is between 06:00 and 22:00
      const result = validateBookingWindow('2026-10-25', {
        now: referenceNow,
        config: baseConfig,
      });
      expect(result.valid).toBe(true);
      expect(result.parsedDate).toBeDefined();
    });

    it('should permit bookings submitted at exact opening boundary (06:00 IST)', () => {
      const exactOpen = new Date('2026-10-19T00:30:00.000Z'); // 06:00 IST
      const result = validateBookingWindow('2026-10-25', {
        now: exactOpen,
        config: baseConfig,
      });
      expect(result.valid).toBe(true);
    });

    it('should permit bookings submitted at exact closing boundary (22:00 IST)', () => {
      const exactClose = new Date('2026-10-19T16:30:00.000Z'); // 22:00 IST
      const result = validateBookingWindow('2026-10-25', {
        now: exactClose,
        config: baseConfig,
      });
      expect(result.valid).toBe(true);
    });

    it('should reject bookings submitted 1 minute before daily opening time (05:59 IST)', () => {
      const beforeOpen = new Date('2026-10-19T00:29:00.000Z'); // 05:59 IST
      const result = validateBookingWindow('2026-10-25', {
        now: beforeOpen,
        config: baseConfig,
      });
      expect(result.valid).toBe(false);
      expect(result.code).toBe('DAILY_WINDOW_CLOSED');
      expect(result.statusCode).toBe(400);
      expect(result.message).toContain('Booking window is closed');
      expect(result.message).toContain('06:00 to 22:00');
    });

    it('should reject bookings submitted 1 minute after daily closing time (22:01 IST)', () => {
      const afterClose = new Date('2026-10-19T16:31:00.000Z'); // 22:01 IST
      const result = validateBookingWindow('2026-10-25', {
        now: afterClose,
        config: baseConfig,
      });
      expect(result.valid).toBe(false);
      expect(result.code).toBe('DAILY_WINDOW_CLOSED');
      expect(result.statusCode).toBe(400);
      expect(result.message).toContain('Booking window is closed');
    });
  });

  describe('Advance Horizon & Lead Time Boundaries', () => {
    it('should reject same-day booking when minDaysAhead is 1', () => {
      const result = validateBookingWindow('2026-10-19', {
        now: referenceNow,
        config: baseConfig, // minDaysAhead: 1
      });
      expect(result.valid).toBe(false);
      expect(result.code).toBe('BEFORE_MIN_WINDOW');
      expect(result.statusCode).toBe(400);
      expect(result.message).toContain('minimum 1 day(s) advance required');
    });

    it('should permit same-day booking when minDaysAhead is 0', () => {
      const sameDayConfig = { ...baseConfig, minDaysAhead: 0 };
      const result = validateBookingWindow('2026-10-19', {
        now: referenceNow,
        config: sameDayConfig,
      });
      expect(result.valid).toBe(true);
    });

    it('should permit booking for exact minimum lead time (tomorrow)', () => {
      const result = validateBookingWindow('2026-10-20', {
        now: referenceNow,
        config: baseConfig,
      });
      expect(result.valid).toBe(true);
    });

    it('should permit booking for exact maximum lead time (day 30)', () => {
      // 2026-10-19 + 30 days = 2026-11-18
      const result = validateBookingWindow('2026-11-18', {
        now: referenceNow,
        config: baseConfig, // maxDaysAhead: 30
      });
      expect(result.valid).toBe(true);
    });

    it('should reject booking exceeding maximum lead time (day 31)', () => {
      // 2026-10-19 + 31 days = 2026-11-19
      const result = validateBookingWindow('2026-11-19', {
        now: referenceNow,
        config: baseConfig, // maxDaysAhead: 30
      });
      expect(result.valid).toBe(false);
      expect(result.code).toBe('EXCEEDS_MAX_WINDOW');
      expect(result.statusCode).toBe(400);
      expect(result.message).toContain('exceeds the maximum advance booking window (30 days in advance)');
    });

    it('should reject booking dates in the past', () => {
      const result = validateBookingWindow('2026-10-18', {
        now: referenceNow,
        config: baseConfig,
      });
      expect(result.valid).toBe(false);
      expect(result.code).toBe('PAST_DATE');
      expect(result.statusCode).toBe(400);
      expect(result.message).toBe('Preferred date cannot be in the past.');
    });
  });

  describe('Invalid Date Strings & Format Violations', () => {
    it('should reject non-string input', () => {
      const result = validateBookingWindow(null as any, { now: referenceNow });
      expect(result.valid).toBe(false);
      expect(result.code).toBe('INVALID_FORMAT');
      expect(result.statusCode).toBe(400);
      expect(result.message).toBe('Preferred date must be in YYYY-MM-DD format.');
    });

    it('should reject slash-separated date formats', () => {
      const result = validateBookingWindow('2026/10/25', { now: referenceNow });
      expect(result.valid).toBe(false);
      expect(result.code).toBe('INVALID_FORMAT');
      expect(result.statusCode).toBe(400);
    });

    it('should reject non-existent calendar date (2026-02-31)', () => {
      const result = validateBookingWindow('2026-02-31', { now: referenceNow });
      expect(result.valid).toBe(false);
      expect(result.code).toBe('INVALID_DATE');
      expect(result.statusCode).toBe(400);
      expect(result.message).toBe('Preferred date is invalid.');
    });

    it('should reject invalid calendar month (2026-13-15)', () => {
      const result = validateBookingWindow('2026-13-15', { now: referenceNow });
      expect(result.valid).toBe(false);
      expect(result.code).toBe('INVALID_DATE');
      expect(result.statusCode).toBe(400);
      expect(result.message).toBe('Preferred date is invalid.');
    });

    it('should reject 31st on a 30-day month (2026-04-31)', () => {
      const result = validateBookingWindow('2026-04-31', { now: referenceNow });
      expect(result.valid).toBe(false);
      expect(result.code).toBe('INVALID_DATE');
      expect(result.statusCode).toBe(400);
    });
  });
});
