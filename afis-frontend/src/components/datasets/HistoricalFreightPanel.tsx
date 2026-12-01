import { useMemo, useState } from "react";
import { BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from "recharts";
import { GlassCard } from "@/components/shared/GlassCard";
import { useFreightHistory } from "./hooks";
import { SourceNote } from "./SourceNote";
import { formatValue, shortReference, statusNote, toChartRows, UNIT_LABEL, type FreightHistory, type HistorySeries, type TooltipItem } from "./api";

const SELECT = "h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground";
const COLOURS = ["hsl(var(--primary))", "hsl(var(--accent))", "hsl(var(--success))", "hsl(var(--warning))"];
const AXIS = { tick: { fontSize: 10 }, stroke: "hsl(var(--muted-foreground))" };
const TOOLTIP_STYLE = { background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", fontSize: 11 };

/** Tooltip value: the published figure with its unit and status (provisional, part of year). */
const tooltipFormatter = (series: HistorySeries[], labelOf: (s: HistorySeries) => string) =>
  (value: unknown, name: unknown, item: TooltipItem) => {
    const s = series.find((x) => labelOf(x) === name);
    const note = statusNote(item?.payload?.[`${String(item?.dataKey)}__status`]);
    const num = typeof value === "number" ? value : null;
    const shown = s ? formatValue(num, s.unit) : String(value);
    return [`${shown}${note ? ` (${note})` : ""}`, String(name)];
  };

function NotPublished({ items }: { items: FreightHistory["notPublished"] }) {
  if (!items.length) return null;
  return (
    <div className="text-[11px] text-muted-foreground" data-testid="datasets-not-published">
      <p className="font-medium text-foreground/80 mb-1">Registered but not shown</p>
      <ul className="list-disc pl-4 space-y-0.5">
        {items.map((n) => <li key={n.id}><span className="text-foreground/80">{n.title}</span>: {n.reason}</li>)}
      </ul>
    </div>
  );
}

function NationalCard({ title, subtitle, series, history, kind, seriesLabel }: {
  title: string; subtitle: string; series: HistorySeries[]; history: FreightHistory; kind: "line" | "bar";
  /** Default: the source answer (one series per dataset). */
  seriesLabel?: (s: HistorySeries) => string;
}) {
  const labelOf = seriesLabel || ((s: HistorySeries) => shortReference(history.datasets[s.datasetId]));
  const rows = toChartRows(series, labelOf);
  const longest = [...series].sort((a, b) => b.points.length - a.points.length)[0];
  const pts = longest?.points.filter((p) => p.value !== null) || [];
  const last = pts[pts.length - 1];
  const prev = pts[pts.length - 2];
  const change = last && prev && prev.value ? ((last.value! - prev.value) / prev.value) * 100 : null;
  const Chart = kind === "line" ? LineChart : BarChart;
  return (
    <GlassCard hover={false}>
      <h3 className="text-sm font-semibold">{title}</h3>
      <p className="text-[11px] text-muted-foreground mb-3">{subtitle}</p>
      {last && (
        <p className="text-xs mb-2" data-testid="latest-figure">
          Latest in {labelOf(longest)}: <span className="font-semibold text-foreground">{formatValue(last.value, longest.unit)}</span> in {last.periodLabel}
          {change !== null && <> ({change >= 0 ? "+" : ""}{change.toFixed(1)}% on {prev!.periodLabel})</>}
        </p>
      )}
      <div className="h-[240px]" role="img" aria-label={`${title}: ${series.map(labelOf).join(", ")}`}>
        <ResponsiveContainer width="100%" height="100%">
          <Chart data={rows}>
            <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
            <XAxis dataKey="label" {...AXIS} />
            <YAxis {...AXIS} width={64} tickFormatter={(v: number) => v.toLocaleString("en-IN")} />
            <Tooltip contentStyle={TOOLTIP_STYLE} formatter={tooltipFormatter(series, labelOf)} />
            <Legend wrapperStyle={{ fontSize: 11 }} />
            {series.map((s, i) => kind === "line"
              ? <Line key={`${s.datasetId}-${s.key}`} type="monotone" dataKey={labelOf(s)} stroke={COLOURS[i % COLOURS.length]} strokeWidth={2} dot={{ r: 3 }} connectNulls={false} isAnimationActive={false} />
              : <Bar key={`${s.datasetId}-${s.key}`} dataKey={labelOf(s)} fill={COLOURS[i % COLOURS.length]} radius={[3, 3, 0, 0]} isAnimationActive={false} />)}
          </Chart>
        </ResponsiveContainer>
      </div>
      <SourceNote datasets={[...new Set(series.map((s) => s.datasetId))].map((id) => history.datasets[id])} />
    </GlassCard>
  );
}

function ZoneMonthlyCard({ series, history }: { series: HistorySeries[]; history: FreightHistory }) {
  const zones = series.filter((s) => s.scope === "zone");
  const total = series.find((s) => s.isPublishedTotal);
  const ranked = [...zones].sort((a, b) => b.points.reduce((t, p) => t + (p.value || 0), 0) - a.points.reduce((t, p) => t + (p.value || 0), 0));
  const [zone, setZone] = useState(ranked[0]?.key || "");
  const selected = zones.find((z) => z.key === zone) || ranked[0];
  const shown = [selected, total].filter(Boolean) as HistorySeries[];
  const labelOf = (s: HistorySeries) => s.label;
  const rows = toChartRows(shown, labelOf);
  const unit = UNIT_LABEL[series[0].unit];
  return (
    <GlassCard hover={false}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">Monthly {series[0].metric === "freight_revenue" ? "freight revenue" : "freight loading"} by zone</h3>
          <p className="text-[11px] text-muted-foreground">{unit} · March 2020 to January 2021 (Covid-19 period, not a normal year)</p>
        </div>
        <select aria-label="Zone" className={SELECT} value={selected?.key} onChange={(e) => setZone(e.target.value)}>
          {ranked.map((z) => <option key={z.key} value={z.key}>{z.label}</option>)}
        </select>
      </div>
      <div className="h-[240px] mt-3" role="img" aria-label={`Monthly values for ${selected?.label} and the all-India total`}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={rows}>
            <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
            <XAxis dataKey="label" {...AXIS} />
            <YAxis yAxisId="zone" {...AXIS} width={48} />
            {total && <YAxis yAxisId="total" orientation="right" {...AXIS} width={48} />}
            <Tooltip contentStyle={TOOLTIP_STYLE} formatter={tooltipFormatter(shown, labelOf)} />
            <Legend wrapperStyle={{ fontSize: 11 }} />
            {selected && <Line yAxisId="zone" type="monotone" dataKey={selected.label} stroke={COLOURS[0]} strokeWidth={2} dot={{ r: 2 }} isAnimationActive={false} />}
            {total && <Line yAxisId="total" type="monotone" dataKey={total.label} stroke={COLOURS[1]} strokeDasharray="4 3" strokeWidth={2} dot={false} isAnimationActive={false} />}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <p className="text-[11px] text-muted-foreground mt-1">Zone on the left axis, published all-India total on the right axis.</p>
      <SourceNote datasets={[history.datasets[series[0].datasetId]]} />
    </GlassCard>
  );
}

function ZoneAnnualCard({ series, history }: { series: HistorySeries[]; history: FreightHistory }) {
  const zones = series.filter((s) => s.scope === "zone");
  const years = zones[0]?.points.map((p) => ({ key: p.periodKey, label: `${p.periodKey.replace(/^FY/, "")}${p.valueStatus === "provisional" ? " (provisional)" : ""}` })) || [];
  const [year, setYear] = useState(years[years.length - 1]?.key || "");
  const rows = zones
    .map((z) => {
      const p = z.points.find((x) => x.periodKey === year);
      return { zone: z.key, name: z.label, value: p?.value ?? null, status: p?.valueStatus };
    })
    .filter((r) => r.value !== null)
    .sort((a, b) => (b.value as number) - (a.value as number));
  const total = series.find((s) => s.isPublishedTotal)?.points.find((p) => p.periodKey === year);
  const unit = series[0].unit;
  const label = years.find((y) => y.key === year)?.label || "";
  return (
    <GlassCard hover={false}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">Freight revenue by zone</h3>
          <p className="text-[11px] text-muted-foreground">
            {UNIT_LABEL[unit]} · {label}{total?.value != null && <> · all-India total {formatValue(total.value, unit)}</>}
          </p>
        </div>
        <select aria-label="Financial year" className={SELECT} value={year} onChange={(e) => setYear(e.target.value)}>
          {years.map((y) => <option key={y.key} value={y.key}>{y.label}</option>)}
        </select>
      </div>
      <div className="h-[300px] mt-3" role="img" aria-label={`Freight revenue by zone, ${label}`}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} layout="vertical" margin={{ left: 8 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
            <XAxis type="number" {...AXIS} tickFormatter={(v: number) => v.toLocaleString("en-IN")} />
            <YAxis type="category" dataKey="zone" {...AXIS} width={44} interval={0} />
            <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(v: unknown, _n: unknown, item: TooltipItem) => [`${formatValue(typeof v === "number" ? v : null, unit)}${item?.payload?.status === "provisional" ? " (provisional)" : ""}`, String(item?.payload?.name ?? "")]} />
            <Bar dataKey="value" fill={COLOURS[0]} radius={[0, 3, 3, 0]} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <SourceNote datasets={[history.datasets[series[0].datasetId]]} />
    </GlassCard>
  );
}

/**
 * Historical Indian Railways freight statistics published in this database (Rajya Sabha answers
 * on data.gov.in). Each series is shown with its own source; series from different answers are
 * never merged. Historical aggregates only: not live, not station level, not used for decisions.
 */
export function HistoricalFreightPanel() {
  const { data, loading, error, reload } = useFreightHistory();

  const groups = useMemo(() => {
    const s = data?.series || [];
    const national = (metric: string) => s.filter((x) => x.scope === "national" && !x.isPublishedTotal && x.metric === metric && x.periodKind === "financial-year");
    const byDataset = (pred: (x: HistorySeries) => boolean) => {
      const ids = [...new Set(s.filter(pred).map((x) => x.datasetId))];
      return ids.map((id) => s.filter((x) => x.datasetId === id));
    };
    return {
      loading: national("freight_loading"),
      revenue: national("freight_revenue"),
      zoneMonthly: byDataset((x) => x.scope === "zone" && x.periodKind === "month"),
      zoneAnnual: byDataset((x) => x.scope === "zone" && x.periodKind === "financial-year"),
      speeds: s.filter((x) => x.metric === "average_speed"),
    };
  }, [data]);

  return (
    <section aria-labelledby="historical-freight-heading" className="space-y-4" data-testid="historical-freight">
      <div>
        <h2 id="historical-freight-heading" className="text-lg font-semibold text-foreground">Indian Railways freight statistics (historical)</h2>
        <p className="text-xs text-muted-foreground">
          Published answers to Rajya Sabha questions, from data.gov.in. National and zone totals by year or month: not live, not station level, and not used for allocation or dispatch.
        </p>
      </div>

      {loading && <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">{[0, 1].map((i) => <div key={i} className="h-[320px] rounded-xl bg-muted/40 animate-pulse" />)}</div>}

      {!loading && error && (
        <GlassCard hover={false}>
          <p className="text-sm text-foreground">Historical statistics could not be loaded.</p>
          <p className="text-xs text-muted-foreground mt-1">{error}</p>
          <button type="button" onClick={reload} className="mt-3 h-8 rounded-md border border-input px-3 text-xs hover:bg-muted">Try again</button>
        </GlassCard>
      )}

      {!loading && !error && data && data.series.length === 0 && (
        <GlassCard hover={false}>
          <p className="text-sm text-foreground">No historical dataset is published in this database.</p>
          <p className="text-xs text-muted-foreground mt-1 mb-3">
            An administrator imports and publishes them with <code className="text-[11px]">node afis-backend/scripts/dev-local.js --datasets import</code> and <code className="text-[11px]">--datasets publish all</code>.
          </p>
          <NotPublished items={data.notPublished} />
        </GlassCard>
      )}

      {!loading && !error && data && data.series.length > 0 && (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {groups.loading.length > 0 && (
              <NationalCard history={data} kind="line" series={groups.loading} title="Freight loading, all India"
                subtitle="Million tonnes per financial year (April to March). Each answer is its own series; they are not merged." />
            )}
            {groups.revenue.length > 0 && (
              <NationalCard history={data} kind="bar" series={groups.revenue} title="Freight revenue, all India"
                subtitle="₹ crore per financial year. Each answer is its own series; they are not merged." />
            )}
            {groups.zoneMonthly.map((s) => <ZoneMonthlyCard key={s[0].datasetId} series={s} history={data} />)}
            {groups.zoneAnnual.map((s) => <ZoneAnnualCard key={s[0].datasetId} series={s} history={data} />)}
            {groups.speeds.length > 0 && (
              <NationalCard history={data} kind="line" series={groups.speeds} title="Average train speed by type" seriesLabel={(s) => s.label}
                subtitle="km/h, network-wide averages; Covid years not available in the source. Not a transit-time estimate for any corridor." />
            )}
          </div>
          <NotPublished items={data.notPublished} />
        </>
      )}
    </section>
  );
}
