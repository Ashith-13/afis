import { GlassCard } from "@/components/shared/GlassCard";
import { useProviders } from "./hooks";
import { formatDate, type ProviderStatus } from "./api";

const STATE: Record<ProviderStatus["state"], { label: string; className: string }> = {
  available: { label: "Available", className: "bg-success/15 text-success" },
  degraded: { label: "Degraded", className: "bg-warning/15 text-warning" },
  "key-required": { label: "Key required", className: "bg-warning/15 text-warning" },
  "awaiting-access": { label: "Awaiting access", className: "bg-muted text-muted-foreground" },
  "not-authorised": { label: "Not authorised", className: "bg-muted text-muted-foreground" },
  disabled: { label: "Disabled", className: "bg-muted text-muted-foreground" },
};

/**
 * Which external data sources AFIS uses, whether each is available, and what is missing for the
 * others (IMD account, FOIS/CRIS authorisation). Also states the measured national OpenStreetMap
 * coverage against the AFIS planning network, so a map of India is never read as full coverage.
 */
export function DataSourcesPanel({ compact = false }: { compact?: boolean }) {
  const { data, loading, error, reload } = useProviders();
  const nc = data?.nationalCoverage;
  return (
    <GlassCard hover={false} className={compact ? "p-4" : ""}>
      <h3 className="text-sm font-semibold mb-1">Data sources</h3>
      <p className="text-[11px] text-muted-foreground mb-3">What feeds AFIS today, and what would need access first.</p>
      {loading && <div className="h-[180px] rounded bg-muted/40 animate-pulse" />}
      {!loading && error && (
        <div className="text-xs">
          <p>Data-source status could not be loaded: {error}</p>
          <button type="button" onClick={reload} className="mt-2 h-7 rounded-md border border-input px-2 text-[11px] hover:bg-muted">Try again</button>
        </div>
      )}
      {!loading && !error && data && (
        <>
          <ul className="space-y-2" data-testid="provider-list">
            {data.providers.map((p) => (
              <li key={p.id} className="text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-foreground">{p.name}</span>
                  <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${STATE[p.state].className}`}>{STATE[p.state].label}</span>
                </div>
                <p className="text-[11px] text-muted-foreground">{p.supplies}</p>
                {p.requirement && <p className="text-[11px] text-muted-foreground">Needs: {p.requirement}</p>}
                {!compact && p.notes.length > 0 && <p className="text-[11px] text-muted-foreground">{p.notes[0]}</p>}
              </li>
            ))}
          </ul>
          {nc && (
            <p className="mt-3 text-[11px] text-muted-foreground border-t border-border pt-2" data-testid="national-coverage">
              Railway network coverage: the OpenStreetMap extract (data as of {formatDate(nc.dataTimestamp)}) maps{" "}
              {nc.openStations.toLocaleString("en-IN")} open stations and {Math.round(nc.mappedTrackKm).toLocaleString("en-IN")} km of track
              (every parallel track counted, not route length). AFIS plans on {nc.afisHubs} hub stations and {nc.afisCorridors} corridors
              {nc.afisShareOfOsmStations !== null && <> ({nc.afisShareOfOsmStations}% of those stations)</>}; the rest of the network is not in its planning graph.
            </p>
          )}
        </>
      )}
    </GlassCard>
  );
}
