import { useEffect, useMemo, useState } from "react";
import API from "@/api/axiosConfig";
import { fmtWhen } from "@/components/operations/analysis/derive";
import { WagonGeoMap } from "@/components/operations/allocation/WagonGeoMap";
import { FITNESS_LABEL } from "@/components/operations/allocation/derive";
import type { WagonList } from "@/components/operations/allocation/types";
import type { MapPoint } from "../layers";
import { makeResolver, useGeoStations } from "../geoApi";
import { escapeHtml } from "../geoUtils";

export interface WagonForMap { wagonNumber: string; currentLocation?: string; locationHistory?: { location: string; timestamp: string }[] }

const SELECT = "h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground";

/**
 * Wagon inventory map: recorded station-level stock (GET /operations/allocation/wagons) with type,
 * zone and fitness filters plus the page's status filter, and the selected wagon's recorded location
 * history (operator-entered) numbered in time order. Never animated: there is no live feed.
 */
export function WagonStockMap({ status, selected }: { status?: string; selected?: WagonForMap | null }) {
  const [filters, setFilters] = useState<{ type?: string; zone?: string; fitness?: string }>({});
  const [list, setList] = useState<WagonList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { data: geo } = useGeoStations();
  const resolve = useMemo(() => makeResolver(geo?.stations || []), [geo]);
  useEffect(() => {
    let alive = true;
    API.get("/operations/allocation/wagons", { params: { ...filters, status } })
      .then((r) => { if (alive) { setList(r.data.data); setError(null); } })
      .catch((e) => alive && setError(e?.response?.data?.message || e?.message || "request failed"));
    return () => { alive = false; };
  }, [filters, status]);

  const history: MapPoint[] = useMemo(() => {
    const entries = [...(selected?.locationHistory || [])].sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
    return entries.flatMap((h, i) => {
      const s = resolve(h.location);
      return s?.coordinates ? [{
        id: `${i}`, lon: s.coordinates[0], lat: s.coordinates[1], color: "#fbbf24", badge: String(i + 1),
        title: `${selected!.wagonNumber} recorded at ${s.station} (${i + 1})`,
        popupHtml: `<div class="afis-map-popup"><div class="afis-map-popup-title">${escapeHtml(selected!.wagonNumber)} · ${i + 1}</div><p>${escapeHtml(s.station)} · ${escapeHtml(fmtWhen(h.timestamp))}</p><p class="muted">Recorded location (operator-entered), not live tracking.</p></div>`,
      }] : [];
    });
  }, [selected, resolve]);
  const historyCount = selected?.locationHistory?.length || 0;
  const field = (key: "type" | "zone" | "fitness", label: string, options: { value: string; label: string }[]) => (
    <label className="space-y-1">
      <span className="kpi-label block">{label}</span>
      <select className={SELECT} aria-label={label} value={filters[key] || ""} onChange={(e) => setFilters((f) => ({ ...f, [key]: e.target.value || undefined }))}>
        <option value="">All</option>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );

  return (
    <div className="space-y-2">
      {error && <p role="alert" className="text-xs text-red-300">Station stock could not be loaded: {error}</p>}
      <WagonGeoMap
        list={list}
        history={history}
        toolbar={<>
          {field("type", "Wagon type", (list?.facets.types || []).map((t) => ({ value: t, label: t })))}
          {field("zone", "Zone", (list?.facets.zones || []).map((z) => ({ value: z, label: z })))}
          {field("fitness", "Fitness", (list?.facets.fitness || []).map((f) => ({ value: f, label: FITNESS_LABEL[f as keyof typeof FITNESS_LABEL] || f })))}
        </>}
        caption={selected ? (
          <span className="block">
            {selected.wagonNumber}: {historyCount ? `${history.length} of ${historyCount} recorded location(s) placed, numbered in time order` : "no recorded location history; only its current recorded station is counted above"}.
          </span>
        ) : <span className="block">Select a wagon in the list to show its recorded location history.</span>}
      />
    </div>
  );
}
