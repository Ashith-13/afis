"""
National coverage measurement on a tiny synthetic extract: track length by gauge/usage/service,
inactive ways left out, connected components (an isolated siding is its own component), station
counts, duplicate codes and distance to track, and the AFIS snapshot comparison.
"""
import json
import math

import pytest

osmium = pytest.importorskip("osmium", reason="tools/osm_rail_coverage.py needs requirements-network.txt (osmium)")

from tools.osm_rail_coverage import gauge_detail, measure  # noqa: E402

NODES = {
    1: (77.0, 20.0), 2: (77.0, 20.25), 3: (77.0, 20.5), 4: (77.1, 20.5), 5: (78.0, 20.0),
    6: (80.0, 25.0), 7: (80.0, 25.01),                     # isolated broad-gauge siding
    101: (77.001, 20.0), 102: (77.0, 20.502), 103: (79.0, 22.0), 104: (77.1, 20.5005),
}
WAYS = [
    (10, [1, 2, 3], {"railway": "rail", "gauge": "1676", "usage": "main"}),
    (11, [3, 4], {"railway": "rail", "usage": "branch"}),                 # untagged gauge: in the network
    (12, [1, 5], {"railway": "rail", "gauge": "1000"}),                   # metre gauge: counted, not in the network
    (13, [1, 5], {"railway": "abandoned"}),                               # inactive: not counted as track
    (14, [3, 5], {"railway": "rail", "gauge": "762", "usage": "tourism"}),
    (15, [6, 7], {"railway": "rail", "gauge": "1676", "service": "siding"}),
]
STATIONS = {
    101: {"railway": "station", "name": "Alpha", "ref": "AAA"},
    102: {"railway": "station", "name": "Beta", "ref": "BBB"},
    103: {"railway": "station", "name": "Faraway", "ref": "AAA"},           # duplicate code, 200+ km from track
    104: {"railway": "construction", "construction": "station", "name": "New"},  # not an open station
}


def km(lat1, lon1, lat2, lon2):
    p1, p2, dl = math.radians(lat1), math.radians(lat2), math.radians(lon2 - lon1)
    a = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * 6371.0088 * math.asin(math.sqrt(a))


@pytest.fixture()
def extract(tmp_path):
    lines = ['<?xml version="1.0" encoding="UTF-8"?>', '<osm version="0.6" generator="afis-test">']
    for nid, (lon, lat) in sorted(NODES.items()):
        tags = "".join(f'<tag k="{k}" v="{v}"/>' for k, v in STATIONS.get(nid, {}).items())
        lines.append(f'<node id="{nid}" version="1" lat="{lat}" lon="{lon}">{tags}</node>')
    for wid, refs, tags in WAYS:
        lines.append(f'<way id="{wid}" version="1">' + "".join(f'<nd ref="{r}"/>' for r in refs)
                     + "".join(f'<tag k="{k}" v="{v}"/>' for k, v in tags.items()) + "</way>")
    lines.append("</osm>")
    osm = tmp_path / "fixture.osm"
    osm.write_text("\n".join(lines), encoding="utf-8")
    snap = tmp_path / "snapshot.json"
    snap.write_text(json.dumps({"source": {"dataTimestamp": "2026-10-25T21:21:21Z"},
                                "stations": [{"code": "AAA", "osmStation": {"id": 101}}, {"code": "ZZZ", "osmStation": None}],
                                "edges": [{"from": "AAA", "to": "BBB"}]}), encoding="utf-8")
    return str(osm), str(snap)


def test_gauge_detail():
    assert [gauge_detail(g) for g in ("1676", "1676;1000", "1000", "762", "610", "1435", None)] == \
        ["broad", "broad", "metre", "narrow", "narrow", "other", "unknown"]


def test_measures_track_components_and_stations(extract):
    osm, snap = extract
    r = measure(osm, snap)
    t = r["track"]
    main_km = km(20.0, 77.0, 20.5, 77.0)
    branch_km = km(20.5, 77.0, 20.5, 77.1)
    metre_km = km(20.0, 77.0, 20.0, 78.0)
    siding_km = km(25.0, 80.0, 25.01, 80.0)
    assert t["activeRailWays"] == 5
    assert t["inactiveWaysNotCounted"] == {"abandoned": 1}
    assert t["kmByGauge"]["broad"] == pytest.approx(main_km + siding_km, abs=0.1)
    assert t["kmByGauge"]["unknown"] == pytest.approx(branch_km, abs=0.1)
    assert t["kmByGauge"]["metre"] == pytest.approx(metre_km, abs=0.1)
    assert t["kmByService"]["siding"] == pytest.approx(siding_km, abs=0.1)
    assert t["kmByStatus"]["heritage/tourism"] > 0
    assert t["broadOrUntaggedRunningLineKm"] == pytest.approx(main_km + branch_km, abs=0.1)

    c = r["connectivity"]
    assert c["components"] == 2                      # main+branch, and the isolated siding
    assert c["largestComponentKm"] == pytest.approx(main_km + branch_km, abs=0.1)
    assert siding_km > 1 and c["componentsUnder1Km"] == 0

    s = r["stations"]
    assert s["openStations"] == 3                    # the station under construction is left out
    assert s["withStationCode"] == 3
    assert s["codesOnMoreThanOneStation"] == 1 and s["duplicateCodeExamples"] == ["AAA"]
    assert s["withinKmOfBroadGaugeTrack"]["0.5"] == 2
    assert s["fartherThan2KmFromBroadGaugeTrack"] == 1

    a = r["afisPlanningNetwork"]
    assert (a["hubs"], a["hubsLocated"], a["corridors"]) == (2, 1, 1)
    assert a["snapshotDataTimestamp"] == "2026-10-25T21:21:21Z"
    assert r["source"]["licence"] == "ODbL-1.0" and "OpenStreetMap" in r["source"]["attribution"]
    assert "not route length" in t["measure"]
