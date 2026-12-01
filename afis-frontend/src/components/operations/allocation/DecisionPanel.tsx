import { useState } from "react";
import { Check, CircleDot, Circle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { fmtWhen } from "@/components/operations/analysis/derive";
import API from "@/api/axiosConfig";
import type { Alternative, DemandAllocation, WagonRow } from "./types";
import { proposalCoverage } from "./derive";

type Kind = "approve" | "reject" | "modify" | "draft";

const STEP_ICON = { completed: Check, "in-progress": CircleDot, pending: Circle } as const;
const STEP_STYLE = { completed: "bg-success text-white", "in-progress": "bg-primary text-primary-foreground", pending: "bg-muted text-muted-foreground" } as const;

/**
 * Allocation decision and workflow. The operator acts on the open proposal (or, if none, on the
 * selected alternative, which is saved as the proposal first). Every action is recorded on the
 * server with the operator, time, reason and revision.
 */
export function DecisionPanel({
  data, alternative, busy, onSaveDraft, onApprove, onReject, onModify,
}: {
  data: DemandAllocation;
  alternative: Alternative | null;
  busy: boolean;
  onSaveDraft: (note: string) => Promise<void>;
  onApprove: (note: string) => Promise<void>;
  onReject: (reason: string) => Promise<void>;
  onModify: (wagonIds: string[], reason: string) => Promise<void>;
}) {
  const [remarks, setRemarks] = useState("");
  const [dialog, setDialog] = useState<Kind | null>(null);
  const [reason, setReason] = useState("");
  const [candidates, setCandidates] = useState<WagonRow[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [loadError, setLoadError] = useState<string | null>(null);

  const p = data.openProposal;
  const applied = data.proposals.find((x) => x.status === "applied") || null;
  const moves = p ? p.moves : alternative?.wagons || [];
  const required = alternative?.wagonsRequired ?? data.alternatives.find((a) => a.wagonType === p?.wagonType)?.wagonsRequired;
  const coverage = proposalCoverage(moves, required);
  const allocatable = data.booking.allocatable;
  const wagonType = p?.wagonType || alternative?.wagonType || null;

  const openModify = async () => {
    setDialog("modify");
    setReason("");
    setLoadError(null);
    setPicked(new Set(moves.map((m) => String(m.wagonId)).filter(Boolean)));
    try {
      const params = new URLSearchParams({ commodity: data.booking.commodityType });
      if (wagonType) params.set("type", wagonType);
      const { data: res } = await API.get(`/operations/allocation/wagons?${params}`);
      setCandidates((res.data.wagons as WagonRow[]).filter((w) => w.status !== "maintenance"));
    } catch (e) {
      setLoadError((e as { response?: { data?: { message?: string } } })?.response?.data?.message || "Could not load wagons");
    }
  };

  const submit = async () => {
    if (dialog === "approve") await onApprove(remarks.trim());
    else if (dialog === "reject") await onReject(reason.trim());
    else if (dialog === "modify") await onModify([...picked], reason.trim());
    setDialog(null);
  };

  return (
    <div className="space-y-4">
      <ol className="flex flex-wrap items-center gap-x-2 gap-y-3" aria-label="Allocation workflow">
        {data.workflow.map((s, i) => {
          const Icon = STEP_ICON[s.state];
          return (
            <li key={s.step} className="flex items-center gap-2" aria-current={s.state === "in-progress" ? "step" : undefined}>
              <span className={`h-6 w-6 rounded-full flex items-center justify-center ${STEP_STYLE[s.state]}`}><Icon className="h-3.5 w-3.5" aria-hidden="true" /></span>
              <span className="text-xs">
                <span className="text-foreground">{s.step}</span>
                <span className="block text-[11px]">{s.state === "completed" ? "Completed" : s.state === "in-progress" ? "In progress" : "Pending"}{s.note ? ` · ${s.note}` : ""}</span>
              </span>
              {i < data.workflow.length - 1 && <span className="hidden sm:block h-px w-6 bg-border" aria-hidden="true" />}
            </li>
          );
        })}
      </ol>

      <div className="rounded-lg bg-muted/30 p-3 text-xs space-y-1" aria-label="Proposal under review">
        {!p && applied && !allocatable ? (
          <p className="text-foreground">Approved allocation: {applied.moves.length} × {applied.wagonType} ({applied.moves.map((m) => m.wagonNumber).join(", ")}) · approved {fmtWhen(applied.history?.find((h) => h.action === "approve")?.at || applied.updatedAt)}. Wagons are reserved in AFIS records; positioning, formation, loading and dispatch are tracked by the tasks.</p>
        ) : p ? (
          <p className="text-foreground">Proposal {p.status} · revision {p.revision} · {p.moves.length} × {p.wagonType} · {p.source === "or-tools" ? `from OR-Tools (${p.solverStatus})` : "from the planning assessment"} · saved {fmtWhen(p.updatedAt)}</p>
        ) : (
          <p className="text-foreground">No saved proposal yet. Actions apply to the selected option{alternative ? ` (${alternative.label})` : ""}.</p>
        )}
        {allocatable && (
          <p>
            Covers the demand: {coverage.covers === null ? "cannot be verified" : coverage.covers ? <span className="text-success">yes ({coverage.count} of {coverage.wagonsRequired})</span> : <span className="text-warning">no ({coverage.count} of {coverage.wagonsRequired})</span>}
            {coverage.notAvailable ? <span className="text-warning"> · {coverage.notAvailable} wagon(s) not available to reserve now</span> : null}
          </p>
        )}
        {p?.note && <p>Note: {p.note}</p>}
      </div>

      {!allocatable ? (
        <p className="text-xs">No allocation decision is available in status “{data.booking.status}”.</p>
      ) : (
        <>
          <div className="space-y-1">
            <label className="kpi-label" htmlFor="alloc-remarks">Remarks (optional)</label>
            <Textarea id="alloc-remarks" rows={2} maxLength={1000} placeholder="Add comments for the audit history" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
            <Button type="button" className="bg-success hover:bg-success/90" disabled={busy || moves.length === 0} onClick={() => setDialog("approve")}>Approve Allocation</Button>
            <Button type="button" disabled={busy || (!p && !alternative)} onClick={openModify}>Modify Allocation</Button>
            <Button type="button" variant="destructive" disabled={busy || !p} title={p ? undefined : "Save a proposal first; rejecting applies to a saved proposal"} onClick={() => { setReason(""); setDialog("reject"); }}>Reject</Button>
            <Button type="button" variant="outline" className="text-foreground" disabled={busy || moves.length === 0} onClick={() => onSaveDraft(remarks.trim())}>Save as Draft</Button>
          </div>
          <p className="text-[11px]">Approving approves the request and reserves the wagons in AFIS records. It does not record positioning, rake formation, loading or dispatch; follow-up tasks are created for those.</p>
        </>
      )}

      {data.proposals.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer text-primary">Decision history ({data.proposals.length} proposal(s))</summary>
          <ul className="mt-2 space-y-2">
            {data.proposals.map((pr) => (
              <li key={pr._id}>
                <span className="text-foreground">{pr.moves.length} × {pr.wagonType} · {pr.status}</span>{pr.rejectionReason ? ` · reason: ${pr.rejectionReason}` : ""}
                <ul className="pl-3 mt-0.5 space-y-0.5 text-[11px]">
                  {(pr.history || []).map((h, i) => <li key={i}>{fmtWhen(h.at)} · {h.byName || "operator"} · {h.action}{h.reason ? ` · ${h.reason}` : ""}</li>)}
                </ul>
              </li>
            ))}
          </ul>
        </details>
      )}

      <Dialog open={dialog !== null && dialog !== "draft"} onOpenChange={(o) => { if (!o) setDialog(null); }}>
        <DialogContent className="max-w-2xl">
          {dialog === "approve" && (
            <>
              <DialogHeader>
                <DialogTitle>Approve allocation · {data.booking.bookingRef}</DialogTitle>
                <DialogDescription>
                  {p ? `Approves proposal revision ${p.revision}` : "Saves the selected option as the proposal and approves it"}: {moves.length} × {wagonType}.
                  The request is approved and the wagons are reserved in AFIS records. Positioning, rake formation, loading and dispatch are not confirmed by this step.
                </DialogDescription>
              </DialogHeader>
              {coverage.covers === false && <p className="text-xs text-warning">This selection does not cover the demand ({coverage.count} of {coverage.wagonsRequired}); the server will refuse it.</p>}
              {coverage.notAvailable > 0 && <p className="text-xs text-warning">{coverage.notAvailable} wagon(s) are not recorded as available; the server will refuse to reserve them.</p>}
            </>
          )}
          {dialog === "reject" && (
            <>
              <DialogHeader>
                <DialogTitle>Reject allocation · {data.booking.bookingRef}</DialogTitle>
                <DialogDescription>Rejects this allocation proposal. The freight request stays open for another allocation.</DialogDescription>
              </DialogHeader>
              <div className="space-y-1">
                <label className="kpi-label" htmlFor="alloc-reject-reason">Reason</label>
                <Textarea id="alloc-reject-reason" rows={3} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
                <p className="text-xs text-muted-foreground">At least 5 characters. Recorded in the audit history.</p>
              </div>
            </>
          )}
          {dialog === "modify" && (
            <>
              <DialogHeader>
                <DialogTitle>Modify allocation · {data.booking.bookingRef}</DialogTitle>
                <DialogDescription>Choose the {wagonType || "compatible"} wagons for this demand. One wagon type per rake; wagons in maintenance are not offered.</DialogDescription>
              </DialogHeader>
              {loadError ? <p role="alert" className="text-xs text-red-300">{loadError}</p> : !candidates ? <div className="h-24 rounded bg-muted/40 animate-pulse" /> : (
                <fieldset className="max-h-72 overflow-y-auto border border-border/50 rounded-md">
                  <legend className="sr-only">Wagons</legend>
                  {candidates.map((w) => (
                    <label key={w.id} className="flex items-center gap-2 px-2 py-1 text-xs border-b border-border/30 last:border-0">
                      <input type="checkbox" checked={picked.has(w.id)} onChange={(e) => {
                        const next = new Set(picked);
                        if (e.target.checked) next.add(w.id); else next.delete(w.id);
                        setPicked(next);
                      }} />
                      <span className="font-mono text-foreground w-24">{w.wagonNumber}</span>
                      <span className="w-24">{w.station || w.recordedLocation}</span>
                      <span className={w.eligible ? "text-success" : "text-warning"}>{w.eligible ? "eligible" : w.ineligibleReasons.join("; ")}</span>
                    </label>
                  ))}
                </fieldset>
              )}
              <p className="text-xs">{picked.size} selected{required ? ` · ${required} needed` : ""}</p>
              <div className="space-y-1">
                <label className="kpi-label" htmlFor="alloc-modify-reason">Reason for the change (optional)</label>
                <Textarea id="alloc-modify-reason" rows={2} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
              </div>
            </>
          )}
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setDialog(null)}>Cancel</Button>
            <Button size="sm" variant={dialog === "reject" ? "destructive" : "default"}
              disabled={busy || (dialog === "reject" && reason.trim().length < 5) || (dialog === "modify" && picked.size === 0)}
              onClick={submit}>
              {dialog === "approve" ? "Approve allocation" : dialog === "reject" ? "Reject allocation" : "Save changes"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
