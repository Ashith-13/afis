import { describe, it, expect } from "vitest";
import { render, screen, within, fireEvent } from "@testing-library/react";
import type { Candidate, Coverage, DecisionCheck, NetworkSummary, Recommendation, Timeline } from "./types";
import {
  deliveryVerdict, freshness, sourceGroups, stepsFromChecks, tally, timelineMarkers, wagonSegments, wagonStates,
} from "./derive";
import { WagonAvailability } from "./WagonAvailability";
import { WagonPositioning } from "./WagonPositioning";
import { RakeFormation } from "./RakeFormation";
import { RouteFeasibility } from "./RouteFeasibility";
import { DeliveryTimeline } from "./DeliveryTimeline";
import { OperationalChecks } from "./OperationalChecks";
import { DecisionSummary } from "./DecisionSummary";

// Shaped like the planning assessment for a real local booking: 9 BCNA needed at Bengaluru,
// 2 recorded there, 7 to position from Mysuru and Chennai.
const DISPATCH = "2026-10-24T18:30:00.000Z";
const coverage: Coverage = {
  wagonType: "BCNA", wagonsRequired: 9, payloadTonnes: 60, payloadSource: "fleet-records", confirmedAtOrigin: 2, heldForEarlierBookings: 0,
  coveredByDispatch: { confirmed: 2, predicted: 0 }, shortageAtDispatch: 7, fleetShortfall: 0,
  earliestCompleteRake: "2026-10-25T03:59:48.806Z", waitingDays: 0.6, positioningMoves: 7, positioningKm: 1590,
  status: "short-on-date", excluded: [{ reason: "in maintenance; end date not recorded", count: 7 }],
};
const wagon = (n: number, emptyAt: string, km: number, arrives: string, basis: Candidate["basis"] = "confirmed"): Candidate => ({
  wagonId: `w${n}`, wagonNumber: `BCNA${n}`, wagonType: "BCNA", basis, emptyAt, positioningKm: km, arrivesAtOrigin: arrives,
  evidence: basis === "confirmed" ? `Recorded as available at ${emptyAt}` : "Estimated delivery of booking X",
});
const wagons: Candidate[] = [
  wagon(1, "Bengaluru", 0, "2026-10-24T06:00:00.000Z"), wagon(2, "Bengaluru", 0, "2026-10-24T06:00:00.000Z"),
  ...[3, 4, 5, 6].map((n) => wagon(n, "Mysuru", 138, "2026-10-24T11:31:00.000Z")),
  ...[7, 8, 9].map((n) => wagon(n, "Chennai", 350, "2026-10-25T03:59:48.806Z")),
];

const incomplete: Timeline = {
  requestedDispatch: "2026-10-24T00:00:00.000Z", requiredDelivery: "2026-10-30T00:00:00.000Z",
  steps: [
    { label: "Last wagon reaches the origin", hours: 21.9, at: "2026-10-25T03:59:48.806Z", basis: "estimated" },
    { label: "Rake formation, shunting, inspection", hours: null, basis: "missing", note: "Not recorded; excluded." },
    { label: "Loading preparation and loading", hours: null, basis: "missing", note: "Not recorded; excluded." },
    { label: "Journey to destination", hours: 60.4, basis: "estimated" },
  ],
  estimateComplete: false,
  earliestDispatch: "2026-10-25T03:59:48.806Z", estimatedDispatch: null,
  estimatedDeliveryEarliest: "2026-10-27T16:23:00.000Z", estimatedDeliveryLatest: null,
  deliveryWindowBasis: "lower bound only: excludes Rake formation, shunting, inspection, Loading preparation and loading (no recorded durations), so no upper bound",
  delayDaysVsRequestedDispatch: 1, deliveryMarginDays: null, bestCaseMarginDays: 2.3,
  excludedSteps: ["Rake formation, shunting, inspection", "Loading preparation and loading"],
};
const complete: Timeline = {
  ...incomplete,
  steps: incomplete.steps.map((s) => (s.basis === "missing" ? { ...s, hours: 6, basis: "configured-assumption" as const, note: undefined } : s)),
  estimateComplete: true, estimatedDispatch: "2026-10-25T15:59:48.806Z", earliestDispatch: "2026-10-25T15:59:48.806Z",
  estimatedDeliveryEarliest: "2026-10-28T04:00:00.000Z", estimatedDeliveryLatest: "2026-10-29T02:00:00.000Z",
  deliveryWindowBasis: "observed speeds of 6 past transits", deliveryMarginDays: 0.9, bestCaseMarginDays: 1.8, excludedSteps: [],
};

const check = (id: string, outcome: DecisionCheck["outcome"], extra: Partial<DecisionCheck> = {}): DecisionCheck => ({
  id, label: id, outcome, detail: `${id} detail`, source: `${id} source`, basis: "recorded", ...extra,
});

describe("derive", () => {
  it("splits the wagons needed into confirmed, predicted, late and missing", () => {
    expect(wagonSegments(coverage)).toEqual({ confirmed: 2, predicted: 0, late: 7, missing: 0, total: 9 });
    expect(wagonSegments({ ...coverage, coveredByDispatch: { confirmed: 2, predicted: 3 }, fleetShortfall: 1 }))
      .toEqual({ confirmed: 2, predicted: 3, late: 3, missing: 1, total: 9 });
  });

  it("groups rake wagons by source station, nearest first", () => {
    expect(sourceGroups(wagons).map((g) => [g.station, g.count, g.km])).toEqual([["Bengaluru", 2, 0], ["Mysuru", 4, 138], ["Chennai", 3, 350]]);
  });

  it("gives every rake slot a state, including slots the fleet cannot fill", () => {
    const states = wagonStates({ ...coverage, wagonsRequired: 10 }, wagons, DISPATCH);
    expect(states.filter((s) => s === "at-origin")).toHaveLength(2);
    expect(states.filter((s) => s === "positioning")).toHaveLength(4); // Mysuru arrives before dispatch
    expect(states.filter((s) => s === "late")).toHaveLength(3); // Chennai arrives after it
    expect(states[9]).toBe("missing");
  });

  it("turns an incomplete estimate into 'not before' markers without an upper bound", () => {
    const m = timelineMarkers(incomplete);
    expect(m.map((x) => x.key)).toEqual(["requested", "ready", "dispatch", "delivery", "required"]);
    const delivery = m.find((x) => x.key === "delivery")!;
    expect(delivery.qualifier).toBe("not-before");
    expect(delivery.until).toBeNull();
    expect(m.find((x) => x.key === "dispatch")!.qualifier).toBe("not-before");
    const done = timelineMarkers(complete).find((x) => x.key === "delivery")!;
    expect(done).toEqual(expect.objectContaining({ qualifier: "estimate", until: complete.estimatedDeliveryLatest }));
  });

  it("never describes delivery more strongly than the evidence", () => {
    expect(deliveryVerdict(incomplete).kind).toBe("incomplete");
    expect(deliveryVerdict({ ...incomplete, bestCaseMarginDays: -1 }).kind).toBe("late");
    expect(deliveryVerdict(complete).kind).toBe("estimate");
    expect(deliveryVerdict(null).kind).toBe("not-evaluated");
  });

  it("labels missing or stale wagon timestamps", () => {
    expect(freshness(null, undefined)).toEqual({ label: "Record age unknown", stale: true });
    const now = Date.parse("2026-10-24T12:00:00Z");
    expect(freshness("2026-10-24T10:00:00Z", check("positioning", "pass", { detail: "newest record is 2 h old." }), now)).toEqual({ label: "Newest record 2 h old", stale: false });
    expect(freshness("2026-10-20T12:00:00Z", check("positioning", "review", { detail: "older than 24 h" }), now).stale).toBe(true);
  });

  it("reads configured durations from the checks and keeps unknown ones unknown", () => {
    const steps = stepsFromChecks(
      check("formation", "pass", { detail: "6 h (configured planning assumption, not a measured value).", basis: "configured-assumption" }),
      check("loading", "not-evaluated", { detail: "No reservation record. Loading duration: not recorded or configured (excluded)." }),
    );
    expect(steps.map((s) => [s.hours, s.basis])).toEqual([[6, "configured-assumption"], [null, "missing"]]);
  });
});

describe("visual components", () => {
  it("draws the wagon requirement as segments with a text equivalent", () => {
    render(<WagonAvailability coverage={coverage} />);
    const bar = screen.getByRole("img", { name: /9 BCNA wagons needed: 2 confirmed ready by the requested dispatch/ });
    expect(bar.children).toHaveLength(9);
    expect(screen.getByText("7 arrive after dispatch")).toBeInTheDocument();
    expect(screen.getByText("7 short on the requested date")).toBeInTheDocument();
    expect(screen.getByText("Short on the requested date")).toBeInTheDocument();
  });

  it("shows recorded positions with their freshness, never as live tracking", () => {
    render(<WagonPositioning origin="Bengaluru" wagons={wagons} freshness={{ label: "Record age unknown", stale: true }} showMap={false} />);
    expect(screen.getByText("Recorded positions · not live tracking")).toBeInTheDocument();
    expect(screen.getByText("Record age unknown")).toBeInTheDocument();
    const sources = within(screen.getByRole("list", { name: "Wagon sources" })).getAllByRole("listitem");
    expect(sources.map((li) => li.textContent)).toEqual([
      expect.stringContaining("Bengaluru (origin)"), expect.stringContaining("Mysuru"), expect.stringContaining("Chennai"),
    ]);
    expect(screen.getByText(/350 km to Bengaluru/)).toBeInTheDocument();
  });

  it("forms the rake from the selected wagons and shows unknown preparation stages as unknown", () => {
    render(<RakeFormation coverage={coverage} wagons={wagons} dispatchCutoff={DISPATCH} steps={incomplete.steps} />);
    expect(screen.getAllByRole("listitem", { name: /^Wagon \d+:/ })).toHaveLength(9);
    expect(screen.getByRole("listitem", { name: "Wagon 9: Positioning, arrives after dispatch" })).toBeInTheDocument();
    const stages = within(screen.getByRole("list", { name: "Preparation stages" })).getAllByRole("listitem");
    expect(stages[1]).toHaveTextContent("Formation, shunting & inspection");
    expect(stages[1]).toHaveTextContent("Duration unknown");
    expect(stages[1]).toHaveTextContent("not counted as zero");
    expect(stages[2]).toHaveTextContent("Unknown");
  });

  it("lists route alternatives and says a graph path is not train-path availability", () => {
    const routes = [
      { stations: ["Bengaluru", "Hyderabad", "Pune", "Mumbai", "Surat", "Ahmedabad"], distanceKm: 1510, transitHours: 60.4, extraKmVsShortest: 0 },
      { stations: ["Bengaluru", "Hyderabad", "Nagpur", "Bhopal", "Ahmedabad"], distanceKm: 1820, transitHours: 72.8, extraKmVsShortest: 310 },
    ];
    render(<RouteFeasibility origin="Bengaluru" destination="Ahmedabad" routes={routes} check={check("route", "pass")} showMap={false} />);
    expect(screen.getByText("Path found in AFIS network graph")).toBeInTheDocument();
    expect(screen.getByText(/does not establish train-path, locomotive or crew availability/)).toBeInTheDocument();
    const [first, second] = within(screen.getByRole("group", { name: "Route alternatives" })).getAllByRole("button");
    expect(first).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(second);
    expect(second).toHaveAttribute("aria-pressed", "true");
    expect(second).toHaveTextContent("+310 km");
    // hubs.json distances: the existing wording, no extra source note.
    expect(screen.queryByTestId("network-source")).toBeNull();
  });

  it("names mapped OpenStreetMap track as the distance source, never as an authorised route", () => {
    const network: NetworkSummary = {
      source: "openstreetmap", storedEdges: true, label: "mapped OpenStreetMap railway track (data as of 2026-10-25)",
      phrase: "the mapped OpenStreetMap rail network", sourceText: "Mapped OpenStreetMap railway track",
      caveat: "Mapped railway infrastructure from OpenStreetMap, not a verified operational route.",
      corridors: 33, dataTimestamp: "2026-10-25T21:21:21.000Z", attribution: "© OpenStreetMap contributors.", fingerprint: "f",
    };
    const routes = [{ stations: ["Bengaluru", "Hyderabad"], distanceKm: 611.2, transitHours: 24.4, extraKmVsShortest: 0 }];
    render(<RouteFeasibility origin="Bengaluru" destination="Hyderabad" routes={routes} check={check("route", "pass")} showMap={false} network={network} />);
    expect(screen.getByText("Path found on mapped OSM track")).toBeInTheDocument();
    expect(screen.getByText(/does not establish that the route is authorised or open to freight/)).toBeInTheDocument();
    const note = screen.getByTestId("network-source");
    expect(note).toHaveTextContent("Distances: mapped OpenStreetMap railway track (data as of 2026-10-25).");
    expect(note).toHaveTextContent("not a verified operational route");
    expect(note).toHaveTextContent("© OpenStreetMap contributors.");
  });

  it("shows an incomplete delivery estimate as lower bounds with no precise promise", () => {
    render(<DeliveryTimeline timeline={incomplete} check={check("delivery", "review", { detail: "Cannot be confirmed: no upper bound." })} />);
    expect(screen.getByText("Incomplete: lower bound only")).toBeInTheDocument();
    const items = within(screen.getByRole("list", { name: "Delivery timeline" })).getAllByRole("listitem");
    const delivery = items.find((li) => li.textContent?.includes("· Delivery"))!;
    expect(delivery).toHaveTextContent(/Not before 27 Oct · Delivery/);
    expect(delivery).toHaveTextContent("Lower bound");
    expect(delivery).toHaveTextContent("No upper bound");
    expect(screen.queryByText(/Estimated delivery/)).toBeNull();
  });

  it("shows a complete estimate as a window, and late-in-the-best-case as late", () => {
    const { unmount } = render(<DeliveryTimeline timeline={complete} />);
    expect(screen.getByText(/28 Oct – 29 Oct · Estimated delivery/)).toBeInTheDocument();
    unmount();
    render(<DeliveryTimeline timeline={{ ...incomplete, bestCaseMarginDays: -1.5 }} />);
    expect(screen.getByText("Late even in the best case")).toBeInTheDocument();
  });

  it("summarises checks as pass / review / fail / not evaluated with evidence on demand", () => {
    const checks = [check("company", "pass"), check("availability", "fail"), check("positioning", "review"), check("train-path", "not-evaluated"), check("formation", "not-evaluated")];
    expect(tally(checks)).toEqual({ pass: 1, review: 1, fail: 1, "not-evaluated": 2 });
    render(<OperationalChecks checks={checks} />);
    const summary = within(screen.getByRole("list", { name: "Check summary" })).getAllByRole("listitem");
    expect(summary.map((li) => li.textContent)).toEqual(["Passed1", "Needs review1", "Failed1", "Not evaluated2"]);
    expect(screen.getByRole("heading", { name: "Wagon availability" })).toBeInTheDocument();
    const card = screen.getByRole("listitem", { name: "train-path: Not evaluated" });
    expect(within(card).getByText("train-path source")).toBeInTheDocument();
  });

  it("states one decision with its strongest reasons, and lower-bound proposal dates as such", () => {
    const rec: Recommendation = {
      recommendation: "await", headline: "Recommend a delayed option: dispatch not before 2026-10-25.",
      reasons: ["7 of 9 short.", "Chennai wagons 350 km away.", "Dates are lower bounds.", "Records may be stale."],
      alternatives: [], nextAction: "Confirm formation and loading times, then propose.",
      proposal: { proposedDispatchDate: "2026-10-25", lowerBound: true, excludedSteps: incomplete.excludedSteps, revisedDeliveryEarliest: incomplete.estimatedDeliveryEarliest, revisedDeliveryLatest: null, delayDays: 1, deliveryMarginDays: null, bestCaseMarginDays: 2.3 },
      checks: [check("availability", "fail")], timeline: incomplete, missingData: ["Loading duration."], assumptions: [],
      basis: "Rule-based recommendation from the checks above. It is not a probability and not an authorisation: an authorised operator decides.",
      computedAt: "2026-10-24T12:00:00.000Z",
    };
    const { container } = render(<DecisionSummary rec={rec} requestedDispatch={incomplete.requestedDispatch} />);
    expect(screen.getByText("Recommendation: Await (delayed option)")).toBeInTheDocument();
    expect(screen.getByText("7 of 9 short.")).toBeInTheDocument();
    expect(screen.queryByText("Records may be stale.")).not.toBeVisible(); // 4th reason sits behind "more"
    const proposal = screen.getByLabelText("Proposed delayed option");
    expect(proposal).toHaveTextContent("Dispatch not before");
    expect(proposal).toHaveTextContent("at least 1 day(s)");
    expect(proposal).toHaveTextContent(/Not before .* · no upper bound/);
    expect(container.textContent).not.toMatch(/\d+ ?%|confidence|probability of/i);
  });
});
