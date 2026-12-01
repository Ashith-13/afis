import { useState, useEffect, useCallback } from "react";
import { Brain, ArrowRight, Calendar, Loader2, CheckCircle2, AlertCircle, RotateCcw } from "lucide-react";
import { GlassCard } from "@/components/shared/GlassCard";
import { AIInsightBanner } from "@/components/shared/AIInsightBanner";
import { LazyStationPickerMap } from "@/components/map/LazyMaps";
import { FeatureExplanation } from "@/components/shared/FeatureExplanation";
import { StatusBadge } from "@/components/shared/StatusBadge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select, SelectContent, SelectItem,
  SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import API from "@/api/axiosConfig";

const STATIONS = [
  "Mumbai","Delhi","Chennai","Bengaluru","Kolkata","Hyderabad",
  "Ahmedabad","Pune","Jaipur","Surat","Nagpur","Lucknow",
  "Patna","Varanasi","Mysuru","Coimbatore","Bhubaneswar",
  "Vijayawada","Solapur","Nashik","Chandigarh","Agra",
];
const COMMODITIES = [
  { value:"Steel",      label:"Steel Coils" },
  { value:"Coal",       label:"Coal"         },
  { value:"Cement",     label:"Cement"       },
  { value:"Petroleum",  label:"Petroleum"    },
  { value:"Fertilizer", label:"Fertilizer"   },
  { value:"Grains",     label:"Grains"       },
  { value:"Containers", label:"Containers"   },
];

const MAX_BOOKING_QUANTITY = 100000;

const HANDLING_OPTIONS = [
  { value: "covered-wagon",         label: "Covered wagon" },
  { value: "moisture-protection",   label: "Moisture protection" },
  { value: "hazardous-goods",       label: "Hazardous goods" },
  { value: "temperature-sensitive", label: "Temperature sensitive" },
  { value: "fragile",               label: "Fragile" },
  { value: "over-dimensional",      label: "Over-dimensional" },
  { value: "bagged",                label: "Bagged" },
  { value: "bulk-loose",            label: "Bulk / loose" },
];

interface WagonOption { wagonType: string; payloadTonnes: number; payloadSource: string; wagonsRequired: number; availableNow: number; }
interface WagonEstimate { recommended: WagonOption | null; options: WagonOption[]; notes: string[]; }
interface TariffEstimate { totalEstimatedCost: number; rateVersion: string; distanceKm: number; distanceSource: string; isEstimatedFallback: boolean; }

export default function FreightBooking() {
  const [source,     setSource]     = useState("");
  const [destination,setDest]       = useState("");
  const [commodity,  setCommodity]  = useState("");
  const [quantity,   setQuantity]   = useState("");
  const [date,       setDate]       = useState("");
  const [requiredBy, setRequiredBy] = useState("");
  const [priority,   setPriority]   = useState("");
  const [handling,   setHandling]   = useState<string[]>([]);
  const [instructions, setInstructions] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [wagonEst,   setWagonEst]   = useState<WagonEstimate | null>(null);
  const [tariff,     setTariff]     = useState<TariffEstimate | null>(null);

  const [stations,     setStations] = useState<string[]>(STATIONS);
  const [route,        setRoute]    = useState<any>(null);
  const [routeLoading, setRouteLoad]= useState(false);
  const [routeErr,     setRouteErr] = useState("");
  const [apiOk,        setApiOk]    = useState<boolean|null>(null);

  const [history,        setHistory]        = useState<any[]>([]);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError,   setHistoryError]   = useState<string | null>(null);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const { data } = await API.get("/freight/my-requests?limit=50");
      setHistory(data.data?.requests || []);
    } catch (err: any) {
      console.error("Failed to load booking history:", err);
      setHistoryError(err.response?.data?.message || "Failed to load booking history.");
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  // All 6 fields must be filled before submit is enabled
  const todayISO = new Date().toISOString().split("T")[0];

  const isFormComplete =
    !!source &&
    !!destination &&
    !!commodity &&
    Number.isSafeInteger(Number(quantity)) &&
    Number(quantity) >= 1 &&
    Number(quantity) <= MAX_BOOKING_QUANTITY &&
    !!date &&
    date >= todayISO &&
    !!requiredBy &&
    requiredBy >= date &&
    !!priority;

  const quantityValid = Number.isSafeInteger(Number(quantity)) && Number(quantity) >= 1 && Number(quantity) <= MAX_BOOKING_QUANTITY;

  // Wagons needed, sized from fleet records, so the customer never has to work it out
  useEffect(() => {
    if (!commodity || !quantityValid) { setWagonEst(null); return; }
    let cancelled = false;
    const t = setTimeout(() => {
      API.get("/freight/wagon-requirement", { params: { commodity, quantity: Number(quantity), unit: "tonnes" } })
        .then(({ data }) => { if (!cancelled) setWagonEst(data.data.wagonRequirement); })
        .catch(() => { if (!cancelled) setWagonEst(null); });
    }, 300);
    return () => { cancelled = true; clearTimeout(t); };
  }, [commodity, quantity, quantityValid]);

  // Indicative tariff from the backend estimate engine (AFIS rate table, not an official tariff)
  useEffect(() => {
    if (!source || !destination || source === destination || !commodity || !quantityValid) { setTariff(null); return; }
    let cancelled = false;
    const t = setTimeout(() => {
      API.post("/freight/estimate-cost", { commodityType: commodity, sourceStation: source, destinationStation: destination, quantity: Number(quantity), unit: "tonnes" })
        .then(({ data }) => { if (!cancelled) setTariff(data.data); })
        .catch(() => { if (!cancelled) setTariff(null); });
    }, 300);
    return () => { cancelled = true; clearTimeout(t); };
  }, [source, destination, commodity, quantity, quantityValid]);

  const toggleHandling = (value: string, on: boolean) =>
    setHandling(prev => on ? Array.from(new Set([...prev, value])) : prev.filter(v => v !== value));

  // Test API connectivity and load dynamic stations on mount
  useEffect(() => {
    API.get("/routes")
      .then(() => setApiOk(true))
      .catch(() => setApiOk(false));

    API.get("/routes/stations/coordinates")
      .then(({ data }) => {
        if (data.data?.stations && Array.isArray(data.data.stations)) {
          const names: string[] = data.data.stations.map((s: any) => s.name || s.stationCode).filter(Boolean);
          if (names.length > 0) {
            const merged = Array.from(new Set([...STATIONS, ...names]));
            setStations(merged);
          }
        }
      })
      .catch(() => {});

    loadHistory();
  }, [loadHistory]);

  // A station chosen on the map (located AFIS stations only) fills the same fields as the lists.
  const pickOnMap = (role: "origin" | "destination", name: string) => {
    if ((role === "origin" && name === destination) || (role === "destination" && name === source)) return;
    setStations((cur) => (cur.includes(name) ? cur : [...cur, name]));
    if (role === "origin") setSource(name);
    else setDest(name);
  };

  // Auto-fetch route whenever both stations are set
  useEffect(() => {
    if (!source || !destination || source === destination) {
      setRoute(null);
      setRouteErr("");
      return;
    }
    let cancelled = false;
    setRouteLoad(true);
    setRoute(null);
    setRouteErr("");

    API.post("/routes/optimize", { source, destination, trafficFactor: 1.0 })
      .then(({ data }) => { if (!cancelled) setRoute(data.data); })
      .catch((err) => {
        if (!cancelled) {
          setRouteErr(err.response?.data?.message || err.message || "Route fetch failed");
        }
      })
      .finally(() => { if (!cancelled) setRouteLoad(false); });

    return () => { cancelled = true; };
  }, [source, destination]);

  const handleSubmit = async () => {
    // Individual field validation with specific messages
    if (!source) {
      toast.error("Missing field", { description: "Please select a source station." });
      return;
    }
    if (!destination) {
      toast.error("Missing field", { description: "Please select a destination." });
      return;
    }
    if (source === destination) {
      toast.error("Invalid route", { description: "Source and destination cannot be the same." });
      return;
    }
    if (!commodity) {
      toast.error("Missing field", { description: "Please select a commodity type." });
      return;
    }
    if (
      !quantity ||
      !Number.isSafeInteger(Number(quantity)) ||
      Number(quantity) < 1 ||
      Number(quantity) > MAX_BOOKING_QUANTITY
    ) {
      toast.error("Invalid quantity", {
        description: "Please enter a whole-number quantity between 1 and 100,000 MT.",
      });
      return;
    }
    if (!date) {
      toast.error("Missing field", {
        description: "Please select a preferred date.",
      });
      return;
    }
    
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    
    const selectedDate = new Date(`${date}T00:00:00`);
    
    if (selectedDate < today) {
      toast.error("Invalid date", {
        description: "Preferred date cannot be in the past.",
      });
      return;
    }
    if (!requiredBy || requiredBy < date) {
      toast.error("Invalid delivery date", {
        description: "Required delivery date must be on or after the preferred dispatch date.",
      });
      return;
    }
    if (!priority) {
      toast.error("Missing field", { description: "Please select a priority level." });
      return;
    }

    setSubmitting(true);
    try {
      const { data } = await API.post("/freight/book", {
        commodityType:      commodity,
        sourceStation:      source,
        destinationStation: destination,
        quantity:           Number(quantity),
        unit:               "tonnes",
        preferredDate: date,
        requiredDeliveryDate: requiredBy,
        handlingRequirements: handling,
        specialInstructions:  instructions.trim() || undefined,
        priority:           priority,
      }, { headers: { "Idempotency-Key": `book-${Date.now()}-${Math.round(performance.now())}` } });
      const freight = data.data.freight;
      const ref = freight.bookingRef || `REQ-${freight._id.slice(-6).toUpperCase()}`;
      toast.success("Booking request submitted", {
        description: `Booking ${ref} created. Pending planner review.`,
      });
      setSource(""); setDest(""); setCommodity("");
      setQuantity(""); setDate(""); setRequiredBy(""); setPriority("");
      setHandling([]); setInstructions("");
      setRoute(null);
      loadHistory();
    } catch (err: any) {
      toast.error("Booking failed", {
        description: err.response?.data?.message || "Please try again.",
      });
    } finally {
      setSubmitting(false);
    }
  };

  // Route panel content
  const renderRoutePanel = () => {
    if (apiOk === false) {
      return (
        <div className="flex items-start gap-2 p-3 rounded-lg bg-destructive/10 border border-destructive/20 text-xs text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">Backend not reachable</p>
            <p className="text-muted-foreground mt-0.5">
              Make sure <code>afis-backend</code> is running on port 5001 and
              <code>routeRoutes.ts</code> uses <code>requireAny</code>.
            </p>
          </div>
        </div>
      );
    }

    if (!source || !destination) {
      return (
        <div className="space-y-3 text-sm">
          <div className="flex justify-between"><span className="text-muted-foreground">Best Route</span><span className="font-medium text-xs">—</span></div>
          <div className="flex justify-between"><span className="text-muted-foreground">Est. Cost</span><span className="font-mono text-primary font-semibold">—</span></div>
          <div className="flex justify-between"><span className="text-muted-foreground">Est. Time</span><span className="font-mono">—</span></div>
          <div className="flex justify-between"><span className="text-muted-foreground">Wagons Needed</span><span className="font-mono">{wagonEst?.recommended ? `${wagonEst.recommended.wagonsRequired} × ${wagonEst.recommended.wagonType}` : "—"}</span></div>
          <p className="text-xs text-muted-foreground text-center pt-3 border-t border-border/40">
            ↑ Select <strong>Source</strong> &amp; <strong>Destination</strong> above for real AI route
          </p>
        </div>
      );
    }

    if (routeLoading) {
      return (
        <div className="space-y-3">
          <p className="text-xs text-primary animate-pulse flex items-center gap-2">
            <Loader2 className="h-3 w-3 animate-spin" />
            Computing optimal route: {source} → {destination}…
          </p>
          {[1,2,3,4].map(i => <div key={i} className="h-5 rounded bg-muted/60 animate-pulse" />)}
        </div>
      );
    }

    if (routeErr) {
      return (
        <div className="space-y-2">
          <div className="flex items-start gap-2 p-3 rounded-lg bg-destructive/10 border border-destructive/20 text-xs text-destructive">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Route error</p>
              <p className="text-muted-foreground mt-0.5">{routeErr}</p>
            </div>
          </div>
        </div>
      );
    }

    if (route) {
      const path  = route.route.optimizedPath;
      const cost  = tariff ? `₹${Math.round(tariff.totalEstimatedCost).toLocaleString("en-IN")}` : "—";
      const time  = `${route.optimization.estimatedTimeHours}h`;
      const dist  = `${route.route.totalDistance} km`;
      const stops = route.optimization.stops;
      const basis = route.optimization.pathFound ? "Shortest network path" : "No network path found";
      const wagons = wagonEst?.recommended;

      return (
        <div className="space-y-3 text-sm">
          <div className="flex items-center gap-1.5 text-xs text-success mb-1">
            <CheckCircle2 className="h-3.5 w-3.5" />
            <span className="font-semibold">Route computed from live backend</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-muted-foreground shrink-0">Best Route</span>
            <span className="font-medium text-xs text-right leading-snug">
              {path.map((n: any) => n.station).join(" → ")}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">Est. Cost</span>
            <span className="font-mono text-primary font-semibold">{cost}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">Est. Time</span>
            <span className="font-mono">{time}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">Distance</span>
            <span className="font-mono">{dist}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">Stops</span>
            <span className="font-mono">{stops}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">Basis</span>
            <span className="text-xs text-right">{basis}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">Wagons Needed</span>
            <span className="font-mono">{wagons ? `${wagons.wagonsRequired} × ${wagons.wagonType}` : "—"}</span>
          </div>
          {wagons && (
            <p className="text-xs text-muted-foreground">
              {wagons.payloadTonnes} t per wagon ({wagons.payloadSource === "fleet-records" ? "from fleet records" : "reference table"});
              {" "}{wagons.availableNow} recorded as available now.
            </p>
          )}
          {tariff && (
            <p className="text-xs text-muted-foreground">
              Cost is indicative (AFIS rate table {tariff.rateVersion}), not an official Indian Railways tariff.
            </p>
          )}
          <div className="pt-3 border-t border-border/40">
            <p className="text-xs text-muted-foreground font-medium mb-2">Optimized path:</p>
            <div className="space-y-1.5">
              {path.map((node: any, i: number) => {
                const isEndpoint = i === 0 || i === path.length - 1;
                return (
                  <div key={i} className="flex items-center gap-2 text-xs">
                    <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${isEndpoint ? "bg-primary" : "bg-muted-foreground"}`} />
                    <span className={isEndpoint ? "text-foreground font-semibold" : "text-muted-foreground"}>
                      {node.station}
                    </span>
                    {node.distanceFromPrevious > 0 && (
                      <span className="ml-auto text-muted-foreground tabular-nums">
                        +{node.distanceFromPrevious} km
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      );
    }

    return null;
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Freight Booking</h1>
          <p className="text-sm text-muted-foreground">Submit new freight transportation requests</p>
        </div>
        <AIInsightBanner compact />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <GlassCard className="lg:col-span-2" hover={false}>
          <h3 className="text-sm font-semibold mb-6">New Booking Request</h3>

          {apiOk !== null && (
            <div className={`flex items-center gap-1.5 text-xs mb-4 ${apiOk ? "text-success" : "text-destructive"}`}>
              <span className={`h-1.5 w-1.5 rounded-full ${apiOk ? "bg-success animate-pulse" : "bg-destructive"}`} />
              {apiOk ? "Backend connected — AI route live" : "Backend not reachable — check afis-backend"}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="kpi-label">Source Station <span className="text-destructive">*</span></label>
              <Select value={source} onValueChange={setSource}>
                <SelectTrigger><SelectValue placeholder="Select source station" /></SelectTrigger>
                <SelectContent>
                  {stations.map(s => (
                    <SelectItem key={s} value={s} disabled={s === destination}>{s}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <label className="kpi-label">Destination <span className="text-destructive">*</span></label>
              <Select value={destination} onValueChange={setDest}>
                <SelectTrigger><SelectValue placeholder="Select destination" /></SelectTrigger>
                <SelectContent>
                  {stations.map(s => (
                    <SelectItem key={s} value={s} disabled={s === source}>{s}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <label className="kpi-label">Commodity <span className="text-destructive">*</span></label>
              <Select value={commodity} onValueChange={setCommodity}>
                <SelectTrigger><SelectValue placeholder="Select commodity" /></SelectTrigger>
                <SelectContent>
                  {COMMODITIES.map(c => (
                    <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <label className="kpi-label">Quantity (MT) <span className="text-destructive">*</span></label>
              <Input
                type="number"
                placeholder="e.g., 2400"
                min={1}
                max={MAX_BOOKING_QUANTITY}
                value={quantity}
                onChange={e => setQuantity(e.target.value)}
              />
            </div>

            <div className="space-y-2">
              <label className="kpi-label">Preferred Date <span className="text-destructive">*</span></label>
              <div className="relative">
                <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  type="date"
                  className="pl-10"
                  min={new Date().toISOString().split("T")[0]}
                  value={date}
                  onChange={e => setDate(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-2">
              <label className="kpi-label" htmlFor="required-by">Required Delivery Date <span className="text-destructive">*</span></label>
              <div className="relative">
                <Calendar className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  id="required-by"
                  type="date"
                  className="pl-10"
                  min={date || todayISO}
                  value={requiredBy}
                  onChange={e => setRequiredBy(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-2">
              <label className="kpi-label">Priority <span className="text-destructive">*</span></label>
              <Select value={priority} onValueChange={setPriority}>
                <SelectTrigger><SelectValue placeholder="Select priority" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="Critical">Critical</SelectItem>
                  <SelectItem value="High">High</SelectItem>
                  <SelectItem value="Medium">Medium</SelectItem>
                  <SelectItem value="Low">Low</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2 md:col-span-2">
              <span className="kpi-label">Handling Requirements</span>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                {HANDLING_OPTIONS.map(opt => (
                  <label key={opt.value} className="flex items-center gap-2 text-xs cursor-pointer">
                    <Checkbox
                      checked={handling.includes(opt.value)}
                      onCheckedChange={(v) => toggleHandling(opt.value, v === true)}
                    />
                    {opt.label}
                  </label>
                ))}
              </div>
            </div>

            <div className="space-y-2 md:col-span-2">
              <label className="kpi-label" htmlFor="special-instructions">Special Instructions</label>
              <Textarea
                id="special-instructions"
                rows={2}
                maxLength={500}
                placeholder="e.g., loading siding, consignee contact"
                value={instructions}
                onChange={e => setInstructions(e.target.value)}
              />
            </div>
          </div>

          <div className="mt-6 flex items-center justify-between">
            {/* Progress hint */}
            <p className="text-xs text-muted-foreground">
              {isFormComplete
                ? <span className="text-success flex items-center gap-1"><CheckCircle2 className="h-3 w-3" /> All fields complete</span>
                : `${[source,destination,commodity,quantity,date,requiredBy,priority].filter(Boolean).length} / 7 required fields filled`}
            </p>
            {/* Submit button — disabled until ALL 7 required fields are filled */}
            <Button
              size="lg"
              onClick={handleSubmit}
              disabled={submitting || !isFormComplete}
            >
              {submitting
                ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Submitting...</>
                : <>Submit Booking <ArrowRight className="ml-2 h-4 w-4" /></>}
            </Button>
          </div>
        </GlassCard>

        <div className="space-y-4">
          <GlassCard hover={false}>
            <div className="flex items-center gap-2 mb-4">
              <Brain className="h-4 w-4 text-primary" />
              <h3 className="text-sm font-semibold">AI Route Suggestion</h3>
              {routeLoading && <Loader2 className="ml-auto h-3 w-3 animate-spin text-primary" />}
            </div>
            {renderRoutePanel()}
          </GlassCard>

          <GlassCard className="p-0 overflow-hidden" hover={false}>
            <div className="p-3 border-b border-border/50">
              <span className="text-xs font-semibold">Origin &amp; Destination Map</span>
            </div>
            <div className="p-3">
              <LazyStationPickerMap source={source} destination={destination} onPick={pickOnMap} />
            </div>
          </GlassCard>
        </div>
      </div>

      {/* Booking History */}
      <GlassCard hover={false}>
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="text-sm font-semibold">Booking History</h3>
            <p className="text-xs text-muted-foreground mt-0.5">Your previously submitted freight booking requests</p>
          </div>
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs"
            onClick={loadHistory}
            disabled={historyLoading}
          >
            <RotateCcw className={`mr-1 h-3 w-3 ${historyLoading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>

        {historyLoading ? (
          <div className="space-y-2">
            {[1, 2, 3].map(i => <div key={i} className="h-10 rounded bg-muted/40 animate-pulse" />)}
          </div>
        ) : historyError ? (
          <div className="p-4 rounded-lg bg-destructive/10 border border-destructive/20 text-xs text-destructive flex items-center justify-between">
            <span>{historyError}</span>
            <Button size="sm" variant="ghost" className="h-6 text-xs" onClick={loadHistory}>Retry</Button>
          </div>
        ) : history.length === 0 ? (
          <div className="py-8 text-center text-muted-foreground text-sm">
            No freight bookings submitted yet. Complete the form above to book your first consignment.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-xs text-muted-foreground uppercase tracking-wider border-b border-border/50">
                  <th className="text-left py-2 pr-4">Reference ID</th>
                  <th className="text-left py-2 pr-4">Route</th>
                  <th className="text-left py-2 pr-4">Commodity</th>
                  <th className="text-left py-2 pr-4">Quantity</th>
                  <th className="text-left py-2 pr-4">Dispatch Date</th>
                  <th className="text-left py-2 pr-4">Booked On</th>
                  <th className="text-left py-2">Status</th>
                </tr>
              </thead>
              <tbody>
                {history.map((item) => (
                  <tr key={item._id} className="border-b border-border/30 last:border-0 hover:bg-muted/20 transition-colors">
                    <td className="py-3 pr-4 font-mono text-xs font-semibold text-primary">
                      {item.bookingRef || `REQ-${item._id.slice(-6).toUpperCase()}`}
                    </td>
                    <td className="py-3 pr-4 font-medium text-xs">
                      {item.sourceStation} → {item.destinationStation}
                    </td>
                    <td className="py-3 pr-4 text-xs">
                      {item.commodityType}
                    </td>
                    <td className="py-3 pr-4 font-mono text-xs">
                      {Number(item.quantity).toLocaleString("en-IN")} {item.unit || "tonnes"}
                    </td>
                    <td className="py-3 pr-4 text-xs text-muted-foreground">
                      {item.preferredDate ? new Date(item.preferredDate).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—"}
                    </td>
                    <td className="py-3 pr-4 text-xs text-muted-foreground">
                      {item.createdAt ? new Date(item.createdAt).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—"}
                    </td>
                    <td
                      className="py-3"
                      title={item.status === "rejected" && item.operatorNotes ? `Rejection reason: ${item.operatorNotes}` : undefined}
                    >
                      <StatusBadge status={item.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </GlassCard>

      <FeatureExplanation
        title="Freight Booking & AI Route Estimation"
        provenance="Derived"
        purpose="Enables industrial consignors to submit freight booking indents with automated topological route estimation, distance calculation, transit duration estimation, and required wagon computation before operational approval."
        howItWorks={[
          "Consignor selects origin and destination terminals from 22 major Indian freight hubs, commodity type, tonnage (capped at 100,000 MT), target dispatch date, and operational priority.",
          "Client queries Dijkstra shortest-path route calculation (POST /api/routes/calculate) against the topological rail network graph (hubs.json).",
          "System estimates transit hours based on network distance and standard Indian Railways freight speed profile (45 km/h avg).",
          "Wagons needed are computed by GET /api/freight/wagon-requirement for wagon types compatible with the commodity, using the median recorded capacity of those wagons in the fleet (or a labelled reference payload when the fleet has none).",
          "The indicative cost comes from POST /api/freight/estimate-cost (AFIS configurable rate table, not an official Indian Railways tariff).",
          "On submission, POST /api/freight/book validates dispatch and required delivery dates, handling requirements and instructions, stores a wagon-requirement snapshot, and creates a pending booking with an AFIS-YYMMDD-XXXXXXC reference."
        ]}
        practicalExample="A steel manufacturer in Bhubaneswar books 3,500 tonnes of Steel Coils to Bengaluru. The system computes the rail path on the AFIS network graph, sizes the wagon requirement from the recorded capacity of compatible flat wagons in the fleet, shows an indicative cost, and records the indent as 'Pending' awaiting divisional controller review."
        dataSources={[
          "Static configuration hubs.json (23 railway hub nodes and 33 configured corridors)",
          "MongoDB freightrequests collection (persists consignment metadata, tonnage, commodity, status, timestamps, customer ID)",
          "Express API endpoints: POST /api/routes/calculate and POST /api/freight/book"
        ]}
        algorithmsAndTech={[
          "Dijkstra's single-source shortest path algorithm on network graph with configured corridor distances",
          "Velocity estimation model (v = 45 km/h) with route curvature adjustment",
          "Wagon requirement: ceil(Quantity / median recorded payload of compatible wagon type)",
          "Mongoose ODM with schema-level validation (tonnage capped at 100,000 MT, date validation)"
        ]}
        operationalBenefits={[
          "Eliminates manual distance lookups and provides instant transit estimates to industrial shippers",
          "Standardizes indent creation with automatic wagon requirement sizing",
          "Prevents erroneous bookings through strict payload and date validation",
          "Automates handover from commercial booking directly into divisional operations queues"
        ]}
        implementationStatus="Derived & Database-backed: Route distances and transit times are dynamically calculated via topological Dijkstra algorithm on real rail network coordinates. Submitted indents are persisted directly into MongoDB Atlas and queued for operational dispatch."
      />
    </div>
  );
}