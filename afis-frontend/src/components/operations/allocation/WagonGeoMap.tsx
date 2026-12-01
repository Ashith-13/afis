import { ReactNode, useMemo, useState } from "react";
import { fmtWhen } from "@/components/operations/analysis/derive";
import { GeoMap } from "@/components/map/GeoMap";
import { stationPositionText } from "@/components/map/context";
import { CountLayer, CountPoint, MapPoint, PointsLayer } from "@/components/map/layers";
import { useGeoStations } from "@/components/map/geoApi";
import type { WagonList } from "./types";
import { MappedStation, STATUS_CATEGORIES, STATUS_KEYS, STATUS_META, StatusKey, escapeHtml, joinStations, sumCounts, visibleTotal } from "./geo";

function popupHtml(s: MappedStation, enabled: ReadonlySet<StatusKey>) {
  const rows = STATUS_KEYS.map((k) => `<tr class="${enabled.has(k) ? "" : "is-hidden"}"><td><i style="background:${STATUS_META[k].color}"></i>${STATUS_META[k].label}</td><td>${s.counts[k]}</td></tr>`).join("");
  const g = s.geo;
  const osmLink = g.osm ? ` (<a href="https://www.openstreetmap.org/${g.osm.type}/${g.osm.id}" target="_blank" rel="noopener noreferrer">view on OpenStreetMap</a>)` : "";
  return `<div class="afis-map-popup">
    <div class="afis-map-popup-title">${escapeHtml(s.station)}${g.zone ? ` <span>· ${escapeHtml(g.zone)}</span>` : ""}</div>
    <table>${rows}<tr class="total"><td>Total recorded</td><td>${s.total}</td></tr></table>
    <p>Last recorded: ${s.lastRecordedAt ? escapeHtml(fmtWhen(s.lastRecordedAt)) : "not recorded"}</p>
    <p class="muted">Source: AFIS wagon records (operator-entered or imported; not FOIS/RMS-verified). Recorded location, not live tracking.</p>
    <p class="muted">Position: ${escapeHtml(stationPositionText(g))}${osmLink}</p>
  </div>`;
}

/**
 * Geographic map of recorded wagon locations: one marker per located station (clustered at low zoom)
 * coloured by wagon status, on the shared AFIS map. Stations without a located OpenStreetMap match and
 * recorded locations that are not network stations are listed as unmapped, never placed at a guess.
 */
export function WagonGeoMap({ list, history, toolbar, caption }: {
  list: WagonList | null;
  /** Recorded location history of one wagon (operator-entered), shown as numbered points. */
  history?: MapPoint[];
  toolbar?: ReactNode;
  caption?: ReactNode;
}) {
  const { data: geo, error: geoError } = useGeoStations();
  const [enabled, setEnabled] = useState<ReadonlySet<StatusKey>>(() => new Set(STATUS_KEYS));
  const { mapped, unmapped } = useMemo(
    () => (list && geo ? joinStations(list.byStation, geo.stations) : { mapped: [], unmapped: [] }),
    [list, geo]
  );
  const points: CountPoint[] = useMemo(
    () => mapped.map((s) => ({ station: s.station, lat: s.lat, lon: s.lon, counts: s.counts, popupHtml: popupHtml(s, enabled) })),
    [mapped, enabled]
  );
  const toggleStatus = (k: StatusKey) => setEnabled((cur) => {
    const next = new Set(cur);
    if (next.has(k)) next.delete(k); else next.add(k);
    return next;
  });
  const onMap = sumCounts(mapped.map((s) => s.counts));
  const unmappedWagons = unmapped.reduce((n, u) => n + u.total, 0);
  const shownOnMap = mapped.reduce((n, s) => n + visibleTotal(s.counts, enabled), 0);
  const notice = geoError ? null
    : list && geo && !mapped.length && !unmapped.length ? "No wagon record matches these filters."
    : mapped.length > 0 && shownOnMap === 0 ? "All status layers are hidden."
    : null;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Wagon status layers">
        {STATUS_KEYS.map((k) => (
          <button key={k} type="button" aria-pressed={enabled.has(k)} onClick={() => toggleStatus(k)}
            className={`status-badge border text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${enabled.has(k) ? "border-border bg-muted/50 text-foreground" : "border-dashed border-border/60 text-muted-foreground opacity-60"}`}>
            <span className="inline-block h-2 w-2 rounded-full mr-1" style={{ background: STATUS_META[k].color }} aria-hidden="true" />
            {STATUS_META[k].label} · {onMap[k] || 0}
          </button>
        ))}
      </div>
      <GeoMap
        label="Geographic wagon map (recorded positions)"
        heightClass="h-96"
        showCorridorSelect
        toolbar={toolbar}
        notice={notice}
        legend={[
          { label: "Wagon records at a station (ring = status share)", color: "hsl(var(--success))", shape: "ring" },
          ...(history?.length ? [{ label: "Recorded location history (order)", color: "#fbbf24", shape: "badge" as const }] : []),
        ]}
        caption={<>
          <span className="block">{shownOnMap} wagon record(s) at {mapped.length} located station(s). Recorded locations from AFIS wagon records, not live tracking.</span>
          {caption}
        </>}
      >
        <CountLayer points={points} categories={STATUS_CATEGORIES} enabled={enabled as ReadonlySet<string>} unit="wagon record(s)" />
        {history && history.length > 0 && <PointsLayer points={history} />}
      </GeoMap>

      {unmapped.length > 0 && (
        <details className="text-xs" open={unmapped.length <= 4}>
          <summary className="cursor-pointer text-warning">
            Not on the map: {unmappedWagons} wagon record(s) at {unmapped.length} location(s) without a verified position
          </summary>
          <ul className="mt-1 space-y-0.5" aria-label="Unmapped locations">
            {unmapped.map((u) => (
              <li key={u.location}>
                <span className="text-foreground">{u.location}</span> · {u.total} ({STATUS_KEYS.filter((k) => u.counts[k]).map((k) => `${u.counts[k]} ${STATUS_META[k].label.toLowerCase()}`).join(", ")}) · {u.reason}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
