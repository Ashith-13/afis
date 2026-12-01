import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts";
import { GlassCard } from "@/components/shared/GlassCard";
import { useFreightHistory } from "./hooks";
import { SourceNote } from "./SourceNote";
import { formatValue, statusNote, type HistorySeries, type TooltipItem } from "./api";

/**
 * Industry dashboard: national freight loading by financial year from the longest published
 * series, with its source. Context for a customer, not their shipments and not live data.
 */
export function NationalFreightTrendCard() {
  const { data, loading, error } = useFreightHistory();
  const series: HistorySeries | undefined = (data?.series || [])
    .filter((s) => s.scope === "national" && !s.isPublishedTotal && s.metric === "freight_loading" && s.periodKind === "financial-year")
    .sort((a, b) => b.points.length - a.points.length)[0];
  const pts = series?.points.filter((p) => p.value !== null) || [];
  const last = pts[pts.length - 1];
  const prev = pts[pts.length - 2];
  const change = last && prev?.value ? ((last.value! - prev.value) / prev.value) * 100 : null;
  const rows = (series?.points || []).map((p) => ({ label: p.periodKey.startsWith("FY") ? p.periodKey.slice(2) : p.periodLabel, value: p.value, status: p.valueStatus }));

  return (
    <GlassCard hover={false} className="p-4">
      <div className="flex items-center justify-between mb-1">
        <h3 className="text-sm font-semibold">Indian Railways freight loading</h3>
        <span className="text-[10px] text-muted-foreground">Official statistics</span>
      </div>
      <p className="text-[11px] text-muted-foreground mb-2">All-India, million tonnes per financial year. Not your shipments, and not live.</p>
      {loading && <div className="h-[150px] rounded bg-muted/50 animate-pulse" />}
      {!loading && (error || !series) && (
        <p className="text-[11px] text-muted-foreground py-6 text-center" data-testid="national-trend-unavailable">
          {error ? `Official statistics could not be loaded (${error}).` : "Official freight statistics are not available in this database yet."}
        </p>
      )}
      {!loading && !error && series && (
        <>
          {last && (
            <p className="text-xs mb-1">
              <span className="font-semibold text-foreground">{formatValue(last.value, series.unit)}</span> in {last.periodLabel}
              {change !== null && <span className="text-muted-foreground"> ({change >= 0 ? "+" : ""}{change.toFixed(1)}% on {prev!.periodLabel})</span>}
            </p>
          )}
          <div className="h-[130px]" role="img" aria-label={`Freight loading by financial year, ${rows[0]?.label} to ${rows[rows.length - 1]?.label}`}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={rows}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                <XAxis dataKey="label" tick={{ fontSize: 9 }} stroke="hsl(var(--muted-foreground))" interval="preserveStartEnd" />
                <YAxis tick={{ fontSize: 9 }} stroke="hsl(var(--muted-foreground))" width={40} domain={["auto", "auto"]} />
                <Tooltip
                  contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", fontSize: 11 }}
                  formatter={(v: unknown, _n: unknown, item: TooltipItem) => {
                    const note = statusNote(item?.payload?.status);
                    return [`${formatValue(typeof v === "number" ? v : null, series.unit)}${note ? ` (${note})` : ""}`, "Loading"];
                  }}
                />
                <Line type="monotone" dataKey="value" stroke="hsl(var(--primary))" strokeWidth={2} dot={{ r: 2 }} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <SourceNote datasets={[data!.datasets[series.datasetId]]} />
        </>
      )}
    </GlassCard>
  );
}
