import mongoose, { Document, Schema } from 'mongoose';

export interface IForecastPoint {
  date: Date | string;
  actual?: number;
  predicted: number;
  lower80?: number;
  upper80?: number;
  lower95?: number;
  upper95?: number;
}

export interface IForecast extends Omit<Document, 'model'> {
  seriesKey: string; // e.g. "Mumbai:Coal"
  model: string; // e.g. "SARIMAX", "XGBoost", "ETS"
  horizon: number; // months ahead
  points: IForecastPoint[];
  intervals?: {
    confidence80?: boolean;
    confidence95?: boolean;
    [key: string]: any;
  };
  dataSource?: string;
  historyObservationsCount?: number;
  modelRunId?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const ForecastSchema = new Schema<IForecast>(
  {
    seriesKey: { type: String, required: true, trim: true, index: true },
    model: { type: String, required: true, trim: true },
    horizon: { type: Number, required: true },
    points: [
      {
        date: { type: Schema.Types.Mixed, required: true },
        actual: Number,
        predicted: { type: Number, required: true },
        lower80: Number,
        upper80: Number,
        lower95: Number,
        upper95: Number,
      },
    ],
    intervals: Schema.Types.Mixed,
    dataSource: {
      type: String,
      default: 'real-operational',
    },
    historyObservationsCount: Number,
    modelRunId: { type: Schema.Types.ObjectId, ref: 'ModelRun' },
  },
  {
    timestamps: true,
    collection: 'forecasts',
  }
);

ForecastSchema.index({ seriesKey: 1, createdAt: -1 });

export const Forecast = mongoose.model<IForecast>('Forecast', ForecastSchema);
export default Forecast;
