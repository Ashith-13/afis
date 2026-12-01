import mongoose, { Document, Schema } from 'mongoose';

/**
 * How an AFIS hub was matched to an OSM element (afis-ml/tools/osm_rail_network.py), strongest first:
 * the hub's code as the station's current code, as a former code (old_ref), the hub name on a station,
 * the hub name on a train stop position (when no station element matches), the nearest station.
 */
export const STATION_MATCH_METHODS = ['station-code', 'former-station-code', 'name', 'name-stop-position', 'nearest'] as const;

export interface IStation extends Document {
  name: string;
  code: string;
  aliases: string[];
  location: {
    type: 'Point';
    coordinates: [number, number]; // [longitude, latitude]
  };
  zone?: string;
  yardCapacity: number;
  /** 'hubs-json' (AFIS configuration), 'openstreetmap' (location from a mapped OSM station) or 'unrecorded'. */
  dataSource: string;
  /** The OpenStreetMap station this AFIS hub was matched to, when one was. */
  osm?: {
    /** OSM element: a station point (node) or a station mapped as an area (way, located at its centre). */
    osmType: 'node' | 'way';
    osmId: number;
    name?: string;
    codes?: string[];
    formerCodes?: string[];
    matchedBy: (typeof STATION_MATCH_METHODS)[number];
    distanceFromHubKm: number;
    snapDistanceKm: number;
    dataTimestamp?: Date;
    attribution?: string;
  };
  createdAt: Date;
  updatedAt: Date;
}

const StationSchema = new Schema<IStation>(
  {
    name: { type: String, required: true, trim: true },
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    aliases: [{ type: String, trim: true }],
    location: {
      type: {
        type: String,
        enum: ['Point'],
        default: 'Point',
        required: true,
      },
      coordinates: {
        type: [Number], // [longitude, latitude]
        required: true,
      },
    },
    zone: { type: String, trim: true },
    yardCapacity: { type: Number, default: 0 },
    // Writers set 'hubs-json' or 'openstreetmap'; a record without one must not claim a source.
    dataSource: { type: String, default: 'unrecorded' },
    osm: {
      _id: false,
      osmType: { type: String, enum: ['node', 'way'] },
      osmId: Number,
      name: String,
      // No default: an unmatched hub must not get an empty "osm" object.
      codes: { type: [String], default: undefined },
      formerCodes: { type: [String], default: undefined },
      matchedBy: { type: String, enum: [...STATION_MATCH_METHODS] },
      distanceFromHubKm: Number,
      snapDistanceKm: Number,
      dataTimestamp: Date,
      attribution: String,
    },
  },
  {
    timestamps: true,
    collection: 'stations',
  }
);

StationSchema.index({ location: '2dsphere' });

export const Station = mongoose.model<IStation>('Station', StationSchema);
export default Station;
