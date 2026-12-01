import type { DecisionCheck } from "./types";
import { BASIS_LABEL, CHECK_GROUPS, OUTCOME, OUTCOME_ORDER, fmtWhen, tally } from "./derive";

/** Every decision check as a compact status card; evidence, source and time are one click away. */
export function OperationalChecks({ checks }: { checks: DecisionCheck[] }) {
  const counts = tally(checks);
  const byId = new Map(checks.map((c) => [c.id, c]));
  const grouped = new Set(CHECK_GROUPS.flatMap((g) => g.ids));
  const ungrouped = checks.filter((c) => !grouped.has(c.id));
  const groups = [...CHECK_GROUPS, ...(ungrouped.length ? [{ title: "Other checks", ids: ungrouped.map((c) => c.id) }] : [])];

  return (
    <div className="space-y-4">
      <ul className="grid grid-cols-2 sm:grid-cols-4 gap-2" aria-label="Check summary">
        {OUTCOME_ORDER.map((o) => (
          <li key={o} className="rounded-lg border border-border/50 p-2.5">
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span className={`h-2 w-2 rounded-full ${OUTCOME[o].dot}`} aria-hidden="true" />{OUTCOME[o].label}
            </div>
            <div className="font-mono text-xl text-foreground">{counts[o]}</div>
          </li>
        ))}
      </ul>
      {groups.map((g) => {
        const list = g.ids.map((id) => byId.get(id)).filter((c): c is DecisionCheck => Boolean(c));
        if (!list.length) return null;
        return (
          <div key={g.title}>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">{g.title}</h3>
            <ul className="grid grid-cols-1 lg:grid-cols-2 gap-2">
              {list.map((c) => <CheckCard key={c.id} c={c} />)}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

function CheckCard({ c }: { c: DecisionCheck }) {
  const o = OUTCOME[c.outcome];
  return (
    <li className="rounded-lg bg-muted/30 p-3" aria-label={`${c.label}: ${o.label}`}>
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm text-foreground">{c.label}</p>
        <span className={`status-badge shrink-0 ${o.chip}`}>{o.label}</span>
      </div>
      <p className="text-xs text-muted-foreground mt-1 line-clamp-2">{c.detail}</p>
      <details className="mt-1 text-xs">
        <summary className="cursor-pointer text-primary">Evidence</summary>
        <p className="mt-1 text-muted-foreground">{c.detail}</p>
        <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-2 text-muted-foreground">
          <dt>Source</dt><dd className="text-foreground">{c.source}</dd>
          <dt>Basis</dt><dd className="text-foreground">{BASIS_LABEL[c.basis] || c.basis}</dd>
          <dt>As of</dt><dd className="text-foreground">{c.asOf ? fmtWhen(c.asOf) : "not recorded"}</dd>
        </dl>
      </details>
    </li>
  );
}
