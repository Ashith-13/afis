"""
Extract the railway network between AFIS hub stations from an OpenStreetMap extract (.osm.pbf / .osm).

What it does (three streaming passes, so a 1.6 GB country extract fits in modest memory):
  1. ways tagged railway=rail (active track), excluding explicit non-broad-gauge and heritage lines;
  2. coordinates of the nodes those ways use;
  3. stations (railway=station|halt, or public_transport=station with train=yes; points or areas),
     leaving out stations under construction, proposed or disused and metro/monorail/tram stations,
     plus train stop positions (railway=stop + train=yes) for hubs with no matching station element.
Each AFIS hub (hubs.json) is matched to an OSM station (by station code, then former station code,
then name, then a stop position by name, then nearest) and snapped to the nearest mapped broad-gauge
track node. The track graph is contracted to
junctions/endpoints, shortest paths are computed between hubs, and every hubs.json corridor gets the
mapped track distance, a simplified geometry and the gauge composition of its path.

The output describes MAPPED RAILWAY INFRASTRUCTURE from OpenStreetMap. It is not a verified
operational route: line capacity, electrification, signalling, train paths, possessions and
permissions are not represented, and OSM data can be incomplete or wrong.

Usage (from afis-ml; --hubs and --out default to their places in the repository):
  python tools/osm_rail_network.py --pbf C:\\data\\india-latest.osm.pbf
  set AFIS_OSM_PBF=C:\\data\\india-latest.osm.pbf  &  python tools/osm_rail_network.py
"""
from __future__ import annotations

import argparse
import json
import math
import os
import re
import sys
import time
from array import array
from datetime import datetime, timezone
from importlib import metadata
from pathlib import Path

import numpy as np
import osmium
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components, dijkstra

ATTRIBUTION = "© OpenStreetMap contributors. Data available under the Open Database Licence (ODbL 1.0): https://www.openstreetmap.org/copyright"
CAVEAT = ("Mapped railway infrastructure from OpenStreetMap, not a verified operational route: line capacity, "
          "electrification, signalling, train paths, possessions and permissions are not represented.")
BROAD_GAUGE = "1676"
STATION_VALUES = {"station", "halt"}
EARTH_KM = 6371.0088
#: India and its neighbourhood; coordinates outside this box are rejected as invalid.
VALID_BBOX = (66.0, 5.0, 99.0, 38.0)
MAX_STATION_MATCH_KM = {"station-code": 40.0, "former-station-code": 40.0, "name": 30.0, "name-stop-position": 30.0, "nearest": 15.0}
#: Station lifecycle values that are not an open station.
INACTIVE = {"construction", "proposed", "disused", "abandoned", "razed"}
#: Urban rail stations: not part of the main-line freight network.
URBAN_RAIL = {"subway", "monorail", "light_rail", "tram", "funicular", "miniature"}
MAX_SNAP_KM = 3.0
SIMPLIFY_TOLERANCE_DEG = 0.002  # about 200 m
DEVIATION_FLAG_PCT = 15.0


def log(msg: str) -> None:
    print(f"[{time.strftime('%H:%M:%S')}] {msg}", file=sys.stderr, flush=True)


def gauge_class(tag: str | None) -> str:
    """'broad' if 1676 mm is among the tagged gauges, 'other' for any other explicit gauge, else 'unknown'."""
    if not tag:
        return "unknown"
    parts = {p.strip() for p in re.split(r"[;,]", tag)}
    return "broad" if BROAD_GAUGE in parts else "other"


def _open_main_line(tags) -> bool:
    """Not under construction/proposed/disused, and not a metro, monorail or tram stop."""
    if tags.get("railway") in INACTIVE or any(tags.get(k) for k in ("construction", "proposed")) or tags.get("disused") == "yes":
        return False
    # A main-line station with a metro interchange keeps train=yes; a metro-only one does not.
    urban_only = any(tags.get(k) == "yes" for k in URBAN_RAIL) and tags.get("train") != "yes"
    return tags.get("station") not in URBAN_RAIL and not urban_only


def is_station(tags) -> bool:
    """An open main-line station: railway=station|halt, or a public-transport station served by trains."""
    station = tags.get("railway") in STATION_VALUES or (tags.get("public_transport") == "station" and tags.get("train") == "yes")
    return station and _open_main_line(tags)


def is_stop_position(tags) -> bool:
    """Where a train stops at a platform (railway=stop + train=yes); used only when no station element matches."""
    return tags.get("railway") == "stop" and tags.get("train") == "yes" and _open_main_line(tags)


def _codes(tags, keys) -> list[str]:
    codes = set()
    for key in keys:
        codes |= {c.strip().upper() for c in re.split(r"[;,]", tags.get(key, "")) if c.strip()}
    return sorted(codes)


def station_fields(tags, stop: bool = False) -> dict:
    # On a stop position "ref" is the platform number, not a station code.
    return {"name": tags.get("name"), "nameEn": tags.get("name:en"),
            "codes": _codes(tags, ("railway:ref",) if stop else ("railway:ref", "ref", "railway:station_code")),
            "formerCodes": [] if stop else _codes(tags, ("old_ref", "historic:ref", "old_railway:ref")),
            "railway": tags.get("railway")}


def haversine_km(lat1, lon1, lat2, lon2):
    lat1, lon1, lat2, lon2 = map(np.radians, (lat1, lon1, lat2, lon2))
    a = np.sin((lat2 - lat1) / 2) ** 2 + np.cos(lat1) * np.cos(lat2) * np.sin((lon2 - lon1) / 2) ** 2
    return 2 * EARTH_KM * np.arcsin(np.sqrt(np.minimum(1.0, a)))


def simplify(coords: list[list[float]], tol: float = SIMPLIFY_TOLERANCE_DEG) -> list[list[float]]:
    """Douglas-Peucker on [lon, lat] pairs (iterative, keeps the end points)."""
    if len(coords) <= 2:
        return coords
    pts = np.asarray(coords)
    keep = np.zeros(len(pts), dtype=bool)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        i, j = stack.pop()
        if j <= i + 1:
            continue
        a, b = pts[i], pts[j]
        seg = b - a
        norm = np.hypot(*seg)
        mid = pts[i + 1:j]
        d = np.hypot(*(mid - a).T) if norm == 0 else np.abs(seg[0] * (mid[:, 1] - a[1]) - seg[1] * (mid[:, 0] - a[0])) / norm
        k = int(np.argmax(d))
        if d[k] > tol:
            keep[i + 1 + k] = True
            stack += [(i, i + 1 + k), (i + 1 + k, j)]
    return [[round(float(x), 6), round(float(y), 6)] for x, y in pts[keep]]


def read_header(path: str) -> dict:
    reader = osmium.io.Reader(path, osmium.osm.osm_entity_bits.NOTHING)
    try:
        h = reader.header()
        return {
            "generator": h.get("generator") or None,
            "dataTimestamp": h.get("osmosis_replication_timestamp") or None,
            "replicationSequence": h.get("osmosis_replication_sequence_number") or None,
            "replicationBaseUrl": h.get("osmosis_replication_base_url") or None,
        }
    finally:
        reader.close()


def extract(pbf: str, hubs_path: str) -> dict:
    started = time.time()
    hubs_doc = json.loads(Path(hubs_path).read_text(encoding="utf-8"))
    hubs = hubs_doc["stations"]
    corridors = hubs_doc.get("verifiedCorridors", [])
    excluded: dict[str, int] = {}

    # ── Pass 1: active railway track ways ────────────────────────────────────
    log("pass 1/3: railway ways")
    refs = array("q")
    offsets = array("q", [0])
    way_ids = array("q")
    way_gauge = array("b")  # 1 = broad, 0 = unknown
    tracker = osmium.IdTracker()
    station_areas = []  # stations mapped as areas (closed ways); their outline nodes are read in pass 2
    for w in osmium.FileProcessor(pbf, osmium.osm.WAY).with_filter(osmium.filter.KeyFilter("railway", "public_transport")):
        if is_station(w.tags):
            station_areas.append({"id": w.id, "refs": [n.ref for n in w.nodes], **station_fields(w.tags)})
            tracker.add_references(w)
            continue
        kind = w.tags.get("railway")
        if kind != "rail":
            continue
        if w.tags.get("usage") == "tourism" or w.tags.get("railway:preserved") == "yes":
            excluded["heritage-or-tourism"] = excluded.get("heritage-or-tourism", 0) + 1
            continue
        g = gauge_class(w.tags.get("gauge"))
        if g == "other":
            excluded["non-broad-gauge"] = excluded.get("non-broad-gauge", 0) + 1
            continue
        node_refs = [n.ref for n in w.nodes]
        if len(node_refs) < 2:
            excluded["fewer-than-two-nodes"] = excluded.get("fewer-than-two-nodes", 0) + 1
            continue
        refs.extend(node_refs)
        offsets.append(len(refs))
        way_ids.append(w.id)
        way_gauge.append(1 if g == "broad" else 0)
        tracker.add_references(w)
    flat = np.frombuffer(refs, dtype=np.int64)
    off = np.frombuffer(offsets, dtype=np.int64)
    wids = np.frombuffer(way_ids, dtype=np.int64)
    wg = np.frombuffer(way_gauge, dtype=np.int8)
    if len(wids) == 0:
        raise ValueError("No railway=rail way found in the input.")
    duplicate_way_ids = int(len(wids) - len(np.unique(wids)))
    log(f"  {len(wids):,} ways, {len(flat):,} node references")

    # ── Pass 2: coordinates of the track nodes ───────────────────────────────
    log("pass 2/3: track node coordinates")
    nid = array("q")
    nlat = array("d")
    nlon = array("d")
    for n in osmium.FileProcessor(pbf, osmium.osm.NODE).with_filter(tracker.id_filter()):
        nid.append(n.id)
        nlat.append(n.location.lat)
        nlon.append(n.location.lon)
    node_ids = np.frombuffer(nid, dtype=np.int64)
    order = np.argsort(node_ids, kind="stable")
    node_ids = node_ids[order]
    lat = np.frombuffer(nlat, dtype=np.float64)[order]
    lon = np.frombuffer(nlon, dtype=np.float64)[order]
    duplicate_node_ids = int(len(node_ids) - len(np.unique(node_ids)))
    invalid = (lon < VALID_BBOX[0]) | (lon > VALID_BBOX[2]) | (lat < VALID_BBOX[1]) | (lat > VALID_BBOX[3]) | ~np.isfinite(lat) | ~np.isfinite(lon)
    pos = np.searchsorted(node_ids, flat)
    pos_ok = (pos < len(node_ids)) & (node_ids[np.minimum(pos, len(node_ids) - 1)] == flat)
    missing_refs = int((~pos_ok).sum())
    valid_ref = pos_ok.copy()
    valid_ref[pos_ok] = ~invalid[pos[pos_ok]]
    log(f"  {len(node_ids):,} nodes; {missing_refs:,} references without a node in the extract; {int(invalid.sum()):,} invalid coordinates")

    # ── Pass 3: stations ─────────────────────────────────────────────────────
    log("pass 3/3: stations")
    stations = []
    stops = []
    for n in osmium.FileProcessor(pbf, osmium.osm.NODE).with_filter(osmium.filter.KeyFilter("railway", "public_transport")):
        if is_station(n.tags):
            stations.append({"id": n.id, "osmType": "node", "lat": n.location.lat, "lon": n.location.lon, **station_fields(n.tags)})
        elif is_stop_position(n.tags):
            stops.append({"id": n.id, "osmType": "node", "lat": n.location.lat, "lon": n.location.lon, **station_fields(n.tags, stop=True)})
    point_count = len(stations)
    for a in station_areas:  # centre of the outline of stations mapped as areas
        outline = a["refs"][:-1] if len(a["refs"]) > 2 and a["refs"][0] == a["refs"][-1] else a["refs"]  # closing node once
        p = np.searchsorted(node_ids, np.asarray(outline, dtype=np.int64))
        ok = (p < len(node_ids)) & (node_ids[np.minimum(p, len(node_ids) - 1)] == outline)
        if not ok.any():
            continue
        stations.append({"id": a["id"], "osmType": "way", "lat": float(lat[p[ok]].mean()), "lon": float(lon[p[ok]].mean()),
                         **{k: a[k] for k in ("name", "nameEn", "codes", "formerCodes", "railway")}})
    log(f"  {point_count:,} station points, {len(stations) - point_count:,} station areas, {len(stops):,} train stop positions")

    # ── Hub → OSM station → track node ───────────────────────────────────────
    coords = lambda items: (np.array([s["lat"] for s in items]), np.array([s["lon"] for s in items])) if items else (np.zeros(0), np.zeros(0))
    s_lat, s_lon = coords(stations)
    p_lat, p_lon = coords(stops)
    track_lat = np.where(valid_ref, lat[np.minimum(pos, len(lat) - 1)], np.nan)
    track_lon = np.where(valid_ref, lon[np.minimum(pos, len(lon) - 1)], np.nan)
    hub_results = []
    for hub in hubs:
        hlon, hlat = hub["coordinates"]
        d = haversine_km(hlat, hlon, s_lat, s_lon) if len(stations) else np.zeros(0)
        d_stop = haversine_km(hlat, hlon, p_lat, p_lon) if len(stops) else np.zeros(0)
        names = {hub["name"].casefold(), *(a.casefold() for a in hub.get("aliases", []))}
        named = lambda s: any(nm and any(x in nm.casefold() for x in names) for nm in (s["name"], s["nameEn"]))
        match = None
        # A station element is preferred to a stop position; a stop position only when nothing matches by code or name.
        for method, pool, dist, pick in (
            ("station-code", stations, d, lambda s: hub["code"].upper() in s["codes"]),
            ("former-station-code", stations, d, lambda s: hub["code"].upper() in s["formerCodes"]),
            ("name", stations, d, named),
            ("name-stop-position", stops, d_stop, named),
            ("nearest", stations, d, lambda s: True),
        ):
            idx = [i for i, s in enumerate(pool) if dist[i] <= MAX_STATION_MATCH_KM[method] and pick(s)]
            if idx:
                best = min(idx, key=lambda i: dist[i])
                match = (method, pool[best], float(dist[best]))
                break
        result = {"code": hub["code"], "name": hub["name"], "hubCoordinates": hub["coordinates"], "zone": hub.get("zone"),
                  "yardCapacity": hub.get("yardCapacity")}
        if not match:
            result["error"] = "no OSM railway station within range"
            hub_results.append(result)
            continue
        method, st, hub_km = match
        dist_track = haversine_km(st["lat"], st["lon"], track_lat, track_lon)
        k = int(np.nanargmin(dist_track))
        result["osmStation"] = {"osmType": st["osmType"], "osmId": st["id"], "name": st["name"], "nameEn": st["nameEn"], "codes": st["codes"],
                                "formerCodes": st["formerCodes"], "coordinates": [round(st["lon"], 7), round(st["lat"], 7)], "matchedBy": method,
                                "distanceFromHubKm": round(hub_km, 2)}
        result["snap"] = {"trackNodeId": int(flat[k]), "distanceKm": round(float(dist_track[k]), 3)}
        if dist_track[k] > MAX_SNAP_KM:
            result["error"] = f"nearest broad-gauge track is {dist_track[k]:.1f} km from the station"
        hub_results.append(result)

    # ── Contract the track graph to junctions, endpoints and hub snap nodes ──
    log("contracting graph")
    ref_counts = np.zeros(len(node_ids), dtype=np.int32)
    np.add.at(ref_counts, pos[pos_ok], 1)
    keep_node = ref_counts >= 2
    starts, ends = off[:-1], off[1:] - 1
    for arr in (starts, ends):
        ok = pos_ok[arr]
        keep_node[pos[arr][ok]] = True
    for h in hub_results:
        if "snap" in h:
            j = np.searchsorted(node_ids, h["snap"]["trackNodeId"])
            keep_node[j] = True
    step = np.zeros(len(flat))
    if len(flat) > 1:
        step[:-1] = haversine_km(track_lat[:-1], track_lon[:-1], track_lat[1:], track_lon[1:])
    step[ends] = 0.0  # no step across way boundaries
    cum = np.concatenate([[0.0], np.cumsum(np.nan_to_num(step, nan=0.0))])
    bad_step = np.isnan(step)
    bad_cum = np.concatenate([[0], np.cumsum(bad_step)])
    seg_u, seg_v, seg_len, seg_way, seg_a, seg_b = (array("q"), array("q"), array("d"), array("q"), array("q"), array("q"))
    broken_segments = 0
    for w in range(len(wids)):
        a, b = int(off[w]), int(off[w + 1])
        local = np.nonzero(pos_ok[a:b] & keep_node[np.minimum(pos[a:b], len(node_ids) - 1)])[0] + a
        for x, y in zip(local[:-1], local[1:]):
            if bad_cum[y] - bad_cum[x] > 0:  # a missing or invalid node inside the segment
                broken_segments += 1
                continue
            seg_u.append(int(pos[x])); seg_v.append(int(pos[y])); seg_len.append(cum[y] - cum[x])
            seg_way.append(w); seg_a.append(int(x)); seg_b.append(int(y))
    su, sv, sl = (np.frombuffer(seg_u, np.int64), np.frombuffer(seg_v, np.int64), np.frombuffer(seg_len, np.float64))
    kept = np.unique(np.concatenate([su, sv]))
    ku, kv = np.searchsorted(kept, su), np.searchsorted(kept, sv)
    lo, hi = np.minimum(ku, kv), np.maximum(ku, kv)
    ordr = np.lexsort((sl, hi, lo))
    first = np.ones(len(ordr), dtype=bool)
    first[1:] = (lo[ordr][1:] != lo[ordr][:-1]) | (hi[ordr][1:] != hi[ordr][:-1])
    best = ordr[first]
    parallel_merged = int(len(ordr) - len(best))
    graph = coo_matrix((sl[best], (lo[best], hi[best])), shape=(len(kept), len(kept))).tocsr()
    pair_seg = {(int(lo[i]), int(hi[i])): int(i) for i in best}
    n_comp, labels = connected_components(graph, directed=False)
    log(f"  {len(kept):,} graph nodes, {len(best):,} edges, {n_comp:,} components")

    # ── Shortest paths between hubs ──────────────────────────────────────────
    hub_node = {}
    for h in hub_results:
        if "snap" in h and "error" not in h:
            node_index = int(np.searchsorted(node_ids, h["snap"]["trackNodeId"]))
            g = int(np.searchsorted(kept, node_index))
            if g < len(kept) and kept[g] == node_index:
                hub_node[h["name"]] = g
            else:
                h["error"] = "snapped track node is not on any intact track segment"
    for h in hub_results:
        if h["name"] in hub_node:
            h["componentId"] = int(labels[hub_node[h["name"]]])
    names = list(hub_node)
    dist_matrix: dict[str, dict[str, float | None]] = {}
    preds = {}
    for name in names:
        d, p = dijkstra(graph, directed=False, indices=hub_node[name], return_predecessors=True)
        dist_matrix[name] = {o: (round(float(d[hub_node[o]]), 1) if np.isfinite(d[hub_node[o]]) else None) for o in names}
        preds[name] = p

    def geometry(src: str, dst: str):
        p = preds[src]
        path = [hub_node[dst]]
        while path[-1] != hub_node[src]:
            path.append(int(p[path[-1]]))
        path.reverse()
        coords: list[list[float]] = []
        gauge_km = {"broad": 0.0, "unknown": 0.0}
        ways_used = set()
        for u, v in zip(path[:-1], path[1:]):
            i = pair_seg[(min(u, v), max(u, v))]
            a, b = int(seg_a[i]), int(seg_b[i])
            pts = list(zip(track_lon[a:b + 1], track_lat[a:b + 1]))
            if int(np.searchsorted(kept, pos[a])) != u:  # the segment was stored in the other direction
                pts.reverse()
            if coords:
                pts = pts[1:]
            coords.extend([[float(x), float(y)] for x, y in pts])
            gauge_km["broad" if wg[int(seg_way[i])] == 1 else "unknown"] += float(sl[i])
            ways_used.add(int(wids[int(seg_way[i])]))
        return simplify(coords), {k: round(v, 1) for k, v in gauge_km.items()}, len(ways_used)

    edges, unreachable = [], []
    for c in corridors:
        a, b = c["from"], c["to"]
        if a not in hub_node or b not in hub_node:
            unreachable.append({"from": a, "to": b, "reason": "hub not mapped to the OSM track network"})
            continue
        km = dist_matrix[a][b]
        if km is None:
            unreachable.append({"from": a, "to": b, "reason": "no connected broad-gauge/unknown-gauge track path in the extract"})
            continue
        geom, gauge_km, n_ways = geometry(a, b)
        declared = c.get("distanceKm")
        deviation = round(100.0 * (km - declared) / declared, 1) if declared else None
        edges.append({
            "from": a, "to": b, "distanceKm": km, "hubsJsonDistanceKm": declared, "deviationPct": deviation,
            "flagged": bool(deviation is not None and abs(deviation) > DEVIATION_FLAG_PCT),
            "gaugeKm": gauge_km, "osmWays": n_ways,
            "geometry": {"type": "LineString", "coordinates": geom},
        })

    header = read_header(pbf)
    try:
        pyosmium_version = metadata.version("osmium")
    except metadata.PackageNotFoundError:  # pragma: no cover
        pyosmium_version = None
    return {
        "schemaVersion": 1,
        "source": {
            "file": Path(pbf).name,
            "provider": "OpenStreetMap extract" + (" (Geofabrik)" if (header.get("replicationBaseUrl") or "").find("geofabrik") >= 0 else ""),
            **header,
            "attribution": ATTRIBUTION,
            "license": "ODbL-1.0",
            "extractedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "tool": "afis-ml/tools/osm_rail_network.py",
            "pyosmium": pyosmium_version,
            "filters": {
                "ways": "railway=rail; excluded: explicit non-1676 mm gauge, usage=tourism, railway:preserved=yes",
                "stations": ("railway=station|halt or public_transport=station + train=yes, as points or areas (area centre); "
                             "excluded: construction/proposed/disused, metro/monorail/tram; railway=stop + train=yes stop positions "
                             "only when no station matches by code or name"),
                "gauge": "1676 mm (broad) or untagged; untagged track is reported separately per path",
            },
        },
        "caveat": CAVEAT,
        "stations": hub_results,
        "edges": edges,
        "unreachable": unreachable,
        "hubDistanceMatrixKm": dist_matrix,
        "validation": {
            "railWays": int(len(wids)), "trackNodes": int(np.unique(flat).size), "nodeReferences": int(len(flat)),
            "stationAreas": len(station_areas),
            "excludedWays": excluded, "duplicateWayIds": duplicate_way_ids, "duplicateNodeIds": duplicate_node_ids,
            "referencesWithoutNode": missing_refs, "invalidCoordinates": int(invalid.sum()),
            "segmentsDroppedForMissingNodes": broken_segments, "parallelSegmentsMerged": parallel_merged,
            "graphNodes": int(len(kept)), "graphEdges": int(len(best)), "components": int(n_comp),
            "stationNodes": len(stations), "stopPositions": len(stops),
            "hubsMapped": sum(1 for h in hub_results if "error" not in h), "hubsTotal": len(hub_results),
            "flaggedEdges": sum(1 for e in edges if e["flagged"]),
            "durationSeconds": round(time.time() - started, 1),
        },
    }


REPO = Path(__file__).resolve().parents[2]


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--pbf", default=os.environ.get("AFIS_OSM_PBF"),
                    help="OpenStreetMap extract (.osm.pbf or .osm); default: the AFIS_OSM_PBF environment variable")
    ap.add_argument("--hubs", default=str(REPO / "afis-backend" / "src" / "config" / "hubs.json"), help="AFIS hubs.json")
    ap.add_argument("--out", default=str(REPO / "afis-backend" / "data" / "network" / "osm-india-rail-network.json"), help="output JSON snapshot")
    args = ap.parse_args(argv)
    if not args.pbf:
        ap.error("give --pbf <file.osm.pbf> or set AFIS_OSM_PBF")
    if not Path(args.pbf).is_file():
        ap.error(f"OSM extract not found: {args.pbf}")
    result = extract(args.pbf, args.hubs)
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(result, ensure_ascii=False, indent=1), encoding="utf-8")
    v = result["validation"]
    log(f"wrote {out}: {len(result['edges'])} corridor edges, {len(result['unreachable'])} unreachable, "
        f"{v['hubsMapped']}/{v['hubsTotal']} hubs mapped, {v['flaggedEdges']} flagged, {v['durationSeconds']} s")
    return 0


if __name__ == "__main__":
    sys.exit(main())
