import { ReactNode, useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { Button } from "@/components/ui/button";
import { BASEMAPS, BasemapKey, DEFAULT_BASEMAP, INDIA_BOUNDS, OPENRAILWAYMAP, TRACK_COLOUR } from "./config";
import { Corridor, GeoStation, fetchTrack, makeResolver, useGeoStations } from "./geoApi";
import { escapeHtml } from "./geoUtils";
import { GeoMapContext, stationPositionText } from "./context";

export interface LegendItem { label: string; color: string; shape?: "dot" | "line" | "ring" | "dash" | "badge" }

export interface GeoMapProps {
  /** Accessible name of the map region. */
  label: string;
  heightClass?: string;
  legend?: LegendItem[];
  /** Page-specific caption lines (data source, scope, caveats). */
  caption?: ReactNode;
  /** Overlay message (empty data, missing coordinates…). */
  notice?: string | null;
  /** Highlighted stations, e.g. origin and destination. */
  highlight?: { station: string; color: string; label?: string }[];
  onStationClick?: (station: GeoStation) => void;
  /** [lon, lat] points to fit; refitted when `key` changes. */
  fit?: { key: string; points: [number, number][] } | null;
  toolbar?: ReactNode;
  /** Fewer controls, for side panels. */
  compact?: boolean;
  defaultLabels?: boolean;
  showCorridorSelect?: boolean;
  /** Basemap to start with (e.g. the standard style on light pages); VITE_MAP_TILES=off still wins. */
  defaultBasemap?: BasemapKey;
  children?: ReactNode;
}

const SELECT = "h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground";
function LegendSwatch({ item }: { item: LegendItem }) {
  const common = { background: item.color } as const;
  if (item.shape === "line") return <span className="inline-block h-0.5 w-4 align-middle" style={common} aria-hidden="true" />;
  if (item.shape === "dash") return <span className="inline-block w-4 align-middle border-t-2 border-dashed" style={{ borderColor: item.color }} aria-hidden="true" />;
  if (item.shape === "ring") return <span className="inline-block h-2.5 w-2.5 rounded-full align-middle border-2" style={{ borderColor: item.color }} aria-hidden="true" />;
  if (item.shape === "badge") return <span className="inline-block h-2.5 w-3.5 rounded-sm align-middle" style={common} aria-hidden="true" />;
  return <span className="inline-block h-2 w-2 rounded-full align-middle" style={common} aria-hidden="true" />;
}

/**
 * The AFIS geographic map: OpenStreetMap basemap (configurable), the mapped railway track of the hub
 * corridors loaded for the current viewport, AFIS stations at their located OpenStreetMap station,
 * station search and zoom controls. Page layers (counts, paths, points) are children that use
 * useGeoMap(). When the map cannot be created, a clear message is shown instead of any schematic.
 */
export function GeoMap({
  label, heightClass = "h-80", legend = [], caption, notice, highlight = [], onStationClick, fit, toolbar,
  compact = false, defaultLabels = true, showCorridorSelect = false, defaultBasemap, children,
}: GeoMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<L.Map | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [basemap, setBasemap] = useState<BasemapKey>(DEFAULT_BASEMAP === "none" ? "none" : defaultBasemap || DEFAULT_BASEMAP);
  const [showTrack, setShowTrack] = useState(true);
  const [showOrm, setShowOrm] = useState(false);
  const [labels, setLabels] = useState(defaultLabels);
  const [tileProblem, setTileProblem] = useState<string | null>(null);
  const [trackProblem, setTrackProblem] = useState<string | null>(null);
  const [zoomTick, setZoomTick] = useState(0);
  const [moveTick, setMoveTick] = useState(0);
  const [found, setFound] = useState<string | null>(null);
  const [corridors, setCorridors] = useState<Corridor[]>([]);
  const { data: stationsData, error: stationsError } = useGeoStations();
  const stations = useMemo(() => stationsData?.stations || [], [stationsData]);
  const resolve = useMemo(() => makeResolver(stations), [stations]);
  const onClickRef = useRef(onStationClick);
  onClickRef.current = onStationClick;

  useEffect(() => {
    if (!containerRef.current) return;
    let m: L.Map;
    try {
      m = L.map(containerRef.current, {
        minZoom: 3, maxZoom: 18, zoomSnap: 0.5,
        maxBounds: L.latLngBounds([[-8, 52], [45, 112]]), maxBoundsViscosity: 0.7,
        // Scrolling the page must not zoom the map: wheel zoom only after the map is clicked or focused.
        scrollWheelZoom: false,
      });
      m.fitBounds(INDIA_BOUNDS);
    } catch (e: unknown) {
      setFailure(e instanceof Error ? e.message : "the map could not be created");
      return;
    }
    m.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener noreferrer">Leaflet</a>');
    m.on("click focus", () => m.scrollWheelZoom.enable());
    m.on("mouseout blur", () => m.scrollWheelZoom.disable());
    m.on("zoomend", () => setZoomTick((v) => v + 1));
    m.on("moveend", () => setMoveTick((v) => v + 1));
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => m.invalidateSize()) : null;
    observer?.observe(containerRef.current);
    setMap(m);
    return () => { observer?.disconnect(); m.stop(); m.off(); m.remove(); setMap(null); };
  }, []);

  // Basemap tiles: interactive use only, attribution always shown.
  useEffect(() => {
    setTileProblem(null);
    const b = BASEMAPS[basemap];
    if (!map || !b.url) return;
    let loaded = 0;
    let failed = 0;
    const layer = L.tileLayer(b.url, { attribution: b.attribution, maxZoom: 19, className: b.className, referrerPolicy: "strict-origin-when-cross-origin" } as L.TileLayerOptions);
    layer.on("tileload", () => { loaded += 1; setTileProblem(null); });
    layer.on("tileerror", () => {
      failed += 1;
      if (failed >= 3 && loaded === 0) setTileProblem("Basemap tiles could not be loaded (offline, blocked or rate-limited). Stations and track are still drawn at their coordinates.");
    });
    layer.addTo(map);
    return () => { layer.remove(); };
  }, [map, basemap]);

  // OpenRailwayMap overlay: development only (see config.ts).
  useEffect(() => {
    if (!map || !showOrm || !OPENRAILWAYMAP.enabled) return;
    const layer = L.tileLayer(OPENRAILWAYMAP.url, { attribution: OPENRAILWAYMAP.attribution, maxZoom: 19, tileSize: 256, opacity: 0.9, referrerPolicy: "strict-origin-when-cross-origin" } as L.TileLayerOptions);
    layer.on("tileerror", () => setTileProblem("OpenRailwayMap tiles could not be loaded."));
    layer.addTo(map);
    return () => { layer.remove(); };
  }, [map, showOrm]);

  // Mapped railway track, only for the current viewport and simplified for its zoom.
  useEffect(() => {
    if (!map || !showTrack) return;
    let cancelled = false;
    let group: L.FeatureGroup | null = null;
    const timer = setTimeout(() => {
      const b = map.getBounds();
      fetchTrack([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], map.getZoom())
        .then((t) => {
          if (cancelled) return;
          setTrackProblem(t.corridors.length ? null : "No mapped track in this area.");
          group = L.featureGroup([], { attribution: "Track: AFIS extract of OpenStreetMap data" });
          for (const c of t.corridors) {
            const line = L.polyline(c.coordinates.map(([lon, lat]) => [lat, lon] as [number, number]), { color: TRACK_COLOUR, weight: 2, opacity: 0.7, interactive: true });
            line.bindTooltip(`${escapeHtml(c.from)} – ${escapeHtml(c.to)}: ${c.distanceKm} km of mapped track`, { sticky: true });
            group.addLayer(line);
          }
          group.addTo(map);
          group.bringToBack();
        })
        .catch((e) => !cancelled && setTrackProblem(`Railway track could not be loaded (${e.message}).`));
    }, 200);
    return () => { cancelled = true; clearTimeout(timer); group?.remove(); };
  }, [map, showTrack, moveTick]);

  // Corridor list for "Zoom to corridor" (country-level geometry, cached).
  useEffect(() => {
    if (!showCorridorSelect) return;
    let alive = true;
    fetchTrack([66, 5, 99, 38], 4).then((t) => alive && setCorridors(t.corridors)).catch(() => undefined);
    return () => { alive = false; };
  }, [showCorridorSelect]);

  // AFIS stations at their located OpenStreetMap station.
  const highlightKey = highlight.map((h) => `${h.station}:${h.color}:${h.label || ""}`).join("|");
  useEffect(() => {
    if (!map || !stations.length) return;
    const group = L.layerGroup();
    const byName = new Map(highlight.map((h) => [h.station, h]));
    for (const s of stations) {
      if (!s.coordinates) continue;
      const [lon, lat] = s.coordinates;
      const h = byName.get(s.station);
      const isFound = found === s.station;
      const dot = L.circleMarker([lat, lon], {
        radius: h || isFound ? 7 : 3.5, color: h ? h.color : "#e2e8f0", weight: h || isFound ? 3 : 1,
        fillColor: h ? h.color : "#94a3b8", fillOpacity: h ? 0.35 : 1,
      });
      const text = `${escapeHtml(s.station)}${h?.label ? ` · ${escapeHtml(h.label)}` : ""}`;
      dot.bindTooltip(text, labels || h || isFound ? { permanent: true, direction: "right", offset: [h ? 10 : 14, 0], className: "afis-map-label" } : { direction: "top" });
      dot.bindPopup(`<div class="afis-map-popup"><div class="afis-map-popup-title">${escapeHtml(s.station)} <span>· ${escapeHtml(s.code)}${s.zone ? ` · ${escapeHtml(s.zone)}` : ""}</span></div><p class="muted">Position: ${escapeHtml(stationPositionText(s))}</p></div>`, { className: "afis-map-popup-wrap" });
      if (onClickRef.current) dot.on("click", () => onClickRef.current?.(s));
      group.addLayer(dot);
    }
    group.addTo(map);
    return () => { group.remove(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, stations, labels, highlightKey, found]);

  // Fit to the page's points when they change.
  const fitKey = fit?.key;
  useEffect(() => {
    if (!map || !fit || !fit.points.length) return;
    // Not animated: a zoom animation still running when the map unmounts makes Leaflet throw.
    if (fit.points.length === 1) map.setView([fit.points[0][1], fit.points[0][0]], 9, { animate: false });
    else map.fitBounds(L.latLngBounds(fit.points.map(([lon, lat]) => [lat, lon] as [number, number])), { padding: [28, 28], maxZoom: 10, animate: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, fitKey]);

  const located = stations.filter((s) => s.coordinates).sort((a, b) => a.station.localeCompare(b.station));
  const findStation = (name: string) => {
    const s = located.find((x) => x.station === name);
    if (!map || !s?.coordinates) return;
    setFound(name);
    map.setView([s.coordinates[1], s.coordinates[0]], 11);
  };
  const zoomToCorridor = (key: string) => {
    const c = corridors.find((x) => `${x.from}|${x.to}` === key);
    if (map && c) map.fitBounds(L.latLngBounds(c.coordinates.map(([lon, lat]) => [lat, lon] as [number, number])), { padding: [24, 24] });
  };
  const notices = [failure ? null : notice, stationsError ? `Station positions could not be loaded (${stationsError}).` : null, tileProblem, showTrack ? trackProblem : null]
    .filter((n): n is string => Boolean(n));
  const sources = stationsData?.sources;
  const unmappedHighlights = highlight.map((h) => h.station).filter((n) => stations.length && !located.some((s) => s.station === n));

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-2 text-xs" role="group" aria-label={`${label} controls`}>
        <label className="space-y-1">
          <span className="kpi-label block">Find station</span>
          <select className={SELECT} value="" onChange={(e) => findStation(e.target.value)} aria-label="Find station" disabled={!located.length}>
            <option value="">Select…</option>
            {located.map((s) => <option key={s.code} value={s.station}>{s.station} ({s.code})</option>)}
          </select>
        </label>
        {showCorridorSelect && (
          <label className="space-y-1">
            <span className="kpi-label block">Zoom to corridor</span>
            <select className={SELECT} value="" onChange={(e) => zoomToCorridor(e.target.value)} aria-label="Zoom to corridor" disabled={!corridors.length}>
              <option value="">Select…</option>
              {corridors.map((c) => <option key={`${c.from}|${c.to}`} value={`${c.from}|${c.to}`}>{c.from} – {c.to} ({c.distanceKm} km)</option>)}
            </select>
          </label>
        )}
        {!compact && (
          <label className="space-y-1">
            <span className="kpi-label block">Basemap</span>
            <select className={SELECT} value={basemap} onChange={(e) => setBasemap(e.target.value as BasemapKey)} aria-label="Basemap">
              {(Object.keys(BASEMAPS) as BasemapKey[]).map((k) => <option key={k} value={k}>{BASEMAPS[k].label}</option>)}
            </select>
          </label>
        )}
        <Button type="button" size="sm" variant="outline" className="h-8 text-xs text-foreground" onClick={() => { setFound(null); map?.fitBounds(INDIA_BOUNDS); }}>Zoom to India</Button>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pb-1.5">
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={showTrack} onChange={(e) => setShowTrack(e.target.checked)} />Railway track (OSM)</label>
          {!compact && (
            <label className="flex items-center gap-1.5" title={OPENRAILWAYMAP.enabled ? "OpenRailwayMap raster overlay (development use)" : OPENRAILWAYMAP.disabledReason}>
              <input type="checkbox" checked={showOrm && OPENRAILWAYMAP.enabled} disabled={!OPENRAILWAYMAP.enabled} onChange={(e) => setShowOrm(e.target.checked)} />
              OpenRailwayMap{OPENRAILWAYMAP.enabled ? " (dev)" : " (off)"}
            </label>
          )}
          <label className="flex items-center gap-1.5"><input type="checkbox" checked={labels} onChange={(e) => setLabels(e.target.checked)} />Station labels</label>
        </div>
        {toolbar}
      </div>

      <figure className="afis-geo-map relative rounded-lg overflow-hidden border border-border/50">
        {failure ? (
          <div className={`${heightClass} flex items-center justify-center p-4`} role="alert">
            <p className="text-xs text-red-300 text-center">Geographic map unavailable ({failure}). No schematic substitute is shown; the lists on this page still hold every record.</p>
          </div>
        ) : (
          <div ref={containerRef} className={`${heightClass} w-full`} role="region" aria-label={label} />
        )}
        {notices.length > 0 && (
          <div className="pointer-events-none absolute inset-x-0 top-2 z-[500] flex flex-col items-center gap-1 px-2">
            {notices.slice(0, 2).map((n) => (
              <p key={n} role="status" className="rounded-md bg-card/90 border border-border/60 px-3 py-1.5 text-[11px] text-foreground">{n}</p>
            ))}
          </div>
        )}
        <figcaption className="px-3 py-2 text-[11px] text-muted-foreground space-y-0.5">
          <span className="flex flex-wrap gap-x-3 gap-y-1" aria-label="Map legend">
            <span><LegendSwatch item={{ label: "", color: "#94a3b8" }} /> AFIS station</span>
            <span><LegendSwatch item={{ label: "", color: TRACK_COLOUR, shape: "line" }} /> Mapped railway track (OSM)</span>
            {legend.map((l) => <span key={l.label}><LegendSwatch item={l} /> {l.label}</span>)}
          </span>
          {caption}
          {unmappedHighlights.length > 0 && (
            <span className="block text-warning">Not on the map (no located station): {unmappedHighlights.join(", ")}.</span>
          )}
          {sources && (
            <span className="block">
              Stations: {sources.stations}{sources.dataTimestamp ? ` (OpenStreetMap data as of ${sources.dataTimestamp.slice(0, 10)})` : ""}. Track: {sources.track}. {sources.trackCaveat}
              {sources.planningNetwork ? ` AFIS planning distances here use ${sources.planningNetwork.label}.` : ""}
            </span>
          )}
        </figcaption>
      </figure>
      <GeoMapContext.Provider value={{ map, stations, resolve, zoomTick }}>{children}</GeoMapContext.Provider>
    </div>
  );
}
