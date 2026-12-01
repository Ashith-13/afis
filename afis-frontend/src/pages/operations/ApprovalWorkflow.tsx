import { useEffect, useState, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { ArrowRight, Search } from "lucide-react";
import { GlassCard } from "@/components/shared/GlassCard";
import { AIInsightBanner } from "@/components/shared/AIInsightBanner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { FeatureExplanation } from "@/components/shared/FeatureExplanation";
import { STATUS_PILL } from "@/components/operations/statusPill";
import API from "@/api/axiosConfig";

/**
 * Railway operator inbox (first interface): incoming industrial freight requests from the database.
 * Each row shows the key facts and current status; the analysis and the decisions live in the
 * request workspace (/operations/approvals/:bookingId), opened from the row.
 */

interface RequestRow {
  _id: string;
  bookingRef?: string;
  status: string;
  quantity: number;
  unit?: string;
  commodityType?: string;
  sourceStation?: string;
  destinationStation?: string;
  priority?: string;
  requiredDeliveryDate?: string;
  requestedDispatchDate?: string | null;
  companyName?: string | null;
  outstandingAction?: string;
  missingInfo?: string[];
  exceptions?: string[];
  wagonNeed?: { wagonType: string; wagonsRequired: number } | null;
  infoRequests?: { question: string; response?: string }[];
  currentOffer?: { kind?: string; version?: number; offeredQuantity: number; offeredDispatchDate: string; response?: string; responseNote?: string };
  deliveryRecord?: { deliveredAt: string; deliveredQuantityTonnes?: number };
  deferredUntil?: string;
  urgency?: { score: number; factors: { points: number; reason: string }[] };
  userId?: { name?: string; company?: string } | string;
}

type QueueName = "review" | "awaiting-customer" | "awaiting-wagons" | "deferred" | "in-progress" | "to-close" | "exceptions" | "all";
const QUEUE_TABS: { value: QueueName; label: string }[] = [
  { value: "review", label: "Review" },
  { value: "awaiting-customer", label: "Awaiting customer" },
  { value: "awaiting-wagons", label: "Awaiting wagons" },
  { value: "deferred", label: "Deferred" },
  { value: "in-progress", label: "In progress" },
  { value: "to-close", label: "To close" },
  { value: "exceptions", label: "Exceptions" },
  { value: "all", label: "All" },
];

interface SummaryCategory { count: number; percent: number | null }
interface DecisionSummary {
  denominator: number;
  period: { days: number | null };
  categories: { approved: SummaryCategory; awaiting: SummaryCategory; rejected: SummaryCategory };
  excluded: { cancelled: number };
}

const PAGE_SIZE = 20;
const SORT_OPTIONS = [
  { value: "urgency", label: "Urgency" },
  { value: "dispatch", label: "Dispatch date" },
  { value: "required", label: "Required delivery" },
  { value: "created", label: "Newest" },
  { value: "quantity", label: "Quantity" },
];

const errMessage = (e: unknown): string =>
  (e as { response?: { data?: { message?: string } } })?.response?.data?.message || "Please try again";
const shortDate = (d: string | Date) => new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });

/** The latest customer/operator exchange, in one line. */
function latestLine(r: RequestRow): string | null {
  const lastInfo = r.infoRequests?.length ? r.infoRequests[r.infoRequests.length - 1] : null;
  if (r.status === "pending" && r.currentOffer?.response === "revision-requested") {
    return `Customer requested changes to the offer: ${r.currentOffer.responseNote || "no details given"}`;
  }
  if (r.status === "pending" && r.currentOffer?.response === "declined" && r.currentOffer.kind === "delay") {
    return `Customer declined the delayed option${r.currentOffer.responseNote ? `: ${r.currentOffer.responseNote}` : ""}`;
  }
  if (r.status === "delivered" && r.deliveryRecord) {
    const qty = typeof r.deliveryRecord.deliveredQuantityTonnes === "number" ? `, ${r.deliveryRecord.deliveredQuantityTonnes} of ${r.quantity} MT` : "";
    return `Delivered ${shortDate(r.deliveryRecord.deliveredAt)}${qty}. Ready to reconcile and close.`;
  }
  if (r.status === "info-requested" && lastInfo) return `Awaiting customer: ${lastInfo.question}`;
  if (r.status === "pending" && lastInfo?.response) return `Customer response: ${lastInfo.response}`;
  if (r.status === "offered" && r.currentOffer) {
    return r.currentOffer.kind === "delay"
      ? `Delayed option v${r.currentOffer.version ?? 1} sent: dispatch ${shortDate(r.currentOffer.offeredDispatchDate)}. Awaiting customer consent.`
      : `Offer sent: ${r.currentOffer.offeredQuantity} MT, dispatch ${shortDate(r.currentOffer.offeredDispatchDate)}. Awaiting customer.`;
  }
  if (r.status === "deferred" && r.deferredUntil) return `Deferred until ${shortDate(r.deferredUntil)}`;
  return null;
}

function Tile({ label, value, sub }: { label: string; value: React.ReactNode; sub?: string }) {
  return (
    <GlassCard hover={false} className="p-4">
      <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className="text-2xl font-mono text-foreground mt-1">{value}</div>
      {sub && <div className="text-xs text-muted-foreground mt-1">{sub}</div>}
    </GlassCard>
  );
}

export default function ApprovalWorkflow() {
  const [rows, setRows] = useState<RequestRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [queue, setQueue] = useState<QueueName>("review");
  const [search, setSearch] = useState("");
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [priority, setPriority] = useState("");
  const [sort, setSort] = useState("urgency");
  const [page, setPage] = useState(1);
  const [paging, setPaging] = useState<{ total: number; pages: number }>({ total: 0, pages: 1 });
  const [summary, setSummary] = useState<DecisionSummary | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const navigate = useNavigate();

  const load = useCallback(async () => {
    try {
      const { data } = await API.get("/operations/queue", {
        params: { queue, search: search.trim() || undefined, priority: priority || undefined, sort, page, limit: PAGE_SIZE },
      });
      setRows(data.data.items);
      setCounts(data.data.counts || {});
      setPaging({ total: data.data.total, pages: data.data.pages || 1 });
      setLoadError(null);
    } catch (e) {
      setLoadError(errMessage(e));
    } finally {
      setLoading(false);
    }
  }, [queue, search, priority, sort, page]);

  useEffect(() => {
    const t = setTimeout(load, search ? 300 : 0);
    return () => clearTimeout(t);
  }, [load, search]);

  // Any filter change starts again from page 1.
  useEffect(() => { setPage(1); }, [queue, search, priority, sort]);

  useEffect(() => {
    API.get("/operations/decision-summary", { params: { days: 30 } })
      .then(({ data }) => setSummary(data.data))
      .catch(() => setSummary(null));
  }, []);

  const refOf = (r: RequestRow) => r.bookingRef || `REQ-${r._id.slice(-4).toUpperCase()}`;
  const companyOf = (r: RequestRow) => r.companyName || (typeof r.userId === "object" ? (r.userId.company || r.userId.name) : null) || "Unknown company";
  const open = (r: RequestRow) => navigate(`/operations/approvals/${r._id}`);
  const pct = (c?: SummaryCategory) => (c && c.percent !== null ? `${c.percent}%` : "—");

  return (
    <div className="space-y-6 text-muted-foreground">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Incoming freight requests</h1>
          <p className="text-sm text-muted-foreground">AFIS Railway Operations · industrial freight requests awaiting railway decisions</p>
        </div>
        <AIInsightBanner compact />
      </div>

      <section aria-label="Request counts" className="space-y-2">
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          <Tile label="Awaiting review" value={typeof counts.review === "number" ? counts.review : "—"} sub="Now, operator decision needed" />
          <Tile label="Total requests" value={summary ? summary.denominator : "—"} sub="Created in the last 30 days" />
          <Tile label="Approved" value={summary ? summary.categories.approved.count : "—"} sub={`${pct(summary?.categories.approved)} of total`} />
          <Tile label="Rejected" value={summary ? summary.categories.rejected.count : "—"} sub={`${pct(summary?.categories.rejected)} of total`} />
          <Tile label="Exceptions" value={typeof counts.exceptions === "number" ? counts.exceptions : "—"} sub="Now, need attention" />
        </div>
        {summary && (
          <p className="text-xs">
            Live records. Total = approved {summary.categories.approved.count} + awaiting a decision {summary.categories.awaiting.count} ({pct(summary.categories.awaiting)})
            {" "}+ rejected {summary.categories.rejected.count}, by current status; {summary.excluded.cancelled} cancelled excluded.
            {" "}Historical shares, not a probability for any request.
          </p>
        )}
      </section>

      <div className="space-y-3">
        {/* Queue tabs get their own row so they never squeeze the search box on narrow screens */}
        <Tabs value={queue} onValueChange={(v) => setQueue(v as QueueName)}>
          <TabsList className="flex-wrap h-auto justify-start">
            {QUEUE_TABS.map(t => (
              <TabsTrigger key={t.value} value={t.value} className="text-xs">
                {t.label}{t.value !== "all" && typeof counts[t.value] === "number" ? ` (${counts[t.value]})` : ""}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <div className="relative flex-1 min-w-0">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              className="pl-9 h-9 text-sm"
              placeholder="Search company, request ID, commodity or station"
              aria-label="Search bookings"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="flex gap-3">
            <select aria-label="Filter by priority" value={priority} onChange={(e) => setPriority(e.target.value)}
              className="h-9 flex-1 sm:flex-none rounded-md border border-input bg-background px-2 text-sm">
              <option value="">All priorities</option>
              {["Critical", "High", "Medium", "Low"].map(p => <option key={p} value={p}>{p}</option>)}
            </select>
            <select aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value)}
              className="h-9 flex-1 sm:flex-none rounded-md border border-input bg-background px-2 text-sm">
              {SORT_OPTIONS.map(o => <option key={o.value} value={o.value}>Sort: {o.label}</option>)}
            </select>
          </div>
        </div>
      </div>

      {loadError ? (
        <GlassCard hover={false}>
          <p className="text-sm text-destructive">Could not load requests: {loadError}</p>
          <Button size="sm" variant="outline" className="mt-3" onClick={load}>Retry</Button>
        </GlassCard>
      ) : loading ? (
        <div className="space-y-3">{[1, 2, 3].map(i => <div key={i} className="h-36 rounded-xl bg-muted/40 animate-pulse" />)}</div>
      ) : rows.length === 0 ? (
        <GlassCard hover={false}>
          <p className="text-center py-12 text-muted-foreground text-sm">
            {search.trim() ? "No requests match this search in the selected queue." : "No requests in this queue."}
          </p>
        </GlassCard>
      ) : (
        <ul className="space-y-3" aria-label="Incoming requests">
          {rows.map((r, i) => {
            const pill = STATUS_PILL[r.status] || { label: r.status, style: "bg-muted text-muted-foreground" };
            const latest = latestLine(r);
            const ref = refOf(r);
            return (
              <motion.li key={r._id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.03 }}>
                <GlassCard hover={false} className="p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="text-base font-semibold text-foreground">{companyOf(r)}</h3>
                      <p className="text-xs">Request: <span className="font-mono text-primary">{ref}</span> · Priority: {r.priority || "—"}</p>
                    </div>
                    <span className={`status-badge shrink-0 ${pill.style}`}>{pill.label}</span>
                  </div>
                  <dl className="grid grid-cols-2 md:grid-cols-4 gap-x-4 gap-y-1 text-sm mt-3">
                    <div><dt className="text-xs">Commodity</dt><dd className="text-foreground">{r.commodityType} · {r.quantity} {r.unit && r.unit !== "tonnes" ? r.unit : "t"}</dd></div>
                    <div><dt className="text-xs">Route</dt><dd className="text-foreground">{r.sourceStation} → {r.destinationStation}</dd></div>
                    <div><dt className="text-xs">Preferred dispatch</dt><dd className="text-foreground">{r.requestedDispatchDate ? shortDate(r.requestedDispatchDate) : "—"}</dd></div>
                    <div><dt className="text-xs">Requested delivery</dt><dd className="text-foreground">{r.requiredDeliveryDate ? shortDate(r.requiredDeliveryDate) : "—"}</dd></div>
                  </dl>
                  <p className="mt-3 text-xs">
                    <span className="text-foreground">Next:</span> {r.outstandingAction}
                    {r.wagonNeed ? ` · needs ${r.wagonNeed.wagonsRequired} × ${r.wagonNeed.wagonType}` : ""}
                    {r.urgency ? ` · urgency ${r.urgency.score} (rule-based)` : ""}
                  </p>
                  {latest && <p className="mt-1 text-xs">{latest}</p>}
                  {(r.exceptions || []).length > 0 && (
                    <p className="mt-1 text-xs text-destructive">Exception: {(r.exceptions || []).join(" · ")}</p>
                  )}
                  {(r.missingInfo || []).length > 0 && (
                    <p className="mt-1 text-xs text-warning">Missing: {(r.missingInfo || []).join(" · ")}</p>
                  )}
                  <Button className="w-full mt-4 h-9" variant="secondary" onClick={() => open(r)} aria-label={`Open company request ${ref}`}>
                    Open company request <ArrowRight className="ml-2 h-4 w-4" />
                  </Button>
                </GlassCard>
              </motion.li>
            );
          })}
        </ul>
      )}

      {!loadError && paging.pages > 1 && (
        <nav aria-label="Queue pages" className="flex items-center justify-end gap-3 text-xs">
          <span>Page {page} of {paging.pages} · {paging.total} request(s)</span>
          <Button size="sm" variant="outline" className="h-7 text-xs" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Previous</Button>
          <Button size="sm" variant="outline" className="h-7 text-xs" disabled={page >= paging.pages} onClick={() => setPage(p => p + 1)}>Next</Button>
        </nav>
      )}

      <FeatureExplanation
        title="Incoming Freight Requests & Request Analysis"
        provenance="Database-backed"
        purpose="Gives railway operators one inbox of industrial freight requests and, per request, an evidence-based analysis to approve, wait (with customer consent) or reject."
        howItWorks={[
          "Lists requests via GET /api/operations/queue: server-side search (company, reference, commodity, station), priority filter, sorting, pagination and counts from the database.",
          "Counts and shares use GET /api/operations/decision-summary: bookings created in the last 30 days, by current status, cancelled excluded.",
          "Opening a request loads GET /api/operations/bookings/:id/workspace for that booking only: company, exact requirements, checks, timeline, recommendation and history.",
          "Decisions (approve, reject, delayed option, offer, information request, defer) run through the booking state machine with reasons, idempotency, transactions and audit logging.",
          "A delayed option needs the customer's explicit consent; consent is not approval, the operator approves when resources are confirmed.",
        ]}
        practicalExample="A controller opens the inbox, searches 'Demo Corp', and opens its coal request. The analysis shows 3 of 5 wagons at the origin and the rest two days away, so it recommends a delayed option. The controller sends it; the customer accepts waiting on the portal; when the wagons are confirmed the controller approves."
        dataSources={[
          "MongoDB freightrequests, companies, wagons, notifications and audit logs",
          "AFIS network graph (hubs.json corridors) for distances",
          "Operator-entered / imported wagon records (not FOIS/CRIS)",
        ]}
        algorithmsAndTech={[
          "Rule-based checks with pass / fail / review / not-evaluated outcomes and stated sources",
          "Nearest-first rake candidate and Dijkstra / Yen route estimates at a stated planning speed",
          "Mongoose transactions with optimistic offer versions and idempotency keys",
        ]}
        operationalBenefits={[
          "One place to see who is waiting for what",
          "Decisions explained by named evidence, never by a probability",
          "Customer consent captured before any delay is relied on",
        ]}
        implementationStatus="Database-backed. Wagon positions, train paths, siding and crew data are not connected (no FOIS/CRIS); those checks are reported as not evaluated."
      />
    </div>
  );
}
