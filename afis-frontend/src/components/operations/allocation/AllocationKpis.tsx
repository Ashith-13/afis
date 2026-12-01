import { Boxes, CheckCircle2, Wrench, Ban, FileStack, Weight } from "lucide-react";
import type { Overview } from "./types";
import { TONE_TEXT, kpiTiles } from "./derive";

const ICON = { empty: Boxes, eligible: CheckCircle2, inspection: Wrench, committed: Ban, demands: FileStack, tonnes: Weight } as const;

/** Six compact counts from persisted records; each carries its definition as a tooltip and for screen readers. */
export function AllocationKpis({ overview }: { overview: Overview }) {
  return (
    <section aria-label="Allocation summary" className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
      {kpiTiles(overview).map((t) => {
        const Icon = ICON[t.key as keyof typeof ICON];
        return (
          <div key={t.key} className="glass-card p-4" title={t.definition}>
            <div className="flex items-center justify-between gap-2">
              <span className="kpi-label break-words">{t.label}</span>
              <Icon className={`h-4 w-4 shrink-0 ${TONE_TEXT[t.tone]}`} aria-hidden="true" />
            </div>
            <div className={`font-mono text-xl md:text-2xl mt-1 break-all ${TONE_TEXT[t.tone]}`}>{t.value.toLocaleString("en-IN")}</div>
            <p className="sr-only">{t.definition}</p>
          </div>
        );
      })}
    </section>
  );
}
