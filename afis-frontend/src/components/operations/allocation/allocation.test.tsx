import { describe, it, expect, vi } from "vitest";
import { render, screen, within, fireEvent } from "@testing-library/react";
import type { Timeline } from "@/components/operations/analysis/types";
import type { Alternative, DemandAllocation, Overview } from "./types";
import { kpiTiles, proposalCoverage, readinessRows, wagonQuery } from "./derive";
import { AllocationKpis } from "./AllocationKpis";
import { AlternativesTable } from "./AlternativesTable";
import { ReadinessPanel } from "./ReadinessPanel";
import { DecisionPanel } from "./DecisionPanel";
import { InsightsPanel } from "./InsightsPanel";

const overview: Overview = {
  computedAt: "2026-10-26T05:00:00Z", wagonRecordsUpdatedAt: null, source: "AFIS records",
  metrics: {
    totalEmptyWagons: { value: 158, definition: "available" }, eligibleForAllocation: { value: 150, definition: "eligible" },
    underInspection: { value: 40, definition: "maintenance" }, committedOrUnavailable: { value: 102, definition: "assigned + in-transit" },
    openDemands: { value: 42, definition: "open" }, tonnesAwaitingAllocation: { value: 161121, definition: "tonnes", excludedNonTonneDemands: 2 },
  },
};

const incomplete: Timeline = {
  requestedDispatch: "2026-10-24T00:00:00Z", requiredDelivery: "2026-10-30T00:00:00Z",
  steps: [
    { label: "Last wagon reaches the origin", hours: 21, at: "2026-10-27T00:40:00Z", basis: "estimated", note: "Positioning at 25 km/h" },
    { label: "Rake formation, shunting, inspection", hours: null, basis: "missing" },
    { label: "Loading preparation and loading", hours: null, basis: "missing" },
    { label: "Journey to destination", hours: 72.5, basis: "estimated", note: "1813 km at 25 km/h" },
  ],
  estimateComplete: false, earliestDispatch: "2026-10-27T00:40:00Z", estimatedDispatch: null,
  estimatedDeliveryEarliest: "2026-10-30T01:11:00Z", estimatedDeliveryLatest: null, deliveryWindowBasis: "lower bound only",
  delayDaysVsRequestedDispatch: 3, deliveryMarginDays: null, bestCaseMarginDays: -0.1,
  excludedSteps: ["Rake formation, shunting, inspection", "Loading preparation and loading"],
};

const wagon = (n: number, basis: "confirmed" | "predicted" | "not-available" = "confirmed") => ({
  wagonId: `w${n}`, wagonNumber: `BCNA${n}`, wagonType: "BCNA", basis, emptyAt: "Bengaluru", positioningKm: 0, arrivesAtOrigin: "2026-10-26T05:00:00Z", evidence: "record",
});
const alt = (fields: Partial<Alternative> = {}): Alternative => ({
  id: "type:BCNA", source: "planning-assessment", label: "9 × BCNA", wagonType: "BCNA", recommended: true, status: "short-on-date",
  wagonsRequired: 9, payloadTonnes: 60, wagonsFound: 9, readyByDispatch: 2, unmetWagons: 0, unmetTonnes: 0, emptyKm: 1798,
  positioningOrigins: [{ station: "Bengaluru", wagons: 2, km: 0 }, { station: "Mysuru", wagons: 3, km: 138 }],
  readiness: "2026-10-27T00:40:00Z", tradeOffs: ["7 not at the origin by the requested dispatch", "1798 km of empty running"],
  wagons: Array.from({ length: 9 }, (_, i) => wagon(i + 1)), timeline: incomplete, ...fields,
});
const demand = (fields: Partial<DemandAllocation> = {}): DemandAllocation => ({
  computedAt: "2026-10-26T05:00:00Z",
  booking: { _id: "b1", bookingRef: "AFIS-261024-A76QMEA", status: "pending", commodityType: "Cement", quantity: 500, unit: "tonnes", sourceStation: "Bengaluru", destinationStation: "Ahmedabad", requestedDispatchDate: null, currentDispatchDate: null, requiredDeliveryDate: null, assignedWagons: [], allocatable: true },
  recommendation: null, plan: null, alternatives: [alt()], openProposal: null, proposals: [], tasks: [],
  workflow: [
    { step: "AI recommendation", state: "completed" }, { step: "Operator review", state: "in-progress" }, { step: "Approve & reserve", state: "pending" },
    { step: "Rake preparation", state: "pending" }, { step: "Dispatch", state: "pending" }, { step: "Tracking & updates", state: "pending" },
  ],
  ...fields,
});

describe("allocation helpers", () => {
  it("builds the six summary tiles from the server metrics, keeping definitions", () => {
    const tiles = kpiTiles(overview);
    expect(tiles.map((t) => [t.label, t.value])).toEqual([
      ["Total empty wagons", 158], ["Eligible for allocation", 150], ["Under inspection", 40],
      ["Committed / unavailable", 102], ["Open freight demands", 42], ["Tonnes awaiting allocation", 161121],
    ]);
    expect(tiles[5].definition).toMatch(/2 demand\(s\) not in tonnes are excluded/);
  });

  it("never turns unknown durations into a delivery date", () => {
    const rows = readinessRows(incomplete);
    expect(rows.map((r) => [r.label, r.value])).toEqual([
      ["Expected wagon readiness", expect.stringMatching(/27 Oct/)],
      ["Rake formation & shunting", "Unknown"], ["Inspection", "Unknown"], ["Loading", "Unknown"],
      ["Route transit estimate", "72.5 h"], ["Delivery estimate", "Not yet estimable"],
    ]);
    expect(rows[rows.length - 1].note).toMatch(/^Earliest possible: not before .* Missing: Rake formation, shunting, inspection, Loading preparation and loading\.$/);
    expect(readinessRows(null)).toEqual([expect.objectContaining({ value: "Not yet estimable" })]);
    const complete = readinessRows({ ...incomplete, estimateComplete: true, excludedSteps: [], steps: incomplete.steps.map((s) => (s.basis === "missing" ? { ...s, hours: 6, basis: "configured-assumption" as const } : s)) });
    expect(complete.find((r) => r.label === "Loading")).toEqual(expect.objectContaining({ value: "6 h", qualifier: "configured" }));
    expect(complete[complete.length - 1]).toEqual(expect.objectContaining({ qualifier: "estimate" }));
  });

  it("checks coverage and flags wagons that cannot be reserved now", () => {
    expect(proposalCoverage(alt().wagons, 9)).toEqual({ count: 9, wagonsRequired: 9, covers: true, notAvailable: 0 });
    expect(proposalCoverage([wagon(1), wagon(2, "predicted"), wagon(3, "not-available")], 9)).toEqual({ count: 3, wagonsRequired: 9, covers: false, notAvailable: 2 });
    expect(proposalCoverage([wagon(1)]).covers).toBeNull();
  });

  it("builds the wagon filter query without empty values", () => {
    expect(wagonQuery({ type: "BCNA", commodity: "", zone: "SWR", status: undefined })).toBe("type=BCNA&zone=SWR");
  });
});

describe("allocation panels", () => {
  it("shows the six counts", () => {
    render(<AllocationKpis overview={overview} />);
    const region = screen.getByRole("region", { name: "Allocation summary" });
    expect(region).toHaveTextContent("Tonnes awaiting allocation1,61,121");
  });

  it("compares options on recorded metrics and selects one", () => {
    const onSelect = vi.fn();
    const runAlt = alt({ id: "run:r1", source: "or-tools", label: "OR-Tools run (OPTIMAL)", recommended: false, status: undefined, solverStatus: "OPTIMAL", readiness: null, unmetWagons: undefined, wagonsRequired: undefined, timeline: null });
    render(<AlternativesTable alternatives={[alt(), runAlt]} selectedId="type:BCNA" onSelect={onSelect} />);
    const table = screen.getByRole("table", { name: "Alternative allocation options" });
    expect(within(table).getByText("Recommended")).toBeInTheDocument();
    expect(within(table).getByText("OR-Tools · OPTIMAL")).toBeInTheDocument();
    expect(within(table).getByText("Not estimated")).toBeInTheDocument();
    expect(table.textContent).not.toMatch(/\d+ ?%|confidence|score/i);
    fireEvent.click(screen.getByRole("button", { name: "Select option OR-Tools run (OPTIMAL)" }));
    expect(onSelect).toHaveBeenCalledWith("run:r1");
  });

  it("says 'Not yet estimable' and lists the missing inputs", () => {
    render(<ReadinessPanel timeline={incomplete} missing={["Loading preparation and loading duration."]} />);
    const dl = screen.getByLabelText("Delivery readiness");
    expect(within(dl).getAllByText("Not yet estimable").length).toBeGreaterThan(0);
    expect(screen.getByText("Missing inputs and uncertainty (1)")).toBeInTheDocument();
  });

  it("shows the workflow and refuses actions that are not available", () => {
    const props = { busy: false, onSaveDraft: vi.fn(), onApprove: vi.fn(), onReject: vi.fn(), onModify: vi.fn() };
    const { unmount } = render(<DecisionPanel data={demand()} alternative={alt()} {...props} />);
    const steps = within(screen.getByRole("list", { name: "Allocation workflow" })).getAllByRole("listitem");
    expect(steps.map((s) => s.textContent)).toEqual(expect.arrayContaining([expect.stringMatching(/^Approve & reservePending/)]));
    expect(screen.getByLabelText("Proposal under review")).toHaveTextContent("Covers the demand: yes (9 of 9)");
    expect(screen.getByRole("button", { name: "Reject" })).toBeDisabled(); // nothing saved to reject yet
    fireEvent.click(screen.getByRole("button", { name: "Save as Draft" }));
    expect(props.onSaveDraft).toHaveBeenCalledWith("");
    unmount();
    render(<DecisionPanel data={demand({ booking: { ...demand().booking, status: "approved", allocatable: false } })} alternative={alt()} {...props} />);
    expect(screen.getByText("No allocation decision is available in status “approved”.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve Allocation" })).toBeNull();
  });

  it("links each insight to its records and to a task", () => {
    const onFilter = vi.fn();
    const onCreateTask = vi.fn();
    render(<InsightsPanel loading={false} error={null} busyTask={null} onDemand={vi.fn()} onFilter={onFilter} onCreateTask={onCreateTask}
      insights={[{ id: "inspection:maintenance", kind: "inspection", severity: "info", title: "40 wagons in maintenance or inspection", detail: "Release date not recorded", basis: "Wagon records",
        links: [{ label: "View wagons", type: "wagons", filter: { status: "maintenance" } }],
        task: { type: "fitness-verification", title: "Confirm release dates", detail: "x", dedupeKey: "insight:maintenance:40" } }]} />);
    fireEvent.click(screen.getByRole("button", { name: "View wagons" }));
    expect(onFilter).toHaveBeenCalledWith({ status: "maintenance" });
    fireEvent.click(screen.getByRole("button", { name: "Create task" }));
    expect(onCreateTask).toHaveBeenCalledWith(expect.objectContaining({ type: "fitness-verification" }));
  });
});
