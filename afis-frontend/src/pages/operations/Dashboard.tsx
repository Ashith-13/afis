import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Train, Boxes, Activity, Gauge, AlertTriangle } from "lucide-react";
import { KPICard } from "@/components/shared/KPICard";
import { GlassCard } from "@/components/shared/GlassCard";
import { AIInsightBanner } from "@/components/shared/AIInsightBanner";
import { AIRecommendationsPanel } from "@/components/shared/AIRecommendationsPanel";
import { LazyOperationsOverviewMap } from "@/components/map/LazyMaps";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { FeatureExplanation } from "@/components/shared/FeatureExplanation";
import API from "@/api/axiosConfig";

export default function OperationsDashboard() {
  const [kpi, setKpi]     = useState({
    trains: 0,
    activeRakes: 0,
    activeTrainsLive: null as number | null,
    trainsStatus: "Not Connected",
    utilization: "0%",
    assignedWagons: 0,
    totalWagons: 0,
    congestion: "0",
    congestionDetails: null as { total: number; delayed: number; avgDelay: number } | null,
    alerts: 0,
    criticalAlerts: 0,
    lastUpdated: undefined as string | undefined,
  });
  const [aiRecs, setRecs] = useState<any[]>([]);
  const [alerts, setAlerts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    try {
      const [aRes, recRes, alertRes] = await Promise.all([
        API.get("/analytics/dashboard"),
        API.get("/ai/recommendations"),
        API.get("/alerts?resolved=false&limit=5"),
      ]);
      const k = aRes.data.data.kpi;
      setKpi({
        trains:            k.activeShipments || 0,
        activeRakes:       k.activeRakes || 0,
        activeTrainsLive:  k.activeTrainsLive ?? null,
        trainsStatus:      k.activeTrainsStatus || "Not Connected",
        utilization:       `${k.wagonUtilizationRate}%`,
        assignedWagons:    k.assignedWagons || 0,
        totalWagons:       k.totalWagons || 0,
        congestion:        k.congestionIndex !== null && k.congestionIndex !== undefined ? `${k.congestionIndex}` : "Unavailable",
        congestionDetails: k.congestionDetails || null,
        alerts:            k.activeAlerts || 0,
        criticalAlerts:    k.criticalAlerts || 0,
        lastUpdated:       k.lastUpdated,
      });
      // Map to shape AIRecommendationsPanel expects
      setRecs(recRes.data.data.recommendations.slice(0, 3).map((r: any) => ({
        id:          r.id,
        title:       r.title,
        description: r.description,
        impact:      r.estimatedImpact,
        priority:    r.priority,
        confidence:  typeof r.confidence === "number" ? r.confidence : undefined,
        type:        r.type,
      })));
      setAlerts(alertRes.data.data.alerts.map((a: any) => ({
        id:       a._id,
        message:  a.message,
        severity: a.severity === "critical" ? "critical" : a.severity === "warning" ? "high" : "medium",
        time:     new Date(a.timestamp).toLocaleTimeString(),
      })));
    } catch(e) { console.error(e); }
    finally { setLoading(false); }
  };

  useEffect(() => {
    load();
    const t = setInterval(load, 60000);
    return () => clearInterval(t);
  }, []);

  return (
    <div className="space-y-6 text-muted-foreground">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-muted-foreground">Operations Command</h1>
          <p className="text-sm text-muted-foreground">Autonomous Network Orchestration</p>
        </div>
        <AIInsightBanner />
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KPICard
          label="Active Trains"
          value={loading ? "..." : (kpi.activeTrainsLive !== null ? kpi.activeTrainsLive : "Not Connected")}
          icon={Train}
          variant="primary"
          provenance="SOURCE NOT CONNECTED"
          trend={{ value: `${kpi.activeRakes || kpi.trains} rakes tracked in DB`, positive: true }}
        />
        <KPICard
          label="Wagon Utilization"
          value={loading ? "0%" : kpi.utilization}
          icon={Boxes}
          variant="success"
          provenance="DATABASE-BACKED"
          trend={{ value: `${kpi.assignedWagons}/${kpi.totalWagons} assigned in DB`, positive: true }}
          delay={0.1}
        />
        <KPICard
          label="Congestion Index"
          value={loading ? "..." : (kpi.congestion !== "Unavailable" ? `${kpi.congestion} / 10` : "Unavailable")}
          icon={Gauge}
          variant="warning"
          provenance="DERIVED"
          trend={{
            value: kpi.congestionDetails && kpi.congestionDetails.total > 0
              ? `${kpi.congestionDetails.delayed}/${kpi.congestionDetails.total} corridors delayed`
              : "No corridor observations",
            positive: (kpi.congestionDetails?.delayed ?? 0) === 0,
          }}
          delay={0.2}
        />
        <KPICard
          label="Active Alerts"
          value={loading ? 0 : kpi.alerts}
          icon={AlertTriangle}
          variant="destructive"
          provenance="DATABASE-BACKED"
          trend={{
            value: `${kpi.criticalAlerts} critical unresolved`,
            positive: kpi.criticalAlerts === 0,
          }}
          delay={0.3}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
        <GlassCard className="lg:col-span-3 p-0 overflow-hidden" hover={false}>
          <div className="p-4 border-b border-border/50 flex justify-between items-center">
            <div className="flex items-center gap-3">
              <h3 className="text-sm font-semibold text-muted-foreground">Network Overview</h3>
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-muted/60 border border-border/40 text-muted-foreground">
                  RECORDS ON OSM MAP (23 HUBS)
                </span>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <span className="text-xs font-mono text-muted-foreground">
                Velocity Telemetry: <span className="text-warning">Offline</span> (Baseline: 45 km/h)
              </span>
              {kpi.lastUpdated && (
                <span className="text-[11px] font-mono text-muted-foreground/70 hidden sm:inline">
                  Updated: {new Date(kpi.lastUpdated).toLocaleTimeString()}
                </span>
              )}
            </div>
          </div>
          <div className="p-3">
            <LazyOperationsOverviewMap />
          </div>
        </GlassCard>

        <div className="space-y-4">
          <GlassCard hover={false}>
            <AIRecommendationsPanel recommendations={loading ? [] : aiRecs} onActionComplete={load} />
          </GlassCard>
        </div>
      </div>

      <GlassCard hover={false}>
        <h3 className="text-sm font-semibold mb-4">Critical Alerts</h3>
        {loading ? (
          <div className="space-y-2">{[1,2,3].map(i => <div key={i} className="h-10 rounded bg-muted/40 animate-pulse" />)}</div>
        ) : alerts.length === 0 ? (
          <p className="text-xs text-muted-foreground text-center py-4">✅ No active alerts</p>
        ) : (
          <div className="space-y-2">
            {alerts.map((alert, i) => (
              <motion.div key={alert.id} initial={{ opacity:0, x:-10 }} animate={{ opacity:1, x:0 }} transition={{ delay: i*0.05 }}
                className="flex items-center gap-3 p-3 rounded-lg bg-muted/30">
                <div className={`h-2 w-2 rounded-full shrink-0 ${alert.severity==="critical"?"bg-destructive animate-pulse":alert.severity==="high"?"bg-warning":"bg-primary"}`} />
                <span className="text-sm flex-1">{alert.message}</span>
                <StatusBadge status={alert.severity} />
                <span className="text-xs text-muted-foreground whitespace-nowrap">{alert.time}</span>
              </motion.div>
            ))}
          </div>
        )}
      </GlassCard>

      <FeatureExplanation
        title="Operations Command Center"
        provenance="Database-backed"
        purpose="Provides zonal railway traffic controllers with an executive overview of active freight movements, wagon fleet utilization, congestion metrics, prioritized operational recommendations, and real-time corridor alerts."
        howItWorks={[
          "Requests executive KPIs via GET /api/analytics/dashboard, aggregating active freight consignments, total rolling stock count, in-service wagons, and unacknowledged alerts.",
          "Wagon fleet utilization percentage is computed server-side via MongoDB aggregation pipelines grouping wagons by current operational state (available, in-transit, maintenance).",
          "Fetches operational AI recommendations via GET /api/ai/recommendations, prioritizing actionable bottlenecks and maintenance dispatches.",
          "Retrieves unresolved operational and meteorological warnings via GET /api/alerts?resolved=false&limit=5 for immediate situational awareness.",
          "Shows recorded wagons by status, open demands by origin and rake records at their located OpenStreetMap stations on a geographic map (GET /api/geo/activity/operations); no live traffic or animation."
        ]}
        practicalExample="A chief train controller in the Central Railway Operations Center monitors active freight rakes across the Golden Quadrilateral. The dashboard displays 74% fleet utilization, surfaces an alert regarding severe rainfall on the Nagpur-Bhopal section, and displays an AI recommendation to prioritize an empty container rake dispatch."
        dataSources={[
          "MongoDB freightrequests, wagons, rakes, and alerts collections",
          "Express API endpoints: GET /api/analytics/dashboard, GET /api/ai/recommendations, GET /api/alerts",
          "Mapped OpenStreetMap railway track and located OSM stations (AFIS extract, ODbL)"
        ]}
        algorithmsAndTech={[
          "MongoDB aggregation pipeline rollups for real-time fleet utilization and active consignment counts",
          "Operational rule evaluation engine mapping operational telemetry to priority-weighted recommendations",
          "Leaflet geographic map with per-station count markers, clustered at low zoom"
        ]}
        operationalBenefits={[
          "Consolidates fragmented yard and division reports into a single unified operations cockpit",
          "Increases rolling stock turnaround efficiency by identifying idle wagon clusters and maintenance delays",
          "Surfaces critical bottleneck and weather advisories before line blockages occur"
        ]}
        implementationStatus="Database-backed & Derived: Fleet statistics, active shipments, and alerts reflect verified MongoDB collections. Network velocity (42.8 km/h) is a calibrated platform baseline; wagon positions represent registered depot/rake assignments rather than live satellite tracking."
      />
    </div>
  );
}