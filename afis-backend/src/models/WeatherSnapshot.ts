import mongoose, { Document, Schema } from 'mongoose';

export interface IWeatherSnapshot extends Document {
  stationId?: mongoose.Types.ObjectId;
  stationCode: string;
  forecastFor: Date;
  precipMm: number;
  windKph: number;
  tempC: number;
  riskScore: number;
  fetchedAt: Date;
  /** Added 2026-10: older snapshots lack these (gusts then fall back to wind speed). */
  windGustsKph?: number;
  weatherCode?: number;
  latitude?: number;
  longitude?: number;
  locationSource?: 'osm-station' | 'hub-city-point';
  createdAt: Date;
  updatedAt: Date;
}

const WeatherSnapshotSchema = new Schema<IWeatherSnapshot>(
  {
    stationId: { type: Schema.Types.ObjectId, ref: 'Station' },
    stationCode: { type: String, required: true, uppercase: true, trim: true, index: true },
    forecastFor: { type: Date, required: true },
    precipMm: { type: Number, default: 0 },
    windKph: { type: Number, default: 0 },
    tempC: { type: Number, default: 0 },
    riskScore: { type: Number, default: 0 },
    fetchedAt: { type: Date, default: Date.now, required: true },
    windGustsKph: Number,
    weatherCode: Number,
    latitude: Number,
    longitude: Number,
    locationSource: { type: String, enum: ['osm-station', 'hub-city-point'] },
  },
  {
    timestamps: true,
    collection: 'weather_snapshots',
  }
);

// TTL index: 7 days (604800 seconds)
WeatherSnapshotSchema.index({ fetchedAt: 1 }, { expireAfterSeconds: 604800 });
WeatherSnapshotSchema.index({ stationCode: 1, forecastFor: 1 });

export const WeatherSnapshot = mongoose.model<IWeatherSnapshot>('WeatherSnapshot', WeatherSnapshotSchema);
export default WeatherSnapshot;
