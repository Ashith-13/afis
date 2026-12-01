import { useState } from "react";
import API from "@/api/axiosConfig";
import { toast } from "sonner";

interface Recommendation {
  id: string;
  title: string;
  description: string;
  impact: string;
  /** Rule-assigned priority tier from the backend (critical/high/medium/low). */
  priority: string;
  /** Only present when a model supplies a real probability; never derived from priority. */
  confidence?: number;
  type?: string;
}

interface Props {
  recommendations: Recommendation[];
  onActionComplete?: () => void;
  /** Show "Apply" (operator actions). Off for customers, who cannot execute them. */
  allowActions?: boolean;
}

export function AIRecommendationsPanel({ recommendations, onActionComplete, allowActions = true }: Props) {
  const [executing, setExecuting] = useState<string | null>(null);

  const getAction = (type?: string): string => {
    if (type === "route_optimization")  return "REROUTE";
    if (type === "approval_backlog")    return "BATCH_APPROVE";
    if (type === "wagon_reallocation")  return "REALLOCATE_WAGONS";
    if (type === "maintenance_alert")   return "SCHEDULE_MAINTENANCE";
    if (type === "demand_surge")        return "PRE_POSITION_RAKES";
    return "BATCH_APPROVE";
  };

  const handleApply = async (rec: Recommendation) => {
    setExecuting(rec.id);
    try {
      const action = getAction(rec.type);
      const res = await API.post("/ai/execute-action", {
        action,
        recommendationId: rec.id,
        params:           { description: rec.description },
      });
      const resultObj = res.data?.data?.result;
      const outcomeText = resultObj?.modifiedCount !== undefined
        ? `Database updated: ${resultObj.modifiedCount} records affected`
        : resultObj?.scheduledCount !== undefined
        ? `Scheduled maintenance for ${resultObj.scheduledCount} wagon(s)`
        : `Impact: ${rec.impact}`;

      toast.success(`Action executed: ${rec.title}`, {
        description: outcomeText,
      });
      onActionComplete?.();
    } catch (err: any) {
      toast.error("Action failed", {
        description: err.response?.data?.message || "Please try again",
      });
    } finally {
      setExecuting(null);
    }
  };

  if (recommendations.length === 0) {
    return (
      <div className="space-y-3">
        <h3 className="text-sm font-semibold">AI Recommendations</h3>
        <p className="text-xs text-muted-foreground text-center py-6">
          ✅ System operating optimally. No recommendations at this time.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <h3 className="text-sm font-semibold">AI Recommendations</h3>
      {recommendations.map((rec) => (
        <div
          key={rec.id}
          className="p-4 rounded-xl border border-primary/20 bg-primary/5 space-y-2"
        >
          <div className="flex items-start justify-between gap-2">
            <p className="text-sm font-semibold text-foreground leading-snug">{rec.title}</p>
            <span
              className="text-[11px] font-mono font-semibold text-primary shrink-0 px-2 py-0.5 rounded bg-primary/10 border border-primary/20"
              title={typeof rec.confidence === "number"
                ? "Model-supplied confidence"
                : "Priority tier assigned by operational rules (not a statistical probability)"}
            >
              {typeof rec.confidence === "number"
                ? `Confidence ${Math.round(rec.confidence)}%`
                : `Priority ${rec.priority.charAt(0).toUpperCase()}${rec.priority.slice(1)}`}
            </span>
          </div>
          <p className="text-xs text-muted-foreground">{rec.description}</p>
          <div className="flex items-center justify-between pt-1">
            <span className="text-xs text-primary font-medium">
              Impact: {rec.impact}
            </span>
            {allowActions && (
              <button
                onClick={() => handleApply(rec)}
                disabled={executing === rec.id}
                className="text-xs px-3 py-1 rounded-lg border border-border bg-card hover:bg-muted
                           text-foreground font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {executing === rec.id ? "Applying..." : "Apply"}
              </button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}