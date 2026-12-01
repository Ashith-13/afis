import mongoose, { Document, Schema } from 'mongoose';

export interface IModelRun extends Document {
  task: string; // e.g. "demand_forecast", "delay_prediction"
  algorithm: string; // e.g. "SARIMAX", "XGBoost", "ETS", "SeasonalNaive"
  trainedAt: Date;
  trainWindow?: {
    start: Date | string;
    end: Date | string;
    sampleCount?: number;
  };
  MAE?: number;
  RMSE?: number;
  MAPE?: number;
  backtestFolds?: number;
  dataSource?: string;
  status: 'running' | 'success' | 'failed';
  errorMessage?: string;
  createdAt: Date;
  updatedAt: Date;
}

const ModelRunSchema = new Schema<IModelRun>(
  {
    task: { type: String, required: true, trim: true },
    algorithm: { type: String, required: true, trim: true },
    trainedAt: { type: Date, default: Date.now, required: true },
    trainWindow: Schema.Types.Mixed,
    MAE: Number,
    RMSE: Number,
    MAPE: Number,
    backtestFolds: Number,
    dataSource: {
      type: String,
      default: 'real-operational',
    },
    status: {
      type: String,
      enum: ['running', 'success', 'failed'],
      default: 'success',
    },
    errorMessage: String,
  },
  {
    timestamps: true,
    collection: 'model_runs',
  }
);

ModelRunSchema.index({ task: 1, trainedAt: -1 });

export const ModelRun = mongoose.model<IModelRun>('ModelRun', ModelRunSchema);
export default ModelRun;
