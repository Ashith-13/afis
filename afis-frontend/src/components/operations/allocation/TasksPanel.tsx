import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { fmtWhen } from "@/components/operations/analysis/derive";
import type { OperationalTask } from "./types";
import { TASK_LABEL } from "./derive";

const STATUS_CHIP: Record<OperationalTask["status"], string> = {
  open: "bg-warning/20 text-warning", "in-progress": "bg-primary/20 text-primary", done: "bg-success/20 text-success", cancelled: "bg-muted text-muted-foreground",
};

/** Follow-up tasks; each change is recorded with the operator and time on the server. */
export function TasksPanel({
  tasks, loading, error, scope, onScope, onStatus, busyId,
}: {
  tasks: OperationalTask[];
  loading: boolean;
  error: string | null;
  scope: "demand" | "all";
  onScope: (s: "demand" | "all") => void;
  onStatus: (task: OperationalTask, status: OperationalTask["status"], note?: string) => void;
  busyId: string | null;
}) {
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [note, setNote] = useState("");
  return (
    <div className="space-y-3">
      <div className="flex gap-1" role="group" aria-label="Task scope">
        {(["demand", "all"] as const).map((s) => (
          <Button key={s} type="button" size="sm" variant={scope === s ? "default" : "outline"} className={`h-7 text-xs ${scope === s ? "" : "text-foreground"}`} aria-pressed={scope === s} onClick={() => onScope(s)}>
            {s === "demand" ? "Selected demand" : "All open tasks"}
          </Button>
        ))}
      </div>
      {error ? <p role="alert" className="text-xs text-red-300">Could not load tasks: {error}</p>
        : loading && !tasks.length ? <div className="h-16 rounded-lg bg-muted/40 animate-pulse" />
        : tasks.length === 0 ? <p className="text-xs">No task {scope === "demand" ? "for this demand" : "is open"}.</p> : (
        <ul className="space-y-2" aria-label="Tasks and follow-ups">
          {tasks.map((t) => (
            <li key={t._id} className="rounded-lg bg-muted/30 p-3 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm text-foreground">{t.title}</p>
                  <p className="text-[11px]">{TASK_LABEL[t.type]}{t.bookingRef ? ` · ${t.bookingRef}` : ""}{t.dueAt ? ` · due ${fmtWhen(t.dueAt)}` : ""}</p>
                  {t.detail && <p className="mt-0.5">{t.detail}</p>}
                  {t.wagonNumbers.length > 0 && <p className="mt-0.5 font-mono text-[11px] break-words">{t.wagonNumbers.slice(0, 12).join(", ")}{t.wagonNumbers.length > 12 ? ` +${t.wagonNumbers.length - 12}` : ""}</p>}
                </div>
                <div className="flex flex-col items-end gap-1 shrink-0">
                  <span className={`status-badge ${STATUS_CHIP[t.status]}`}>{t.status}</span>
                  {t.overdue && <span className="status-badge bg-destructive/30 text-red-300">Overdue</span>}
                </div>
              </div>
              {(t.status === "open" || t.status === "in-progress") && (
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {t.status === "open" && <Button type="button" size="sm" variant="outline" className="h-7 text-xs text-foreground" disabled={busyId === t._id} onClick={() => onStatus(t, "in-progress")}>Start</Button>}
                  <Button type="button" size="sm" variant="outline" className="h-7 text-xs text-foreground" disabled={busyId === t._id} onClick={() => onStatus(t, "done")}>Mark done</Button>
                  <Button type="button" size="sm" variant="outline" className="h-7 text-xs text-foreground" disabled={busyId === t._id} onClick={() => { setCancelling(t._id); setNote(""); }}>Cancel task</Button>
                </div>
              )}
              {cancelling === t._id && (
                <div className="mt-2 space-y-1">
                  <label className="kpi-label" htmlFor={`cancel-${t._id}`}>Reason for cancelling</label>
                  <Textarea id={`cancel-${t._id}`} rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
                  <div className="flex gap-1.5">
                    <Button type="button" size="sm" variant="destructive" className="h-7 text-xs" disabled={note.trim().length < 5 || busyId === t._id}
                      onClick={() => { onStatus(t, "cancelled", note.trim()); setCancelling(null); }}>Confirm cancel</Button>
                    <Button type="button" size="sm" variant="outline" className="h-7 text-xs text-foreground" onClick={() => setCancelling(null)}>Keep task</Button>
                  </div>
                </div>
              )}
              {t.history.length > 0 && (
                <details className="mt-1">
                  <summary className="cursor-pointer text-[11px] text-primary">History ({t.history.length})</summary>
                  <ul className="mt-1 space-y-0.5 text-[11px]">
                    {t.history.map((h, i) => <li key={i}>{fmtWhen(h.at)} · {h.byName || "operator"} · {h.action}{h.toStatus ? ` → ${h.toStatus}` : ""}{h.note ? ` · ${h.note}` : ""}</li>)}
                  </ul>
                </details>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
