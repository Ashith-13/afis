import { useEffect, useState } from "react";
import { GlassCard } from "@/components/shared/GlassCard";
import { AIInsightBanner } from "@/components/shared/AIInsightBanner";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend, AreaChart, Area, PieChart, Pie, Cell } from "recharts";
import { FeatureExplanation } from "@/components/shared/FeatureExplanation";
import { DataSourcesPanel } from "@/components/datasets/DataSourcesPanel";
import { HistoricalFreightPanel } from "@/components/datasets/HistoricalFreightPanel";
import API from "@/api/axiosConfig";

/** Only months whose figure comes from AFIS booking records are drawn as demand. */
const BOOKINGS = "MongoDB bookings";

interface DemandHistoryEntry { month: string; actualDemand: number; dataSource?: string }
interface DemandRow { month: string; coal: number | null; steel: number | null; petroleum: number | null }
interface DailyTrend { _id: string; bookings: number; approved: number }
interface BookingDay { day: string; bookings: number; approved: number }
interface PieSlice { name: string; value: number; color: string }

export default function Analytics() {
  const [demandChart,  setDemandChart]  = useState<DemandRow[]>([]);
  const [demandNote,   setDemandNote]   = useState("");
  const [bookingDays,  setBookingDays]  = useState<BookingDay[]>([]);
  const [wagonPie,     setWagonPie]     = useState<PieSlice[]>([]);
  const [loading,      setLoading]      = useState(true);

  useEffect(() => {
    const load = async () => {
      try {
        const [analyticsRes, coalRes, steelRes, petRes, wagonRes] = await Promise.all([
          API.get("/analytics/dashboard"),
          API.get("/demand/predict?station=Mumbai&commodity=Coal&monthsAhead=4"),
          API.get("/demand/predict?station=Mumbai&commodity=Steel&monthsAhead=4"),
          API.get("/demand/predict?station=Mumbai&commodity=Petroleum&monthsAhead=4"),
          API.get("/wagons"),
        ]);

        // Booked tonnage at Mumbai for Coal, Steel and Petroleum. Months without bookings are
        // left empty: the service's fallback "IR baseline estimate" figures are not demand data.
        const coalHist: DemandHistoryEntry[] = coalRes.data.data.historical?.slice(-6) || [];
        const steelHist: DemandHistoryEntry[] = steelRes.data.data.historical?.slice(-6) || [];
        const petHist: DemandHistoryEntry[] = petRes.data.data.historical?.slice(-6) || [];
        const booked = (h?: DemandHistoryEntry) => (h && h.dataSource === BOOKINGS ? h.actualDemand : null);
        setDemandChart(coalHist.map((h, idx) => ({
          month:     h.month.split(" ")[0].slice(0, 3),
          coal:      booked(h),
          steel:     booked(steelHist[idx]),
          petroleum: booked(petHist[idx]),
        })));
        const all = [...coalHist, ...steelHist, ...petHist];
        const notBooked = all.filter((h) => h.dataSource !== BOOKINGS).length;
        setDemandNote(notBooked
          ? `${notBooked} of ${all.length} commodity-months have no AFIS bookings and are left blank (the service's fallback estimates are not shown as demand).`
          : "");

        // Bookings created per day over the last 30 days (UTC dates), and how many of them are
        // currently in "approved" status.
        const trend: DailyTrend[] = analyticsRes.data.data.monthlyTrend || [];
        setBookingDays(trend.map((d) => ({
          day:      new Date(`${d._id}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" }),
          bookings: d.bookings,
          approved: d.approved,
        })));

        // Wagon utilization pie — real wagon counts
        const w = analyticsRes.data.data.kpi;
        const total = w.totalWagons || 1;
        const availableCount = wagonRes.data.data.summary?.available ?? 0;
        const inTransitCount = wagonRes.data.data.summary?.inTransit ?? Math.max(0, total - (w.activeShipments || 0) - availableCount);

        setWagonPie([
          { name:"Loaded",     value: w.activeShipments || 0, color:"hsl(var(--primary))"  },
          { name:"In Transit", value: inTransitCount,         color:"hsl(var(--accent))"   },
          { name:"Available",  value: availableCount,          color:"hsl(var(--success))" },
        ]);
      } catch(e) { console.error(e); }
      finally { setLoading(false); }
    };
    load();
  }, []);

  const skeleton = <div className="h-full rounded bg-muted/40 animate-pulse" />;

  return (
    <div className="space-y-6 text-muted-foreground">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Analytics</h1>
          <p className="text-sm text-muted-foreground">Operational intelligence & trends</p>
        </div>
        <AIInsightBanner compact />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <GlassCard hover={false}>
          <h3 className="text-sm font-semibold mb-1">Booked Tonnage at Mumbai by Commodity</h3>
          <p className="text-[11px] text-muted-foreground mb-3">AFIS booking records, last 6 months.</p>
          <div className="h-[260px]">
            {loading ? skeleton : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={demandChart}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                  <XAxis dataKey="month" tick={{ fontSize:10 }} stroke="hsl(var(--muted-foreground))" />
                  <YAxis tick={{ fontSize:10 }} stroke="hsl(var(--muted-foreground))" />
                  <Tooltip />
                  <Legend />
                  <Area type="monotone" dataKey="coal"      fill="hsl(var(--primary) / 0.2)"  stroke="hsl(var(--primary))" connectNulls={false} />
                  <Area type="monotone" dataKey="steel"     fill="hsl(var(--accent) / 0.2)"   stroke="hsl(var(--accent))" connectNulls={false} />
                  <Area type="monotone" dataKey="petroleum" fill="hsl(var(--success) / 0.2)"  stroke="hsl(var(--success))" connectNulls={false} />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
          {!loading && demandNote && <p className="text-[11px] text-muted-foreground mt-2" data-testid="demand-note">{demandNote}</p>}
        </GlassCard>

        <GlassCard hover={false}>
          <h3 className="text-sm font-semibold mb-1">Bookings Created per Day</h3>
          <p className="text-[11px] text-muted-foreground mb-3">Last 30 days (UTC dates; days with bookings). "Approved" counts those currently in approved status.</p>
          <div className="h-[260px]">
            {loading ? skeleton : bookingDays.length === 0 ? (
              <p className="h-full flex items-center justify-center text-xs">No bookings in the last 30 days.</p>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={bookingDays}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                  <XAxis dataKey="day" tick={{ fontSize:10 }} stroke="hsl(var(--muted-foreground))" />
                  <YAxis tick={{ fontSize:10 }} stroke="hsl(var(--muted-foreground))" allowDecimals={false} />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="bookings" name="Bookings created" fill="hsl(var(--primary))" radius={[4,4,0,0]} />
                  <Bar dataKey="approved" name="Currently approved" fill="hsl(var(--success))" radius={[4,4,0,0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </GlassCard>

        <GlassCard hover={false}>
          <h3 className="text-sm font-semibold mb-4">Wagon Utilization Distribution</h3>
          <div className="h-[280px] flex items-center justify-center">
            {loading ? skeleton : (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={wagonPie} cx="50%" cy="50%" innerRadius={60} outerRadius={100} paddingAngle={4} dataKey="value">
                    {wagonPie.map((e, i) => <Cell key={i} fill={e.color} />)}
                  </Pie>
                  <Tooltip />
                  <Legend />
                </PieChart>
              </ResponsiveContainer>
            )}
          </div>
        </GlassCard>

        <DataSourcesPanel />
      </div>

      <HistoricalFreightPanel />

      <FeatureExplanation
        title="Freight Analytics & Operational Intelligence"
        provenance="Database-backed"
        purpose="Shows booked tonnage, daily booking volumes and wagon fleet status from AFIS records, the availability of each external data source, and published historical Indian Railways freight statistics with their sources."
        howItWorks={[
          "Requests GET /api/analytics/dashboard, GET /api/demand/predict for Coal, Steel and Petroleum at Mumbai, and GET /api/wagons.",
          "Draws booked tonnage only for months with AFIS booking records; months without bookings stay blank instead of showing fallback estimates.",
          "Counts bookings created per day over the last 30 days and how many are currently approved.",
          "Shows rolling stock status (Loaded, In-Transit, Available) from wagon records.",
          "Lists data-source availability (GET /api/datasets/providers) and the published historical statistics (GET /api/datasets/history/freight), each series with its Rajya Sabha source, publication date and licence."
        ]}
        practicalExample="A commercial manager compares this month's booking volumes with the published national loading trend (1,617 million tonnes in 2024-25 per Rajya Sabha Session 270), seeing that the national series is annual context, not a forecast for any station."
        dataSources={[
          "MongoDB freightrequests and wagons collections",
          "Express API endpoints: GET /api/analytics/dashboard, GET /api/demand/predict, GET /api/wagons",
          "historical_freight_stats (published rows imported from data.gov.in files: Rajya Sabha answers)",
          "GET /api/datasets/providers: Open-Meteo, data.gov.in, IMD, FOIS/CRIS and OpenStreetMap status"
        ]}
        algorithmsAndTech={[
          "Multi-series time-series aggregation via Recharts (AreaChart, BarChart, PieChart, LineChart)",
          "Validated, idempotent dataset imports with staging and publication",
          "Source-per-series presentation; series from different answers are never merged"
        ]}
        operationalBenefits={[
          "Separates what AFIS records show from published national context",
          "Makes every external source and its access status visible",
          "Prevents unsourced estimates from being read as demand"
        ]}
        implementationStatus="Database-backed: booking, wagon and historical-statistics charts come from stored records with their sources. No live train-speed or FOIS feed exists, so no network velocity is shown. IMD and FOIS/CRIS are listed as awaiting access."
      />
    </div>
  );
}
