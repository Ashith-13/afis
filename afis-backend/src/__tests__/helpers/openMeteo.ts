/**
 * Builds Open-Meteo forecast responses (timeformat=unixtime) around the current time, so tests
 * exercise the same "hour containing now" selection as production. Values are test inputs only.
 */
export interface HourValues {
  temperature_2m: number;
  precipitation: number;
  wind_speed_10m: number;
  wind_gusts_10m: number;
  weather_code: number;
}

/** Start of the hour containing `nowMs`, in Unix seconds. */
export const hourStart = (nowMs = Date.now()) => Math.floor(nowMs / 3_600_000) * 3600;

/**
 * Hourly block with hours [start-1h, start, start+1h, start+2h]. `current` is used for the hour
 * that covers now (the first hour at or after now); `other` for every other hour.
 */
export function forecastResponse(current: HourValues, other: HourValues = current, nowMs = Date.now()) {
  const h0 = hourStart(nowMs);
  const nowSec = Math.floor(nowMs / 1000);
  const time = [h0 - 3600, h0, h0 + 3600, h0 + 7200];
  const currentIndex = time.findIndex((t) => t >= nowSec);
  const col = (k: keyof HourValues) => time.map((_, i) => (i === currentIndex ? current[k] : other[k]));
  return {
    latitude: 18.97,
    longitude: 72.82,
    utc_offset_seconds: 0,
    timezone: 'GMT',
    hourly_units: { time: 'unixtime', temperature_2m: '°C', precipitation: 'mm', wind_speed_10m: 'km/h', wind_gusts_10m: 'km/h', weather_code: 'wmo code' },
    hourly: {
      time,
      temperature_2m: col('temperature_2m'),
      precipitation: col('precipitation'),
      wind_speed_10m: col('wind_speed_10m'),
      wind_gusts_10m: col('wind_gusts_10m'),
      weather_code: col('weather_code'),
    },
    currentHourEnd: time[currentIndex],
  };
}
