import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { toast } from "sonner";
import {
  AlertTriangle, ArrowLeft, Building2, CheckCircle, Clock, FileText, Hourglass, MessageSquare,
  Pencil, RotateCcw, Undo2, XCircle, Archive, Wrench,
} from "lucide-react";
import { GlassCard } from "@/components/shared/GlassCard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { BookingPlanSection } from "@/components/operations/BookingPlanSection";
import { STATUS_PILL } from "@/components/operations/statusPill";
import { WagonAvailability } from "@/components/operations/analysis/WagonAvailability";
import { WagonPositioning } from "@/components/operations/analysis/WagonPositioning";
import { RakeFormation } from "@/components/operations/analysis/RakeFormation";
import { RouteFeasibility } from "@/components/operations/analysis/RouteFeasibility";
import { DeliveryTimeline } from "@/components/operations/analysis/DeliveryTimeline";
import { OperationalChecks } from "@/components/operations/analysis/OperationalChecks";
import { DecisionSummary } from "@/components/operations/analysis/DecisionSummary";
import {
  RECOMMENDATION_VIEW, deliveryVerdict, fmtDay, fmtShort, fmtWhen, freshness, stepsFromChecks, wagonSegments,
} from "@/components/operations/analysis/derive";
import type { Coverage, DecisionCheck, Plan, Recommendation } from "@/components/operations/analysis/types";
import API from "@/api/axiosConfig";

/* eslint-disable @typescript-eslint/no-explicit-any -- the workspace payload is a wide, server-shaped document */

/**
 * Request workspace (second interface): one booking's analysis and the operator's decisions.
 * Everything shown is loaded for this booking id from GET /api/operations/bookings/:id/workspace:
 * the planning assessment (wagon records, network graph, route service) and the decision engine's
 * checks, timeline and recommendation. Nothing is computed here beyond regrouping for display.
 */

type ActionKind = "approve" | "reject" | "propose-delay" | "defer" | "info" | "offer" | "withdraw" | "resume" | "close" | "resolve";

const ACTIONS: Record<ActionKind, { button: string; title: string; description: string; submit: string; reasonLabel: string; reasonRequired: boolean }> = {
  approve: { button: "Approve", title: "Approve request", description: "Your approval authorises the operation. The recommendation alone does not.", submit: "Approve", reasonLabel: "Operator notes (optional)", reasonRequired: false },
  reject: { button: "Reject", title: "Reject request", description: "The reason is shown to the customer and kept in the audit history.", submit: "Reject", reasonLabel: "Reason", reasonRequired: true },
  "propose-delay": { button: "Await (propose a delayed option)", title: "Propose a delayed option", description: "The customer must explicitly accept waiting. Agreeing to wait is not approval: you approve once resources are confirmed.", submit: "Send proposal", reasonLabel: "Reason the original timeline cannot be met", reasonRequired: true },
  defer: { button: "Defer review", title: "Defer review", description: "Leaves the active queue until the review date.", submit: "Defer", reasonLabel: "Reason", reasonRequired: true },
  info: { button: "Request information", title: "Request information", description: "The request waits for the customer's answer.", submit: "Send request", reasonLabel: "Question for the customer", reasonRequired: true },
  offer: { button: "Revised or partial offer", title: "Revised or partial offer", description: "Change the quantity and/or dispatch date. Customer acceptance approves the request on these terms.", submit: "Send offer", reasonLabel: "Reason", reasonRequired: true },
  withdraw: { button: "Withdraw open offer", title: "Withdraw open offer", description: "The request returns to review; the customer is told the offer was withdrawn.", submit: "Withdraw", reasonLabel: "Reason", reasonRequired: true },
  resume: { button: "Resume review", title: "Resume review", description: "Returns the deferred request to the review queue.", submit: "Resume", reasonLabel: "Note (optional)", reasonRequired: false },
  close: { button: "Close booking", title: "Close booking", description: "Reconciles the delivered quantity against the booking and closes it. Open discrepancy reports must be resolved first.", submit: "Close booking", reasonLabel: "Closing note (optional)", reasonRequired: false },
  resolve: { button: "Resolve discrepancy", title: "Close discrepancy report", description: "Record how the customer's report was handled. The customer sees this resolution.", submit: "Close report", reasonLabel: "Reason", reasonRequired: true },
};
const PRIMARY: ActionKind[] = ["approve", "reject", "propose-delay"];
/** Short visible labels for the primary buttons; the full label stays in the accessible name. */
const PRIMARY_SHORT: Partial<Record<ActionKind, { text: string; srOnly?: string }>> = {
  approve: { text: "Approve" },
  reject: { text: "Reject" },
  "propose-delay": { text: "Await", srOnly: " (propose a delayed option)" },
};
const AVAILABLE: Record<string, ActionKind[]> = {
  pending: ["approve", "reject", "propose-delay", "defer", "info", "offer"],
  deferred: ["reject", "propose-delay", "resume"],
  "awaiting-resources": ["approve", "reject", "propose-delay"],
  offered: ["reject", "withdraw"],
  "info-requested": ["reject"],
  delivered: ["close"],
};
const ACTION_ICON: Record<ActionKind, typeof CheckCircle> = {
  approve: CheckCircle, reject: XCircle, "propose-delay": Hourglass, defer: Clock, info: MessageSquare, offer: Pencil,
  withdraw: Undo2, resume: RotateCcw, close: Archive, resolve: Wrench,
};

const ymd = (d?: string | null) => (d ? new Date(d).toISOString().slice(0, 10) : "");
const errMessage = (e: unknown): string =>
  (e as { response?: { data?: { message?: string } } })?.response?.data?.message || "Please try again";

function Section({ title, label, number, children, className = "" }: { title: string; label?: string; number?: number; children: React.ReactNode; className?: string }) {
  return (
    <GlassCard hover={false} className={className}>
      <section aria-label={label || title}>
        <h2 className="text-sm font-semibold text-foreground mb-3">{number ? `${number}. ` : ""}{title}</h2>
        {children}
      </section>
    </GlassCard>
  );
}

function Tile({ label, value, sub, valueClass = "text-foreground" }: { label: string; value: React.ReactNode; sub: React.ReactNode; valueClass?: string }) {
  return (
    <GlassCard hover={false} className="p-4">
      <div className="kpi-label break-words">{label}</div>
      <div className={`text-lg font-semibold mt-1 ${valueClass}`}>{value}</div>
      <div className="text-xs mt-0.5">{sub}</div>
    </GlassCard>
  );
}

function Fields({ items }: { items: [string, React.ReactNode][] }) {
  return (
    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2 text-sm">
      {items.map(([k, v]) => (
        <div key={k} className="grid grid-cols-1 sm:grid-cols-[9rem_1fr] sm:gap-2">
          <dt className="text-xs text-muted-foreground sm:pt-0.5">{k}</dt>
          <dd className="text-foreground break-words">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function Unavailable({ reason }: { reason: string }) {
  return <p className="text-xs text-muted-foreground"><span className="status-badge bg-muted text-muted-foreground mr-2">Unavailable</span>{reason}</p>;
}

export default function RequestWorkspace() {
  const { bookingId = "" } = useParams();
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<ActionKind | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await API.get(`/operations/bookings/${bookingId}/workspace`);
      setData(res.data.data);
    } catch (e) {
      setError(errMessage(e));
    }
  }, [bookingId]);

  // A different booking id clears the previous request's visuals before the new data arrives.
  useEffect(() => { setData(null); load(); }, [load]);

  const openAction = (kind: ActionKind, discrepancyId?: string) => {
    const proposal = data?.recommendation?.proposal;
    setForm({
      reason: "",
      // A "not before" date is not prefilled: entering it would turn a lower bound into a commitment.
      proposedDispatchDate: proposal && !proposal.lowerBound ? proposal.proposedDispatchDate : "",
      revisedDeliveryEarliest: "",
      revisedDeliveryLatest: "",
      conditions: "",
      offeredQuantity: kind === "offer" ? String(data?.booking?.quantity ?? "") : "",
      offeredDispatchDate: kind === "offer" ? ymd(data?.booking?.currentDispatchDate) : "",
      deferUntil: "",
      condition: "",
      outcome: "resolved",
      discrepancyId: discrepancyId || "",
    });
    setDialog(kind);
  };

  const submit = async () => {
    if (!dialog) return;
    const id = bookingId;
    const headers = { "Idempotency-Key": `${dialog}-${id}-${Date.now()}` };
    const reason = (form.reason || "").trim();
    setBusy(true);
    try {
      if (dialog === "approve") await API.put(`/freight/approve/${id}`, { operatorNotes: reason || undefined }, { headers });
      else if (dialog === "reject") await API.put(`/freight/reject/${id}`, { operatorNotes: reason }, { headers });
      else if (dialog === "info") await API.put(`/freight/${id}/request-info`, { reason }, { headers });
      else if (dialog === "defer") await API.put(`/freight/${id}/defer`, { reason, deferUntil: form.deferUntil, condition: form.condition || undefined }, { headers });
      else if (dialog === "withdraw") await API.put(`/freight/${id}/offer/withdraw`, { reason }, { headers });
      else if (dialog === "resume") await API.put(`/freight/${id}/resume`, { reason: reason || undefined }, { headers });
      else if (dialog === "close") await API.put(`/freight/${id}/close`, { note: reason || undefined }, { headers });
      else if (dialog === "resolve") await API.put(`/freight/${id}/discrepancies/${form.discrepancyId}/resolve`, { outcome: form.outcome, resolution: reason }, { headers });
      else if (dialog === "offer") {
        const body: Record<string, unknown> = { reason };
        if (form.offeredQuantity && Number(form.offeredQuantity) !== data.booking.quantity) body.offeredQuantity = Number(form.offeredQuantity);
        if (form.offeredDispatchDate && form.offeredDispatchDate !== ymd(data.booking.currentDispatchDate)) body.offeredDispatchDate = form.offeredDispatchDate;
        await API.put(`/freight/${id}/offer`, body, { headers });
      } else if (dialog === "propose-delay") {
        await API.put(`/freight/${id}/propose-delay`, {
          reason,
          proposedDispatchDate: form.proposedDispatchDate || undefined,
          revisedDeliveryEarliest: form.revisedDeliveryEarliest || undefined,
          revisedDeliveryLatest: form.revisedDeliveryLatest || undefined,
          conditions: form.conditions || undefined,
        }, { headers });
      }
      toast.success(`${ACTIONS[dialog].title}: done`, { description: "Recorded with your name and time; the customer is notified." });
      setDialog(null);
      await load();
    } catch (e) {
      toast.error("Action refused", { description: errMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  const download = async (type: string) => {
    try {
      const res = await API.get(`/documents/bookings/${bookingId}/${type}`, { responseType: "blob" });
      const url = URL.createObjectURL(res.data as Blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${data.booking.bookingRef || bookingId}-${type}.html`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      toast.error("Download failed", { description: errMessage(e) });
    }
  };

  if (error) {
    return (
      <div className="space-y-4 text-muted-foreground">
        <Link to="/operations/approvals" className="text-xs text-primary inline-flex items-center gap-1"><ArrowLeft className="h-3 w-3" /> Incoming requests</Link>
        <GlassCard hover={false}>
          <div role="alert">
            <p className="text-sm text-red-300">Could not load this request: {error}</p>
            <Button size="sm" variant="outline" className="mt-3 text-foreground" onClick={load}>Retry</Button>
          </div>
        </GlassCard>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="space-y-4" aria-busy="true" aria-label="Loading request analysis">
        <div className="h-12 w-2/3 rounded-xl bg-muted/40 animate-pulse" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">{[1, 2, 3, 4].map(i => <div key={i} className="h-24 rounded-xl bg-muted/40 animate-pulse" />)}</div>
        <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_380px] gap-6">
          <div className="space-y-4">{[1, 2, 3].map(i => <div key={i} className="h-40 rounded-xl bg-muted/40 animate-pulse" />)}</div>
          <div className="h-80 rounded-xl bg-muted/40 animate-pulse" />
        </div>
      </div>
    );
  }

  const b = data.booking;
  const rec: Recommendation = data.recommendation || {};
  const plan: Plan | null = data.plan || null;
  const checks: DecisionCheck[] = rec.checks || [];
  const byId = new Map(checks.map((c) => [c.id, c]));
  const missing: string[] = rec.missingData || [];
  const pill = STATUS_PILL[b.status] || { label: b.status, style: "bg-muted text-muted-foreground" };
  const actions = AVAILABLE[b.status] || [];
  const openDiscrepancies = (b.discrepancies || []).filter((d: any) => d.status === "open");
  const offer = b.currentOffer;
  const companyName = data.company?.name || "Unknown company";
  const reasonOk = dialog ? !ACTIONS[dialog].reasonRequired || (form.reason || "").trim().length >= 5 : false;
  const recView = RECOMMENDATION_VIEW[rec.recommendation] || RECOMMENDATION_VIEW.none;

  const plannable = Boolean(plan?.plannable);
  const notPlannable = rec.planUnavailable || plan?.reason || "The planning assessment could not be computed for this request.";
  const primary: Coverage | undefined = plannable ? plan!.options!.find((o) => o.wagonType === plan!.primaryWagonType) : undefined;
  const others = plannable ? plan!.options!.filter((o) => o.wagonType !== plan!.primaryWagonType) : [];
  const rakeWagons = plan?.rakeCandidate?.wagons || [];
  const segments = primary ? wagonSegments(primary) : null;
  const verdict = deliveryVerdict(rec.timeline, byId.get("delivery"));
  const t = rec.timeline;
  const deliveryValue =
    verdict.kind === "not-evaluated" ? "—"
    : verdict.kind === "estimate" ? `${fmtShort(t!.estimatedDeliveryEarliest)}${t!.estimatedDeliveryLatest ? ` – ${fmtShort(t!.estimatedDeliveryLatest)}` : ""}`
    : `Not before ${fmtShort(t!.estimatedDeliveryEarliest)}`;
  const warnings: string[] = [...(b.exceptions || []), ...(b.missingInfo || []), ...openDiscrepancies.map((d: any) => `Open ${d.type} report: ${d.description}`)];
  const history = data.customerHistory || {};
  const historyText = Object.keys(history).length
    ? Object.entries(history).map(([k, v]) => `${v} ${k}`).join(" · ")
    : "No earlier bookings recorded";

  return (
    <div className="space-y-6 text-muted-foreground">
      <div>
        <Link to="/operations/approvals" className="text-xs text-primary inline-flex items-center gap-1"><ArrowLeft className="h-3 w-3" /> Incoming requests</Link>
        <div className="flex flex-wrap items-start justify-between gap-3 mt-2">
          <div className="flex items-start gap-3 min-w-0">
            <Building2 className="h-6 w-6 text-primary mt-1 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <h1 className="text-2xl font-bold text-foreground break-words">{companyName} — Freight Request Analysis</h1>
              <p className="text-sm">
                Selected request <span className="font-mono text-primary">{b.bookingRef || bookingId}</span> · {b.quantity} {b.unit || "t"} {b.commodityType} · {b.sourceStation} → {b.destinationStation}
              </p>
              <p className="text-xs mt-1">
                Review status: <span className="text-foreground">{rec.statusLabel && rec.statusLabel !== b.status ? rec.statusLabel : pill.label}</span>
                {b.outstandingAction ? <> · Next: {b.outstandingAction}</> : null}
              </p>
            </div>
          </div>
          <span className={`status-badge ${pill.style}`}>{pill.label}</span>
        </div>
      </div>

      {warnings.length > 0 && (
        <div role="note" aria-label="Operational warnings" className="rounded-xl border border-warning/40 bg-warning/10 p-3 text-sm">
          <p className="flex items-center gap-2 text-warning font-medium"><AlertTriangle className="h-4 w-4" aria-hidden="true" /> Needs attention</p>
          <ul className="mt-1 list-disc pl-6 text-xs text-foreground space-y-0.5">{warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
        </div>
      )}

      <section aria-label="Decision overview" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <Tile label="AI recommendation" value={recView.label} valueClass={recView.style} sub="Rule-based · not a probability" />
        <Tile label="Wagons ready by dispatch"
          value={segments ? `${segments.confirmed + segments.predicted} / ${segments.total}` : "—"}
          sub={!segments ? "Not evaluated" : primary!.shortageAtDispatch > 0 ? `${primary!.shortageAtDispatch} short · ${primary!.wagonType}` : segments.predicted ? `${segments.predicted} rely on predicted releases` : `All ready · ${primary!.wagonType}`} />
        <Tile label="Delivery estimate" value={deliveryValue}
          valueClass={verdict.kind === "late" ? "text-red-300" : verdict.kind === "incomplete" ? "text-warning" : "text-foreground"}
          sub={verdict.kind === "incomplete" ? `Incomplete: ${t!.excludedSteps.length} duration(s) unknown` : verdict.kind === "late" ? "Late even in the best case" : verdict.kind === "estimate" ? "Estimate, not a promise" : "No planning estimate"} />
        <Tile label="Missing inputs" value={missing.length} sub={missing.length ? "Listed in the decision panel" : "None recorded"} />
      </section>

      {/* Phones and tablets read visuals → decision → details; desktop keeps the decision panel beside both. */}
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_380px] gap-6 items-start">
        <div className="space-y-6 min-w-0 xl:col-start-1 xl:row-start-1">
          <Section number={1} title="Wagon availability" label="Wagon availability visual">
            {primary ? <WagonAvailability coverage={primary} others={others} /> : <Unavailable reason={notPlannable} />}
          </Section>

          <Section number={2} title="Wagon positioning">
            {plannable ? (
              <WagonPositioning key={bookingId} origin={plan!.origin || b.sourceStation} wagons={rakeWagons}
                freshness={freshness(plan!.dataTimestamps?.wagons, byId.get("positioning"))} network={plan!.network} />
            ) : <Unavailable reason={notPlannable} />}
          </Section>

          <Section number={3} title="Rake formation">
            {primary ? (
              <RakeFormation coverage={primary} wagons={rakeWagons} dispatchCutoff={plan!.dispatchDate}
                steps={rec.timeline?.steps || stepsFromChecks(byId.get("formation"), byId.get("loading"))} />
            ) : <Unavailable reason={notPlannable} />}
          </Section>

          <Section number={4} title="Route feasibility">
            <RouteFeasibility key={bookingId} origin={plan?.origin || b.sourceStation} destination={plan?.destination || b.destinationStation}
              routes={plan?.routes || []} check={byId.get("route")} network={plan?.network} />
          </Section>

          <Section number={5} title="Delivery timeline">
            <DeliveryTimeline timeline={rec.timeline} check={byId.get("delivery")} />
          </Section>

          <Section number={6} title="Operational checks">
            <OperationalChecks checks={checks} />
          </Section>
        </div>

        <aside className="space-y-6 xl:col-start-2 xl:row-start-1 xl:row-span-2 xl:sticky xl:top-4" aria-label="Decision panel">
          <Section title="AI recommendation and operator decision" label="AI decision explanation">
            <DecisionSummary rec={rec} requestedDispatch={rec.timeline?.requestedDispatch || b.requestedDispatchDate} />
          </Section>

          <Section title="Authorized operator actions">
            {actions.length === 0 && openDiscrepancies.length === 0 ? (
              <p className="text-xs">No decision is available in status “{b.status}”.</p>
            ) : (
              <>
                <div className="grid grid-cols-3 gap-2">
                  {PRIMARY.filter((k) => actions.includes(k)).map((k) => {
                    const Icon = ACTION_ICON[k];
                    const short = PRIMARY_SHORT[k]!;
                    return (
                      <Button key={k} variant={k === "approve" ? "default" : k === "reject" ? "destructive" : "outline"}
                        className={`h-16 flex-col gap-1 ${k === "approve" ? "bg-success hover:bg-success/90" : ""}`} onClick={() => openAction(k)} disabled={busy}>
                        <Icon className="h-4 w-4" aria-hidden="true" />
                        <span>{short.text}{short.srOnly ? <span className="sr-only">{short.srOnly}</span> : null}</span>
                      </Button>
                    );
                  })}
                </div>
                <div className="flex flex-wrap gap-2 mt-3">
                  {actions.filter((k) => !PRIMARY.includes(k)).map((k) => {
                    const Icon = ACTION_ICON[k];
                    return (
                      <Button key={k} size="sm" variant="outline" className="h-8 text-xs" onClick={() => openAction(k)}
                        disabled={busy || (k === "close" && openDiscrepancies.length > 0)}
                        title={k === "close" && openDiscrepancies.length > 0 ? "Resolve open discrepancy reports first" : undefined}>
                        <Icon className="mr-1 h-3 w-3" aria-hidden="true" /> {ACTIONS[k].button}
                      </Button>
                    );
                  })}
                </div>
                {openDiscrepancies.map((d: any) => (
                  <div key={d._id} className="mt-3 flex items-start justify-between gap-3 text-xs">
                    <p><span className="text-foreground capitalize">Open {d.type} report:</span> {d.description}{typeof d.claimedQuantityTonnes === "number" ? ` (claimed ${d.claimedQuantityTonnes} t)` : ""}</p>
                    <Button size="sm" variant="outline" className="h-7 text-xs shrink-0" onClick={() => openAction("resolve", d._id)}>Resolve</Button>
                  </div>
                ))}
              </>
            )}
            <p className="text-xs mt-3">Every decision is checked by the server, recorded with your name, time and reason, and the customer is notified.</p>
          </Section>
        </aside>

        <div className="space-y-6 min-w-0 xl:col-start-1 xl:row-start-2">
          <Section title="Company and booking details">
            <div className="space-y-5">
              <div>
                <h3 className="kpi-label mb-2">Company profile</h3>
                <Fields items={[
                  ["Company", companyName],
                  ["Verification", <span key="v" className={`status-badge ${data.company?.verificationStatus === "verified" ? "bg-success/20 text-success" : data.company?.verificationStatus === "rejected" ? "bg-destructive/30 text-red-300" : "bg-warning/20 text-warning"}`}>{data.company?.verificationStatus || "unknown"}</span>],
                  ["Customer ID", <span key="c" className="font-mono">{data.company?.customerId || "—"}</span>],
                  ["Registration (CIN)", data.company?.businessRegistrationNumber || "—"],
                  ["Tax identifier", data.company?.taxIdentifier || "—"],
                  ["Submitted by", b.createdBy ? `${b.createdBy.name} (${b.createdBy.email})` : "—"],
                  ["Booking history", historyText],
                ]} />
              </div>
              <div>
                <h3 className="kpi-label mb-2">Booking details</h3>
                <Fields items={[
                  ["Commodity", b.commodityType],
                  ["Quantity", `${b.quantity} ${b.unit || "tonnes"}${b.requestedQuantity && b.requestedQuantity !== b.quantity ? ` (requested ${b.requestedQuantity})` : ""}`],
                  ["Route", `${b.sourceStation} → ${b.destinationStation}`],
                  ["Customer priority", b.priority],
                  ["Requested dispatch", fmtDay(b.requestedDispatchDate)],
                  ["Current dispatch", fmtDay(b.currentDispatchDate)],
                  ["Required delivery", fmtDay(b.requiredDeliveryDate)],
                  ["Indicative cost", b.estimatedCost ? `₹${Number(b.estimatedCost).toLocaleString("en-IN")}${b.tariffNote ? " (indicative, not an official tariff)" : ""}` : "—"],
                  ["Submitted", fmtWhen(b.createdAt)],
                ]} />
              </div>
              <div>
                <h3 className="kpi-label mb-2">Special handling</h3>
                <div className="flex flex-wrap gap-1.5" aria-label="Handling requirements">
                  {(b.handlingRequirements || []).length
                    ? b.handlingRequirements.map((h: string) => <span key={h} className="status-badge bg-primary/15 text-primary normal-case">{h}</span>)
                    : <span className="text-xs">None declared</span>}
                </div>
                <p className="text-sm text-foreground mt-2"><span className="text-xs text-muted-foreground mr-2">Instructions</span>{b.specialInstructions || "None"}</p>
              </div>
              {b.infoRequests?.length > 0 && (
                <div>
                  <h3 className="kpi-label mb-2">Information requests</h3>
                  <ul className="text-xs space-y-1">
                    {b.infoRequests.map((r: any, i: number) => (
                      <li key={i}><span className="text-foreground">Q:</span> {r.question} {r.respondedAt ? <>· <span className="text-foreground">A:</span> {r.response}</> : <span className="text-warning">· unanswered</span>}</li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                {(b.documents || []).map((d: any) => (
                  <Button key={d.type} size="sm" variant="outline" className="h-7 text-xs" onClick={() => download(d.type)}>
                    <FileText className="mr-1 h-3 w-3" /> {d.label}
                  </Button>
                ))}
              </div>
            </div>
          </Section>

          <Section title="Evidence and planning details">
            <p className="text-xs">
              Analysis computed {fmtWhen(rec.computedAt)}
              {plan?.dataTimestamps?.wagons ? ` · wagon records updated ${fmtWhen(plan.dataTimestamps.wagons)}` : " · wagon records carry no update time"}
              {rec.timeline ? ` · delivery basis: ${rec.timeline.deliveryWindowBasis}` : ""}.
            </p>
            <details className="mt-2 text-sm">
              <summary className="cursor-pointer text-xs text-primary">Full planning assessment (wagon coverage, delivery, yard, exclusions)</summary>
              <div className="mt-3">
                {plannable ? <BookingPlanSection bookingId={bookingId} plan={plan} hideRecommendation /> : <Unavailable reason={notPlannable} />}
              </div>
            </details>
            {(rec.timeline?.steps?.length ?? 0) > 0 && (
              <details className="mt-2 text-xs">
                <summary className="cursor-pointer text-primary">Timeline steps and their basis</summary>
                <ul className="mt-2 space-y-1">
                  {rec.timeline!.steps.map((s, i) => (
                    <li key={i}><span className="text-foreground">{s.label}:</span> {s.hours === null ? "duration unknown" : `${s.hours} h`}{s.at ? ` (${fmtWhen(s.at)})` : ""} · {s.basis}{s.note ? ` · ${s.note}` : ""}</li>
                  ))}
                </ul>
              </details>
            )}
          </Section>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <Section title="Decision history">
          {data.history?.decisions?.length ? (
            <ol className="text-xs space-y-2">
              {data.history.decisions.slice().reverse().map((d: any, i: number) => (
                <li key={i}>
                  <span className="text-foreground">{d.action}</span> · {d.fromStatus} → {d.toStatus} · {d.actor || "—"} · {fmtWhen(d.at)}
                  {d.reason ? <div>Reason: {d.reason}</div> : null}
                  {d.details?.offerVersion ? <div>Offer v{d.details.offerVersion}</div> : null}
                </li>
              ))}
            </ol>
          ) : <p className="text-xs">No decisions yet.</p>}
          {data.history?.consent && (
            <p className="text-xs mt-3" aria-label="Customer consent to wait">
              <span className="text-foreground">Customer consent to wait:</span> {data.history.consent.consentedByName || "Customer"} agreed on {fmtWhen(data.history.consent.consentedAt)} to dispatch {data.history.consent.lowerBound ? "not before" : "around"} {fmtDay(data.history.consent.proposedDispatchDate)} (offer v{data.history.consent.offerVersion}).
              {data.history.consent.staleAt ? ` No longer holds: ${data.history.consent.staleReason}` : " Consent is not approval."}
            </p>
          )}
          {offer && (
            <div className="text-xs mt-3 space-y-1">
              <p className="text-foreground">Offer v{offer.version ?? 1} ({offer.kind === "delay" ? "delayed option" : "revised terms"})</p>
              <p>Dispatch {offer.delay?.lowerBound ? "not before " : ""}{fmtDay(offer.offeredDispatchDate)} · {offer.offeredQuantity} t · sent {fmtWhen(offer.offeredAt)}</p>
              {offer.delay && (
                <p>
                  Delay {offer.delay.lowerBound ? "at least " : ""}{offer.delay.delayDays} day(s) · delivery {offer.delay.lowerBound && !offer.delay.revisedDeliveryLatest ? "not before " : ""}{fmtDay(offer.delay.revisedDeliveryEarliest)}
                  {offer.delay.revisedDeliveryLatest ? ` – ${fmtDay(offer.delay.revisedDeliveryLatest)}` : ""} ({offer.delay.estimateBasis})
                </p>
              )}
              <p>Response: {offer.response || (offer.staleAt ? "stale" : offer.expiredAt ? "deadline passed" : "awaiting customer")}{offer.respondedAt ? ` · ${fmtWhen(offer.respondedAt)}` : ""}{offer.responseDeadline ? ` · deadline ${fmtWhen(offer.responseDeadline)}` : ""}</p>
              {offer.emailDelivery && <p>Email: {offer.emailDelivery.note}</p>}
            </div>
          )}
        </Section>
        <Section title="Notifications sent">
          {data.history?.notifications?.length ? (
            <ul className="text-xs space-y-1">
              {data.history.notifications.map((n: any) => (
                <li key={n._id}>{fmtWhen(n.createdAt)} · to {n.audience} · <span className="text-foreground">{n.title}</span>{n.resolvedAt ? " (resolved)" : ""}</li>
              ))}
            </ul>
          ) : <p className="text-xs">None.</p>}
        </Section>
      </div>

      <Dialog open={dialog !== null} onOpenChange={(open) => { if (!open) setDialog(null); }}>
        <DialogContent>
          {dialog && (
            <>
              <DialogHeader>
                <DialogTitle>{ACTIONS[dialog].title} · {b.bookingRef}</DialogTitle>
                <DialogDescription>{ACTIONS[dialog].description}</DialogDescription>
              </DialogHeader>
              <div className="space-y-3">
                {dialog === "propose-delay" && (
                  <>
                    <div className="rounded-lg bg-muted/40 p-3 text-xs space-y-1" aria-label="What the customer will be asked">
                      <p className="text-foreground font-medium">The customer will be asked to accept or decline waiting. Silence is not consent.</p>
                      <p>Requested dispatch: {fmtDay(b.requestedDispatchDate)} · required delivery: {fmtDay(b.requiredDeliveryDate)}</p>
                      {rec.proposal ? (
                        <p>
                          Planning estimate: dispatch {rec.proposal.lowerBound ? "not before " : ""}{fmtDay(rec.proposal.proposedDispatchDate)}
                          {rec.proposal.revisedDeliveryEarliest ? ` · delivery ${rec.proposal.lowerBound ? "not before " : ""}${fmtDay(rec.proposal.revisedDeliveryEarliest)}${rec.proposal.revisedDeliveryLatest ? ` – ${fmtDay(rec.proposal.revisedDeliveryLatest)}` : ""}` : ""}
                        </p>
                      ) : <p>No planning estimate: the dispatch date must come from confirmed information.</p>}
                      {rec.reasons?.length > 0 && <p>Planning findings sent with the offer: {rec.reasons.slice(0, 2).join(" ")}</p>}
                    </div>
                    <div className="space-y-1">
                      <label className="kpi-label" htmlFor="pd-date">Proposed dispatch date</label>
                      <Input id="pd-date" type="date" value={form.proposedDispatchDate} onChange={(e) => setForm({ ...form, proposedDispatchDate: e.target.value })} />
                      <p className="text-xs text-muted-foreground">
                        {!rec.proposal
                          ? "Enter a date only if you have confirmed information."
                          : rec.proposal.lowerBound
                            ? `Not before ${fmtDay(rec.proposal.proposedDispatchDate)}: ${(rec.proposal.excludedSteps || []).join(", ")} have no recorded duration. Leave empty to send it as a "not before" date, or enter a date you have confirmed.`
                            : `Earliest defensible estimate: ${fmtDay(rec.proposal.proposedDispatchDate)}.`}
                      </p>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <label className="kpi-label" htmlFor="pd-early">Delivery from (optional)</label>
                        <Input id="pd-early" type="date" value={form.revisedDeliveryEarliest} onChange={(e) => setForm({ ...form, revisedDeliveryEarliest: e.target.value })} />
                      </div>
                      <div className="space-y-1">
                        <label className="kpi-label" htmlFor="pd-late">Delivery to (optional)</label>
                        <Input id="pd-late" type="date" value={form.revisedDeliveryLatest} onChange={(e) => setForm({ ...form, revisedDeliveryLatest: e.target.value })} />
                      </div>
                    </div>
                    <p className="text-xs text-muted-foreground">Leave the delivery dates empty to use the planning estimate (labelled as an estimate to the customer).</p>
                    <div className="space-y-1">
                      <label className="kpi-label" htmlFor="pd-cond">Conditions (optional)</label>
                      <Input id="pd-cond" value={form.conditions} onChange={(e) => setForm({ ...form, conditions: e.target.value })} />
                    </div>
                  </>
                )}
                {dialog === "offer" && (
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="kpi-label" htmlFor="of-qty">Offered quantity (MT)</label>
                      <Input id="of-qty" type="number" min={1} max={b.quantity} value={form.offeredQuantity} onChange={(e) => setForm({ ...form, offeredQuantity: e.target.value })} />
                      <p className="text-xs text-muted-foreground">Requested: {b.quantity} MT</p>
                    </div>
                    <div className="space-y-1">
                      <label className="kpi-label" htmlFor="of-date">Dispatch date</label>
                      <Input id="of-date" type="date" value={form.offeredDispatchDate} onChange={(e) => setForm({ ...form, offeredDispatchDate: e.target.value })} />
                    </div>
                  </div>
                )}
                {dialog === "defer" && (
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="kpi-label" htmlFor="df-date">Review again on</label>
                      <Input id="df-date" type="date" value={form.deferUntil} onChange={(e) => setForm({ ...form, deferUntil: e.target.value })} />
                    </div>
                    <div className="space-y-1">
                      <label className="kpi-label" htmlFor="df-cond">Waiting for (optional)</label>
                      <Input id="df-cond" value={form.condition} onChange={(e) => setForm({ ...form, condition: e.target.value })} />
                    </div>
                  </div>
                )}
                {dialog === "resolve" && (
                  <div className="flex gap-2">
                    {(["resolved", "rejected"] as const).map((o) => (
                      <Button key={o} size="sm" type="button" className="h-8 text-xs flex-1" aria-pressed={form.outcome === o}
                        variant={form.outcome === o ? "default" : "outline"} onClick={() => setForm({ ...form, outcome: o })}>
                        {o === "resolved" ? "Resolved" : "Not upheld"}
                      </Button>
                    ))}
                  </div>
                )}
                <div className="space-y-1">
                  <label className="kpi-label" htmlFor="ws-reason">{ACTIONS[dialog].reasonLabel}</label>
                  <Textarea id="ws-reason" rows={3} maxLength={1000} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
                  {ACTIONS[dialog].reasonRequired && <p className="text-xs text-muted-foreground">At least 5 characters. Recorded in the audit history.</p>}
                </div>
              </div>
              <DialogFooter>
                <Button variant="outline" size="sm" onClick={() => setDialog(null)}>Cancel</Button>
                <Button size="sm" variant={dialog === "reject" ? "destructive" : "default"}
                  disabled={busy || !reasonOk || (dialog === "defer" && !form.deferUntil)} onClick={submit}>
                  {ACTIONS[dialog].submit}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
