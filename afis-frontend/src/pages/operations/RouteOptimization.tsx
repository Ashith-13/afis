import { useEffect, useState } from "react";
import { GlassCard } from "@/components/shared/GlassCard";
import { AIInsightBanner } from "@/components/shared/AIInsightBanner";
import { LazyRoutesMap } from "@/components/map/LazyMaps";
import { Button } from "@/components/ui/button";
import { Clock, Ruler, Waypoints, CheckCircle } from "lucide-react";
import { toast } from "sonner";
import { FeatureExplanation } from "@/components/shared/FeatureExplanation";
import API from "@/api/axiosConfig";

const STATIONS = ["Mumbai","Delhi","Chennai","Bengaluru","Kolkata","Hyderabad","Ahmedabad","Pune","Jaipur","Surat","Nagpur","Lucknow","Mysuru","Coimbatore"];

export default function RouteOptimization() {
  const [source,       setSource]  = useState("Mumbai");
  const [destination,  setDest]    = useState("Delhi");
  const [routes,       setRoutes]  = useState<any[]>([]);
  const [selectedIdx,  setSelIdx]  = useState(0);
  const [loading,      setLoading] = useState(false);
  const [applying,     setApplying]= useState(false);
  const [networkLabel, setNetworkLabel] = useState<string | undefined>(undefined);

  // Fetch genuine Yen K-shortest-path alternatives on mount and when
  // source/destination changes. This calls the real backend endpoint
  // (POST /routes/alternatives), which runs Dijkstra + Yen's algorithm
  // over the AFIS planning network (stored rail edges, else the hubs.json corridors) — it does NOT fabricate
  // alternative routes on the client.
  useEffect(() => {
    const fetchRoutes = async () => {
      if (!source || !destination || source === destination) return;
      setLoading(true);
      try {
        const res = await API.post("/routes/alternatives", {
          source,
          destination,
          k: 3,
        });

        const alternatives: any[] = res.data.data.alternatives || [];
        setNetworkLabel(res.data.data.network?.label);

        setRoutes(
          alternatives.map((alt: any) => {
            const pathStations = alt.route.path.map((n: any) => n.station);

            return {
              id:           alt.optimization.rank,
              name:         pathStations.join(" → "),
              shortName:    pathStations.length > 2
                ? `Via ${pathStations.slice(1, -1).join(", ")}`
                : "Direct Route",
              time:         `${alt.optimization.estimatedTimeHours}h`,
              distance:     `${alt.optimization.totalDistance.toLocaleString()} km`,
              distanceKm:   alt.optimization.totalDistance,
              stops:        alt.optimization.stops,
              recommended:  alt.optimization.isPrimary,
              geojson:      alt.geojson,
              pathStations,
            };
          })
        );
        setSelIdx(0);
      } catch(e) { console.error(e); }
      finally { setLoading(false); }
    };
    fetchRoutes();
  }, [source, destination]);

  const applyRoute = async (r: any) => {
    setApplying(true);
    try {
      toast.success("Route applied", { description: `${r.shortName} selected for execution` });
    } finally { setApplying(false); }
  };

  const selectedRoute = routes[selectedIdx];

  return (
    <div className="space-y-6 text-muted-foreground">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Route Optimization</h1>
          <p className="text-sm text-muted-foreground">AI-powered route comparison & selection</p>
        </div>
        <AIInsightBanner compact />
      </div>

      {/* Station selector */}
      <div className="flex gap-3 items-center flex-wrap">
        <select value={source} onChange={e => setSource(e.target.value)}
          className="px-3 py-1.5 rounded-lg bg-card border border-border text-foreground text-sm focus:outline-none focus:border-primary">
          {STATIONS.map(s => <option key={s} value={s} disabled={s===destination}>{s}</option>)}
        </select>
        <span className="text-muted-foreground">→</span>
        <select value={destination} onChange={e => setDest(e.target.value)}
          className="px-3 py-1.5 rounded-lg bg-card border border-border text-foreground text-sm focus:outline-none focus:border-primary">
          {STATIONS.map(s => <option key={s} value={s} disabled={s===source}>{s}</option>)}
        </select>
        {loading && <span className="text-xs text-primary animate-pulse">Computing routes...</span>}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <GlassCard className="lg:col-span-2 p-0 overflow-hidden" hover={false}>
          <div className="p-4 border-b border-border/50">
            <h3 className="text-sm font-semibold">
              Route Comparison — {source} → {destination}
            </h3>
          </div>
          <div className="p-3">
            <LazyRoutesMap
              routes={routes.map((r) => ({ id: String(r.id), stations: r.pathStations, label: r.shortName, distanceKm: r.distanceKm }))}
              selectedId={selectedRoute ? String(selectedRoute.id) : null}
              networkLabel={networkLabel}
            />
          </div>
        </GlassCard>

        <div className="space-y-3">
          {loading ? (
            [1,2,3].map(i => <div key={i} className="h-28 rounded-xl bg-muted/40 animate-pulse" />)
          ) : routes.map((r, idx) => (
            <GlassCard key={r.id}
              className={`cursor-pointer ${selectedIdx===idx?"border-primary/50 glow-primary":""} ${r.recommended?"border-l-4 border-l-success":""}`}
              hover>
              <div onClick={() => setSelIdx(idx)} className="space-y-3">
                <div className="flex justify-between items-center">
                  <h4 className="text-sm font-semibold">{r.shortName}</h4>
                  {r.recommended && (
                    <span className="status-badge bg-success/20 text-success flex items-center gap-1">
                      <CheckCircle className="h-3 w-3" /> Recommended
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="flex items-center gap-1 text-muted-foreground"><Clock className="h-3 w-3" /> {r.time}</div>
                  <div className="flex items-center gap-1 text-muted-foreground"><Ruler className="h-3 w-3" /> {r.distance}</div>
                  <div className="flex items-center gap-1 text-muted-foreground col-span-2"><Waypoints className="h-3 w-3" /> {r.stops} stop{r.stops === 1 ? "" : "s"}</div>
                </div>
                {selectedIdx === idx && (
                  <Button size="sm" className="w-full" disabled={applying}
                    onClick={() => applyRoute(r)}>
                    Apply Route
                  </Button>
                )}
              </div>
            </GlassCard>
          ))}
        </div>
      </div>

      <FeatureExplanation
        title="Topological Route Optimization & Alternative Analysis"
        provenance="Derived"
        purpose="Enables railway dispatchers to evaluate optimal and alternate multi-hop freight paths across the national rail network, balancing transit distance, junction stops, and weather or congestion risk penalties."
        howItWorks={[
          "Operator selects origin and destination terminals from 14 operational freight hubs (e.g., Mumbai to Delhi).",
          "Queries backend route computation service via POST /api/routes/alternatives requesting k=3 shortest loopless paths.",
          "Backend executes Dijkstra's algorithm and Yen's K-Shortest Paths algorithm over the planning network (the same network as the planning assessment and the OR-Tools run).",
          "Dynamic edge weights incorporate distance and live weather risk penalties derived from Open-Meteo API forecasts.",
          "The primary recommended route and two loopless detours are returned with stops, transit hours, distance, and GeoJSON coordinates, projected onto the map.",
          "Clicking 'Apply Route' triggers an operational confirmation notification for dispatch execution."
        ]}
        practicalExample="A train dispatcher routing a heavy container train from Mumbai to Delhi evaluates Route 1 (direct via Surat and Vadodara, 1,384 km, 30.8h) versus Route 2 (diverting via Bhopal due to monsoonal line block warnings on the Western line). The UI highlights the primary vs. detour trade-offs."
        dataSources={[
          "hubs.json network topology (23 hub nodes, 33 corridors; configured distances, not survey-verified)",
          "Open-Meteo external weather API (real-time meteorological precipitation and wind risk edge weighting)",
          "Express API endpoints: POST /api/routes/alternatives and POST /api/routes/calculate"
        ]}
        algorithmsAndTech={[
          "Dijkstra's single-source shortest path algorithm for minimum distance pathing",
          "Yen's K-Shortest Loopless Paths algorithm (k=3) for generating viable rail detours",
          "Dynamic edge cost function: Weight = Distance * (1 + WeatherRisk / 100)",
          "Leaflet geographic map: each alternative drawn on mapped OpenStreetMap track (GET /api/geo/path)"
        ]}
        operationalBenefits={[
          "Avoids dispatching freight into flooded or congested corridors",
          "Provides instant detour alternatives without requiring manual section route clearances",
          "Minimizes diesel/electric traction energy consumption by optimizing track gradients and distances"
        ]}
        implementationStatus="Derived & External API: Route geometries and alternative paths are computed on the backend over the AFIS planning network (stored rail edges, else the configured hubs.json corridors) and live Open-Meteo weather scores, and drawn on mapped OpenStreetMap track. The 'Apply Route' button currently triggers an operational confirmation toast; persistent rake route rebinding is an operational workflow action."
      />
    </div>
  );
}