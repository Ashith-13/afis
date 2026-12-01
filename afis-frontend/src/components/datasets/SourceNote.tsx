import type { DatasetProvenance } from "./api";
import { formatDate } from "./api";

/**
 * Where a historical figure comes from: dataset title, Rajya Sabha question, publication and
 * import dates, licence, with its caveats and cross-dataset checks one click away.
 */
export function SourceNote({ datasets, extra }: { datasets: (DatasetProvenance | undefined)[]; extra?: string }) {
  const list = datasets.filter(Boolean) as DatasetProvenance[];
  if (!list.length) return null;
  return (
    <div className="mt-3 space-y-1 text-[11px] leading-snug text-muted-foreground" data-testid="dataset-source">
      {list.map((d) => (
        <div key={d.id}>
          <p>
            Source:{" "}
            {d.sourceUrl ? (
              <a href={d.sourceUrl} target="_blank" rel="noreferrer noopener" className="underline underline-offset-2 hover:text-foreground">{d.title}</a>
            ) : d.title}
            {d.reference && <> — {d.reference}{d.answeredOn && `, answered ${formatDate(d.answeredOn)}`}</>}
            {d.publishedOn && <>; data.gov.in, published {formatDate(d.publishedOn)}</>}
            . Licence:{" "}
            {d.licenceUrl ? <a href={d.licenceUrl} target="_blank" rel="noreferrer noopener" className="underline underline-offset-2 hover:text-foreground">{d.licence}</a> : d.licence}
            . Imported {formatDate(d.importedAt)}.
          </p>
          {(d.caveats.length > 0 || d.crossChecks.length > 0) && (
            <details className="mt-0.5">
              <summary className="cursor-pointer select-none hover:text-foreground">Caveats and checks</summary>
              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                {d.caveats.map((c) => <li key={c}>{c}</li>)}
                {d.crossChecks.map((c) => (
                  <li key={`${c.with}-${c.check}`}>
                    {c.check}: {c.result === "pass" ? "agrees" : c.result === "differs" ? "differs" : "not compared"} — {c.detail}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      ))}
      {extra && <p>{extra}</p>}
    </div>
  );
}
