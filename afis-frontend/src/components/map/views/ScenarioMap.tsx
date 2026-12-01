import { useMemo, useState } from "react";
import { GeoMap } from "../GeoMap";
import { MapPoint, PathLayer, PathSpec, PointsLayer } from "../layers";
import { makeResolver, PathPayload, useGeoStations } from "../geoApi";
import { fmtKm, pointAlong } from "../geoUtils";

const SCENARIO = "#f97316";
const SIMULATED = "#e879f9";

/**
 * Digital twin: the scenario's corridor on mapped track and, once simulated, the SIMULATED position
 * at the playback progress. Everything here is a scenario model, never a live train.
 */
export function ScenarioMap({ source, destination, routePath, progress, simulatedKm }: {
  source: string;
  destination: string;
  /** Station path returned by the simulation (null before it runs). */
  routePath: string[] | null;
  /** Playback progress, 0–100. */
  progress: number;
  /** Distance used by the simulation model. */
  simulatedKm?: number | null;
}) {
  const { data } = useGeoStations();
  const resolve = useMemo(() => makeResolver(data?.stations || []), [data]);
  const [path, setPath] = useState<PathPayload | null>(null);
  const o = resolve(source);
  const d = resolve(destination);
  const spec: PathSpec[] = routePath?.length
    ? [{ id: `sim:${routePath.join(">")}`, stations: routePath, color: SCENARIO, weight: 6, opacity: 0.6, label: "Scenario corridor (simulated)" }]
    : o?.coordinates && d?.coordinates ? [{ id: `plan:${o.station}>${d.station}`, from: o.station, to: d.station, color: SCENARIO, weight: 4, opacity: 0.45, dashArray: "8 6", label: "Scenario corridor (not yet simulated)" }]
    : [];
  const line = useMemo(() => (path?.legs || []).filter((l) => l.mapped).flatMap((l, i) => (i ? l.coordinates.slice(1) : l.coordinates)), [path]);
  const at = routePath?.length ? pointAlong(line, progress / 100) : null;
  const points: MapPoint[] = at ? [{
    id: "simulated", lon: at[0], lat: at[1], color: SIMULATED, badge: "SIM",
    title: `Simulated position at ${progress.toFixed(0)}% of the scenario playback (not a live train)`,
    popupHtml: `<div class="afis-map-popup"><div class="afis-map-popup-title">Simulated position</div><p>${progress.toFixed(0)}% of the scenario playback, placed along the mapped track of the scenario corridor.</p><p class="muted">Scenario model output; not a train, a forecast of one, or a live position.</p></div>`,
  }] : [];
  const affected = (routePath?.length ? routePath : [source, destination]).map((s) => resolve(s)).filter((s) => s?.coordinates);

  return (
    <GeoMap
      label="Map of the simulated scenario"
      heightClass="h-[350px]"
      compact
      defaultLabels={false}
      highlight={affected.map((s) => ({ station: s!.station, color: SCENARIO, label: s!.station === o?.station ? "start" : s!.station === d?.station ? "end" : undefined }))}
      fit={affected.length ? { key: affected.map((s) => s!.station).join(">"), points: affected.map((s) => s!.coordinates!) } : null}
      notice={data && (!o?.coordinates || !d?.coordinates) ? `${!o?.coordinates ? source : destination}: no located AFIS station, so the scenario cannot be placed.` : null}
      legend={[
        { label: "Scenario corridor (area affected by the scenario)", color: SCENARIO, shape: "line" },
        { label: "Simulated position (playback)", color: SIMULATED, shape: "badge" },
      ]}
      caption={<>
        <span className="block">
          SIMULATED scenario: the corridor and position are model output for this scenario, not live trains or a forecast.
          {routePath?.length ? ` Simulation distance ${fmtKm(simulatedKm ?? null)}; drawn line ${fmtKm(path?.mappedKm ?? null)} of mapped track.` : " Run the simulation to place the simulated position."}
          {path?.unmappedLegs.length ? ` No mapped track for ${path.unmappedLegs.join(", ")} (not drawn).` : ""}
        </span>
      </>}
    >
      <PathLayer paths={spec} onLoaded={(_id, p) => setPath(p)} />
      <PointsLayer points={points} />
    </GeoMap>
  );
}
