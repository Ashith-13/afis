import { Button } from "@/components/ui/button";
import { fmtWhen, networkPhrase } from "@/components/operations/analysis/derive";
import { NetworkSourceNote } from "@/components/operations/analysis/NetworkSourceNote";
import type { NetworkSummary } from "@/components/operations/analysis/types";
import type { Alternative } from "./types";

const STATUS_TEXT: Record<string, { text: string; chip: string }> = {
  "covered-confirmed": { text: "Covered", chip: "bg-success/20 text-success" },
  "covered-with-predictions": { text: "If predictions hold", chip: "bg-warning/20 text-warning" },
  "short-on-date": { text: "Short on date", chip: "bg-warning/20 text-warning" },
  "cannot-cover": { text: "Cannot cover", chip: "bg-destructive/30 text-red-300" },
};

/**
 * Feasible plans compared on recorded, explainable metrics only: wagons, positioning origins, empty
 * km on the network graph, readiness, unmet demand and trade-offs. No confidence score.
 */
export function AlternativesTable({ alternatives, selectedId, onSelect, network }: {
  alternatives: Alternative[]; selectedId: string | null; onSelect: (id: string) => void;
  /** The planning assessment's network; an OR-Tools row built on another network says so in its trade-offs. */
  network?: NetworkSummary | null;
}) {
  if (!alternatives.length) return <p className="text-xs">No alternative allocation can be computed for this demand from the recorded fleet.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs" aria-label="Alternative allocation options">
        <thead>
          <tr className="text-muted-foreground border-b border-border/50">
            {["Option", "Wagons", "From location", "Empty movement", "Readiness", "Unmet", "Trade-offs", ""].map((h, i) => <th key={i} scope="col" className="text-left py-1.5 pr-3 font-medium">{h}</th>)}
          </tr>
        </thead>
        <tbody>
          {alternatives.map((a) => {
            const selected = a.id === selectedId;
            const status = a.status ? STATUS_TEXT[a.status] : null;
            return (
              <tr key={a.id} className={`border-b border-border/30 last:border-0 align-top ${selected ? "bg-primary/10" : ""}`}>
                <td className="py-2 pr-3">
                  <div className="text-foreground">{a.label}</div>
                  <div className="flex flex-wrap gap-1 mt-1">
                    {a.recommended && <span className="status-badge bg-success/20 text-success">Recommended</span>}
                    {status && <span className={`status-badge ${status.chip}`}>{status.text}</span>}
                    <span className="status-badge bg-muted text-muted-foreground">{a.source === "or-tools" ? `OR-Tools · ${a.solverStatus}` : "Planning assessment"}</span>
                  </div>
                </td>
                <td className="py-2 pr-3 font-mono text-foreground">{a.wagonsFound}{a.wagonsRequired ? ` / ${a.wagonsRequired}` : ""}</td>
                <td className="py-2 pr-3">{a.positioningOrigins.map((o) => `${o.station} (${o.wagons})`).join(", ") || "—"}</td>
                <td className="py-2 pr-3 font-mono">{a.emptyKm.toLocaleString("en-IN")} km</td>
                <td className="py-2 pr-3">{a.readiness ? <>{fmtWhen(a.readiness)}<div className="text-[11px]">estimate · rake complete</div></> : "Not estimated"}</td>
                <td className="py-2 pr-3">{a.unmetWagons ? <span className="text-red-300">{a.unmetWagons} wagons · {a.unmetTonnes?.toLocaleString("en-IN")} t</span> : a.unmetWagons === 0 ? "None" : "—"}</td>
                <td className="py-2 pr-3"><ul className="space-y-0.5">{a.tradeOffs.map((t, i) => <li key={i}>{t}</li>)}</ul></td>
                <td className="py-2">
                  <Button type="button" size="sm" variant={selected ? "default" : "outline"} className={`h-7 text-xs ${selected ? "" : "text-foreground"}`}
                    aria-pressed={selected} aria-label={`Select option ${a.label}`} onClick={() => onSelect(a.id)}>
                    {selected ? "Selected" : "Select"}
                  </Button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="text-[11px] mt-2">Empty movement is the positioning distance on {networkPhrase(network)}. Readiness is when the last wagon would reach the origin at the planning speed; it excludes formation, inspection and loading unless configured.</p>
      <NetworkSourceNote network={network} />
    </div>
  );
}
