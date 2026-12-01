import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { clearGeoCache, makeResolver } from "./geoApi";
import { categoryRing, haversineKm, pointAlong } from "./geoUtils";
import { SOURCES, STATIONS, TRACK, geoResponder, leg, path } from "@/test/geoFixtures";

// jsdom lacks SVG geometry; Leaflet picks its SVG renderer only when createSVGRect exists (checked at import).
vi.hoisted(() => {
  (window.SVGSVGElement.prototype as unknown as { createSVGRect: () => object }).createSVGRect = () => ({});
});
const get = vi.fn();
vi.mock("@/api/axiosConfig", () => ({ default: { get: (...args: unknown[]) => get(...args) } }));
import { GeoMap } from "./GeoMap";
import { PathLayer } from "./layers";
import { StationPickerMap } from "./views/StationPickerMap";
import { ShipmentMap } from "./views/ShipmentMap";
import { RoutesMap } from "./views/RoutesMap";
import { OperationsOverviewMap } from "./views/OperationsOverviewMap";
import { IndustryOverviewMap } from "./views/IndustryOverviewMap";
import { LazyRoutesMap } from "./LazyMaps";

const MUMBAI_SURAT: [number, number][] = [[72.8193, 18.9696], [72.8406, 21.205]];
const SURAT_ADI: [number, number][] = [[72.8406, 21.205], [72.6011, 23.0258]];
const CANDIDATE = path(["Mumbai", "Surat", "Ahmedabad"], [leg("Mumbai", "Surat", 263.4, MUMBAI_SURAT), leg("Surat", "Ahmedabad", 229.8, SURAT_ADI)],
  { found: true, distanceKm: 528, network: { source: "hubs-json", label: "the AFIS network graph (hubs.json corridors)", phrase: "the AFIS network graph" } });
const paths = (container: HTMLElement, colour: string) => [...container.querySelectorAll(`.leaflet-overlay-pane path[stroke="${colour}"]`)];

beforeEach(() => {
  get.mockReset();
  clearGeoCache();
  get.mockImplementation(geoResponder({ paths: { "Mumbai>Ahmedabad": CANDIDATE, "Mumbai,Surat,Ahmedabad": CANDIDATE } }));
});

describe("geo helpers", () => {
  it("resolves names only through the station codes and aliases, case-insensitively", () => {
    const resolve = makeResolver(STATIONS);
    expect(resolve("bct")?.station).toBe("Mumbai");
    expect(resolve("Bombay")?.station).toBe("Mumbai");
    expect(resolve("new delhi")?.station).toBe("Delhi");
    expect(resolve("Solapur")).toBeNull(); // not an AFIS station: unresolved, never guessed
  });

  it("interpolates along a line by length and colours rings by visible category", () => {
    const line: [number, number][] = [[77, 20], [77, 21], [77, 23]];
    expect(pointAlong(line, 0)).toEqual([77, 20]);
    const mid = pointAlong(line, 0.5)!;
    expect(mid[0]).toBe(77);
    expect(mid[1]).toBeCloseTo(21.5, 2);
    expect(haversineKm([77, 20], [77, 21])).toBeCloseTo(111.2, 0);
    const cats = [{ key: "a", label: "A", color: "red" }, { key: "b", label: "B", color: "blue" }];
    expect(categoryRing({ a: 1, b: 3 }, cats, new Set(["a", "b"]))).toBe("conic-gradient(red 0.0deg 90.0deg, blue 90.0deg 360.0deg)");
  });
});

describe("GeoMap and layers", () => {
  it("draws mapped legs only, reports the unmapped one, and loads track for the viewport", async () => {
    const gap = path(["Mumbai", "Surat", "Delhi"], [leg("Mumbai", "Surat", 263.4, MUMBAI_SURAT), leg("Surat", "Delhi", null, [])]);
    get.mockImplementation(geoResponder({ paths: { "Mumbai,Surat,Delhi": gap } }));
    const loaded = vi.fn();
    const { container } = render(
      <GeoMap label="Test map"><PathLayer paths={[{ id: "p", stations: ["Mumbai", "Surat", "Delhi"], color: "#123456", label: "Test" }]} onLoaded={loaded} /></GeoMap>
    );
    await waitFor(() => expect(loaded).toHaveBeenCalledWith("p", gap, undefined));
    expect(paths(container, "#123456")).toHaveLength(1); // Surat–Delhi has no mapped track: not drawn
    await waitFor(() => expect(paths(container, "#c084fc")).toHaveLength(TRACK.corridors.length));
    expect(screen.getByText(/AFIS planning distances here use the AFIS network graph \(hubs.json corridors\)/)).toBeInTheDocument();
    expect(screen.getByText(/not a verified operational route/)).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Test map" })).toBeInTheDocument();
  });

  it("shows a placeholder while a lazily loaded map loads", async () => {
    render(<LazyRoutesMap routes={[]} selectedId={null} />);
    expect(screen.getByRole("status", { name: "Loading map" })).toBeInTheDocument();
    expect(await screen.findByText("No route to show.")).toBeInTheDocument();
  });
});

describe("industry maps", () => {
  it("booking: a map click sets origin then destination, and the candidate path uses the planning network", async () => {
    get.mockImplementation(geoResponder({ track: { ...TRACK, corridors: [] }, paths: { "Mumbai>Ahmedabad": CANDIDATE } }));
    const onPick = vi.fn();
    const { container, rerender } = render(<StationPickerMap source="" destination="" onPick={onPick} />);
    await waitFor(() => expect(container.querySelectorAll(".leaflet-overlay-pane path")).toHaveLength(5)); // located stations only
    fireEvent.click(container.querySelectorAll(".leaflet-overlay-pane path")[2]); // Mumbai (fixture order)
    expect(onPick).toHaveBeenCalledWith("origin", "Mumbai");
    rerender(<StationPickerMap source="BCT" destination="Ahmedabad" onPick={onPick} />);
    expect(await screen.findByText(/Candidate path Mumbai → Surat → Ahmedabad: 528 km on the AFIS network graph/)).toBeInTheDocument();
    await waitFor(() => expect(paths(container, "#38bdf8")).toHaveLength(2));
    rerender(<StationPickerMap source="Solapur" destination="Ahmedabad" onPick={onPick} />);
    expect(await screen.findByText(/Solapur is not a located AFIS network station/)).toBeInTheDocument();
  });

  it("tracking: numbers recorded events at their stations and lists the ones it cannot place; nothing moves", async () => {
    const { container } = render(<ShipmentMap shipment={{
      id: "b1", origin: "BCT", destination: "Ahmedabad", status: "in-transit",
      trackingEvents: [
        { event: "Consignment dispatched in-transit", timestamp: "2026-10-20T06:00:00Z", location: "BCT" },
        { event: "Passed Surat", timestamp: "2026-10-21T06:00:00Z", location: "Surat" },
        { event: "Held", timestamp: "2026-10-21T09:00:00Z", location: "Atlantis yard" },
      ],
    }} />);
    await waitFor(() => expect([...container.querySelectorAll(".leaflet-marker-icon")].map((m) => m.getAttribute("title")).sort())
      .toEqual(["Mumbai: recorded event(s) 1", "Surat: recorded event(s) 2"]));
    expect(screen.getByText(/3\. Atlantis yard/)).toBeInTheDocument();
    expect(screen.getByText(/nothing on this map moves/)).toBeInTheDocument();
    expect(container.querySelectorAll(".afis-point-marker")[0].textContent).toMatch(/^[12]$/);
  });

  it("dashboard: the company's origins and destinations, with unmapped places listed", async () => {
    get.mockImplementation(geoResponder({ extra: { "/geo/activity/mine": {
      bookings: 3, activeShipments: [], sources: { bookings: "x" },
      stations: [{ station: "Mumbai", zone: "WR", coordinates: [72.8193, 18.9696], origins: 2, destinations: 0, activeOrigins: 1, activeDestinations: 0 }],
      unmapped: [{ location: "Atlantis", reason: "Not an AFIS network station", counts: { destinations: 1 } }],
    } } }));
    const { container } = render(<IndustryOverviewMap />);
    await waitFor(() => expect([...container.querySelectorAll(".leaflet-marker-icon")].map((m) => m.getAttribute("title"))).toEqual(["Mumbai: 2 booking(s) shown"]));
    expect(screen.getByText(/Not on the map: Atlantis \(1 destinations\)/)).toBeInTheDocument();
    expect(screen.getByText(/3 booking record\(s\) of your company/)).toBeInTheDocument();
  });
});

describe("operator maps", () => {
  it("overview: switches between recorded wagons, open demands and rake records", async () => {
    get.mockImplementation(geoResponder({ extra: { "/geo/activity/operations": {
      computedAt: "2026-10-26T07:00:00Z", sources: { wagons: "AFIS wagon records", openDemands: "Open requests", rakes: "Rake records" },
      stations: [{ station: "Delhi", zone: "NR", coordinates: [77.2195, 28.643], wagons: { eligible: 19, maintenance: 1, committed: 1, other: 0, total: 21, lastRecordedAt: null }, openDemands: { count: 2, tonnes: 600, nonTonne: 0 }, rakes: [{ rakeNumber: "R-1", status: "available" }] }],
      unmapped: [{ location: "En route Mysuru", reason: "x", counts: { wagons: 9 } }],
    } } }));
    const { container } = render(<OperationsOverviewMap />);
    const titles = () => [...container.querySelectorAll(".leaflet-marker-icon")].map((m) => m.getAttribute("title"));
    await waitFor(() => expect(titles()).toEqual(["Delhi: 21 wagon record(s) shown"]));
    expect(screen.getByText(/Not on the map: En route Mysuru \(9\)/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "Open demands by origin" }));
    await waitFor(() => expect(titles()).toEqual(["Delhi: 2 open demand(s) shown"]));
    fireEvent.click(screen.getByRole("radio", { name: "Rake records" }));
    await waitFor(() => expect(titles()).toEqual(["Delhi: 1 rake record(s) shown"]));
  });

  it("routes: the selected route's planning distance and its drawn track length are both stated when they differ", async () => {
    const { container } = render(<RoutesMap routes={[{ id: "1", stations: ["Mumbai", "Surat", "Ahmedabad"], label: "Shortest", distanceKm: 528 }]} selectedId="1" networkLabel="the AFIS network graph (hubs.json corridors)" />);
    expect(await screen.findByText(/528 km on the AFIS network graph \(hubs.json corridors\); drawn line 493\.2 km of mapped track \(differs from the planning distance/)).toBeInTheDocument();
    expect(screen.getByText(/does not establish authorised train paths, line capacity, current restrictions or operational availability/)).toBeInTheDocument();
    // Route lines (stroke width 5); the highlighted via-station (Surat) shares the colour.
    await waitFor(() => expect(paths(container, "#38bdf8").filter((p) => p.getAttribute("stroke-width") === "5")).toHaveLength(2));
    expect(within(screen.getByLabelText("Map legend")).getByText(/Selected route/)).toBeInTheDocument();
    expect(SOURCES.trackCaveat).toMatch(/not a verified operational route/);
  });
});
