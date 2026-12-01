import mongoose, { Document, Schema } from 'mongoose';
export type WagonStatus = 'available' | 'assigned' | 'maintenance' | 'in-transit';
export type WagonType =
  | 'BOXN'
  | 'BCNA'
  | 'BFNSM'
  | 'BTPN'
  | 'BOBR'
  | 'BOST'
  | 'BCN'
  | 'BFKN'
  | 'boxcar'
  | 'flatcar'
  | 'tanker'
  | 'hopper'
  | 'gondola';

export interface IWagon extends Document {
  wagonNumber: string;
  wagonType: WagonType;
  capacity: number;
  currentLocation: string;
  currentStation?: string;
  status: WagonStatus;
  assignedRake?: mongoose.Types.ObjectId;
  lastMaintenanceDate?: Date;
  nextMaintenanceDue?: Date;
  estimatedMaintenanceDuration?: number; // days
  locationHistory: Array<{ location: string; timestamp: Date; operator?: string }>;
  createdAt: Date;
  updatedAt: Date;
}
const WagonSchema = new Schema<IWagon>({
  wagonNumber: { type: String, required: true, unique: true, uppercase: true, trim: true },
  wagonType: {
    type: String,
    enum: ['BOXN', 'BCNA', 'BFNSM', 'BTPN', 'BOBR', 'BOST', 'BCN', 'BFKN', 'boxcar', 'flatcar', 'tanker', 'hopper', 'gondola'],
    default: 'BOXN',
  },
  capacity: { type: Number, required: true, default: 58 },
  currentLocation: { type: String, required: true, trim: true },
  currentStation: { type: String, trim: true },
  status: { type: String, enum: ['available','assigned','maintenance','in-transit'], default: 'available' },
  assignedRake: { type: Schema.Types.ObjectId, ref: 'Rake' },
  lastMaintenanceDate: Date,
  nextMaintenanceDue: Date,
  estimatedMaintenanceDuration: { type: Number, default: 2 }, // days
  locationHistory: [{
    location: { type: String, required: true },
    timestamp: { type: Date, default: Date.now },
    operator: { type: String },
  }],
}, { timestamps: true });

WagonSchema.pre('save', function (next) {
  if (!this.currentStation && this.currentLocation) {
    this.currentStation = this.currentLocation;
  } else if (!this.currentLocation && this.currentStation) {
    this.currentLocation = this.currentStation;
  }
  next();
});

WagonSchema.index({ status: 1, currentLocation: 1 });
WagonSchema.index({ nextMaintenanceDue: 1 });
WagonSchema.index({ currentStation: 1 });
export const Wagon = mongoose.model<IWagon>('Wagon', WagonSchema);
export default Wagon;
