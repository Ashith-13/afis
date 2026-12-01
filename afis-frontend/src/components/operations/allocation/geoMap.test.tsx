import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import type { WagonList } from "./types";
import { clusterByPixels, escapeHtml, joinStations, statusRing, type StatusKey } from "./geo";
import { clearGeoCache } from "@/components/map/geoApi";
import { STATIONS, geoResponder } from "@/test/geoFixtures";

// jsdom lacks SVG geometry; Leaflet picks its SVG renderer only when createSVGRect exists (checked at import).
vi.hoisted(() => {
  (window.SVGSVGElement.prototype as unknown as { createSVGRect: () => object }).createSVGRect = () => ({});
});
const get = vi.fn();
vi.mock("@/api/axiosConfig", () => ({ default: { get: (...args: unknown[]) => get(...args) } }));
import { WagonGeoMap } from "./WagonGeoMap";

const row = (station: string, zone: string | null, eligible: number, maintenance: number, committed: number, other = 0) => ({
  station, zone, onNetwork: zone !== null, eligible, maintenance, committed, other, total: eligible + maintenance + committed + other, lastRecordedAt: "2026-10-24T07:34:00.000Z",
});
const LIST = {
  computedAt: "2026-10-26T07:00:00.000Z", total: 31, truncated: false, wagons: [], compatibleTypes: null,
  byStation: [row("Delhi", "NR", 19, 1, 1), row("Chennai", "SR", 9, 3, 1), row("Coimbatore", "SR", 10, 5, 4), row("En route Mysuru", null, 0, 0, 9)],
  facets: { types: [], zones: [], stations: [], commodities: [], statuses: [], fitness: [] },
  recordedPositionsNote: "", verification: "",
} as unknown as WagonList;

describe("geo helpers", () => {
  it("places recorded locations only at located stations and lists the rest with the reason", () => {
    const { mapped, unmapped } = joinStations(LIST.byStation, STATIONS);
    expect(mapped.map((m) => [m.station, m.lat, m.lon])).toEqual([["Delhi", 28.643, 77.2195], ["Chennai", 13.0829, 80.2754]]);
    expect(mapped[0].counts).toEqual({ eligible: 19, maintenance: 1, committed: 1, other: 0 });
    expect(unmapped).toEqual([
      expect.objectContaining({ location: "Coimbatore", total: 19, reason: expect.stringMatching(/nearest broad-gauge track/) }),
      expect.objectContaining({ location: "En route Mysuru", total: 9, reason: expect.stringMatching(/Not an AFIS network station/) }),
    ]);
  });

  it("clusters points within the pixel radius around the heaviest one", () => {
    const groups = clusterByPixels([{ x: 0, y: 0, weight: 2 }, { x: 10, y: 10, weight: 5 }, { x: 200, y: 0, weight: 1 }], 34);
    expect(groups.map((g) => g.map((p) => p.weight))).toEqual([[5, 2], [1]]);
  });

  it("draws the status ring from the visible statuses only", () => {
    const all = new Set<StatusKey>(["eligible", "maintenance", "committed", "other"]);
    expect(statusRing({ eligible: 3, maintenance: 1, committed: 0, other: 0 }, all))
      .toBe("conic-gradient(hsl(var(--success)) 0.0deg 270.0deg, hsl(var(--warning)) 270.0deg 360.0deg)");
    expect(statusRing({ eligible: 3, maintenance: 1, committed: 0, other: 0 }, new Set<StatusKey>(["committed"]))).toBe("hsl(var(--muted))");
    expect(escapeHtml(`<b>"x"&'y'</b>`)).toBe("&lt;b&gt;&quot;x&quot;&amp;&#39;y&#39;&lt;/b&gt;");
  });
});

describe("WagonGeoMap", () => {
  beforeEach(() => {
    get.mockReset();
    clearGeoCache();
    get.mockImplementation(geoResponder());
  });

  it("draws located stations with status markers, the mapped track and attribution, and lists unmapped locations", async () => {
    const { container } = render(<WagonGeoMap list={LIST} />);
    expect(get).toHaveBeenCalledWith("/geo/stations");
    await screen.findByText(/34 wagon record\(s\) at 2 located station\(s\)/);

    // Markers are added by an effect after the caption renders: wait for them.
    await waitFor(() => expect([...container.querySelectorAll(".leaflet-marker-icon")].map((m) => m.getAttribute("title")))
      .toEqual(expect.arrayContaining(["Delhi: 21 wagon record(s) shown", "Chennai: 13 wagon record(s) shown"])));
    await waitFor(() => expect(container.querySelectorAll(".leaflet-overlay-pane path").length).toBeGreaterThan(STATIONS.length - 1)); // station dots + mapped track (viewport request)
    expect(get).toHaveBeenCalledWith("/geo/track", expect.objectContaining({ params: expect.objectContaining({ zoom: expect.any(Number) }) }));
    expect(container.querySelector(".leaflet-control-attribution")!.textContent).toMatch(/OpenStreetMap/);
    expect(screen.getByText(/not a verified operational route/)).toBeInTheDocument();

    const unmapped = screen.getByRole("list", { name: "Unmapped locations" });
    expect(within(unmapped).getByText("En route Mysuru")).toBeInTheDocument();
    expect(within(unmapped).getByText("Coimbatore")).toBeInTheDocument();
    expect(screen.getByText(/28 wagon record\(s\) at 2 location\(s\) without a verified position/)).toBeInTheDocument();

    // OpenRailwayMap tiles are off unless enabled for development use.
    expect(screen.getByRole("checkbox", { name: /OpenRailwayMap/ })).toBeDisabled();
  });

  it("filters markers by status and says when every layer is hidden", async () => {
    const { container } = render(<WagonGeoMap list={LIST} />);
    await screen.findByText(/located station\(s\)/);
    fireEvent.click(screen.getByRole("button", { name: /Eligible/ }));
    await waitFor(() => expect([...container.querySelectorAll(".leaflet-marker-icon")].map((m) => m.getAttribute("title")))
      .toEqual(expect.arrayContaining(["Delhi: 2 wagon record(s) shown", "Chennai: 4 wagon record(s) shown"])));
    for (const name of [/Under inspection/, /Committed/, /Available, not eligible/]) fireEvent.click(screen.getByRole("button", { name }));
    expect(await screen.findByText("All status layers are hidden.")).toBeInTheDocument();
    expect(container.querySelectorAll(".leaflet-marker-icon")).toHaveLength(0);
  });

  it("says when basemap tiles fail to load and keeps stations and track on screen", async () => {
    // Give the map a size so Leaflet creates tiles (jsdom never loads them; we fail them by hand).
    const width = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800);
    const height = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(400);
    try {
      const { container } = render(<WagonGeoMap list={LIST} />);
      await screen.findByText(/located station\(s\)/);
      const tiles = [...container.querySelectorAll("img.leaflet-tile")];
      expect(tiles.length).toBeGreaterThan(2);
      expect(tiles[0].getAttribute("src")).toMatch(/^https:\/\/tile\.openstreetmap\.org\/\d+\/\d+\/\d+\.png$/);
      tiles.forEach((t) => t.dispatchEvent(new Event("error")));
      expect(await screen.findByText(/Basemap tiles could not be loaded/)).toBeInTheDocument();
      await waitFor(() => expect(container.querySelectorAll(".leaflet-marker-icon").length).toBeGreaterThan(0));
    } finally {
      width.mockRestore();
      height.mockRestore();
    }
  });

  it("reports a failed layer request instead of drawing guessed positions", async () => {
    get.mockImplementation(geoResponder({ stationsError: new Error("Network Error") }));
    const { container } = render(<WagonGeoMap list={LIST} />);
    expect(await screen.findByText(/Station positions could not be loaded \(Network Error\)/)).toBeInTheDocument();
    expect(container.querySelectorAll(".leaflet-marker-icon")).toHaveLength(0);
  });
});
