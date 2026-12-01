import type { NetworkSummary } from "./types";

/**
 * Names the source of the distances when they do not come from the configured hubs.json corridors
 * (which the surrounding text already describes): mapped OpenStreetMap track, with its date, the
 * caveat that mapped track is not an authorised route, and the ODbL attribution.
 */
export function NetworkSourceNote({ network }: { network?: NetworkSummary | null }) {
  if (!network || network.source === "hubs-json") return null;
  return (
    <p className="text-[11px] text-muted-foreground" data-testid="network-source">
      Distances: {network.label}. {network.caveat}
      {network.attribution && <> {network.attribution}</>}
    </p>
  );
}
