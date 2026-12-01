import { useEffect, useState, useCallback } from "react";
import { motion } from "framer-motion";
import { AlertTriangle } from "lucide-react";
import { toast } from "sonner";
import { GlassCard } from "@/components/shared/GlassCard";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { AIInsightBanner } from "@/components/shared/AIInsightBanner";
import { LazyShipmentMap } from "@/components/map/LazyMaps";
import { FeatureExplanation } from "@/components/shared/FeatureExplanation";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import API from "@/api/axiosConfig";
import { BookingPaymentsPanel } from "@/components/industry/BookingPaymentsPanel";

// Map backend status → StatusBadge status string. The real status is shown: "approved" is
// not presented as "on-time" and "rejected" is not presented as "delayed".
const mapStatus = (s: string) => {
  if (["in-transit", "approved", "rejected", "delivered", "closed", "info-requested", "offered", "deferred", "awaiting-resources", "cancelled"].includes(s)) return s;
  return "pending";
};

// Compute progress % from tracking events + status
const computeProgress = (req: any): number => {
  if (req.status === "delivered" || req.status === "closed") return 100;
  if (req.status === "in-transit") return 68;
  if (req.status === "approved")   return 30;
  if (["pending", "info-requested", "offered", "deferred", "awaiting-resources"].includes(req.status)) return 10;
  return 0;
};

const CANCELLABLE = ["pending", "info-requested", "deferred", "awaiting-resources"];

const DISCREPANCY_TYPES = [
  { value: "shortage",      label: "Shortage" },
  { value: "damage",        label: "Damage" },
  { value: "delay",         label: "Delay" },
  { value: "documentation", label: "Documentation" },
  { value: "other",         label: "Other" },
];

const HANDLING_LABELS: Record<string, string> = {
  "covered-wagon": "Covered wagon", "moisture-protection": "Moisture protection", "hazardous-goods": "Hazardous goods",
  "temperature-sensitive": "Temperature sensitive", fragile: "Fragile", "over-dimensional": "Over-dimensional",
  bagged: "Bagged", "bulk-loose": "Bulk / loose",
};

const shortDate = (d: string | Date) =>
  new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });

export default function ShipmentTracking() {
  const [shipments, setShipments] = useState<any[]>([]);
  const [selected, setSelected]   = useState<any>(null);
  const [loading, setLoading]     = useState(true);
  const [replyText, setReplyText] = useState("");
  const [cancelOpen, setCancelOpen] = useState(false);
  const [busy, setBusy]           = useState(false);
  const [discOpen, setDiscOpen]   = useState(false);
  const [discType, setDiscType]   = useState("");
  const [discText, setDiscText]   = useState("");
  const [discQty, setDiscQty]     = useState("");

  const load = useCallback((keepId?: string) => {
    return API.get("/freight/my-requests?limit=20")
      .then(({ data }) => {
        const reqs: any[] = data.data.requests;
        const mapped = reqs.map(r => ({
          id:          r.bookingRef || r._id.slice(-6).toUpperCase(),
          _id:         r._id,
          commodity:   r.commodityType,
          origin:      r.sourceStation,
          destination: r.destinationStation,
          eta:         r.estimatedDelivery
            ? new Date(r.estimatedDelivery).toLocaleDateString("en-US", { month: "short", day: "numeric" }) + " " +
              new Date(r.estimatedDelivery).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
            : "TBD TBD",
          status:          mapStatus(r.status),
          progress:        computeProgress(r),
          trackingEvents:  r.trackingEvents || [],
          rawStatus:       r.status,
          operatorNotes:   r.operatorNotes || null,
          infoRequests:    r.infoRequests || [],
          currentOffer:    r.currentOffer || null,
          quantity:        r.quantity,
          requiredDeliveryDate: r.requiredDeliveryDate || null,
          handlingRequirements: r.handlingRequirements || [],
          deliveryRecord:  r.deliveryRecord || null,
          discrepancies:   r.discrepancies || [],
          closure:         r.closure || null,
          waitAgreement:   r.waitAgreement || null,
        }));
        setShipments(mapped);
        const keep = keepId ? mapped.find(m => m._id === keepId) : null;
        if (keep) setSelected(keep);
        else if (mapped.length > 0) setSelected(mapped[0]);
      })
      .catch(console.error)
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    setReplyText(""); setCancelOpen(false);
    setDiscOpen(false); setDiscType(""); setDiscText(""); setDiscQty("");
  }, [selected?._id]);

  const canReportDiscrepancy = selected?.rawStatus === "delivered" || selected?.rawStatus === "in-transit";
  const discTypes = selected?.rawStatus === "delivered" ? DISCREPANCY_TYPES : DISCREPANCY_TYPES.filter(t => t.value === "delay");

  const submitDiscrepancy = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      await API.post(`/freight/${selected._id}/discrepancies`, {
        type: discType,
        description: discText,
        claimedQuantityTonnes: discType === "shortage" && discQty ? Number(discQty) : undefined,
      }, { headers: { "Idempotency-Key": `disc-${selected._id}-${Date.now()}` } });
      toast.success(`${selected.id}: discrepancy reported`, { description: "The operator has been notified." });
      await load(selected._id);
    } catch (e) {
      const message = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
      toast.error("Report failed", { description: message || "Please try again" });
    } finally { setBusy(false); }
  };

  const respond = async (path: string, body: Record<string, unknown>, done: string) => {
    if (!selected) return;
    setBusy(true);
    try {
      await API.put(`/freight/${selected._id}/${path}`, body, {
        headers: { "Idempotency-Key": `${path}-${selected._id}-${Date.now()}` },
      });
      toast.success(`${selected.id}: ${done}`);
      await load(selected._id);
    } catch (e) {
      const message = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
      toast.error("Action failed", { description: message || "Please try again" });
    } finally { setBusy(false); }
  };

  const openInfo: { question: string } | null | undefined = selected?.rawStatus === "info-requested"
    ? [...(selected.infoRequests || [])].reverse().find((r: { respondedAt?: string }) => !r.respondedAt)
    : null;
  const openOffer = selected?.rawStatus === "offered" && selected.currentOffer && !selected.currentOffer.response
    ? selected.currentOffer
    : null;
  // A stale or expired offer can no longer be answered (the server refuses it too).
  const offerBlocked: string | null = !openOffer ? null
    : openOffer.staleAt ? `This offer is being revised: ${openOffer.staleReason || "the estimate behind it changed"}.`
    : openOffer.expiredAt || (openOffer.responseDeadline && new Date(openOffer.responseDeadline) < new Date())
      ? "The response deadline for this offer has passed."
      : null;

  // Build timeline from the booking's status and its recorded dispatch/delivery events.
  // Booking creation or approval is not a departure, so neither marks a movement milestone.
  const buildTimeline = (s: any) => {
    if (!s) return [];

    const events = s.trackingEvents;
    const find = (re: RegExp) => events.find((e: any) => re.test(e.event));
    const departedEvent = find(/dispatched|departed/i);
    const arrivedEvent = find(/delivered to|arrived/i);
    const when = (e: any) =>
      new Date(e.timestamp).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

    const dispatched = ["in-transit", "delivered", "closed"].includes(s.status);
    const delivered = ["delivered", "closed"].includes(s.status);

    return [
      {
        label: "Departed",
        time:  departedEvent ? when(departedEvent) : dispatched ? "Time not recorded" : "Not dispatched",
        done:   dispatched,
        active: false,
      },
      {
        label:  "In Transit",
        time:   s.status === "in-transit" ? "Current" : delivered ? "Completed" : "Pending",
        done:   dispatched,
        active: s.status === "in-transit",
      },
      {
        label: "Arrival",
        time:  arrivedEvent
          ? when(arrivedEvent)
          : delivered
            ? "Time not recorded"
            : s.eta !== "TBD TBD"
              ? `ETA: ${s.eta.split(" ")[1] || s.eta}`
              : "TBD",
        done:   delivered,
        active: false,
      },
    ];
  };

  const timelineSteps = buildTimeline(selected);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold">Shipment Tracking</h1>
            <p className="text-sm text-muted-foreground">Recorded milestones of your freight (not live tracking)</p>
          </div>
          <AIInsightBanner compact />
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
          <div className="h-64 rounded-xl bg-muted/50 animate-pulse" />
          <div className="lg:col-span-2 h-64 rounded-xl bg-muted/50 animate-pulse" />
          <div className="h-64 rounded-xl bg-muted/50 animate-pulse" />
        </div>
      </div>
    );
  }

  if (shipments.length === 0) {
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold">Shipment Tracking</h1>
            <p className="text-sm text-muted-foreground">Recorded milestones of your freight (not live tracking)</p>
          </div>
          <AIInsightBanner compact />
        </div>
        <GlassCard hover={false}>
          <div className="py-16 text-center">
            <p className="text-muted-foreground text-sm">No shipments to track yet.</p>
            <a href="/industry/booking" className="text-primary text-xs underline mt-2 block">
              Book your first shipment →
            </a>
          </div>
        </GlassCard>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Shipment Tracking</h1>
          <p className="text-sm text-muted-foreground">Recorded milestones of your freight (not live tracking)</p>
        </div>
        <AIInsightBanner compact />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
        {/* Shipment list */}
        <GlassCard className="lg:col-span-1 p-3" hover={false}>
          <h3 className="text-xs font-semibold tracking-wider uppercase text-muted-foreground px-2 mb-3">
            Shipments
          </h3>
          <div className="space-y-1">
            {shipments.map((s) => (
              <button
                key={s.id}
                onClick={() => setSelected(s)}
                className={`w-full text-left p-3 rounded-lg transition-all text-sm ${
                  selected?.id === s.id
                    ? "bg-primary/10 border border-primary/30"
                    : "hover:bg-muted/50"
                }`}
              >
                <div className="flex justify-between items-center">
                  <span className="font-mono text-xs font-semibold">{s.id}</span>
                  <StatusBadge status={s.status} />
                </div>
                <div className="text-xs text-muted-foreground mt-1">{s.commodity}</div>
                <div className="text-xs text-muted-foreground">{s.origin} → {s.destination}</div>
              </button>
            ))}
          </div>
        </GlassCard>

        {/* Map */}
        <GlassCard className="lg:col-span-2 p-0 overflow-hidden" hover={false}>
          <div className="p-4 border-b border-border/50 flex justify-between items-center">
            <div>
              <h3 className="text-sm font-semibold">
                {selected?.id} — {selected?.commodity}
              </h3>
              <p className="text-xs text-muted-foreground">
                {selected?.origin} → {selected?.destination}
              </p>
              {(selected?.requiredDeliveryDate || selected?.handlingRequirements?.length > 0) && (
                <p className="text-xs text-muted-foreground">
                  {selected?.requiredDeliveryDate && `Required by ${shortDate(selected.requiredDeliveryDate)}`}
                  {selected?.requiredDeliveryDate && selected?.handlingRequirements?.length > 0 && " · "}
                  {selected?.handlingRequirements?.map((h: string) => HANDLING_LABELS[h] || h).join(", ")}
                </p>
              )}
            </div>
            {selected && <StatusBadge status={selected.status} />}
          </div>
          <div className="p-3">
            <LazyShipmentMap shipment={selected ? { id: selected._id, ref: selected.id, origin: selected.origin, destination: selected.destination, status: selected.rawStatus, trackingEvents: selected.trackingEvents } : null} />
          </div>
        </GlassCard>

        {/* Timeline & Details */}
        <GlassCard className="lg:col-span-1" hover={false}>
          <h3 className="text-sm font-semibold mb-4">Journey Timeline</h3>
          <div className="space-y-0">
            {timelineSteps.map((step, i) => (
              <div key={i} className="flex gap-3">
                <div className="flex flex-col items-center">
                  <div className={`h-3 w-3 rounded-full border-2 ${
                    step.done
                      ? "bg-primary border-primary"
                      : "border-muted-foreground"
                  } ${step.active ? "animate-pulse-glow" : ""}`} />
                  {i < timelineSteps.length - 1 && (
                    <div className={`w-0.5 h-12 ${step.done ? "bg-primary/50" : "bg-border"}`} />
                  )}
                </div>
                <div className="pb-6">
                  <div className="text-sm font-medium">{step.label}</div>
                  <div className="text-xs text-muted-foreground">{step.time}</div>
                </div>
              </div>
            ))}
          </div>

          <div className="mt-4 pt-4 border-t border-border/50 space-y-3">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Progress
            </h4>
            <div className="h-2 w-full bg-muted rounded-full overflow-hidden">
              <motion.div
                initial={{ width: 0 }}
                animate={{ width: `${selected?.progress ?? 0}%` }}
                className="h-full bg-primary rounded-full"
                transition={{ duration: 1, ease: [0.2, 0, 0, 1] }}
              />
            </div>
            <div className="text-right font-mono text-xs text-primary font-semibold">
              {selected?.progress ?? 0}%
            </div>

            {selected?.status === "rejected" && (
              <div className="p-3 rounded-lg bg-destructive/10 border border-destructive/20 text-xs">
                <div className="flex items-center gap-1 text-destructive font-semibold mb-1">
                  <AlertTriangle className="h-3 w-3" /> Booking rejected
                </div>
                <p className="text-muted-foreground">
                  {selected?.rawStatus === "rejected" && selected?.operatorNotes
                    ? `Rejection reason: ${selected.operatorNotes}`
                    : "This booking was rejected by the operator."}
                </p>
              </div>
            )}

            {(openInfo || openOffer) && (
              <div className="p-3 rounded-lg bg-primary/5 border border-primary/10 text-xs space-y-2">
                <div className="font-semibold text-foreground">Action required</div>
                {openInfo && (
                  <>
                    <p className="text-muted-foreground">Operator asks: {openInfo.question}</p>
                    <Textarea rows={3} maxLength={2000} value={replyText}
                      aria-label="Your response to the operator"
                      onChange={(e) => setReplyText(e.target.value)} />
                    <Button size="sm" className="h-8 text-xs w-full"
                      disabled={busy || replyText.trim().length < 5}
                      onClick={() => respond("respond-info", { response: replyText }, "response sent")}>
                      Send response
                    </Button>
                  </>
                )}
                {openOffer && offerBlocked && (
                  <p className="text-muted-foreground">
                    {offerBlocked} The operator will send an updated offer or decision.
                  </p>
                )}
                {openOffer && !offerBlocked && openOffer.kind === "delay" && (
                  <section aria-label="Delayed option" className="space-y-2">
                    <p className="text-foreground">Delayed option (offer v{openOffer.version ?? 1}): the railway proposes a later dispatch.</p>
                    <p className="text-muted-foreground">Reason: {openOffer.reason}</p>
                    {openOffer.delay?.reasons?.length > 0 && (
                      <ul className="list-disc pl-4 text-muted-foreground">
                        {openOffer.delay.reasons.map((r: string, i: number) => <li key={i}>{r}</li>)}
                      </ul>
                    )}
                    <div className="grid grid-cols-2 gap-2 text-muted-foreground">
                      <span>Requested dispatch: <span className="text-foreground">{shortDate(openOffer.delay?.originalDispatchDate)}</span></span>
                      <span>Required delivery: <span className="text-foreground">{openOffer.delay?.originalRequiredDeliveryDate ? shortDate(openOffer.delay.originalRequiredDeliveryDate) : "not recorded"}</span></span>
                      <span>Proposed dispatch: <span className="text-foreground">{openOffer.delay?.lowerBound ? "not before " : ""}{shortDate(openOffer.offeredDispatchDate)}</span></span>
                      <span>Delay: <span className="text-foreground">{openOffer.delay?.lowerBound ? "at least " : ""}{openOffer.delay?.delayDays} day(s)</span></span>
                    </div>
                    {openOffer.delay?.lowerBound && (
                      <p className="text-warning">Some preparation times are not yet known, so these are earliest dates: the actual dispatch and delivery may be later.</p>
                    )}
                    <p className="text-muted-foreground">
                      Estimated delivery:{" "}
                      {openOffer.delay?.revisedDeliveryEarliest
                        ? <span className="text-foreground">{openOffer.delay.lowerBound && !openOffer.delay.revisedDeliveryLatest ? "not before " : ""}{shortDate(openOffer.delay.revisedDeliveryEarliest)}{openOffer.delay.revisedDeliveryLatest ? ` – ${shortDate(openOffer.delay.revisedDeliveryLatest)}` : " (no upper bound can be given)"}</span>
                        : "cannot be calculated from the available data"}
                      {openOffer.delay?.estimateBasis === "operator-entered" ? " (entered by the operator)" : " (estimate, not a guarantee)"}
                    </p>
                    {openOffer.delay?.conditions && <p className="text-muted-foreground">Conditions: {openOffer.delay.conditions}</p>}
                    {(openOffer.delay?.assumptions?.length > 0 || openOffer.delay?.unavailableData?.length > 0) && (
                      <details className="text-muted-foreground">
                        <summary className="cursor-pointer text-foreground">Assumptions and missing data</summary>
                        <ul className="list-disc pl-4 mt-1">
                          {(openOffer.delay?.assumptions || []).map((a: string, i: number) => <li key={`a${i}`}>{a}</li>)}
                          {(openOffer.delay?.unavailableData || []).map((a: string, i: number) => <li key={`u${i}`}>Not available: {a}</li>)}
                        </ul>
                      </details>
                    )}
                    <p className="text-muted-foreground">
                      {openOffer.responseDeadline ? `Please respond by ${new Date(openOffer.responseDeadline).toLocaleString("en-IN")}.` : "No response deadline applies."}
                      {" "}Agreeing to wait is not yet railway approval.
                    </p>
                    <div className="flex flex-col gap-2">
                      <Button size="sm" className="h-8 text-xs w-full bg-success hover:bg-success/90" disabled={busy}
                        onClick={() => respond("delay/accept", { offerVersion: openOffer.version ?? 1 }, "you agreed to wait")}>
                        Accept waiting
                      </Button>
                      <Button size="sm" variant="outline" className="h-8 text-xs w-full" disabled={busy}
                        onClick={() => respond("delay/decline", { offerVersion: openOffer.version ?? 1, reason: replyText.trim() || undefined }, "you declined waiting")}>
                        Decline waiting
                      </Button>
                    </div>
                    <Textarea rows={2} maxLength={1000} value={replyText}
                      aria-label="Reason or changes you need"
                      placeholder="Optional: why you decline, or the changes you need"
                      onChange={(e) => setReplyText(e.target.value)} />
                  </section>
                )}
                {openOffer && !offerBlocked && openOffer.kind !== "delay" && (
                  <>
                    <p className="text-muted-foreground">
                      Revised offer: {openOffer.offeredQuantity} MT
                      {openOffer.offeredQuantity < selected.quantity ? ` of ${selected.quantity} MT requested` : ""},
                      {" "}dispatch {shortDate(openOffer.offeredDispatchDate)}
                      {typeof openOffer.estimatedCost === "number" ? `, estimated ₹${Math.round(openOffer.estimatedCost).toLocaleString("en-IN")}` : ""}.
                    </p>
                    <p className="text-muted-foreground">Reason: {openOffer.reason}</p>
                    <div className="flex gap-2">
                      <Button size="sm" className="h-8 text-xs flex-1 bg-success hover:bg-success/90"
                        disabled={busy}
                        onClick={() => respond("offer/accept", { offerVersion: openOffer.version ?? 1 }, "offer accepted")}>
                        Accept
                      </Button>
                      <Button size="sm" variant="outline" className="h-8 text-xs flex-1"
                        disabled={busy}
                        onClick={() => respond("offer/decline", { offerVersion: openOffer.version ?? 1 }, "offer declined")}>
                        Decline
                      </Button>
                    </div>
                    <Textarea rows={2} maxLength={1000} value={replyText}
                      aria-label="Changes you need"
                      placeholder="Or describe the changes you need"
                      onChange={(e) => setReplyText(e.target.value)} />
                    <Button size="sm" variant="outline" className="h-8 text-xs w-full"
                      disabled={busy || replyText.trim().length < 5}
                      onClick={() => respond("offer/request-revision", { reason: replyText }, "revision requested")}>
                      Request changes
                    </Button>
                  </>
                )}
              </div>
            )}

            {selected?.rawStatus === "awaiting-resources" && selected?.waitAgreement && (
              <section className="p-3 rounded-lg bg-warning/10 border border-warning/30 text-xs space-y-1" aria-label="Waiting for wagons">
                <div className="font-semibold text-foreground">Waiting for wagons</div>
                <p className="text-muted-foreground">
                  You agreed on {shortDate(selected.waitAgreement.consentedAt)} to a dispatch {selected.waitAgreement.lowerBound ? "not before" : "around"} {shortDate(selected.waitAgreement.proposedDispatchDate)}.
                  This is not yet railway approval: the operator approves once wagons and resources are confirmed.
                </p>
                {selected.waitAgreement.staleAt && (
                  <p className="text-warning">The estimate changed: {selected.waitAgreement.staleReason} A revised proposal will follow; nothing changes without your consent.</p>
                )}
              </section>
            )}

            {selected && CANCELLABLE.includes(selected.rawStatus) && (
              cancelOpen ? (
                <div className="space-y-2 text-xs">
                  <Textarea rows={2} maxLength={1000} value={replyText}
                    aria-label="Reason for cancelling"
                    placeholder="Reason for cancelling"
                    onChange={(e) => setReplyText(e.target.value)} />
                  <div className="flex gap-2">
                    <Button size="sm" variant="destructive" className="h-8 text-xs flex-1"
                      disabled={busy || replyText.trim().length < 5}
                      onClick={() => respond("cancel", { reason: replyText }, "booking cancelled")}>
                      Confirm cancel
                    </Button>
                    <Button size="sm" variant="outline" className="h-8 text-xs flex-1"
                      disabled={busy}
                      onClick={() => { setCancelOpen(false); setReplyText(""); }}>
                      Keep booking
                    </Button>
                  </div>
                </div>
              ) : !openInfo && (
                <Button size="sm" variant="outline" className="h-8 text-xs w-full"
                  onClick={() => { setReplyText(""); setCancelOpen(true); }}>
                  Cancel booking
                </Button>
              )
            )}

            {selected?.rawStatus === "closed" && selected?.closure && (
              <div className="text-xs space-y-1">
                <h4 className="font-semibold uppercase tracking-wider text-muted-foreground">Closed</h4>
                <p className="text-muted-foreground">
                  Reconciled {shortDate(selected.closure.closedAt)}
                  {typeof selected.closure.reconciliation?.shortfallTonnes === "number" ? `, shortfall ${selected.closure.reconciliation.shortfallTonnes} t` : ""}
                  {selected.closure.note ? `. ${selected.closure.note}` : ""}
                </p>
              </div>
            )}

            {selected && (
              <BookingPaymentsPanel
                key={selected._id}
                bookingId={selected._id}
                bookingRef={selected.id}
                status={selected.rawStatus}
                hasDelivery={Boolean(selected.deliveryRecord)}
                onChanged={() => load(selected._id)}
              />
            )}

            {selected?.deliveryRecord && (
              <div className="text-xs space-y-1">
                <h4 className="font-semibold uppercase tracking-wider text-muted-foreground">Delivery record</h4>
                <p className="text-muted-foreground">
                  Delivered {shortDate(selected.deliveryRecord.deliveredAt)}
                  {selected.deliveryRecord.location ? ` at ${selected.deliveryRecord.location}` : ""}
                  {typeof selected.deliveryRecord.deliveredQuantityTonnes === "number"
                    ? `, ${selected.deliveryRecord.deliveredQuantityTonnes} t of ${selected.quantity} t` : ""}
                  {" "}(operator-entered)
                </p>
                {selected.deliveryRecord.notes && <p className="text-muted-foreground">{selected.deliveryRecord.notes}</p>}
              </div>
            )}

            {selected?.discrepancies?.length > 0 && (
              <div className="text-xs space-y-1">
                <h4 className="font-semibold uppercase tracking-wider text-muted-foreground">Discrepancies</h4>
                {selected.discrepancies.map((d: { _id: string; type: string; status: string; description: string; resolution?: string }) => (
                  <div key={d._id}>
                    <p className="text-foreground capitalize">{d.type} · {d.status}</p>
                    <p className="text-muted-foreground">{d.description}</p>
                    {d.resolution && <p className="text-muted-foreground">Operator: {d.resolution}</p>}
                  </div>
                ))}
              </div>
            )}

            {canReportDiscrepancy && (
              discOpen ? (
                <div className="space-y-2 text-xs">
                  <Select value={discType} onValueChange={setDiscType}>
                    <SelectTrigger aria-label="Discrepancy type"><SelectValue placeholder="Discrepancy type" /></SelectTrigger>
                    <SelectContent>
                      {discTypes.map(t => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  {discType === "shortage" && (
                    <Input type="number" min={0} placeholder="Short by (tonnes)" aria-label="Short by (tonnes)"
                      value={discQty} onChange={(e) => setDiscQty(e.target.value)} />
                  )}
                  <Textarea rows={2} maxLength={2000} placeholder="What happened?" aria-label="Discrepancy description"
                    value={discText} onChange={(e) => setDiscText(e.target.value)} />
                  <div className="flex gap-2">
                    <Button size="sm" className="h-8 text-xs flex-1"
                      disabled={busy || !discType || discText.trim().length < 5}
                      onClick={submitDiscrepancy}>
                      Submit report
                    </Button>
                    <Button size="sm" variant="outline" className="h-8 text-xs flex-1"
                      disabled={busy} onClick={() => setDiscOpen(false)}>
                      Close
                    </Button>
                  </div>
                </div>
              ) : (
                <Button size="sm" variant="outline" className="h-8 text-xs w-full" onClick={() => setDiscOpen(true)}>
                  Report discrepancy
                </Button>
              )
            )}

            {/* Real tracking events */}
            {selected?.trackingEvents?.length > 0 && (
              <div className="pt-3 border-t border-border/40">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">
                  Events
                </h4>
                <div className="space-y-2 max-h-32 overflow-y-auto">
                  {selected.trackingEvents.slice().reverse().map((ev: any, i: number) => (
                    <div key={i} className="flex gap-2 text-xs">
                      <span className="h-1.5 w-1.5 rounded-full bg-primary mt-1.5 shrink-0" />
                      <div>
                        <p className="text-foreground">{ev.event}</p>
                        <p className="text-muted-foreground">
                          {new Date(ev.timestamp).toLocaleString("en-IN", {
                            day: "2-digit", month: "short",
                            hour: "2-digit", minute: "2-digit",
                          })}
                          {ev.kind ? ` · ${ev.kind}` : ""}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </GlassCard>
      </div>

      <FeatureExplanation
        title="Consignment Tracking & Milestone Monitoring"
        provenance="Operator-entered"
        purpose="Enables industrial customers to track individual freight consignments across dispatch lifecycle milestones, review depot logging events, and visualize planned railway corridors on the network map."
        howItWorks={[
          "Customer consignments are fetched via GET /api/freight/my-requests?limit=20 scoped strictly to the authenticated user's organization.",
          "Selecting a consignment shows its origin, destination and planned path (GET /api/geo/path, planning network, read-only) on a geographic map, with its recorded tracking events numbered in time order at their recorded stations.",
          "Milestone progression percentage is derived deterministically from consignment status (Pending: 10%, Approved: 30%, In-Transit: 68%, Delivered: 100%).",
          "Authentic depot milestone events stored in the trackingEvents array (e.g., loading, weighbridge check, yard dispatch) are rendered chronologically with timestamps.",
          "If a shipment is marked delayed or rejected by operations, an alert banner surfaces along with operator notes."
        ]}
        practicalExample="An automobile manufacturer in Chennai checks a consignment of 40 auto-carrier wagons bound for Delhi. The portal shows the status as 'In-Transit' (68% milestone), displays a depot inspection event logged at Nagpur station at 08:30 IST, and highlights the North-South corridor on the map."
        dataSources={[
          "MongoDB freightrequests collection (stores consignment status, assigned rakes, and trackingEvents array)",
          "Express API endpoints: GET /api/freight/my-requests and POST /api/routes/calculate",
          "Topological network nodes and coordinates from hubs.json"
        ]}
        algorithmsAndTech={[
          "Discrete state-machine milestone mapping (Pending → Approved → In-Transit → Delivered)",
          "Leaflet geographic map: OpenStreetMap basemap, mapped OSM railway track and located OSM stations (no animation; no live position)",
          "Reverse-chronological event timeline rendering with en-IN locale formatting"
        ]}
        operationalBenefits={[
          "Eliminates manual consignment trace inquiries to railway divisional offices",
          "Provides an auditable timeline of depot departures, yard handoffs, and weighbridge checks",
          "Visualizes geographic route corridors to anticipate regional bottleneck risks"
        ]}
        implementationStatus="Operator-entered & Derived: Milestone events and shipment statuses reflect verified database records updated by railway operators or depot controllers. Live GPS train movement is not present; transit progress is derived from checkpoint logging events."
      />
    </div>
  );
}