/**
 * Client for /api/geo: located stations, viewport track and path geometry, cached per session.
 * Station names are resolved only through the hubs.json codes and aliases the server sends
 * (the same mapping the backend uses); anything else is unresolved, never guessed.
 */
import { useEffect, useState } from "react";
import API from "@/api/axiosConfig";
import { errorMessage as message } from "./context";

export interface GeoStation {
  station: string; code: string; zone: string | null; aliases: string[];
  /** [longitude, latitude] of the located OpenStreetMap station, or null when unmapped. */
  coordinates: [number, number] | null;
  source: "osm-station-db" | "osm-snapshot" | null;
  osm: { type: "node" | "way"; id: number; name: string | null; matchedBy: string; distanceFromHubKm: number | null } | null;
  dataTimestamp: string | null;
  unmappedReason: string | null;
}

export interface GeoSources {
  stations: string; track: string; trackSource: string | null; dataTimestamp: string | null;
  attribution: string; trackCaveat: string; snapshotProblem: string | null;
}

export interface StationsPayload { stations: GeoStation[]; sources: GeoSources & { planningNetwork?: { source: string; label: string } } }
export interface Corridor { from: string; to: string; distanceKm: number; coordinates: [number, number][] }
export interface TrackPayload { corridors: Corridor[]; zoom: number; points: number; sources: GeoSources }
export interface PathLeg { from: string; to: string; mapped: boolean; mappedKm: number | null; coordinates: [number, number][] }
export interface PathPayload {
  found?: boolean; note?: string; distanceKm?: number;
  network?: { source: string; label: string; phrase: string };
  stations: string[]; unresolved: string[]; legs: PathLeg[]; mappedKm: number | null; unmappedLegs: string[]; sources: GeoSources;
}


let stationsPromise: Promise<StationsPayload> | null = null;
export function fetchStations(): Promise<StationsPayload> {
  stationsPromise ||= API.get("/geo/stations").then((r) => r.data.data).catch((e) => { stationsPromise = null; throw new Error(message(e)); });
  return stationsPromise;
}

const trackCache = new Map<string, Promise<TrackPayload>>();
/** Track inside [minLon, minLat, maxLon, maxLat] at this zoom (box rounded so nearby views share a request). */
export function fetchTrack(bbox: [number, number, number, number], zoom: number): Promise<TrackPayload> {
  const r = (n: number, f: (x: number) => number) => f(n * 2) / 2;
  const box = [r(bbox[0], Math.floor), r(bbox[1], Math.floor), r(bbox[2], Math.ceil), r(bbox[3], Math.ceil)]
    .map((n, i) => Math.max(i % 2 ? -90 : -180, Math.min(i % 2 ? 90 : 180, n)));
  const key = `${box.join(",")}|${Math.floor(zoom)}`;
  if (!trackCache.has(key)) {
    trackCache.set(key, API.get("/geo/track", { params: { bbox: box.join(","), zoom: Math.floor(zoom) } })
      .then((res) => res.data.data)
      .catch((e) => { trackCache.delete(key); throw new Error(message(e)); }));
  }
  return trackCache.get(key)!;
}

const pathCache = new Map<string, Promise<PathPayload>>();
/** Mapped track along a station sequence, or the planning-network path from → to. */
export function fetchPath(spec: { stations?: string[]; from?: string; to?: string }): Promise<PathPayload> {
  const params = spec.stations ? { stations: spec.stations.join(",") } : { from: spec.from, to: spec.to };
  const key = JSON.stringify(params);
  if (!pathCache.has(key)) {
    pathCache.set(key, API.get("/geo/path", { params })
      .then((res) => res.data.data)
      .catch((e) => { pathCache.delete(key); throw new Error(message(e)); }));
  }
  return pathCache.get(key)!;
}

/** Name → AFIS station, matching the backend: codes and aliases case-insensitively, then the name. */
export function makeResolver(stations: GeoStation[]) {
  const map = new Map<string, GeoStation>();
  for (const s of stations) {
    map.set(s.station.toLowerCase(), s);
    for (const a of s.aliases) map.set(a.toLowerCase(), s);
  }
  return (name?: string | null): GeoStation | null => (name ? map.get(name.trim().toLowerCase()) || null : null);
}

export function useGeoStations() {
  const [state, setState] = useState<{ data: StationsPayload | null; error: string | null }>({ data: null, error: null });
  useEffect(() => {
    let alive = true;
    fetchStations().then((data) => alive && setState({ data, error: null })).catch((e) => alive && setState({ data: null, error: e.message }));
    return () => { alive = false; };
  }, []);
  return state;
}

/** For tests: forget cached responses. */
export function clearGeoCache() {
  stationsPromise = null;
  trackCache.clear();
  pathCache.clear();
}
