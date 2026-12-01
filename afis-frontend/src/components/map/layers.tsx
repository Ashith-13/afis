import { useEffect, useRef } from "react";
import L from "leaflet";
import { useGeoMap } from "./context";
import { fetchPath, PathPayload } from "./geoApi";
import { Category, addCounts, categoryRing, clusterByPixels, escapeHtml, visibleSum } from "./geoUtils";

const CLUSTER_RADIUS_PX = 34;

export interface CountPoint {
  /** Station name (also the key for opening its popup). */
  station: string;
  lat: number;
  lon: number;
  counts: Record<string, number>;
  /** Popup HTML for this station (content must already be escaped). */
  popupHtml?: string;
}

function countIcon(count: number, ring: string, cluster: boolean) {
  const size = Math.round(26 + Math.min(16, Math.sqrt(count) * 2));
  return L.divIcon({
    className: "afis-wagon-marker-wrap",
    html: `<div class="afis-wagon-marker${cluster ? " is-cluster" : ""}" style="width:${size}px;height:${size}px;background:${ring}"><span>${count}</span></div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
}

/**
 * One count marker per station (records at that station, ring split by category), merged into a
 * cluster when markers would overlap at the current zoom; selecting a cluster zooms into it.
 */
export function CountLayer({ points, categories, enabled, unit = "record(s)", open }: {
  points: CountPoint[];
  categories: Category[];
  enabled: ReadonlySet<string>;
  unit?: string;
  /** Opens this station's popup once its marker exists (nonce re-triggers). */
  open?: { station: string; nonce: number } | null;
}) {
  const { map, zoomTick } = useGeoMap();
  const opened = useRef<number | null>(null);
  useEffect(() => {
    if (!map) return;
    const group = L.layerGroup();
    const markers = new Map<string, L.Marker>();
    const keys = categories.map((c) => c.key).filter((k) => enabled.has(k));
    const pts = points
      .map((s) => ({ s, weight: visibleSum(s.counts, keys), p: map.latLngToLayerPoint([s.lat, s.lon]) }))
      .filter((x) => x.weight > 0)
      .map((x) => ({ ...x, x: x.p.x, y: x.p.y }));
    for (const members of clusterByPixels(pts, CLUSTER_RADIUS_PX)) {
      if (members.length === 1) {
        const { s, weight } = members[0];
        const marker = L.marker([s.lat, s.lon], {
          icon: countIcon(weight, categoryRing(s.counts, categories, enabled), false),
          title: `${s.station}: ${weight} ${unit} shown`, alt: `${s.station}: ${weight} ${unit} shown`, riseOnHover: true,
        });
        if (s.popupHtml) marker.bindPopup(s.popupHtml, { maxWidth: 320, className: "afis-map-popup-wrap" });
        markers.set(s.station, marker);
        group.addLayer(marker);
      } else {
        const counts = addCounts(members.map((m) => m.s.counts), categories.map((c) => c.key));
        const total = members.reduce((n, m) => n + m.weight, 0);
        const lat = members.reduce((n, m) => n + m.s.lat * m.weight, 0) / total;
        const lon = members.reduce((n, m) => n + m.s.lon * m.weight, 0) / total;
        const names = members.map((m) => `${m.s.station} (${m.weight})`).join(", ");
        const marker = L.marker([lat, lon], {
          icon: countIcon(total, categoryRing(counts, categories, enabled), true),
          title: `${members.length} stations: ${names}. Select to zoom in.`, alt: `${members.length} stations: ${names}`,
        });
        marker.bindTooltip(`${escapeHtml(names)}<br/><em>Select to zoom in</em>`, { direction: "top" });
        marker.on("click", () => map.fitBounds(L.latLngBounds(members.map((m) => [m.s.lat, m.s.lon] as [number, number])).pad(0.6), { maxZoom: 9 }));
        group.addLayer(marker);
      }
    }
    group.addTo(map);
    if (open && opened.current !== open.nonce && markers.has(open.station)) {
      markers.get(open.station)!.openPopup();
      opened.current = open.nonce;
    }
    return () => { group.remove(); };
  }, [map, points, categories, enabled, unit, zoomTick, open]);
  return null;
}

export interface PathSpec {
  id: string;
  /** Explicit station sequence, or from/to for the planning-network shortest path. */
  stations?: string[];
  from?: string;
  to?: string;
  color: string;
  weight?: number;
  dashArray?: string;
  opacity?: number;
  label: string;
}

/**
 * Mapped track along each path (from /api/geo/path). Legs without a mapped corridor are not drawn;
 * they are reported through onLoaded so the page can say so.
 */
export function PathLayer({ paths, onLoaded, fitOnLoad = false }: {
  paths: PathSpec[];
  onLoaded?: (id: string, payload: PathPayload | null, error?: string) => void;
  fitOnLoad?: boolean;
}) {
  const { map } = useGeoMap();
  const onLoadedRef = useRef(onLoaded);
  onLoadedRef.current = onLoaded;
  const key = JSON.stringify(paths);
  useEffect(() => {
    if (!map || !paths.length) return;
    let cancelled = false;
    const group = L.featureGroup().addTo(map);
    Promise.all(paths.map((p) => fetchPath(p.stations ? { stations: p.stations } : { from: p.from, to: p.to })
      .then((payload) => ({ p, payload, error: undefined as string | undefined }))
      .catch((e) => ({ p, payload: null, error: e.message as string }))))
      .then((results) => {
        if (cancelled) return;
        const bounds: [number, number][] = [];
        for (const { p, payload, error } of results) {
          onLoadedRef.current?.(p.id, payload, error);
          for (const leg of payload?.legs || []) {
            if (!leg.mapped) continue;
            const latlngs = leg.coordinates.map(([lon, lat]) => [lat, lon] as [number, number]);
            bounds.push(...latlngs);
            const line = L.polyline(latlngs, { color: p.color, weight: p.weight ?? 4, opacity: p.opacity ?? 0.95, dashArray: p.dashArray });
            line.bindTooltip(`${escapeHtml(p.label)}: ${escapeHtml(leg.from)} – ${escapeHtml(leg.to)}, ${leg.mappedKm} km of mapped track`, { sticky: true });
            group.addLayer(line);
          }
        }
        if (fitOnLoad && bounds.length > 1) map.fitBounds(L.latLngBounds(bounds), { padding: [28, 28], maxZoom: 10, animate: false });
      });
    return () => { cancelled = true; group.remove(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, key, fitOnLoad]);
  return null;
}

export interface MapPoint {
  id: string;
  lat: number;
  lon: number;
  color: string;
  /** Short text in the marker (e.g. a sequence number). */
  badge?: string;
  title: string;
  /** Popup HTML (content must already be escaped). */
  popupHtml?: string;
}

/** Point markers with a short badge (recorded event order, a labelled simulated position…). */
export function PointsLayer({ points }: { points: MapPoint[] }) {
  const { map } = useGeoMap();
  const key = JSON.stringify(points);
  useEffect(() => {
    if (!map || !points.length) return;
    const group = L.layerGroup();
    for (const p of points) {
      const marker = L.marker([p.lat, p.lon], {
        icon: L.divIcon({
          className: "afis-wagon-marker-wrap",
          html: `<div class="afis-point-marker" style="background:${p.color}">${escapeHtml(p.badge || "")}</div>`,
          iconSize: [22, 22], iconAnchor: [11, 11],
        }),
        title: p.title, alt: p.title, riseOnHover: true, zIndexOffset: 500,
      });
      if (p.popupHtml) marker.bindPopup(p.popupHtml, { maxWidth: 320, className: "afis-map-popup-wrap" });
      group.addLayer(marker);
    }
    group.addTo(map);
    return () => { group.remove(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, key]);
  return null;
}
