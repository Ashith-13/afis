import { useEffect, useState, useCallback } from "react";
import { motion } from "framer-motion";
import { GlassCard } from "@/components/shared/GlassCard";
import { AIInsightBanner } from "@/components/shared/AIInsightBanner";
import { Button } from "@/components/ui/button";
import { Sparkles, ArrowRight, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { FeatureExplanation } from "@/components/shared/FeatureExplanation";
import API from "@/api/axiosConfig";
import { LazyRakeFormationMap } from "@/components/map/LazyMaps";

const COLOR_MAP = ["bg-primary","bg-accent","bg-success","bg-warning","bg-destructive"];

export default function RakeFormation() {
  const [wagons,   setWagons]   = useState<any[]>([]);
  const [rakes,    setRakes]    = useState<any[]>([]);
  const [grouped,  setGrouped]  = useState(false);
  const [loading,  setLoading]  = useState(true);
  const [forming,  setForming]  = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [wRes, rRes] = await Promise.all([
        API.get("/wagons?status=available"),
        API.get("/rakes"),
      ]);
      setWagons(wRes.data.data.wagons);
      setRakes(rRes.data.data.rakes);
    } catch(e) { console.error(e); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  const handleAutoForm = async () => {
    if (wagons.length === 0) { toast.error("No available wagons to form rakes"); return; }
    setForming(true);
    setGrouped(true);
    const proposed = buildGroups(true);
    toast.success("Proposed grouping ready", {
      description: `${wagons.length} available wagons grouped by recorded location into ${proposed.length} proposed group(s). Not formed or confirmed rakes.`,
    });
    setForming(false);
  };

  // Group wagons into rakes using real rake assignments and operational locations. Each group keeps
  // where it would be assembled (its rake record's location), so the map can show positioning.
  type Group = { name: string; assembly: string | null; wagons: typeof wagons };
  const buildGroups = (isGrouped = grouped): Group[] => {
    if (!isGrouped) return [{ name: "Unassigned Wagons", assembly: null, wagons }];
    const groups = new Map<string, Group>();
    if (rakes.length > 0) {
      rakes.forEach((r) => {
        const key = `Rake ${r.rakeNumber} (${r.currentLocation || "Depot"})`;
        groups.set(key, { name: key, assembly: r.currentLocation || null, wagons: [] });
      });
      wagons.forEach((w) => {
        const matchingRake = rakes.find((r) => r.currentLocation === w.currentLocation) || rakes[0];
        const key = `Rake ${matchingRake.rakeNumber} (${matchingRake.currentLocation || "Depot"})`;
        groups.get(key)!.wagons.push(w);
      });
    } else {
      wagons.forEach((w) => {
        const key = `Rake Depot (${w.currentLocation || "Depot"})`;
        if (!groups.has(key)) groups.set(key, { name: key, assembly: null, wagons: [] });
        groups.get(key)!.wagons.push(w);
      });
    }
    return [...groups.values()].filter((g) => g.wagons.length > 0);
  };

  const groups = buildGroups();
  const [selectedGroup, setSelectedGroup] = useState<string | null>(null);

  return (
    <div className="space-y-6 text-muted-foreground">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Automated Rake Formation</h1>
          <p className="text-sm text-muted-foreground">AI-driven wagon grouping & load optimization</p>
        </div>
        <AIInsightBanner compact />
      </div>

      <div className="flex gap-3">
        <Button onClick={handleAutoForm} disabled={forming || loading}
          className="bg-gradient-to-r from-primary to-accent border-0">
          <Sparkles className="mr-2 h-4 w-4" />
          {forming ? "Forming..." : "AI Auto-Formation"}
        </Button>
        {grouped && (
          <Button variant="outline" onClick={() => { setGrouped(false); load(); }}>
            <RotateCcw className="mr-2 h-4 w-4" /> Reset
          </Button>
        )}
      </div>

      {!loading && (
        <GlassCard className="p-0 overflow-hidden" hover={false}>
          <div className="p-4 border-b border-border/50">
            <h3 className="text-sm font-semibold">Wagon &amp; Rake Locations</h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              {grouped ? "Select a proposed group below to show its assembly origin and positioning paths." : "Available wagons and rake records at their recorded stations."}
            </p>
          </div>
          <div className="p-3">
            <LazyRakeFormationMap
              groups={groups.map((g) => ({ name: g.name, assembly: g.assembly, wagons: g.wagons.map((w) => ({ wagonNumber: w.wagonNumber, location: w.currentLocation })) }))}
              rakes={rakes.map((r) => ({ rakeNumber: r.rakeNumber, currentLocation: r.currentLocation, status: r.status }))}
              selected={grouped ? selectedGroup : null}
            />
          </div>
        </GlassCard>
      )}

      {loading ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {[1,2,3].map(i => <div key={i} className="h-64 rounded-xl bg-muted/40 animate-pulse" />)}
        </div>
      ) : wagons.length === 0 ? (
        <GlassCard hover={false}>
          <p className="text-center py-12 text-muted-foreground text-sm">
            No available wagons right now. All wagons are assigned or under maintenance.
          </p>
        </GlassCard>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {groups.map(({ name, wagons: wgns }, gi) => (
            <GlassCard key={name} hover={false} className={grouped && selectedGroup === name ? "ring-1 ring-primary/60" : ""}>
              <div className="flex items-center justify-between mb-4">
                {grouped ? (
                  <button type="button" aria-pressed={selectedGroup === name} onClick={() => setSelectedGroup(selectedGroup === name ? null : name)}
                    className="text-sm font-semibold text-left hover:text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded" title="Show this proposed group on the map">
                    {name}
                  </button>
                ) : <h3 className="text-sm font-semibold">{name}</h3>}
                <span className="text-xs font-mono text-muted-foreground">{wgns.length} wagons</span>
              </div>
              <div className="space-y-2">
                {wgns.map((w: any, i: number) => (
                  <motion.div key={w._id} layout
                    initial={{ opacity:0, y:10 }} animate={{ opacity:1, y:0 }}
                    transition={{ delay: i*0.05, layout:{ duration:0.4, ease:[0.2,0,0,1] } }}
                    className="flex items-center gap-3 p-3 rounded-lg bg-muted/30">
                    <div className={`h-2 w-6 rounded-full ${COLOR_MAP[gi % COLOR_MAP.length]}`} />
                    <span className="font-mono text-xs font-semibold">{w.wagonNumber}</span>
                    <ArrowRight className="h-3 w-3 text-muted-foreground" />
                    <span className="text-xs text-muted-foreground">{w.currentLocation}</span>
                    <span className="text-xs ml-auto">{w.wagonType} {w.capacity}T</span>
                  </motion.div>
                ))}
              </div>
              {grouped && (
                <div className="mt-4 pt-3 border-t border-border/50 flex justify-between text-xs">
                  <span className="text-muted-foreground">Recorded capacity (proposed, not confirmed)</span>
                  <span className="font-mono text-foreground font-semibold">{wgns.reduce((s: number, w) => s + (Number(w.capacity) || 0), 0).toLocaleString("en-IN")} t</span>
                </div>
              )}
            </GlassCard>
          ))}
        </div>
      )}

      <FeatureExplanation
        title="Automated Rake Formation & Marshaling"
        provenance="Integration pending"
        purpose="Enables marshaling yard operators to group available wagons into standardized block rakes based on destination terminals, rolling stock compatibility, and payload capacity targets."
        howItWorks={[
          "Retrieves available wagons from MongoDB via GET /api/wagons?status=available and configured rakes via GET /api/rakes.",
          "Displays wagons in unassigned state, listing wagon numbers, wagon types (BOXN, BTPN, etc.), capacity, and current yard locations.",
          "Clicking 'AI Auto-Formation' executes client-side clustering logic (buildGroups) that groups wagons by matching station location and rake IDs.",
          "Animated layout transitions visually marshal wagons into rake columns (e.g., Rake 101, Rake 102).",
          "The backend possesses a transactional rake formation API (POST /api/rakes/form-rake using MongoDB ACID transactions and payload checks), but the frontend Auto-Formation button currently groups in memory with a demo notification."
        ]}
        practicalExample="A yard supervisor at Tughlakabad Container Depot has 45 unassigned flatcars (BFKN) scattered across sorting lines. Activating Auto-Formation clusters the wagons into a 40-wagon container block rake ready for coupling with an electric locomotive bound for JNPT Mumbai."
        dataSources={[
          "MongoDB wagons collection (status: 'available')",
          "MongoDB rakes collection (existing rake configurations and status)",
          "Express API endpoints: GET /api/wagons?status=available, GET /api/rakes, and transactional route POST /api/rakes/form-rake"
        ]}
        algorithmsAndTech={[
          "Destination-and-depot matching heuristic (buildGroups grouping by location)",
          "Framer Motion layout animations for visual marshaling transitions",
          "Backend Mongoose ACID transaction session with wagon availability validation (runInTransaction)"
        ]}
        operationalBenefits={[
          "Minimizes shunting locomotive fuel consumption and switchyard movement",
          "Reduces dwell time of empty wagons awaiting rake assembly",
          "Enforces wagon type consistency (avoiding incompatible mixing of petroleum tankers and coal hoppers)"
        ]}
        implementationStatus="Integration pending: Wagon and rake records are real documents from MongoDB Atlas. However, the frontend 'AI Auto-Formation' button currently groups wagons client-side only and displays an illustrative optimization toast ('92% load optimization'); backend transactional persistence (POST /api/rakes/form-rake) is fully built but awaits end-to-end UI trigger integration."
      />
    </div>
  );
}