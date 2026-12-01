/**
 * Map configuration shared by every AFIS map. Tile URLs come from configuration; no API key is used
 * or embedded. Terms checked 26 Oct 2026:
 *  - OpenStreetMap standard tiles: interactive viewing only, visible attribution, valid Referer, no
 *    bulk or offline prefetching (https://operations.osmfoundation.org/policies/tiles/). For heavy or
 *    production use set VITE_MAP_TILE_URL / VITE_MAP_TILE_ATTRIBUTION to a self-hosted or contracted server.
 *  - OpenRailwayMap tiles: free only for public, free-of-charge applications; non-public applications
 *    (this portal) only for development with few requests (https://wiki.openstreetmap.org/wiki/OpenRailwayMap/API).
 */
const env = import.meta.env;

/** South-west and north-east corners of mainland India, [lat, lon]. */
export const INDIA_BOUNDS: [[number, number], [number, number]] = [[6.5, 68.0], [35.7, 97.4]];

export const OSM_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors';
const TILE_URL = env.VITE_MAP_TILE_URL || "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const TILE_ATTRIBUTION = env.VITE_MAP_TILE_ATTRIBUTION || OSM_ATTRIBUTION;

export const BASEMAPS = {
  "osm-dark": { label: "OpenStreetMap (dark display)", url: TILE_URL, attribution: TILE_ATTRIBUTION, className: "afis-tiles-dark" },
  osm: { label: "OpenStreetMap (standard)", url: TILE_URL, attribution: TILE_ATTRIBUTION, className: "" },
  none: { label: "No basemap", url: "", attribution: "", className: "" },
} as const;
export type BasemapKey = keyof typeof BASEMAPS;
/** VITE_MAP_TILES=off starts without a basemap (automated test runs must not fetch OSM tiles). */
export const DEFAULT_BASEMAP: BasemapKey = env.VITE_MAP_TILES === "off" ? "none" : "osm-dark";

export const OPENRAILWAYMAP = {
  enabled: env.VITE_ENABLE_OPENRAILWAYMAP === "true",
  url: "https://tiles.openrailwaymap.org/standard/{z}/{x}/{y}.png",
  attribution: 'Data &copy; OpenStreetMap contributors, Style: CC-BY-SA 2.0 <a href="https://www.openrailwaymap.org/" target="_blank" rel="noopener noreferrer">OpenRailwayMap</a> and OpenStreetMap',
  disabledReason: "OpenRailwayMap tiles may be used by non-public applications only for development with few requests. Enable with VITE_ENABLE_OPENRAILWAYMAP=true for development; the railway track layer comes from AFIS's own OpenStreetMap extract.",
};

export const TRACK_COLOUR = "#c084fc";
