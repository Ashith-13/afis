import { createContext, useContext } from "react";
import type L from "leaflet";
import type { GeoStation } from "./geoApi";

export interface GeoMapContextValue {
  map: L.Map | null;
  stations: GeoStation[];
  resolve: (name?: string | null) => GeoStation | null;
  /** Increments on every zoom, so layers that cluster in screen space can recompute. */
  zoomTick: number;
}
export const GeoMapContext = createContext<GeoMapContextValue>({ map: null, stations: [], resolve: () => null, zoomTick: 0 });
export const useGeoMap = () => useContext(GeoMapContext);

const MATCH_TEXT: Record<string, string> = {
  "station-code": "station code", "former-station-code": "former station code", name: "station name",
  "name-stop-position": "name (train stop position)", nearest: "nearest station",
};

/** Where a station is placed and why (OSM element, how it was matched, source and date). */
export function stationPositionText(s: Pick<GeoStation, "osm" | "source" | "dataTimestamp" | "unmappedReason">) {
  if (!s.osm) return s.unmappedReason || "No located OpenStreetMap station.";
  return `OpenStreetMap ${s.osm.type} ${s.osm.id}${s.osm.name ? ` “${s.osm.name}”` : ""}, matched by ${MATCH_TEXT[s.osm.matchedBy] || s.osm.matchedBy}; ${s.source === "osm-station-db" ? "station record in this database" : "repository network snapshot"}${s.dataTimestamp ? `, data as of ${s.dataTimestamp.slice(0, 10)}` : ""}.`;
}

export const errorMessage = (e: unknown) => {
  const err = e as { response?: { data?: { message?: string } }; message?: string } | undefined;
  return err?.response?.data?.message || err?.message || "request failed";
};
