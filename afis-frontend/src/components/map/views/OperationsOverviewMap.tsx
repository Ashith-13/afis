import { useEffect, useMemo, useState } from "react";
import API from "@/api/axiosConfig";
import { fmtWhen } from "@/components/operations/analysis/derive";
import { GeoMap } from "../GeoMap";
import { CountLayer, CountPoint } from "../layers";
import { escapeHtml, type Category } from "../geoUtils";

interface StationActivity {
  station: string; zone: string | null; coordinates: [number, number];
  wagons: { eligible: number; maintenance: number; committed: number; other: number; total: number; lastRecordedAt: string | null };
  openDemands: { count: number; tonnes: number; nonTonne: number };
  rakes: { rakeNumber: string; status: string }[];
}
interface Activity {
  computedAt: string;
  stations: StationActivity[];
  unmapped: { location: string; reason: string; counts: Record<string, number> }[];
  sources: { wagons: string; openDemands: string; rakes: string };
}

export type OverviewLayer = "wagons" | "demands" | "rakes";
const LAYERS: Record<OverviewLayer, { label: string; categories: Category[]; unit: string }> = {
  wagons: {
    label: "Recorded wagons", unit: "wagon record(s)",
    categories: [
      { key: "eligible", label: "Eligible", color: "hsl(var(--success))" },
      { key: "maintenance", label: "Under inspection", color: "hsl(var(--warning))" },
      { key: "committed", label: "Committed", color: "hsl(var(--primary))" },
      { key: "other", label: "Available, not eligible", color: "hsl(var(--muted-foreground))" },
    ],
  },
  demands: { label: "Open demands by origin", unit: "open demand(s)", categories: [{ key: "openDemands", label: "Open demands", color: "#f472b6" }] },
  rakes: { label: "Rake records", unit: "rake record(s)", categories: [{ key: "rakes", label: "Rake records", color: "#38bdf8" }] },
};

function popup(s: StationActivity) {
  const w = s.wagons;
  return `<div class="afis-map-popup"><div class="afis-map-popup-title">${escapeHtml(s.station)}${s.zone ? ` <span>· ${escapeHtml(s.zone)}</span>` : ""}</div>
    <table>
      <tr><td><i style="background:hsl(var(--success))"></i>Eligible wagons</td><td>${w.eligible}</td></tr>
      <tr><td><i style="background:hsl(var(--warning))"></i>Under inspection</td><td>${w.maintenance}</td></tr>
      <tr><td><i style="background:hsl(var(--primary))"></i>Committed</td><td>${w.committed}</td></tr>
      <tr><td><i style="background:hsl(var(--muted-foreground))"></i>Available, not eligible</td><td>${w.other}</td></tr>
      <tr class="total"><td>Wagon records</td><td>${w.total}</td></tr>
      <tr><td><i style="background:#f472b6"></i>Open demands from here</td><td>${s.openDemands.count}${s.openDemands.tonnes ? ` · ${s.openDemands.tonnes.toLocaleString("en-IN")} t` : ""}</td></tr>
      <tr><td><i style="background:#38bdf8"></i>Rake records</td><td>${s.rakes.length ? s.rakes.map((r) => escapeHtml(r.rakeNumber)).join(", ") : "0"}</td></tr>
    </table>
    <p>Last wagon record: ${w.lastRecordedAt ? escapeHtml(fmtWhen(w.lastRecordedAt)) : "not recorded"}</p>
    <p class="muted">AFIS records (operator-entered or imported; not FOIS/RMS-verified). Recorded locations, not live tracking.</p></div>`;
}

/**
 * Operator overview: recorded wagons, open demands and rake records per located station
 * (GET /geo/activity/operations). `layers` limits the choice (e.g. demand management shows demands).
 */
export function OperationsOverviewMap({ layers = ["wagons", "demands", "rakes"], heightClass = "h-[400px]", label = "Operations overview map" }: {
  layers?: OverviewLayer[];
  heightClass?: string;
  label?: string;
}) {
  const [data, setData] = useState<Activity | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [layer, setLayer] = useState<OverviewLayer>(layers[0]);
  useEffect(() => {
    let alive = true;
    API.get("/geo/activity/operations")
      .then((r) => alive && setData(r.data.data))
      .catch((e) => alive && setError(e?.response?.data?.message || e?.message || "request failed"));
    return () => { alive = false; };
  }, []);
  const def = LAYERS[layer];
  const enabled = useMemo(() => new Set(def.categories.map((c) => c.key)), [def]);
  const points: CountPoint[] = useMemo(() => (data?.stations || []).map((s) => ({
    station: s.station, lon: s.coordinates[0], lat: s.coordinates[1], popupHtml: popup(s),
    counts: { eligible: s.wagons.eligible, maintenance: s.wagons.maintenance, committed: s.wagons.committed, other: s.wagons.other, openDemands: s.openDemands.count, rakes: s.rakes.length },
  })), [data]);
  const unmappedKey = layer === "demands" ? "openDemands" : layer;
  const unmapped = (data?.unmapped || []).filter((u) => u.counts[unmappedKey]);
  const total = points.reduce((n, p) => n + def.categories.reduce((m, c) => m + (p.counts[c.key] || 0), 0), 0);

  return (
    <GeoMap
      label={label}
      heightClass={heightClass}
      compact
      showCorridorSelect
      notice={error ? `Station activity could not be loaded (${error}).` : data && !total ? `No ${def.label.toLowerCase()} at located stations.` : null}
      legend={def.categories.map((c) => ({ label: c.label, color: c.color, shape: "ring" as const }))}
      toolbar={layers.length > 1 ? (
        <div className="flex items-center gap-1 pb-1" role="radiogroup" aria-label="Map layer">
          {layers.map((l) => (
            <button key={l} type="button" role="radio" aria-checked={layer === l} onClick={() => setLayer(l)}
              className={`status-badge border text-xs ${layer === l ? "border-primary/60 bg-primary/10 text-foreground" : "border-border/60 text-muted-foreground"}`}>
              {LAYERS[l].label}
            </button>
          ))}
        </div>
      ) : undefined}
      caption={data && <>
        <span className="block">
          {total} {def.unit} at {points.filter((p) => def.categories.some((c) => p.counts[c.key])).length} located station(s) · computed {fmtWhen(data.computedAt)}.{" "}
          {layer === "wagons" ? data.sources.wagons : layer === "demands" ? data.sources.openDemands : data.sources.rakes}
        </span>
        {unmapped.length > 0 && (
          <span className="block text-warning">Not on the map: {unmapped.map((u) => `${u.location} (${u.counts[unmappedKey]})`).join(", ")}: no located AFIS station or position not recorded.</span>
        )}
      </>}
    >
      <CountLayer points={points} categories={def.categories} enabled={enabled} unit={def.unit} />
    </GeoMap>
  );
}
