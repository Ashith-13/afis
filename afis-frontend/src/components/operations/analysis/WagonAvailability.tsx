import type { Coverage } from "./types";
import { wagonSegments } from "./derive";

const SEGMENT_STYLE = {
  confirmed: "bg-success",
  predicted: "bg-warning",
  late: "bg-primary/50",
  missing: "border border-dashed border-red-400/70 bg-transparent",
} as const;

const COVERAGE_TEXT: Record<Coverage["status"], { text: string; chip: string }> = {
  "covered-confirmed": { text: "Covered by confirmed records", chip: "bg-success/20 text-success" },
  "covered-with-predictions": { text: "Covered only if predictions hold", chip: "bg-warning/20 text-warning" },
  "short-on-date": { text: "Short on the requested date", chip: "bg-warning/20 text-warning" },
  "cannot-cover": { text: "Recorded fleet cannot cover", chip: "bg-destructive/30 text-red-300" },
};

/** Up to this many wagons are drawn one segment each; larger rakes use a proportional bar. */
const MAX_SEGMENTS = 60;

/** Wagons needed vs. ready by the requested dispatch, from the planning assessment. */
export function WagonAvailability({ coverage, others = [] }: { coverage: Coverage; others?: Coverage[] }) {
  const s = wagonSegments(coverage);
  const ready = s.confirmed + s.predicted;
  const parts = (["confirmed", "predicted", "late", "missing"] as const).filter((k) => s[k] > 0);
  const summary = `${s.total} ${coverage.wagonType} wagons needed: ${s.confirmed} confirmed ready by the requested dispatch, ${s.predicted} ready only through predicted releases, ${s.late} arrive after the dispatch date, ${s.missing} not found in the recorded fleet.`;
  const status = COVERAGE_TEXT[coverage.status];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="text-sm text-foreground">
          Required wagons · <span className="font-mono">{coverage.wagonType}</span>
          <span className="text-xs text-muted-foreground"> · {coverage.payloadTonnes} t each ({coverage.payloadSource === "fleet-records" ? "median recorded capacity" : "reference payload table"})</span>
        </div>
        <div className="flex items-center gap-2">
          <span className={`status-badge ${status.chip}`}>{status.text}</span>
          <span className="font-mono text-lg text-foreground" aria-hidden="true">{ready}/{s.total}</span>
        </div>
      </div>

      <div role="img" aria-label={summary} className="flex gap-1 h-6">
        {s.total <= MAX_SEGMENTS
          ? parts.flatMap((k) => Array.from({ length: s[k] }, (_, i) => (
              <div key={`${k}${i}`} className={`flex-1 rounded-sm ${SEGMENT_STYLE[k]}`} />
            )))
          : parts.map((k) => (
              <div key={k} className={`rounded-sm ${SEGMENT_STYLE[k]}`} style={{ width: `${(s[k] / s.total) * 100}%` }} />
            ))}
      </div>

      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs" aria-label="Wagon availability legend">
        <Legend style={SEGMENT_STYLE.confirmed} label={`${s.confirmed} confirmed ready`} />
        {s.predicted > 0 && <Legend style={SEGMENT_STYLE.predicted} label={`${s.predicted} predicted release`} />}
        {s.late > 0 && <Legend style={SEGMENT_STYLE.late} label={`${s.late} arrive after dispatch`} />}
        {s.missing > 0 && <Legend style={SEGMENT_STYLE.missing} label={`${s.missing} not in recorded fleet`} />}
        {coverage.shortageAtDispatch > 0 && <li className="text-warning">{coverage.shortageAtDispatch} short on the requested date</li>}
      </ul>

      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <Fact label="At origin now" value={coverage.confirmedAtOrigin} />
        <Fact label="Held for earlier bookings" value={coverage.heldForEarlierBookings} />
        <Fact label="To position" value={`${coverage.positioningMoves} · ${coverage.positioningKm} km`} />
        <Fact label="Not usable" value={coverage.excluded.reduce((n, e) => n + e.count, 0)} />
      </dl>
      {others.length > 0 && (
        <p className="text-xs text-muted-foreground">
          Other compatible types: {others.map((o) => `${o.wagonType} ${o.wagonsRequired - o.fleetShortfall}/${o.wagonsRequired} found`).join(" · ")}
        </p>
      )}
      <p className="text-xs text-muted-foreground">Source: AFIS wagon records (operator-entered or imported; not FOIS-verified).</p>
    </div>
  );
}

function Legend({ style, label }: { style: string; label: string }) {
  return (
    <li className="flex items-center gap-1.5 text-muted-foreground">
      <span className={`inline-block h-2.5 w-2.5 rounded-sm ${style}`} aria-hidden="true" />
      {label}
    </li>
  );
}

function Fact({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-foreground font-mono">{value}</dd>
    </div>
  );
}
