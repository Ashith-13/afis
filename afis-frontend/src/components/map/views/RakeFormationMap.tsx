import { useMemo } from "react";
import { GeoMap } from "../GeoMap";
import { CountLayer, CountPoint, PathLayer, PathSpec } from "../layers";
import { makeResolver, useGeoStations } from "../geoApi";
import { escapeHtml, type Category } from "../geoUtils";

export interface ProposedGroup {
  name: string;
  /** Where the group would be assembled (the rake record's location), when known. */
  assembly: string | null;
  wagons: { wagonNumber: string; location: string }[];
}

const ASSEMBLY = "#22c55e";
const PATH = "#fbbf24";
const CATEGORIES: Category[] = [
  { key: "available", label: "Available wagons (recorded location)", color: "#fbbf24" },
  { key: "rakes", label: "Rake records (recorded location)", color: "#38bdf8" },
];
const ENABLED = new Set(CATEGORIES.map((c) => c.key));

/**
 * Rake formation: available wagons and rake records at their recorded stations; for the selected
 * proposed group, its assembly origin and the planned positioning path of wagons recorded elsewhere.
 * A proposed group is not a formed, inspected or confirmed rake.
 */
export function RakeFormationMap({ groups, rakes, selected }: {
  groups: ProposedGroup[];
  rakes: { rakeNumber: string; currentLocation?: string; status?: string }[];
  selected: string | null;
}) {
  const { data } = useGeoStations();
  const resolve = useMemo(() => makeResolver(data?.stations || []), [data]);
  const { points, unplaced } = useMemo(() => {
    const by = new Map<string, { lat: number; lon: number; available: string[]; rakes: string[] }>();
    const missing = new Set<string>();
    const add = (loc: string | undefined, kind: "available" | "rakes", label: string) => {
      const s = resolve(loc);
      if (!s?.coordinates) { missing.add(loc || "Not recorded"); return; }
      const e = by.get(s.station) || { lat: s.coordinates[1], lon: s.coordinates[0], available: [], rakes: [] };
      e[kind].push(label);
      by.set(s.station, e);
    };
    for (const g of groups) for (const w of g.wagons) add(w.location, "available", w.wagonNumber);
    for (const r of rakes) add(r.currentLocation, "rakes", `${r.rakeNumber}${r.status ? ` (${r.status})` : ""}`);
    const pts: CountPoint[] = [...by.entries()].map(([station, e]) => ({
      station, lat: e.lat, lon: e.lon, counts: { available: e.available.length, rakes: e.rakes.length },
      popupHtml: `<div class="afis-map-popup"><div class="afis-map-popup-title">${escapeHtml(station)}</div>
        <p>Available wagons (${e.available.length}): ${escapeHtml(e.available.slice(0, 12).join(", "))}${e.available.length > 12 ? "…" : ""}</p>
        <p>Rake records: ${e.rakes.length ? escapeHtml(e.rakes.join(", ")) : "none"}</p>
        <p class="muted">Recorded locations from AFIS records, not live tracking.</p></div>`,
    }));
    return { points: pts, unplaced: [...missing] };
  }, [groups, rakes, resolve]);

  const group = groups.find((g) => g.name === selected) || null;
  const assembly = group?.assembly ? resolve(group.assembly) : null;
  const sources = group ? [...new Set(group.wagons.map((w) => resolve(w.location)?.station).filter((s): s is string => Boolean(s)))] : [];
  const paths: PathSpec[] = assembly?.coordinates
    ? sources.filter((s) => s !== assembly.station).map((s) => ({ id: `${s}>${assembly.station}`, from: s, to: assembly.station, color: PATH, weight: 3, dashArray: "6 5", label: `Positioning ${s} → ${assembly.station}` }))
    : [];
  const fitPoints = group ? [assembly?.coordinates, ...sources.map((s) => resolve(s)?.coordinates)].filter((c): c is [number, number] => Boolean(c)) : [];

  return (
    <GeoMap
      label="Map of available wagons, rake records and the proposed group"
      heightClass="h-[340px]"
      compact
      highlight={assembly?.coordinates ? [{ station: assembly.station, color: ASSEMBLY, label: "assembly origin (proposed)" }] : []}
      fit={fitPoints.length ? { key: `${selected}|${fitPoints.length}`, points: fitPoints } : null}
      legend={[...CATEGORIES.map((c) => ({ label: c.label, color: c.color, shape: "ring" as const })), { label: "Proposed assembly origin", color: ASSEMBLY, shape: "ring" }, { label: "Planned positioning path (estimate)", color: PATH, shape: "dash" }]}
      caption={<>
        <span className="block">
          Proposed groups are computed on this page from wagons recorded as available and the rakes' recorded locations. They are not formed, inspected or confirmed rakes; positioning paths are planned shortest paths (estimates).
          {group && !group.assembly ? " This group has no rake record, so it has no assembly origin." : ""}
        </span>
        {unplaced.length > 0 && <span className="block text-warning">Not on the map (no located AFIS station): {unplaced.join(", ")}.</span>}
      </>}
    >
      <CountLayer points={points} categories={CATEGORIES} enabled={ENABLED} unit="record(s)" />
      <PathLayer paths={paths} />
    </GeoMap>
  );
}
