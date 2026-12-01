import { useEffect, useState, useCallback } from "react";
import { GlassCard } from "@/components/shared/GlassCard";
import { KPICard } from "@/components/shared/KPICard";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { AIInsightBanner } from "@/components/shared/AIInsightBanner";
import { LazyWagonStockMap } from "@/components/map/LazyMaps";
import { Boxes, MapPin, CheckCircle, Truck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FeatureExplanation } from "@/components/shared/FeatureExplanation";
import API from "@/api/axiosConfig";
import type { WagonForMap } from "@/components/map/views/WagonStockMap";

type WagonFilter = "all"|"available"|"loaded"|"in-transit";

export default function WagonTracking() {
  const [wagons,  setWagons]  = useState<any[]>([]);
  const [summary, setSummary] = useState<any>({ total:0, available:0, assigned:0, inTransit:0 });
  const [filter,  setFilter]  = useState<WagonFilter>("all");
  const [loading, setLoading] = useState(true);
  const [selectedWagon, setSelectedWagon] = useState<WagonForMap | null>(null);

  const load = useCallback(async (f: WagonFilter = "all") => {
    setLoading(true);
    try {
      const param = f === "all" ? "" : f === "loaded" ? "?status=assigned" : `?status=${f}`;
      const { data } = await API.get(`/wagons${param}`);
      setWagons(data.data.wagons);
      setSummary(data.data.summary);
    } catch(e) { console.error(e); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  const mapStatus = (s: string) =>
    s === "available" ? "available" : s === "in-transit" ? "in-transit" : "loaded";

  const mapType = (t: string) =>
    ({ flatcar:"BFKN", boxcar:"BOXN", tanker:"BTPN", hopper:"BOBR", gondola:"BCNA" }[t] || t || "BOXN");

  return (
    <div className="space-y-6 text-muted-foreground">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Wagon Tracking</h1>
          <p className="text-sm text-muted-foreground">Fleet position & availability</p>
        </div>
        <AIInsightBanner compact />
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KPICard label="Total Wagons" value={summary.total}     icon={Boxes}       variant="primary"  />
        <KPICard label="Available"    value={summary.available} icon={CheckCircle} variant="success"  delay={0.1} />
        <KPICard label="Loaded"       value={summary.assigned}  icon={Truck}       variant="warning"  delay={0.2} />
        <KPICard label="In Transit"   value={summary.inTransit} icon={MapPin}      variant="primary"  delay={0.3} />
      </div>

      <GlassCard className="p-0 overflow-hidden" hover={false}>
        <div className="p-4 border-b border-border/50">
          <h3 className="text-sm font-semibold">Wagon Positions</h3>
          <p className="text-xs text-muted-foreground mt-0.5">Recorded station of each wagon record (not live tracking); follows the fleet filter below.</p>
        </div>
        <div className="p-3">
          <LazyWagonStockMap status={filter === "all" ? undefined : filter === "loaded" ? "assigned" : filter} selected={selectedWagon} />
        </div>
      </GlassCard>

      <div className="grid grid-cols-1 gap-6">
        <GlassCard hover={false}>
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold">Wagon Fleet</h3>
            <div className="flex gap-1">
              {(["all","available","loaded","in-transit"] as WagonFilter[]).map(f => (
                <Button key={f} size="sm" variant={filter===f?"default":"ghost"} className="h-7 text-xs capitalize"
                  onClick={() => { setFilter(f); load(f); }}>
                  {f}
                </Button>
              ))}
            </div>
          </div>
          {loading ? (
            <div className="space-y-2">{[1,2,3,4,5].map(i => <div key={i} className="h-10 rounded bg-muted/40 animate-pulse" />)}</div>
          ) : wagons.length === 0 ? (
            <p className="text-xs text-muted-foreground text-center py-8">No wagons found.</p>
          ) : (
            <div className="space-y-2">
              {wagons.map(w => (
                <button key={w._id} type="button" aria-pressed={selectedWagon?.wagonNumber === w.wagonNumber}
                  title="Show this wagon's recorded location history on the map"
                  onClick={() => setSelectedWagon(selectedWagon?.wagonNumber === w.wagonNumber ? null : w)}
                  className={`w-full text-left flex items-center gap-4 p-3 rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${selectedWagon?.wagonNumber === w.wagonNumber ? "bg-primary/10" : "bg-muted/30 hover:bg-muted/50"}`}>
                  <span className="font-mono text-xs font-semibold text-primary w-20">{w.wagonNumber}</span>
                  <span className="text-xs text-muted-foreground w-12">{mapType(w.wagonType)}</span>
                  <StatusBadge status={mapStatus(w.status)} />
                  <span className="text-sm flex-1">{w.currentLocation}</span>
                  <span className="text-xs text-muted-foreground">
                    {w.status === "available" ? "Empty" : `${w.wagonType} - ${w.capacity}T`}
                  </span>
                </button>
              ))}
            </div>
          )}
        </GlassCard>
      </div>

      <FeatureExplanation
        title="Wagon Fleet Tracking & Inventory Allocation"
        provenance="Operator-entered"
        purpose="Enables yard masters and rolling stock controllers to track inventory counts across standard Indian Railways wagon classes (BOXN, BTPN, BFKN, BOBR, BCNA), filter by operational availability status, and review station allocations."
        howItWorks={[
          "Requests wagon inventory via GET /api/wagons with optional query filtering (?status=available, ?status=assigned, ?status=in-transit).",
          "Aggregates fleet totals into operational summary counts (Total Wagons, Available, Loaded/Assigned, In-Transit).",
          "Maps rolling stock codes to standard Indian Railways wagon types (boxcar -> BOXN open, tanker -> BTPN petroleum, flatcar -> BFKN container, hopper -> BOBR bottom-discharge, gondola -> BCNA covered).",
          "Renders rolling stock records with current hub location, status badge, and payload capacity in metric tonnes.",
          "Places station-level wagon counts at their located OpenStreetMap station on a geographic map (filters: status, type, zone, fitness) and shows a selected wagon's recorded location history in time order; never animated."
        ]}
        practicalExample="A yard master at Mughalsarai (Pt. Deen Dayal Upadhyaya Junction) filters available rolling stock to locate 58 empty BOXN wagons for an urgent thermal coal rake loading at Sonnagar. The list reveals 62 empty wagons stationed across siding tracks 4 through 7."
        dataSources={[
          "MongoDB wagons collection (300 provisioned rolling stock documents with wagonNumber, wagonType, capacity, currentLocation, status)",
          "Express API endpoints: GET /api/wagons and batch CSV import endpoint: POST /api/wagons/import",
          "Located OpenStreetMap stations and mapped track (AFIS extract, ODbL)"
        ]}
        algorithmsAndTech={[
          "MongoDB indexed query filtering on status and currentLocation",
          "Type-mapping dictionary for Indian Railways rolling stock classifications",
          "CSV bulk parser with schema validation for wagon fleet onboarding"
        ]}
        operationalBenefits={[
          "Prevents rake formation delays caused by searching for misplaced rolling stock",
          "Accelerates empty wagon repatriation to high-demand mining and industrial sidings",
          "Provides visibility into maintenance backlogs and idle yard dwell times"
        ]}
        implementationStatus="Operator-entered & Database-backed: 300 real wagon records reside in MongoDB Atlas. Positions represent operator-logged yard locations (liveTracking: null), with no simulated GPS tracks or unverified FOIS hardware feeds."
      />
    </div>
  );
}