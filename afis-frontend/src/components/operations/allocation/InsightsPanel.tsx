import { AlertTriangle, Info, OctagonAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Insight, InsightTask, WagonFilters } from "./types";

const SEVERITY = {
  info: { icon: Info, ring: "border-primary/30 bg-primary/5", text: "text-primary" },
  warning: { icon: AlertTriangle, ring: "border-warning/30 bg-warning/5", text: "text-warning" },
  critical: { icon: OctagonAlert, ring: "border-red-400/30 bg-destructive/10", text: "text-red-300" },
} as const;

/** Insights computed from records; each links to its records and can create a follow-up task. */
export function InsightsPanel({
  insights, loading, error, onFilter, onDemand, onCreateTask, busyTask,
}: {
  insights: Insight[] | null;
  loading: boolean;
  error: string | null;
  onFilter: (f: WagonFilters) => void;
  onDemand: (bookingId: string) => void;
  onCreateTask: (task: InsightTask) => void;
  busyTask: string | null;
}) {
  if (error) return <p role="alert" className="text-xs text-red-300">Could not load insights: {error}</p>;
  if (loading && !insights) return <div className="space-y-2">{[1, 2, 3].map((i) => <div key={i} className="h-16 rounded-lg bg-muted/40 animate-pulse" />)}</div>;
  if (!insights?.length) return <p className="text-xs">No insight from the current records.</p>;
  return (
    <ul className="space-y-2 max-h-[30rem] overflow-y-auto pr-1" aria-label="AI insights and alerts">
      {insights.map((i) => {
        const s = SEVERITY[i.severity];
        return (
          <li key={i.id} className={`rounded-lg border p-3 ${s.ring}`}>
            <div className="flex items-start gap-2">
              <s.icon className={`h-4 w-4 mt-0.5 shrink-0 ${s.text}`} aria-hidden="true" />
              <div className="min-w-0 break-words [overflow-wrap:anywhere]">
                <p className="text-sm text-foreground">{i.title}</p>
                <p className="text-xs mt-0.5">{i.detail}</p>
                <p className="text-[11px] mt-0.5 text-muted-foreground">Basis: {i.basis}</p>
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {i.links.map((l) => (
                    <Button key={l.label} type="button" size="sm" variant="outline" className="h-7 text-xs text-foreground"
                      onClick={() => (l.type === "wagons" ? onFilter(l.filter) : onDemand(l.bookingId))}>
                      {l.label}
                    </Button>
                  ))}
                  {i.task && (
                    <Button type="button" size="sm" variant="outline" className="h-7 text-xs text-foreground" disabled={busyTask === i.task.dedupeKey}
                      onClick={() => onCreateTask(i.task!)}>
                      Create task
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
