import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { GlassCard } from "@/components/shared/GlassCard";
import { Button } from "@/components/ui/button";
import API from "@/api/axiosConfig";
import { AllocationKpis } from "@/components/operations/allocation/AllocationKpis";
import { WagonFiltersPanel, WagonLocations } from "@/components/operations/allocation/WagonLocations";
import { InsightsPanel } from "@/components/operations/allocation/InsightsPanel";
import { DemandQueue } from "@/components/operations/allocation/DemandQueue";
import { RecommendationPanel } from "@/components/operations/allocation/RecommendationPanel";
import { AlternativesTable } from "@/components/operations/allocation/AlternativesTable";
import { ReadinessPanel } from "@/components/operations/allocation/ReadinessPanel";
import { DecisionPanel } from "@/components/operations/allocation/DecisionPanel";
import { TasksPanel } from "@/components/operations/allocation/TasksPanel";
import { wagonQuery } from "@/components/operations/allocation/derive";
import type {
  AllocationRunResult, DemandAllocation, DemandRow, Insight, InsightTask, OperationalTask, Overview, WagonFilters, WagonList,
} from "@/components/operations/allocation/types";
import { WagonAvailability } from "@/components/operations/analysis/WagonAvailability";
import { WagonPositioning } from "@/components/operations/analysis/WagonPositioning";
import { RakeFormation } from "@/components/operations/analysis/RakeFormation";
import { RouteFeasibility } from "@/components/operations/analysis/RouteFeasibility";
import { fmtWhen, freshness, stepsFromChecks } from "@/components/operations/analysis/derive";

/**
 * Wagon Allocation: recorded empty wagons, open freight demands, per-demand allocation options
 * (planning assessment per compatible type, plus OR-Tools moves), readiness, and the operator's
 * decision workflow with follow-up tasks. Every figure is loaded from the backend; selecting a
 * demand or an option only changes which server result is shown.
 */

const errMessage = (e: unknown, fallback = "Please try again"): string =>
  (e as { response?: { data?: { message?: string } } })?.response?.data?.message || fallback;

function Panel({ title, label, action, children, className = "" }: { title: string; label?: string; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <GlassCard hover={false} className={`p-5 ${className}`}>
      <section aria-label={label || title}>
        <div className="flex items-center justify-between gap-2 mb-3">
          <h2 className="text-sm font-semibold text-foreground">{title}</h2>
          {action}
        </div>
        {children}
      </section>
    </GlassCard>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="text-xs text-muted-foreground"><span className="status-badge bg-muted text-muted-foreground mr-2">Unavailable</span>{text}</p>;
}

export default function WagonAllocation() {
  const [params, setParams] = useSearchParams();
  const selectedId = params.get("demand");

  const [overview, setOverview] = useState<Overview | null>(null);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [filters, setFilters] = useState<WagonFilters>({});
  const [wagons, setWagons] = useState<WagonList | null>(null);
  const [wagonsLoading, setWagonsLoading] = useState(false);
  const [wagonsError, setWagonsError] = useState<string | null>(null);
  const [insights, setInsights] = useState<Insight[] | null>(null);
  const [insightsError, setInsightsError] = useState<string | null>(null);
  const [busyInsight, setBusyInsight] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [priority, setPriority] = useState("");
  const [sort, setSort] = useState("dispatch");
  const [page, setPage] = useState(1);
  const [queue, setQueue] = useState<{ rows: DemandRow[]; total: number; pages: number }>({ rows: [], total: 0, pages: 1 });
  const [queueLoading, setQueueLoading] = useState(false);
  const [queueError, setQueueError] = useState<string | null>(null);

  const [analysis, setAnalysis] = useState<DemandAllocation | null>(null);
  const [analysisLoading, setAnalysisLoading] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [altId, setAltId] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [runResult, setRunResult] = useState<AllocationRunResult | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [taskScope, setTaskScope] = useState<"demand" | "all">("demand");
  const [tasks, setTasks] = useState<OperationalTask[]>([]);
  const [tasksLoading, setTasksLoading] = useState(false);
  const [tasksError, setTasksError] = useState<string | null>(null);
  const [busyTask, setBusyTask] = useState<string | null>(null);
  const mapRef = useRef<HTMLDivElement>(null);
  const analysisRef = useRef<HTMLDivElement>(null);

  const loadOverview = useCallback(async () => {
    try { setOverview((await API.get("/operations/allocation/overview")).data.data); setOverviewError(null); }
    catch (e) { setOverviewError(errMessage(e)); }
  }, []);
  const loadInsights = useCallback(async () => {
    try { setInsights((await API.get("/operations/allocation/insights")).data.data.insights); setInsightsError(null); }
    catch (e) { setInsightsError(errMessage(e)); }
  }, []);
  const loadWagons = useCallback(async () => {
    setWagonsLoading(true);
    try { setWagons((await API.get(`/operations/allocation/wagons?${wagonQuery(filters)}`)).data.data); setWagonsError(null); }
    catch (e) { setWagonsError(errMessage(e)); }
    finally { setWagonsLoading(false); }
  }, [filters]);
  const loadQueue = useCallback(async () => {
    setQueueLoading(true);
    try {
      const q = new URLSearchParams({ queue: "allocation", sort, page: String(page), limit: "8" });
      if (debounced.trim()) q.set("search", debounced.trim());
      if (priority) q.set("priority", priority);
      const d = (await API.get(`/operations/queue?${q}`)).data.data;
      setQueue({ rows: d.items, total: d.total, pages: d.pages });
      setQueueError(null);
    } catch (e) { setQueueError(errMessage(e)); }
    finally { setQueueLoading(false); }
  }, [debounced, priority, sort, page]);
  const loadAnalysis = useCallback(async (keepAlt = false) => {
    if (!selectedId) { setAnalysis(null); return; }
    setAnalysisLoading(true);
    try {
      const d: DemandAllocation = (await API.get(`/operations/allocation/demands/${selectedId}`)).data.data;
      setAnalysis(d);
      setAnalysisError(null);
      setAltId((current) => {
        if (keepAlt && current && d.alternatives.some((a) => a.id === current)) return current;
        const p = d.openProposal;
        const fromProposal = p ? d.alternatives.find((a) => (p.source === "or-tools" ? a.source === "or-tools" : a.id === `type:${p.wagonType}`)) : null;
        return (fromProposal || d.alternatives.find((a) => a.recommended) || d.alternatives[0])?.id || null;
      });
    } catch (e) { setAnalysisError(errMessage(e)); setAnalysis(null); }
    finally { setAnalysisLoading(false); }
  }, [selectedId]);
  const loadTasks = useCallback(async () => {
    setTasksLoading(true);
    try {
      const q = taskScope === "demand" && selectedId ? `?bookingId=${selectedId}` : "";
      const d = (await API.get(`/operations/tasks${q}`)).data.data.tasks;
      setTasks(taskScope === "demand" && !selectedId ? [] : d);
      setTasksError(null);
    } catch (e) { setTasksError(errMessage(e)); }
    finally { setTasksLoading(false); }
  }, [taskScope, selectedId]);

  useEffect(() => { loadOverview(); loadInsights(); }, [loadOverview, loadInsights]);
  useEffect(() => { loadWagons(); }, [loadWagons]);
  useEffect(() => { const t = setTimeout(() => { setDebounced(search); setPage(1); }, 300); return () => clearTimeout(t); }, [search]);
  useEffect(() => { loadQueue(); }, [loadQueue]);
  useEffect(() => { setRunResult(null); setRunError(null); setAnalysis(null); loadAnalysis(); }, [loadAnalysis]);
  useEffect(() => { loadTasks(); }, [loadTasks]);

  const selectDemand = (id: string) => {
    setParams((p) => { const n = new URLSearchParams(p); n.set("demand", id); return n; });
    setTimeout(() => analysisRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  };
  const applyFilter = (f: WagonFilters) => {
    setFilters(f);
    mapRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const alternative = useMemo(() => analysis?.alternatives.find((a) => a.id === altId) || null, [analysis, altId]);
  const refreshAfterDecision = async () => { await Promise.all([loadAnalysis(true), loadOverview(), loadInsights(), loadQueue(), loadWagons(), loadTasks()]); };

  const act = async (fn: () => Promise<{ data: { message?: string } }>, fallback: string) => {
    setBusy(true);
    try {
      const res = await fn();
      toast.success(res.data.message || fallback, { description: "Recorded with your name and time." });
      await refreshAfterDecision();
    } catch (e) {
      toast.error("Action refused", { description: errMessage(e) });
    } finally { setBusy(false); }
  };
  const saveDraft = (note: string) => act(() => API.post(`/operations/allocation/demands/${selectedId}/proposal`, {
    alternativeId: altId, note: note || undefined, revision: analysis?.openProposal?.revision,
  }), "Allocation saved as draft");
  const approve = (note: string) => act(async () => {
    let p = analysis?.openProposal;
    if (!p) p = (await API.post(`/operations/allocation/demands/${selectedId}/proposal`, { alternativeId: altId, note: note || undefined })).data.data.proposal;
    return API.post(`/operations/allocation/proposals/${p!._id}/approve`, { revision: p!.revision, note: note || undefined });
  }, "Allocation approved");
  const reject = (reason: string) => act(() => API.post(`/operations/allocation/proposals/${analysis!.openProposal!._id}/reject`, {
    reason, revision: analysis!.openProposal!.revision,
  }), "Allocation rejected");
  const modify = (wagonIds: string[], reason: string) => act(() => (analysis?.openProposal
    ? API.put(`/operations/allocation/proposals/${analysis.openProposal._id}`, { wagonIds, revision: analysis.openProposal.revision, reason: reason || undefined })
    : API.post(`/operations/allocation/demands/${selectedId}/proposal`, { wagonIds, note: reason || undefined })), "Allocation modified");

  const runAllocation = async () => {
    if (!selectedId) return;
    setRunning(true);
    setRunError(null);
    try {
      const res = await API.post("/optimization/allocate", { requestIds: [selectedId] });
      setRunResult({ ...res.data.data, optimalityStatement: res.data.data.optimalityStatement || res.data.message });
      await loadAnalysis(true);
    } catch (e) {
      setRunResult(null);
      setRunError(`OR-Tools run failed: ${errMessage(e, "allocation service unavailable")}`);
    } finally { setRunning(false); }
  };

  const createTask = async (task: InsightTask) => {
    setBusyInsight(task.dedupeKey);
    try {
      const res = await API.post("/operations/tasks", task);
      toast.success(res.data.data.created ? "Task created" : "An open task for this already exists");
      await loadTasks();
    } catch (e) { toast.error("Task not created", { description: errMessage(e) }); }
    finally { setBusyInsight(null); }
  };
  const updateTask = async (task: OperationalTask, status: OperationalTask["status"], note?: string) => {
    setBusyTask(task._id);
    try {
      await API.put(`/operations/tasks/${task._id}/status`, { status, note, revision: task.revision });
      toast.success(`Task ${status}`);
      await loadTasks();
    } catch (e) { toast.error("Task not updated", { description: errMessage(e) }); await loadTasks(); }
    finally { setBusyTask(null); }
  };

  const plan = analysis?.plan || null;
  const rec = analysis?.recommendation || null;
  const checkOf = (id: string) => rec?.checks.find((c) => c.id === id);
  const notPlannable = rec?.planUnavailable || plan?.reason || "No planning assessment for this demand.";
  const coverage = alternative?.coverage;

  return (
    <div className="space-y-6 text-muted-foreground">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Wagon Allocation</h1>
          <p className="text-sm">Recorded empty wagons matched to open freight demands · AI-assisted, operator-decided</p>
        </div>
        <div className="text-xs text-right">
          <p>Source: AFIS wagon records · not FOIS/RMS-verified</p>
          <p>{overview ? (overview.wagonRecordsUpdatedAt ? `Latest wagon record ${fmtWhen(overview.wagonRecordsUpdatedAt)}` : "Wagon records carry no update time") : ""}</p>
        </div>
      </div>

      {overviewError ? <GlassCard hover={false}><p role="alert" className="text-sm text-red-300">Could not load the allocation summary: {overviewError}</p><Button size="sm" variant="outline" className="mt-2 text-foreground" onClick={loadOverview}>Retry</Button></GlassCard>
        : overview ? <AllocationKpis overview={overview} />
        : <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">{[1, 2, 3, 4, 5, 6].map((i) => <div key={i} className="h-20 rounded-xl bg-muted/40 animate-pulse" />)}</div>}

      {/* Two columns (map | filters over insights) on laptops; three from 1400 px. */}
      <div ref={mapRef} className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] min-[1400px]:grid-cols-[minmax(0,1.6fr)_15rem_minmax(0,1fr)] gap-6 items-start scroll-mt-4">
        <Panel title="Wagon locations (latest recorded)" label="Wagon locations" className="xl:row-span-2 min-[1400px]:row-span-1">
          <WagonLocations list={wagons} loading={wagonsLoading} error={wagonsError} />
        </Panel>
        <Panel title="Filters" label="Wagon filters panel">
          <WagonFiltersPanel facets={wagons?.facets || null} value={filters} onChange={setFilters} onReset={() => setFilters({})} />
        </Panel>
        <Panel title="AI insights & alerts" label="AI insights">
          <InsightsPanel insights={insights} loading={!insights && !insightsError} error={insightsError} onFilter={applyFilter} onDemand={selectDemand} onCreateTask={createTask} busyTask={busyInsight} />
        </Panel>
      </div>

      <div ref={analysisRef} className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-start scroll-mt-4">
        <Panel title="Open freight demands">
          <DemandQueue rows={queue.rows} total={queue.total} page={page} pages={queue.pages} loading={queueLoading} error={queueError}
            search={search} priority={priority} sort={sort} selectedId={selectedId}
            onSearch={setSearch} onPriority={(v) => { setPriority(v); setPage(1); }} onSort={(v) => { setSort(v); setPage(1); }} onPage={setPage} onSelect={selectDemand} />
        </Panel>
        <Panel title="AI allocation recommendation" label="AI allocation recommendation">
          {!selectedId ? <p className="text-xs">Select a demand to analyse its allocation.</p>
            : analysisError ? <div role="alert" className="text-xs text-red-300">Could not load this demand: {analysisError} <Button size="sm" variant="outline" className="ml-2 h-7 text-xs text-foreground" onClick={() => loadAnalysis()}>Retry</Button></div>
            : !analysis ? <div className="space-y-2" aria-busy="true">{[1, 2, 3].map((i) => <div key={i} className="h-16 rounded-lg bg-muted/40 animate-pulse" />)}</div>
            : <RecommendationPanel data={analysis} alternative={alternative} running={running} runResult={runResult} runError={runError} onRun={runAllocation} />}
        </Panel>
      </div>

      {analysis && (
        <>
          <Panel title="Alternative allocation options" label="Alternative allocation options"
            action={analysisLoading ? <span className="text-[11px]">Refreshing…</span> : undefined}>
            <AlternativesTable alternatives={analysis.alternatives} selectedId={altId} onSelect={setAltId} network={plan?.network} />
          </Panel>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
            <Panel title="Wagon availability" label="Wagon availability">
              {coverage ? <WagonAvailability coverage={coverage} others={plan?.options?.filter((o) => o.wagonType !== coverage.wagonType) || []} />
                : alternative ? <Empty text="The OR-Tools run does not assess availability by dispatch date; see its candidate wagons above." />
                : <Empty text={notPlannable} />}
            </Panel>
            <Panel title="Rake formation preview" label="Rake formation">
              {coverage && alternative ? (
                <>
                  <RakeFormation coverage={coverage} wagons={alternative.wagons} dispatchCutoff={plan?.dispatchDate || null}
                    steps={alternative.timeline?.steps || stepsFromChecks(checkOf("formation"), checkOf("loading"))} />
                  <p className="text-[11px] mt-3">Proposed rake from AFIS records ({alternative.wagons.reduce((s, w) => s + (w.capacityTonnes || 0), 0).toLocaleString("en-IN")} t recorded capacity, {coverage.wagonType} compatible with {analysis.booking.commodityType}). It is not a physically formed or confirmed rake.</p>
                </>
              ) : <Empty text={alternative ? "Rake formation is assessed for planning options only." : notPlannable} />}
            </Panel>
          </div>

          <Panel title="Wagon positioning" label="Wagon positioning">
            {alternative && alternative.wagons.length ? (
              <WagonPositioning key={`${selectedId}-${alternative.id}`} origin={plan?.origin || analysis.booking.sourceStation} wagons={alternative.wagons}
                freshness={freshness(plan?.dataTimestamps?.wagons, checkOf("positioning"))}
                network={alternative.source === "or-tools" ? alternative.network : plan?.network} />
            ) : <Empty text={alternative ? "No wagon to position for this option." : notPlannable} />}
          </Panel>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-start">
            <Panel title="Route preview" label="Route feasibility">
              <RouteFeasibility key={selectedId || ""} origin={plan?.origin || analysis.booking.sourceStation} destination={plan?.destination || analysis.booking.destinationStation}
                routes={plan?.routes || []} check={checkOf("route")} showMap network={plan?.network} />
              <p className="text-[11px] mt-2">The route depends on origin and destination only; it is the same for every allocation option.</p>
            </Panel>
            <Panel title="Delivery readiness & missing inputs" label="Delivery readiness">
              <ReadinessPanel timeline={alternative ? alternative.timeline : rec?.timeline || null} deliveryCheck={checkOf("delivery")} missing={rec?.missingData || []} />
            </Panel>
          </div>
        </>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] gap-6 items-start">
        <Panel title="Allocation decision & workflow" label="Allocation decision">
          {analysis ? <DecisionPanel data={analysis} alternative={alternative} busy={busy} onSaveDraft={saveDraft} onApprove={approve} onReject={reject} onModify={modify} />
            : <p className="text-xs">Select a demand to review and decide its allocation.</p>}
        </Panel>
        <Panel title="Tasks & follow-ups" label="Tasks and follow-ups">
          <TasksPanel tasks={tasks} loading={tasksLoading} error={tasksError} scope={taskScope} onScope={setTaskScope} onStatus={updateTask} busyId={busyTask} />
        </Panel>
      </div>
    </div>
  );
}
