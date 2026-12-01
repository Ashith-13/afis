import { Button } from "@/components/ui/button";
import { fmtWhen } from "@/components/operations/analysis/derive";
import type { WagonFilters, WagonList } from "./types";
import { FITNESS_LABEL } from "./derive";
import { LazyWagonGeoMap } from "@/components/map/LazyMaps";

const SELECT = "h-8 w-full rounded-md border border-input bg-background px-2 text-xs text-foreground";

/** Filters for the wagon records shown on the map and used for allocation candidates. */
export function WagonFiltersPanel({
  facets, value, onChange, onReset,
}: {
  facets: WagonList["facets"] | null;
  value: WagonFilters;
  onChange: (f: WagonFilters) => void;
  onReset: () => void;
}) {
  const field = (key: keyof WagonFilters, label: string, options: { value: string; label: string }[]) => (
    <div className="space-y-1">
      <label className="kpi-label" htmlFor={`wf-${key}`}>{label}</label>
      <select id={`wf-${key}`} className={SELECT} value={value[key] || ""} onChange={(e) => onChange({ ...value, [key]: e.target.value || undefined })}>
        <option value="">All</option>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </div>
  );
  return (
    <form className="space-y-3" aria-label="Wagon filters" onSubmit={(e) => e.preventDefault()}>
      {field("type", "Wagon type", (facets?.types || []).map((t) => ({ value: t, label: t })))}
      {field("commodity", "Commodity compatibility", (facets?.commodities || []).map((c) => ({ value: c, label: c })))}
      {field("zone", "Zone", (facets?.zones || []).map((z) => ({ value: z, label: z })))}
      {field("station", "Location", (facets?.stations || []).map((s) => ({ value: s, label: s })))}
      {field("status", "Availability status", [
        { value: "eligible", label: "Eligible for allocation" }, { value: "available", label: "Available (recorded)" },
        { value: "maintenance", label: "Maintenance / inspection" }, { value: "assigned", label: "Assigned" }, { value: "in-transit", label: "In transit" },
      ])}
      {field("fitness", "Fitness", (facets?.fitness || []).map((f) => ({ value: f, label: FITNESS_LABEL[f] || f })))}
      <p className="text-[11px] text-muted-foreground">Verification: wagon records are operator-entered or imported, not FOIS/RMS-verified.</p>
      <Button type="button" size="sm" variant="outline" className="w-full h-8 text-xs text-foreground" onClick={onReset}>Reset filters</Button>
    </form>
  );
}

/**
 * Recorded wagon locations on a geographic map (located OpenStreetMap stations and mapped track),
 * with counts per station. Not live tracking.
 */
export function WagonLocations({ list, loading, error }: { list: WagonList | null; loading: boolean; error: string | null }) {
  const stations = list?.byStation || [];
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="status-badge bg-muted text-muted-foreground">Recorded locations · not live tracking</span>
        {list && <span>{list.total} wagon record(s) match{list.truncated ? " (list truncated)" : ""} · computed {fmtWhen(list.computedAt)}</span>}
      </div>
      <LazyWagonGeoMap list={list} />
      {error ? <p role="alert" className="text-xs text-red-300">Could not load wagons: {error}</p>
        : loading && !list ? <div className="h-24 rounded-lg bg-muted/40 animate-pulse" />
        : stations.length === 0 ? <p className="text-xs">No wagon record matches these filters.</p>
        : (
          <div className="max-h-56 overflow-auto">
            <table className="w-full text-xs" aria-label="Wagons by station">
              <thead className="sticky top-0 bg-card">
                <tr className="text-muted-foreground border-b border-border/50">
                  <th scope="col" className="text-left py-1 pr-2 font-medium">Recorded location</th>
                  <th scope="col" className="text-right py-1 pr-2 font-medium"><span className="inline-block h-2 w-2 rounded-full bg-success mr-1" aria-hidden="true" />Eligible</th>
                  <th scope="col" className="text-right py-1 pr-2 font-medium"><span className="inline-block h-2 w-2 rounded-full bg-warning mr-1" aria-hidden="true" />Inspection</th>
                  <th scope="col" className="text-right py-1 pr-2 font-medium"><span className="inline-block h-2 w-2 rounded-full bg-primary mr-1" aria-hidden="true" />Committed</th>
                  <th scope="col" className="text-right py-1 font-medium">Total</th>
                </tr>
              </thead>
              <tbody>
                {stations.map((s) => (
                  <tr key={s.station} className="border-b border-border/30 last:border-0">
                    <td className="py-1 pr-2 text-foreground">{s.station}{s.zone ? <span className="text-muted-foreground"> · {s.zone}</span> : <span className="text-muted-foreground"> · off network</span>}</td>
                    <td className="py-1 pr-2 text-right font-mono">{s.eligible}</td>
                    <td className="py-1 pr-2 text-right font-mono">{s.maintenance}</td>
                    <td className="py-1 pr-2 text-right font-mono">{s.committed}</td>
                    <td className="py-1 text-right font-mono text-foreground">{s.total}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      {list && list.wagons.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer text-primary">Wagon records ({list.wagons.length}{list.truncated ? ` of ${list.total}` : ""})</summary>
          <div className="overflow-x-auto mt-2 max-h-80">
            <table className="w-full">
              <thead className="sticky top-0 bg-card">
                <tr className="text-muted-foreground border-b border-border/50">
                  {["Wagon", "Type", "Status", "Recorded location", "Fitness", "Eligible", "Record time"].map((h) => <th key={h} scope="col" className="text-left py-1 pr-3 font-medium">{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {list.wagons.map((w) => (
                  <tr key={w.id} className="border-b border-border/30 last:border-0">
                    <td className="py-1 pr-3 font-mono text-foreground">{w.wagonNumber}</td>
                    <td className="py-1 pr-3">{w.wagonType}</td>
                    <td className="py-1 pr-3">{w.status}</td>
                    <td className="py-1 pr-3">{w.station || `${w.recordedLocation} (off network)`}</td>
                    <td className="py-1 pr-3">{FITNESS_LABEL[w.fitness]}</td>
                    <td className="py-1 pr-3">{w.eligible ? <span className="text-success">Yes</span> : <span title={w.ineligibleReasons.join("; ")}>No: {w.ineligibleReasons.join("; ")}</span>}</td>
                    <td className="py-1">{w.recordedAt ? fmtWhen(w.recordedAt) : "not recorded"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </div>
  );
}
