import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import type { FreightHistory, HistorySeries, ProviderStatus } from "./api";

// Recharts' ResponsiveContainer needs ResizeObserver, which jsdom lacks (charts render at 0 size).
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
const get = vi.fn();
vi.mock("@/api/axiosConfig", () => ({ default: { get: (...args: unknown[]) => get(...args) } }));
import { HistoricalFreightPanel } from "./HistoricalFreightPanel";
import { DataSourcesPanel } from "./DataSourcesPanel";
import { NationalFreightTrendCard } from "./NationalFreightTrendCard";
import Analytics from "@/pages/operations/Analytics";

const fy = (y: number) => `${y}-${String(y + 1).slice(2)}`;
const point = (label: string, key: string, start: string, value: number | null, valueStatus: HistorySeries["points"][number]["valueStatus"] = "reported") =>
  ({ periodKey: key, periodLabel: label, periodStart: start, periodEnd: start, value, valueStatus });
const annual = (values: Array<[number, number | null, string?]>) =>
  values.map(([y, v, s]) => point(s === "provisional" ? `${fy(y)} (Provisional)` : fy(y), `FY${fy(y)}`, `${y}-04-01`, v, (s as never) || "reported"));
const series = (datasetId: string, metric: HistorySeries["metric"], unit: HistorySeries["unit"], scope: HistorySeries["scope"], key: string, label: string, points: HistorySeries["points"], extra: Partial<HistorySeries> = {}): HistorySeries =>
  ({ datasetId, metric, unit, scope, periodKind: "financial-year", key, label, isPublishedTotal: false, points, ...extra });
const provenance = (id: string, title: string, reference: string, url: string) => ({
  id, title, reference, answeredOn: "2026-03-20", publishedOn: "2026-09-23", sourceUrl: url, apiResourceId: "x",
  licence: "Government Open Data License - India", licenceUrl: "https://www.data.gov.in/Godl", attribution: "data.gov.in",
  coverage: { geography: "India", temporal: "", granularity: "Financial year" }, importedAt: "2026-10-26T13:24:52.000Z", publishedAt: "2026-10-26T13:30:00.000Z",
  validation: "valid", warnings: [], crossChecks: [{ with: "rs267", check: "National freight loading", result: "pass" as const, detail: "Agrees for 2020-21." }],
  caveats: ["Eleven annual values support a descriptive trend, not a forecasting model."],
});

const L270 = series("rs270", "freight_loading", "million_tonnes", "national", "IN", "India",
  annual([[2014, 1098], [2015, 1104], [2016, 1109], [2017, 1162], [2018, 1223], [2019, 1210], [2020, 1233], [2021, 1418], [2022, 1512], [2023, 1591], [2024, 1617]]));
const A_LOAD = series("rs263", "freight_loading", "million_tonnes", "national", "IN", "India", annual([[2020, 1230.94], [2021, 1415.87], [2022, 1509.1]]));
const A_REV = series("rs263", "freight_revenue", "inr_crore", "national", "IN", "India", annual([[2020, 117231.82], [2021, 141096.39], [2022, 162262.9]]));
const month = (label: string, key: string, v: number) => point(label, key, `${key}-01`, v);
const zoneMonthly = (key: string, label: string, vals: number[], total = false) => series("rs253", "freight_loading", "million_tonnes", total ? "national" : "zone", key, label,
  [month("Mar-20", "2020-03", vals[0]), month("Apr.-20", "2020-04", vals[1])], { periodKind: "month", isPublishedTotal: total });
const zoneAnnual = (key: string, label: string, vals: number[], total = false) => series("rs260", "freight_revenue", "inr_crore", total ? "national" : "zone", key, label,
  annual([[2020, vals[0]], [2021, vals[1]], [2022, vals[2], "provisional"]]), { isPublishedTotal: total });

const HISTORY: FreightHistory = {
  series: [
    L270, A_LOAD, A_REV,
    zoneMonthly("CR", "Central Railway (CR)", [5.77, 3.21]), zoneMonthly("ECoR", "East Coast Railway (ECoR)", [18.82, 12.25]), zoneMonthly("IN", "India (published total)", [102.9, 65.3], true),
    zoneAnnual("CR", "Central Railway (CR)", [7022.88, 9243.03, 10392.33]), zoneAnnual("ECoR", "East Coast Railway (ECoR)", [16913.89, 18511.22, 20290.87]),
    zoneAnnual("IN", "India (published total)", [117231.82, 141096.39, 162262.9], true),
  ],
  datasets: {
    rs270: provenance("rs270", "Year-wise Details of Freight Loading and Revenue by Indian Railway Several Measures from 2014-15 to 2024-25", "Rajya Sabha Session 270, Unstarred Question No. 3332", "https://www.data.gov.in/resource/rs270"),
    rs263: provenance("rs263", "Year-wise Details of Key Statistics Related to Freight Loading and Revenue from 2020-21 to 2022-23", "Rajya Sabha Session 263, Unstarred Question No. 937", "https://www.data.gov.in/resource/rs263"),
    rs253: provenance("rs253", "Month-wise and Zone-wise Freight Loading from March 2020 to January 2021", "Rajya Sabha Session 253, Unstarred Question No. 1417", "https://www.data.gov.in/resource/rs253"),
    rs260: provenance("rs260", "Zone-wise Details of Position of Freight Revenue earned by the Indian Railways from 2020-21 to 2022-23", "Rajya Sabha Session 260, Unstarred Question No. 1879", "https://www.data.gov.in/resource/rs260"),
  },
  notPublished: [
    { id: "rs262", title: "Average Speed of Trains", status: "staged", reason: "Awaiting review before publishing: The unit (km/h) is not stated in the file." },
    { id: "rs253-rev", title: "Month-wise and Zone-wise Freight Revenue", status: "missing-file", reason: "File not supplied: Download the CSV." },
  ],
  generatedAt: "2026-10-26T14:00:00.000Z",
};

const PROVIDERS: ProviderStatus[] = [
  { id: "open-meteo", name: "Open-Meteo (forecast and historical weather)", state: "available", supplies: "Model forecast", requirement: "", notes: ["Free API: non-commercial use only."] },
  { id: "imd-api", name: "India Meteorological Department API", state: "awaiting-access", supplies: "Official warnings", requirement: "A registered, verified account.", notes: [] },
  { id: "fois-cris-operational-feed", name: "FOIS / CRIS operational data", state: "not-authorised", supplies: "Wagon positions", requirement: "Written authorisation.", notes: [] },
];
const COVERAGE = {
  dataTimestamp: "2026-10-25T21:21:21Z", generatedAt: "2026-10-26T13:44:20+00:00", mappedTrackKm: 133826.2, broadOrUntaggedRunningLineKm: 110365.6,
  measure: "Track length: each mapped parallel track counted; not route length.", components: 585, largestComponentShare: 98.65, openStations: 9529,
  stationsWithCode: 9245, stationsFartherThan2KmFromTrack: 381, afisHubs: 23, afisHubsLocated: 23, afisCorridors: 33, afisShareOfOsmStations: 0.24, caveats: [],
};

const ok = (data: unknown) => Promise.resolve({ data: { success: true, data } });
function respond(overrides: Record<string, () => Promise<unknown>> = {}) {
  get.mockImplementation((url: string) => {
    for (const [prefix, fn] of Object.entries(overrides)) if (url.startsWith(prefix)) return fn();
    if (url.startsWith("/datasets/history/freight")) return ok(HISTORY);
    if (url.startsWith("/datasets/providers")) return ok({ providers: PROVIDERS, nationalCoverage: COVERAGE, checkedAt: "2026-10-26T14:00:00Z" });
    return Promise.reject(new Error(`unexpected ${url}`));
  });
}

beforeEach(() => {
  get.mockReset();
  respond();
});

describe("HistoricalFreightPanel", () => {
  it("shows each published series with its own source and the latest figure, and lists what is not published", async () => {
    render(<HistoricalFreightPanel />);
    expect(screen.getByTestId("historical-freight")).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "Freight loading, all India" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Freight revenue, all India" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Monthly freight loading by zone" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Freight revenue by zone" })).toBeInTheDocument();

    const loading = screen.getByRole("heading", { name: "Freight loading, all India" }).closest(".glass-card") as HTMLElement;
    expect(within(loading).getByTestId("latest-figure")).toHaveTextContent("Latest in Rajya Sabha 270/Q3332: 1,617 million tonnes in 2024-25 (+1.6% on 2023-24)");
    // Both answers are named; they are not merged into one line.
    expect(within(loading).getByRole("img").getAttribute("aria-label")).toBe("Freight loading, all India: Rajya Sabha 270/Q3332, Rajya Sabha 263/Q937");
    const notes = within(loading).getAllByTestId("dataset-source");
    expect(notes[0]).toHaveTextContent("Rajya Sabha Session 270, Unstarred Question No. 3332");
    expect(within(notes[0]).getByRole("link", { name: /2014-15 to 2024-25/ })).toHaveAttribute("href", "https://www.data.gov.in/resource/rs270");
    expect(within(notes[0]).getAllByRole("link", { name: "Government Open Data License - India" })[0]).toHaveAttribute("href", "https://www.data.gov.in/Godl");
    expect(notes[0]).toHaveTextContent("Rajya Sabha Session 263, Unstarred Question No. 937");
    expect(notes[0]).toHaveTextContent("Caveats and checks");

    const missing = screen.getByTestId("datasets-not-published");
    expect(missing).toHaveTextContent("Awaiting review before publishing");
    expect(missing).toHaveTextContent("File not supplied");
  });

  it("lets the operator pick a zone and a financial year; provisional totals are labelled", async () => {
    render(<HistoricalFreightPanel />);
    const zone = await screen.findByRole("combobox", { name: "Zone" });
    expect((zone as HTMLSelectElement).value).toBe("ECoR"); // largest loading first
    fireEvent.change(zone, { target: { value: "CR" } });
    expect((zone as HTMLSelectElement).value).toBe("CR");
    expect(screen.getByRole("img", { name: /Central Railway \(CR\) and the all-India total/ })).toBeInTheDocument();

    const year = screen.getByRole("combobox", { name: "Financial year" });
    expect((year as HTMLSelectElement).value).toBe("FY2022-23");
    expect(screen.getByText(/2022-23 \(provisional\) · all-India total 1,62,262.9 ₹ crore$/)).toBeInTheDocument();
    fireEvent.change(year, { target: { value: "FY2020-21" } });
    expect(screen.getByText(/2020-21 · all-India total 1,17,231.82 ₹ crore$/)).toBeInTheDocument();
  });

  it("says nothing is published (with reasons) instead of drawing empty charts", async () => {
    respond({ "/datasets/history/freight": () => ok({ ...HISTORY, series: [], datasets: {} }) });
    render(<HistoricalFreightPanel />);
    expect(await screen.findByText("No historical dataset is published in this database.")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Freight loading, all India" })).not.toBeInTheDocument();
    expect(screen.getByTestId("datasets-not-published")).toHaveTextContent("File not supplied");
  });

  it("reports a failed request and can retry", async () => {
    let calls = 0;
    respond({ "/datasets/history/freight": () => (++calls === 1 ? Promise.reject(new Error("Network Error")) : ok(HISTORY)) });
    render(<HistoricalFreightPanel />);
    expect(await screen.findByText("Historical statistics could not be loaded.")).toBeInTheDocument();
    expect(screen.getByText("Network Error")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Freight loading, all India" })).toBeInTheDocument();
  });
});

describe("DataSourcesPanel", () => {
  it("shows each provider's state and need, and the measured national coverage against the AFIS hubs", async () => {
    render(<DataSourcesPanel />);
    const list = await screen.findByTestId("provider-list");
    const imd = within(list).getByText("India Meteorological Department API").closest("li")!;
    expect(imd).toHaveTextContent("Awaiting access");
    expect(imd).toHaveTextContent("Needs: A registered, verified account.");
    expect(within(list).getByText("FOIS / CRIS operational data").closest("li")).toHaveTextContent("Not authorised");
    const coverage = screen.getByTestId("national-coverage");
    expect(coverage).toHaveTextContent("9,529 open stations and 1,33,826 km of track (every parallel track counted, not route length)");
    expect(coverage).toHaveTextContent("AFIS plans on 23 hub stations and 33 corridors (0.24% of those stations)");
  });

  it("reports when the status cannot be loaded", async () => {
    respond({ "/datasets/providers": () => Promise.reject(new Error("timeout")) });
    render(<DataSourcesPanel />);
    expect(await screen.findByText(/Data-source status could not be loaded: timeout/)).toBeInTheDocument();
  });
});

describe("NationalFreightTrendCard", () => {
  it("shows the longest national loading series with its source, as context rather than the customer's data", async () => {
    render(<NationalFreightTrendCard />);
    expect(await screen.findByText(/1,617 million tonnes/)).toBeInTheDocument();
    expect(screen.getByText(/Not your shipments, and not live/)).toBeInTheDocument();
    expect(screen.getByTestId("dataset-source")).toHaveTextContent("Rajya Sabha Session 270");
  });

  it("says when no national statistics are published", async () => {
    respond({ "/datasets/history/freight": () => ok({ ...HISTORY, series: [A_REV] }) });
    render(<NationalFreightTrendCard />);
    expect(await screen.findByTestId("national-trend-unavailable")).toHaveTextContent("not available in this database yet");
  });
});

describe("Operations Analytics page", () => {
  it("does not draw fallback estimates as demand, and has no invented velocity chart", async () => {
    const hist = (sources: string[]) => sources.map((dataSource, i) => ({ month: `Month${i} 2026`, actualDemand: 100 + i, dataSource }));
    respond({
      "/analytics/dashboard": () => ok({ kpi: { totalWagons: 10, activeShipments: 2 }, monthlyTrend: [{ _id: "2026-10-20", bookings: 3, approved: 1 }] }),
      "/demand/predict": () => ok({ historical: hist(["MongoDB bookings", "IR baseline estimate", "IR baseline estimate", "MongoDB bookings", "no data", "IR baseline estimate"]) }),
      "/wagons": () => ok({ summary: { available: 5, inTransit: 3 } }),
    });
    render(<Analytics />);
    expect(await screen.findByTestId("demand-note")).toHaveTextContent("12 of 18 commodity-months have no AFIS bookings and are left blank");
    expect(screen.queryByText(/Network Velocity/)).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Bookings Created per Day" })).toBeInTheDocument();
    expect(await screen.findByTestId("provider-list")).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "Freight loading, all India" })).toBeInTheDocument();
  });
});
