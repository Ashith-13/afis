"""
Measure what an OpenStreetMap extract contains of India's railway network, and how much of it the
AFIS planning network covers. Reads the extract only and writes a JSON report; nothing is imported
into AFIS and no operational collection is touched.

Measured:
  - mapped track length of active railway=rail ways (km) by gauge, usage and service. OSM maps each
    parallel track as its own way, so this is TRACK length, not route length, and it is not
    comparable with official route-km figures;
  - connected components of the broad-gauge (or untagged-gauge) network, as osm_rail_network.py
    uses it: one component means every mapped track is connected; many small components point to
    gaps or isolated sidings in the map;
  - open main-line stations (same rule as osm_rail_network.py): how many have a station code,
    duplicated codes, and how far each is from mapped broad-gauge track;
  - the AFIS planning network from the snapshot: hubs located and corridors, against the above.

Usage (from afis-ml):
  python tools/osm_rail_coverage.py --pbf C:\\data\\india-latest.osm.pbf
  (or set AFIS_OSM_PBF). --out defaults to afis-backend/data/network/osm-india-coverage.json.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from array import array
from collections import Counter
from datetime import datetime, timezone
from importlib import metadata
from pathlib import Path

import numpy as np
import osmium
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree

from tools.osm_rail_network import ATTRIBUTION, INACTIVE, VALID_BBOX, haversine_km, is_station, read_header, station_fields

REPO = Path(__file__).resolve().parents[2]
KM_PER_DEG_LAT = 110.574
USAGES = {"main", "branch", "industrial", "military", "tourism", "test", "scientific"}
SERVICES = {"yard", "siding", "spur", "crossover"}
NEAR_TRACK_KM = (0.5, 2.0)


def log(msg: str) -> None:
    print(f"[{time.strftime('%H:%M:%S')}] {msg}", file=sys.stderr, flush=True)


def gauge_detail(tag: str | None) -> str:
    """broad (1676 mm), metre (1000), narrow (762 or 610), other (any other value) or unknown (untagged)."""
    if not tag:
        return "unknown"
    parts = {p.strip() for p in tag.replace(",", ";").split(";")}
    if "1676" in parts:
        return "broad"
    if "1000" in parts:
        return "metre"
    if parts & {"762", "610"}:
        return "narrow"
    return "other"


def usage_of(tags) -> str:
    u = tags.get("usage")
    return u if u in USAGES else ("untagged" if not u else "other")


def service_of(tags) -> str:
    s = tags.get("service")
    return "running line" if not s else (s if s in SERVICES else "other")


def round_km(x: float) -> float:
    return round(float(x), 1)


def measure(pbf: str, snapshot_path: str | None) -> dict:
    started = time.time()
    log("pass 1/3: railway ways")
    refs = array("q")
    offsets = array("q", [0])
    attrs: list[tuple[str, str, str, bool]] = []
    inactive = Counter()
    station_areas = []
    tracker = osmium.IdTracker()
    for w in osmium.FileProcessor(pbf, osmium.osm.WAY).with_filter(osmium.filter.KeyFilter("railway", "public_transport")):
        if is_station(w.tags):
            station_areas.append({"id": w.id, "refs": [n.ref for n in w.nodes], **station_fields(w.tags)})
            tracker.add_references(w)
            continue
        kind = w.tags.get("railway")
        if kind in INACTIVE:
            inactive[kind] += 1
            continue
        if kind != "rail":
            continue
        node_refs = [n.ref for n in w.nodes]
        if len(node_refs) < 2:
            continue
        heritage = w.tags.get("usage") == "tourism" or w.tags.get("railway:preserved") == "yes"
        refs.extend(node_refs)
        offsets.append(len(refs))
        attrs.append((gauge_detail(w.tags.get("gauge")), usage_of(w.tags), service_of(w.tags), heritage))
        tracker.add_references(w)
    flat = np.frombuffer(refs, dtype=np.int64)
    off = np.frombuffer(offsets, dtype=np.int64)
    if not attrs:
        raise ValueError("No railway=rail way found in the input.")
    log(f"  {len(attrs):,} rail ways, {len(flat):,} node references")

    log("pass 2/3: track node coordinates")
    nid, nlat, nlon = array("q"), array("d"), array("d")
    for n in osmium.FileProcessor(pbf, osmium.osm.NODE).with_filter(tracker.id_filter()):
        nid.append(n.id)
        nlat.append(n.location.lat)
        nlon.append(n.location.lon)
    node_ids = np.frombuffer(nid, dtype=np.int64)
    order = np.argsort(node_ids, kind="stable")
    node_ids = node_ids[order]
    lat = np.frombuffer(nlat, dtype=np.float64)[order]
    lon = np.frombuffer(nlon, dtype=np.float64)[order]
    invalid = (lon < VALID_BBOX[0]) | (lon > VALID_BBOX[2]) | (lat < VALID_BBOX[1]) | (lat > VALID_BBOX[3]) | ~np.isfinite(lat) | ~np.isfinite(lon)
    pos = np.searchsorted(node_ids, flat)
    found = (pos < len(node_ids)) & (node_ids[np.minimum(pos, len(node_ids) - 1)] == flat)
    ok = found.copy()
    ok[found] = ~invalid[pos[found]]
    log(f"  {len(node_ids):,} nodes; {int((~found).sum()):,} references without a node; {int(invalid.sum()):,} invalid coordinates")

    # Segment lengths: consecutive references inside the same way, both with valid coordinates.
    way_of_ref = np.repeat(np.arange(len(attrs)), np.diff(off))
    same_way = way_of_ref[:-1] == way_of_ref[1:]
    seg_ok = same_way & ok[:-1] & ok[1:]
    a, b = pos[:-1][seg_ok], pos[1:][seg_ok]
    seg_km = haversine_km(lat[a], lon[a], lat[b], lon[b])
    way_km = np.bincount(way_of_ref[:-1][seg_ok], weights=seg_km, minlength=len(attrs))

    def km_by(index: int) -> dict:
        totals: dict[str, float] = {}
        for (g, u, s, h), km in zip(attrs, way_km):
            key = (g, u, s, h)[index] if index < 3 else ("heritage/tourism" if h else "in service")
            totals[key] = totals.get(key, 0.0) + km
        return {k: round_km(v) for k, v in sorted(totals.items(), key=lambda kv: -kv[1])}

    total_km = float(way_km.sum())
    network_way = np.array([g in ("broad", "unknown") and not h for g, _, _, h in attrs])
    running_way = np.array([s == "running line" for _, _, s, _ in attrs])
    broad_running_km = float(way_km[network_way & running_way].sum())

    log("components of the broad-gauge network")
    ref_in_net = network_way[way_of_ref]
    e_ok = seg_ok & ref_in_net[:-1]
    ea, eb = pos[:-1][e_ok], pos[1:][e_ok]
    used = np.unique(np.concatenate([ea, eb]))
    ia, ib = np.searchsorted(used, ea), np.searchsorted(used, eb)
    graph = coo_matrix((np.ones(len(ia), dtype=np.int8), (ia, ib)), shape=(len(used), len(used))).tocsr()
    n_comp, labels = connected_components(graph, directed=False)
    comp_km = np.bincount(labels[ia], weights=haversine_km(lat[ea], lon[ea], lat[eb], lon[eb]), minlength=n_comp)
    ranked = np.sort(comp_km)[::-1]
    net_km = float(comp_km.sum())

    log("pass 3/3: stations")
    stations = []
    for n in osmium.FileProcessor(pbf, osmium.osm.NODE).with_filter(osmium.filter.KeyFilter("railway", "public_transport")):
        if is_station(n.tags):
            stations.append({"lat": n.location.lat, "lon": n.location.lon, **station_fields(n.tags)})
    for s in station_areas:
        outline = s["refs"][:-1] if len(s["refs"]) > 2 and s["refs"][0] == s["refs"][-1] else s["refs"]
        p = np.searchsorted(node_ids, np.asarray(outline, dtype=np.int64))
        hit = (p < len(node_ids)) & (node_ids[np.minimum(p, len(node_ids) - 1)] == outline)
        if hit.any():
            stations.append({"lat": float(lat[p[hit]].mean()), "lon": float(lon[p[hit]].mean()), **{k: s[k] for k in ("name", "codes", "formerCodes")}})
    st_lat = np.array([s["lat"] for s in stations])
    st_lon = np.array([s["lon"] for s in stations])
    code_counts = Counter(c for s in stations for c in s["codes"])
    duplicates = sorted(c for c, k in code_counts.items() if k > 1)

    # Distance from each station to the nearest broad/unknown-gauge track node (local flat projection).
    track_idx = used
    cos0 = np.cos(np.radians(22.0))
    tree = cKDTree(np.column_stack([lon[track_idx] * KM_PER_DEG_LAT * cos0, lat[track_idx] * KM_PER_DEG_LAT]))
    dist, _ = tree.query(np.column_stack([st_lon * KM_PER_DEG_LAT * cos0, st_lat * KM_PER_DEG_LAT])) if stations else (np.array([]), None)

    afis = None
    if snapshot_path and Path(snapshot_path).exists():
        snap = json.loads(Path(snapshot_path).read_text(encoding="utf-8"))
        hubs = snap.get("stations", [])
        corridors = snap.get("edges", [])
        located = [h for h in hubs if h.get("osmStation")]
        afis = {
            "snapshot": Path(snapshot_path).resolve().relative_to(REPO).as_posix() if Path(snapshot_path).resolve().is_relative_to(REPO) else Path(snapshot_path).name,
            "snapshotDataTimestamp": (snap.get("source") or {}).get("dataTimestamp"),
            "hubs": len(hubs),
            "hubsLocated": len(located),
            "corridors": len(corridors),
            "shareOfOsmStations": round(len(located) / len(stations) * 100, 2) if stations else None,
            "note": "The AFIS planning network is the hub stations and the hub-to-hub corridors only; every other mapped station and line is outside it.",
        }

    header = read_header(pbf)
    return {
        "schemaVersion": 1,
        "kind": "coverage-report",
        "source": {
            "file": os.path.basename(pbf),
            "fileBytes": os.path.getsize(pbf),
            **header,
            "attribution": ATTRIBUTION,
            "licence": "ODbL-1.0",
        },
        "generatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "generator": {"tool": "afis-ml/tools/osm_rail_coverage.py", "pyosmium": metadata.version("osmium"), "seconds": round(time.time() - started, 1)},
        "track": {
            "activeRailWays": len(attrs),
            "mappedTrackKm": round_km(total_km),
            "measure": "Track length: each mapped parallel track counted; not route length.",
            "kmByGauge": km_by(0),
            "kmByUsage": km_by(1),
            "kmByService": km_by(2),
            "kmByStatus": km_by(3),
            "broadOrUntaggedRunningLineKm": round_km(broad_running_km),
            "inactiveWaysNotCounted": dict(sorted(inactive.items())),
            "referencesWithoutNode": int((~found).sum()),
            "invalidCoordinates": int(invalid.sum()),
        },
        "connectivity": {
            "network": "railway=rail, broad or untagged gauge, excluding heritage/tourism (as used by osm_rail_network.py)",
            "networkKm": round_km(net_km),
            "components": int(n_comp),
            "largestComponentKm": round_km(ranked[0]) if n_comp else 0.0,
            "largestComponentShare": round(float(ranked[0]) / net_km * 100, 2) if n_comp and net_km else None,
            "componentsOver10Km": int((ranked > 10).sum()),
            "top5ComponentKm": [round_km(x) for x in ranked[:5]],
            "componentsUnder1Km": int((ranked < 1).sum()),
        },
        "stations": {
            "rule": "railway=station|halt, or public_transport=station with train=yes; not under construction, proposed, disused or urban-rail only",
            "openStations": len(stations),
            "withStationCode": sum(1 for s in stations if s["codes"]),
            "distinctCodes": len(code_counts),
            "codesOnMoreThanOneStation": len(duplicates),
            "duplicateCodeExamples": duplicates[:20],
            "withinKmOfBroadGaugeTrack": {f"{d}": int((dist <= d).sum()) for d in NEAR_TRACK_KM},
            "fartherThan2KmFromBroadGaugeTrack": int((dist > NEAR_TRACK_KM[1]).sum()),
        },
        "afisPlanningNetwork": afis,
        "caveats": [
            "OpenStreetMap is volunteer-mapped: missing, misplaced or mistagged elements are possible, and gauge is untagged on part of the track.",
            "Mapped infrastructure only: says nothing about line capacity, possessions, permissions or which lines carry freight.",
            "Distances to track use a flat projection around 22°N (good to about 1% at these short ranges).",
        ],
    }


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[1])
    ap.add_argument("--pbf", default=os.environ.get("AFIS_OSM_PBF"), help="OpenStreetMap extract (.osm.pbf/.osm); or AFIS_OSM_PBF")
    ap.add_argument("--snapshot", default=str(REPO / "afis-backend" / "data" / "network" / "osm-india-rail-network.json"))
    ap.add_argument("--out", default=str(REPO / "afis-backend" / "data" / "network" / "osm-india-coverage.json"))
    args = ap.parse_args(argv)
    if not args.pbf or not Path(args.pbf).exists():
        print("Give the extract with --pbf or AFIS_OSM_PBF (file not found).", file=sys.stderr)
        return 2
    report = measure(args.pbf, args.snapshot)
    Path(args.out).write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    t, c, s = report["track"], report["connectivity"], report["stations"]
    log(f"track {t['mappedTrackKm']:,} km ({t['activeRailWays']:,} ways); broad/untagged running lines {t['broadOrUntaggedRunningLineKm']:,} km")
    log(f"components {c['components']:,}; largest {c['largestComponentKm']:,} km ({c['largestComponentShare']}%)")
    log(f"stations {s['openStations']:,}; with code {s['withStationCode']:,}; duplicate codes {s['codesOnMoreThanOneStation']:,}")
    log(f"wrote {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
