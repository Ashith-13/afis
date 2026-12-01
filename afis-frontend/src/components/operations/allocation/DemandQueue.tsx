import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { STATUS_PILL } from "@/components/operations/statusPill";
import { fmtShort } from "@/components/operations/analysis/derive";
import type { DemandRow } from "./types";

const PRIORITY_STYLE: Record<string, string> = {
  Critical: "bg-destructive/30 text-red-300", High: "bg-warning/20 text-warning", Medium: "bg-primary/15 text-primary", Low: "bg-muted text-muted-foreground",
};
const SELECT = "h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground";

/** Open freight demands that still need wagons (server-side search, filter, sort and paging). */
export function DemandQueue({
  rows, total, page, pages, loading, error, search, priority, sort, selectedId,
  onSearch, onPriority, onSort, onPage, onSelect,
}: {
  rows: DemandRow[]; total: number; page: number; pages: number; loading: boolean; error: string | null;
  search: string; priority: string; sort: string; selectedId: string | null;
  onSearch: (v: string) => void; onPriority: (v: string) => void; onSort: (v: string) => void; onPage: (p: number) => void; onSelect: (id: string) => void;
}) {
  return (
    <div className="space-y-3">
      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1 min-w-0">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
          <Input className="pl-8 h-8 text-xs" placeholder="Search request ID, company, commodity or station" aria-label="Search demands" value={search} onChange={(e) => onSearch(e.target.value)} />
        </div>
        <div className="flex gap-2">
          <select aria-label="Filter demands by priority" className={SELECT} value={priority} onChange={(e) => onPriority(e.target.value)}>
            <option value="">All priorities</option>
            {["Critical", "High", "Medium", "Low"].map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
          <select aria-label="Sort demands" className={SELECT} value={sort} onChange={(e) => onSort(e.target.value)}>
            <option value="dispatch">Sort: dispatch date</option>
            <option value="urgency">Sort: urgency</option>
            <option value="required">Sort: required by</option>
            <option value="quantity">Sort: quantity</option>
            <option value="created">Sort: newest</option>
          </select>
        </div>
      </div>
      {error ? <p role="alert" className="text-xs text-red-300">Could not load demands: {error}</p> : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs" aria-label="Open freight demands">
            <thead>
              <tr className="text-muted-foreground border-b border-border/50">
                {["Demand", "Commodity · route", "Dispatch / required", "Priority · status"].map((h, i) => <th key={i} scope="col" className="text-left py-1.5 pr-2 font-medium">{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {loading && !rows.length ? (
                <tr><td colSpan={4} className="py-6"><div className="h-10 rounded bg-muted/40 animate-pulse" /></td></tr>
              ) : rows.length === 0 ? (
                <tr><td colSpan={4} className="py-6 text-center">{search ? "No open demand matches this search." : "No open demand needs wagons."}</td></tr>
              ) : rows.map((r) => {
                const pill = STATUS_PILL[r.status] || { label: r.status, style: "bg-muted text-muted-foreground" };
                const selected = r._id === selectedId;
                return (
                  <tr key={r._id} className={`border-b border-border/30 last:border-0 align-top ${selected ? "bg-primary/10" : ""}`} aria-selected={selected}>
                    <td className="py-1.5 pr-2">
                      <div className="font-mono text-primary whitespace-nowrap">{r.bookingRef || r._id.slice(-6).toUpperCase()}</div>
                      <div className="text-[11px] text-muted-foreground truncate max-w-[9rem]">{r.companyName || "—"}</div>
                      <Button type="button" size="sm" variant={selected ? "default" : "outline"} className={`h-6 mt-1 px-2 text-[11px] ${selected ? "" : "text-foreground"}`}
                        aria-label={`Analyse demand ${r.bookingRef || r._id}`} aria-pressed={selected} onClick={() => onSelect(r._id)}>
                        {selected ? "Selected" : "Analyse"}
                      </Button>
                    </td>
                    <td className="py-1.5 pr-2">
                      <div className="text-foreground">{r.commodityType} · <span className="font-mono">{r.unit && r.unit !== "tonnes" ? `${r.quantity} ${r.unit}` : `${r.quantity.toLocaleString("en-IN")} t`}</span></div>
                      <div className="text-[11px]">{r.sourceStation} → {r.destinationStation}</div>
                    </td>
                    <td className="py-1.5 pr-2 whitespace-nowrap">{fmtShort(r.preferredDate)} / {fmtShort(r.requiredDeliveryDate)}</td>
                    <td className="py-1.5 pr-2">
                      <div className="flex flex-col items-start gap-1">
                        {r.priority ? <span className={`status-badge ${PRIORITY_STYLE[r.priority] || ""}`}>{r.priority}</span> : null}
                        <span className={`status-badge whitespace-nowrap ${pill.style}`}>{pill.label}</span>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex items-center justify-between text-xs">
        <span>{total} open demand(s)</span>
        <div className="flex items-center gap-2">
          <Button type="button" size="sm" variant="outline" className="h-7 text-xs text-foreground" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</Button>
          <span>Page {page} of {Math.max(1, pages)}</span>
          <Button type="button" size="sm" variant="outline" className="h-7 text-xs text-foreground" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</Button>
        </div>
      </div>
    </div>
  );
}
