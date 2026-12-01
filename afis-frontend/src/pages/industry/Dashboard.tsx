import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Package, Clock, AlertTriangle, CheckCircle } from "lucide-react";
import { KPICard } from "@/components/shared/KPICard";
import { GlassCard } from "@/components/shared/GlassCard";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { AIInsightBanner } from "@/components/shared/AIInsightBanner";
import { AIRecommendationsPanel } from "@/components/shared/AIRecommendationsPanel";
import { LazyIndustryOverviewMap } from "@/components/map/LazyMaps";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts";
import { FeatureExplanation } from "@/components/shared/FeatureExplanation";
import { NationalFreightTrendCard } from "@/components/datasets/NationalFreightTrendCard";
import API from "@/api/axiosConfig";

export default function IndustryDashboard() {
  const [shipments, setShipments]   = useState<any[]>([]);
  const [aiRecs, setAiRecs]         = useState<any[]>([]);
  const [alerts, setAlerts]         = useState<any[]>([]);
  const [demandData, setDemandData] = useState<any[]>([]);
  const [kpi, setKpi] = useState({
    active:  0,
    pending: 0,
    awaitingCustomer: 0,
    delayed: 0,
    onTime:  "—",
    onTimeNote: "No measured deliveries yet",
  });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchAll = async () => {
      try {
        const [reqRes, aiRes, alertRes, summaryRes] = await Promise.all([
          API.get("/freight/my-requests?limit=10"), // recent bookings for the list only
          API.get("/ai/recommendations/contextual?context=dashboard"), // scoped to this customer's bookings
          API.get("/alerts?resolved=false&limit=3"),
          API.get("/freight/summary"), // KPIs aggregated server-side over ALL company bookings
        ]);

        const reqs: any[] = reqRes.data.data.requests;

        // ── Map shipments ──────────────────────────────────────────────────────
        const mapped = reqs.slice(0, 10).map(r => ({
          id:          r._id.slice(-6).toUpperCase(),
          commodity:   r.commodityType,
          origin:      r.sourceStation,
          destination: r.destinationStation,
          eta:         r.estimatedDelivery
            ? new Date(r.estimatedDelivery).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })
            : "TBD",
          status: r.status === "in-transit" ? "in-transit"
                : r.status === "approved"   ? "approved"
                : r.status === "rejected"   ? "rejected"
                : r.status === "delivered"  ? "delivered"
                : ["info-requested", "offered", "deferred", "cancelled", "closed"].includes(r.status) ? r.status
                : "pending",
        }));

        setShipments(mapped);

        // ── KPIs: computed in the database over every booking of the company ──
        const s = summaryRes.data.data;
        const onTime = s.onTimeDelivery;
        setKpi({
          active:  s.active,
          pending: s.awaitingOperator + s.awaitingCustomer,
          awaitingCustomer: s.awaitingCustomer,
          delayed: s.delayed,
          onTime:  typeof onTime.rate === "number" ? `${onTime.rate}%` : "—",
          onTimeNote: onTime.measured > 0
            ? `${onTime.onTime} of ${onTime.measured} measured deliveries`
            : "No measured deliveries yet",
        });

        // ── AI Recs ────────────────────────────────────────────────────────────
        const recsMapped = aiRes.data.data.recommendations.slice(0, 2).map((r: any) => ({
          id:          r.id,
          title:       r.title,
          description: r.description,
          impact:      r.estimatedImpact,
          priority:    r.priority,
          confidence:  typeof r.confidence === "number" ? r.confidence : undefined,
          type:        r.type,
        }));
        setAiRecs(recsMapped);

        // ── Alerts — deduplicated ──────────────────────────────────────────────
        const rawAlerts: any[] = alertRes.data.data.alerts;
        const seen = new Set<string>();
        const uniqueAlerts = rawAlerts.filter(a => {
          const key = a.message.slice(0, 60);
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
        setAlerts(uniqueAlerts.map(a => ({
          id:       a._id,
          message:  a.message,
          severity: a.severity === "critical" ? "critical"
                  : a.severity === "warning"  ? "high" : "medium",
          time:     new Date(a.timestamp).toLocaleTimeString(),
        })));

        // ── Demand Trends: this company's own booked tonnage (not network-wide demand) ──
        const monthly: { month: string; byCommodity: Record<string, number> }[] = s.monthlyTonnage || [];
        const chartData = monthly.map((m) => ({
          month: new Date(`${m.month}-01T00:00:00`).toLocaleDateString("en-US", { month: "short" }),
          coal:  m.byCommodity.Coal || 0,
          steel: m.byCommodity.Steel || 0,
        }));
        setDemandData(chartData);

      } catch (e) {
        console.error("Dashboard fetch error:", e);
      } finally {
        setLoading(false);
      }
    };

    fetchAll();
    const interval = setInterval(fetchAll, 60000);
    return () => clearInterval(interval);
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Freight Dashboard</h1>
          <p className="text-sm text-muted-foreground">Real-time shipment intelligence</p>
        </div>
        <AIInsightBanner />
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <KPICard
          label="Active Shipments"
          value={loading ? 0 : kpi.active}
          icon={Package}
          variant="primary"
          trend={{ value: "Approved + In-Transit", positive: true }}
          delay={0}
        />
        <KPICard
          label="Pending Requests"
          value={loading ? 0 : kpi.pending}
          icon={Clock}
          variant="warning"
          trend={{
            value: kpi.awaitingCustomer > 0 ? `${kpi.awaitingCustomer} need your response` : kpi.pending > 0 ? "Awaiting operator review" : "All reviewed",
            positive: kpi.pending === 0,
          }}
          delay={0.1}
        />
        <KPICard
          label="Delayed Shipments"
          value={loading ? 0 : kpi.delayed}
          icon={AlertTriangle}
          variant="destructive"
          trend={{ value: kpi.delayed > 0 ? "Past estimated or required date" : "No delays", positive: kpi.delayed === 0 }}
          delay={0.2}
        />
        <KPICard
          label="On-Time Delivery"
          value={loading ? "—" : kpi.onTime}
          icon={CheckCircle}
          variant="success"
          trend={{ value: kpi.onTimeNote, positive: true }}
          delay={0.3}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Freight origins and destinations (company records), not live positions */}
        <GlassCard className="lg:col-span-2 p-0 overflow-hidden" hover={false}>
          <div className="p-4 border-b border-border/50 flex items-center justify-between">
            <h3 className="text-sm font-semibold">Freight Origins &amp; Destinations</h3>
            {!loading && shipments.length > 0 && (
              <span className="text-xs text-muted-foreground">
                {shipments.length} recent booking{shipments.length !== 1 ? "s" : ""} · recorded data, not live tracking
              </span>
            )}
          </div>
          <div className="p-3">
            <LazyIndustryOverviewMap />
          </div>
          {!loading && shipments.length > 0 && (
            <div className="px-4 py-2 border-t border-border/30 flex gap-4 overflow-x-auto">
              {shipments.slice(0, 4).map(s => (
                <div key={s.id} className="flex items-center gap-1.5 text-xs whitespace-nowrap">
                  <span className={`h-1.5 w-1.5 rounded-full flex-shrink-0 ${
                    s.status === "in-transit" ? "bg-blue-400 animate-pulse" :
                    s.status === "approved"   ? "bg-green-400" :
                    s.status === "rejected"   ? "bg-red-400"   : "bg-yellow-400"
                  }`} />
                  <span className="font-mono text-primary font-semibold">{s.id}</span>
                  <span className="text-muted-foreground">{s.origin} → {s.destination}</span>
                </div>
              ))}
            </div>
          )}
        </GlassCard>

        {/* AI Recommendations */}
        <GlassCard hover={false}>
          <AIRecommendationsPanel recommendations={loading ? [] : aiRecs} allowActions={false} />
        </GlassCard>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Active Shipments Table */}
        <GlassCard className="lg:col-span-2" hover={false}>
          <h3 className="text-sm font-semibold mb-4">Active Shipments</h3>
          {loading ? (
            <div className="space-y-2">
              {[1, 2, 3, 4].map(i => <div key={i} className="h-10 rounded bg-muted/50 animate-pulse" />)}
            </div>
          ) : shipments.length === 0 ? (
            <div className="py-8 text-center">
              <p className="text-sm text-muted-foreground">No shipments yet.</p>
              <a href="/industry/booking" className="text-xs text-primary underline mt-1 block">
                Book your first shipment →
              </a>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-xs text-muted-foreground uppercase tracking-wider border-b border-border/50">
                    <th className="text-left py-2 pr-4">ID</th>
                    <th className="text-left py-2 pr-4">Commodity</th>
                    <th className="text-left py-2 pr-4">Route</th>
                    <th className="text-left py-2 pr-4">ETA</th>
                    <th className="text-left py-2">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {shipments.map((s, i) => (
                    <motion.tr
                      key={s.id}
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      transition={{ delay: i * 0.05 }}
                      className="border-b border-border/30 last:border-0"
                    >
                      <td className="py-3 pr-4 font-mono text-xs font-semibold text-primary">{s.id}</td>
                      <td className="py-3 pr-4">{s.commodity}</td>
                      <td className="py-3 pr-4 text-muted-foreground">{s.origin} → {s.destination}</td>
                      <td className="py-3 pr-4 font-mono text-xs">{s.eta}</td>
                      <td className="py-3"><StatusBadge status={s.status} /></td>
                    </motion.tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </GlassCard>

        {/* Alerts + Demand Trends */}
        <div className="space-y-6">
          <GlassCard hover={false}>
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold">Alerts</h3>
              {!loading && alerts.length > 0 && (
                <span className="text-xs text-muted-foreground">{alerts.length} active</span>
              )}
            </div>
            {loading ? (
              <div className="space-y-2">
                {[1, 2].map(i => <div key={i} className="h-10 rounded bg-muted/50 animate-pulse" />)}
              </div>
            ) : alerts.length === 0 ? (
              <p className="text-xs text-muted-foreground text-center py-4">✅ No active alerts</p>
            ) : (
              <div className="space-y-2">
                {alerts.map(alert => (
                  <div key={alert.id} className="flex items-start gap-2 p-2 rounded-lg bg-muted/50">
                    <div className={`mt-1 h-1.5 w-1.5 rounded-full shrink-0 ${
                      alert.severity === "critical" ? "bg-destructive animate-pulse" :
                      alert.severity === "high"     ? "bg-yellow-500" : "bg-primary"
                    }`} />
                    <div>
                      <p className="text-xs">{alert.message}</p>
                      <span className="text-[10px] text-muted-foreground">{alert.time}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </GlassCard>

          <GlassCard hover={false}>
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold">Demand Trends</h3>
              <span className="text-[10px] text-muted-foreground">Your real bookings</span>
            </div>
            <div className="h-[160px]">
              {loading ? (
                <div className="h-full rounded bg-muted/50 animate-pulse" />
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={demandData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                    <XAxis dataKey="month" tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" />
                    <YAxis tick={{ fontSize: 10 }} stroke="hsl(var(--muted-foreground))" />
                    <Tooltip
                      formatter={(value: any, name: string) => [
                        `${value.toLocaleString()} T`,
                        name === 'coal' ? 'Coal bookings' : 'Steel bookings'
                      ]}
                    />
                    <Bar dataKey="coal"  fill="hsl(var(--primary))" radius={[2,2,0,0]} name="coal"  />
                    <Bar dataKey="steel" fill="hsl(var(--accent))"  radius={[2,2,0,0]} name="steel" />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
            {!loading && demandData.every(d => d.coal === 0) && (
              <p className="text-[10px] text-muted-foreground text-center mt-2">
                Book more freight to see demand trends grow
              </p>
            )}
          </GlassCard>

          <NationalFreightTrendCard />
        </div>
      </div>

      <FeatureExplanation
        title="Industry Freight Intelligence & Consignment Tracking"
        provenance="Database-backed"
        purpose="Provides industrial freight customers with unified operational visibility into active consignments, approval stages, transit milestones, regional demand patterns, and route advisories."
        howItWorks={[
          "Authenticates the industrial user via JWT Bearer token; the server scopes every query to the user's verified company membership (POST /api/auth/login).",
          "Computes KPIs (Active, Pending, Delayed, On-Time Rate) and monthly tonnage server-side over all of the company's bookings via GET /api/freight/summary.",
          "Fetches route alerts and alerts about the company's own bookings via GET /api/alerts, highlighting weather warnings or track maintenance on booked corridors.",
          "Retrieves the 10 most recent company consignments via GET /api/freight/my-requests; GET /api/geo/activity/mine places all of the company's bookings at their origin and destination stations on a geographic map.",
          "Shows rule-based recommendations for the company's own bookings via GET /api/ai/recommendations/contextual; no system-wide or other-company data.",
          "Shows published national freight loading by financial year (GET /api/datasets/history/freight) with its Rajya Sabha source: national context, not the company's shipments and not live data."
        ]}
        practicalExample="A logistics manager at a cement manufacturing facility in Surat monitors 4 active clinker shipments bound for Lucknow and Varanasi. They instantly verify that 2 shipments are in transit on-time, 1 is completed, and 1 is pending zonal review, while observing a weather advisory on the central corridor."
        dataSources={[
          "MongoDB freightrequests collection (company-scoped query matching companyId)",
          "MongoDB alerts collection (active operational & weather notifications)",
          "MongoDB routes & stations collections (corridor geometry & coordinates)",
          "Static configuration hubs.json (23 configured AFIS hub stations)",
          "historical_freight_stats: published Rajya Sabha answers from data.gov.in (Government Open Data License - India)"
        ]}
        algorithmsAndTech={[
          "Role-Based Access Control (RBAC) with server-side company membership isolation",
          "Linear consignment milestone mapping (Submitted → Approved → In-Transit → Delivered → Closed)",
          "Leaflet map: OpenStreetMap basemap, mapped OSM railway track, located OSM stations; planned paths on the planning network",
          "Recharts responsive time-series visualization for monthly commodity volumes"
        ]}
        operationalBenefits={[
          "Eliminates manual status tracking via phone calls and station paperwork",
          "Provides consignors with predictable delivery schedules to optimize factory inventory",
          "Surfaces weather and route bottlenecks before consignments encounter en-route delays",
          "Maintains transparency between commercial customers and railway traffic operations"
        ]}
        implementationStatus="Database-backed from live MongoDB records. Customer indents, status transitions, and alert notifications reflect authentic database documents. Live GPS train movement is out of scope; consignment milestones reflect operator-entered depot and yard updates."
      />
    </div>
  );
}