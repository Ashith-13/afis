import mongoose, { Document, Schema } from 'mongoose';

export interface IStationDailySlot extends Document {
  stationCode: string;
  date: string; // YYYY-MM-DD
  bookedQuantity: number;
  maxCapacity: number;
  bookingCount: number;
  createdAt: Date;
  updatedAt: Date;
}

const StationDailySlotSchema = new Schema<IStationDailySlot>(
  {
    stationCode: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
    },
    date: {
      type: String,
      required: true,
      trim: true,
      validate: {
        validator: (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v),
        message: 'Date must be formatted as YYYY-MM-DD',
      },
    },
    bookedQuantity: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
    maxCapacity: {
      type: Number,
      required: true,
      default: 50000,
      min: 1,
    },
    bookingCount: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
  },
  {
    timestamps: true,
    collection: 'station_daily_slots',
  }
);

StationDailySlotSchema.index({ stationCode: 1, date: 1 }, { unique: true });
StationDailySlotSchema.index({ date: 1 });

export const StationDailySlot = mongoose.model<IStationDailySlot>(
  'StationDailySlot',
  StationDailySlotSchema
);

export default StationDailySlot;
