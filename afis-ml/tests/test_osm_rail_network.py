"""
OSM railway extraction on a tiny synthetic extract: gauge and heritage exclusions, station matching
(code, then name), refusal to snap a station that has no broad-gauge track nearby, path distance and
geometry, unreachable corridors, provenance and attribution.
"""
import json
import math

import pytest

osmium = pytest.importorskip("osmium", reason="tools/osm_rail_network.py needs requirements-network.txt (osmium)")

from tools.osm_rail_network import extract, gauge_class, simplify  # noqa: E402

NODES = {
    1: (77.0, 20.0), 2: (77.0, 20.25), 3: (77.0, 20.5), 4: (77.1, 20.5), 5: (78.0, 20.0),
    # stations (not on the track ways)
    101: (77.001, 20.0), 102: (77.0, 20.52), 103: (78.0, 20.0005),
    104: (77.1005, 20.5), 105: (77.0, 20.0005), 106: (77.0, 20.5001), 107: (77.0005, 20.25), 108: (77.0, 20.2502),
    # outline of Beta Junction, mapped as an area around the track
    201: (76.999, 20.499), 202: (77.001, 20.499), 203: (77.001, 20.501), 204: (76.999, 20.501),
}
WAYS = [
    (10, [1, 2, 3], {"railway": "rail", "gauge": "1676"}),
    (11, [3, 4], {"railway": "rail"}),                          # gauge untagged: kept, reported as unknown
    (12, [1, 5], {"railway": "rail", "gauge": "1000"}),         # metre gauge: excluded
    (13, [1, 5], {"railway": "abandoned"}),                     # not active track: ignored
    (14, [3, 5], {"railway": "rail", "usage": "tourism"}),      # heritage: excluded
    (20, [201, 202, 203, 204, 201], {"railway": "station", "name": "Beta Junction", "ref": "BBB"}),  # station area
]
STATION_TAGS = {
    101: {"railway": "station", "name": "Alpha Junction", "ref": "AAA"},
    102: {"railway": "station", "name": "Beta Town"},
    103: {"railway": "station", "name": "Gamma", "ref": "CCC"},
    104: {"railway": "station", "name": "Delta Central", "ref": "DDN", "old_ref": "DDD"},  # code changed since
    # Closer to their hubs than the right station, but not open main-line stations: never matched.
    105: {"railway": "construction", "construction": "train_station", "public_transport": "station", "train": "yes", "name": "Alpha HSR", "ref": "AAA"},
    106: {"railway": "station", "station": "monorail", "name": "Beta Monorail", "ref": "BBB"},
    # Epsilon is mapped only as platform stop positions ("ref" is the platform number).
    107: {"railway": "stop", "public_transport": "stop_position", "train": "yes", "name": "Epsilon Junction", "ref": "1"},
    108: {"railway": "halt", "name": "Zeta", "ref": "ZZZ"},
}
HUBS = {
    "stations": [
        {"code": "AAA", "name": "Alpha", "aliases": [], "coordinates": [77.0, 20.0], "zone": "XR", "yardCapacity": 10},
        {"code": "BBB", "name": "Beta", "aliases": [], "coordinates": [77.0, 20.5], "zone": "XR", "yardCapacity": 10},
        {"code": "CCC", "name": "Gamma", "aliases": [], "coordinates": [78.0, 20.0], "zone": "YR", "yardCapacity": 10},
        {"code": "DDD", "name": "Delta", "aliases": [], "coordinates": [77.1, 20.5], "zone": "XR", "yardCapacity": 10},
        {"code": "EEE", "name": "Epsilon", "aliases": [], "coordinates": [77.0, 20.25], "zone": "XR", "yardCapacity": 10},
    ],
    "verifiedCorridors": [
        {"from": "Alpha", "to": "Beta", "distanceKm": 50, "distanceSource": "osm-derived"},
        {"from": "Alpha", "to": "Gamma", "distanceKm": 105, "distanceSource": "osm-derived"},
    ],
}


def write_fixture(tmp_path):
    lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<osm version="0.6" generator="afis-test">']
    for nid, (lon, lat) in sorted(NODES.items()):
        tags = "".join(f'<tag k="{k}" v="{v}"/>' for k, v in STATION_TAGS.get(nid, {}).items())
        lines.append(f'<node id="{nid}" version="1" lat="{lat}" lon="{lon}">{tags}</node>')
    for wid, refs, tags in WAYS:
        nds = "".join(f'<nd ref="{r}"/>' for r in refs)
        tg = "".join(f'<tag k="{k}" v="{v}"/>' for k, v in tags.items())
        lines.append(f'<way id="{wid}" version="1">{nds}{tg}</way>')
    lines.append("</osm>")
    osm = tmp_path / "fixture.osm"
    osm.write_text("\n".join(lines), encoding="utf-8")
    hubs = tmp_path / "hubs.json"
    hubs.write_text(json.dumps(HUBS), encoding="utf-8")
    return str(osm), str(hubs)


def test_gauge_classes_and_simplification():
    assert gauge_class("1676") == "broad"
    assert gauge_class("1676;1000") == "broad"
    assert gauge_class("1000") == "other"
    assert gauge_class(None) == "unknown"
    line = [[77.0, 20.0], [77.0001, 20.25], [77.0, 20.5]]
    assert simplify(line) == [[77.0, 20.0], [77.0, 20.5]]  # 11 m off the straight line


def test_extracts_mapped_track_between_hubs(tmp_path):
    osm, hubs = write_fixture(tmp_path)
    r = extract(osm, hubs)
    v = r["validation"]
    assert v["railWays"] == 2 and v["excludedWays"] == {"non-broad-gauge": 1, "heritage-or-tourism": 1}
    assert v["duplicateWayIds"] == 0 and v["invalidCoordinates"] == 0 and v["referencesWithoutNode"] == 0
    assert v["trackNodes"] == 4 and v["stationAreas"] == 1  # area outline nodes are not counted as track

    alpha, beta, gamma, delta, epsilon = r["stations"]
    # The station under construction with the same code, though closer, is not matched.
    assert alpha["osmStation"]["matchedBy"] == "station-code"
    assert (alpha["osmStation"]["osmType"], alpha["osmStation"]["osmId"]) == ("node", 101)
    # A station mapped as an area is matched by its code (over a nearby point that only matches by name,
    # and over a monorail station with the same code).
    assert beta["osmStation"]["matchedBy"] == "station-code" and beta["osmStation"]["name"] == "Beta Junction"
    assert (beta["osmStation"]["osmType"], beta["osmStation"]["osmId"]) == ("way", 20)
    assert beta["osmStation"]["coordinates"] == [77.0, 20.5]  # centre of the outline, closing node counted once
    # Gamma's only track is metre gauge: it is reported, not snapped to distant broad-gauge track.
    assert "nearest broad-gauge track" in gamma["error"]
    # A hub code that the station no longer carries is found as its former code.
    assert (delta["osmStation"]["matchedBy"], delta["osmStation"]["osmId"], delta["osmStation"]["formerCodes"]) == ("former-station-code", 104, ["DDD"])
    # With no station element named for it, a train stop position by name beats the nearest other halt;
    # its platform "ref" is not taken as a station code.
    assert (epsilon["osmStation"]["matchedBy"], epsilon["osmStation"]["osmId"], epsilon["osmStation"]["codes"]) == ("name-stop-position", 107, [])
    assert v["hubsMapped"] == 4 and v["stopPositions"] == 1

    (edge,) = r["edges"]
    expected = 2 * 6371.0088 * math.asin(math.sqrt(math.sin(math.radians(0.25)) ** 2))  # 0.5 degree of latitude
    assert edge["from"] == "Alpha" and edge["to"] == "Beta"
    assert edge["distanceKm"] == pytest.approx(expected, abs=0.1)
    assert edge["gaugeKm"] == {"broad": pytest.approx(expected, abs=0.1), "unknown": 0.0}
    assert edge["geometry"]["coordinates"][0] == [77.0, 20.0] and edge["geometry"]["coordinates"][-1] == [77.0, 20.5]
    assert edge["deviationPct"] == pytest.approx(100 * (expected - 50) / 50, abs=0.2) and edge["flagged"] is False
    assert r["unreachable"] == [{"from": "Alpha", "to": "Gamma", "reason": "hub not mapped to the OSM track network"}]

    assert "OpenStreetMap contributors" in r["source"]["attribution"] and r["source"]["license"] == "ODbL-1.0"
    assert "not a verified operational route" in r["caveat"]
