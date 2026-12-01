import mongoose, { Document, Schema } from 'mongoose';

export interface IRailEdge extends Document {
  from: string; // Station code
  to: string; // Station code
  distanceKm: number;
  distanceSource: 'osm-derived' | 'estimated';
  geometry?: {
    type: 'LineString';
    coordinates: [number, number][]; // [[lon, lat], ...]
  };
  /**
   * Where the edge comes from. Mapped track (OpenStreetMap) or a configured corridor (hubs.json);
   * never an operationally verified route (`operationalRouteVerified` is always false).
   */
  provenance?: {
    source: 'openstreetmap' | 'hubs-json';
    dataTimestamp?: Date;
    attribution?: string;
    license?: string;
    snapshotFile?: string;
    method?: string;
    declaredDistanceKm?: number;
    /** What the configuration says about the distance (hubs.json declares "osm-derived"); not verified. */
    declaredDistanceSource?: string;
    deviationPct?: number;
    gaugeKm?: { broad?: number; unknown?: number };
    osmWays?: number;
    verifiable: boolean;
    operationalRouteVerified: false;
  };
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const RailEdgeSchema = new Schema<IRailEdge>(
  {
    from: { type: String, required: true, uppercase: true, trim: true },
    to: { type: String, required: true, uppercase: true, trim: true },
    distanceKm: { type: Number, required: true },
    distanceSource: {
      type: String,
      enum: ['osm-derived', 'estimated'],
      default: 'estimated',
      required: true,
    },
    geometry: {
      type: {
        type: String,
        enum: ['LineString'],
        default: 'LineString',
      },
      coordinates: {
        type: [[Number]],
      },
    },
    provenance: {
      _id: false,
      source: { type: String, enum: ['openstreetmap', 'hubs-json'] },
      dataTimestamp: Date,
      attribution: String,
      license: String,
      snapshotFile: String,
      method: String,
      declaredDistanceKm: Number,
      declaredDistanceSource: String,
      deviationPct: Number,
      gaugeKm: { _id: false, broad: Number, unknown: Number },
      osmWays: Number,
      verifiable: Boolean,
      operationalRouteVerified: { type: Boolean, default: false },
    },
    active: { type: Boolean, default: true },
  },
  {
    timestamps: true,
    collection: 'rail_edges',
  }
);

RailEdgeSchema.index({ from: 1, to: 1 }, { unique: true });

export const RailEdge = mongoose.model<IRailEdge>('RailEdge', RailEdgeSchema);
export default RailEdge;
