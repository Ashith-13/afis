interface StatusBadgeProps {
  status: "pending" | "approved" | "rejected" | "in-transit" | "on-time" | "delayed" | "available" | "loaded" | "critical" | "high" | "medium" | "low" | "delivered" | "info-requested" | "offered" | "deferred" | "awaiting-resources" | "cancelled" | "closed";
  dataSource?: "real-api" | "derived" | "operator-entered" | "simulated";
}

const statusStyles: Record<string, string> = {
  pending: "bg-warning/20 text-warning",
  approved: "bg-success/20 text-success",
  rejected: "bg-destructive/20 text-destructive",
  "in-transit": "bg-primary/20 text-primary",
  "on-time": "bg-success/20 text-success",
  delayed: "bg-destructive/20 text-destructive",
  available: "bg-success/20 text-success",
  loaded: "bg-primary/20 text-primary",
  critical: "bg-destructive/20 text-destructive",
  high: "bg-warning/20 text-warning",
  medium: "bg-primary/20 text-primary",
  low: "bg-muted text-muted-foreground",
  delivered: "bg-success/20 text-success",
  "info-requested": "bg-warning/20 text-warning",
  offered: "bg-primary/20 text-primary",
  deferred: "bg-muted text-muted-foreground",
  "awaiting-resources": "bg-warning/20 text-warning",
  cancelled: "bg-muted text-muted-foreground",
  closed: "bg-success/20 text-success",
};

/** Plain words for statuses whose code name is not self-explanatory. */
const STATUS_TEXT: Record<string, string> = {
  "awaiting-resources": "awaiting wagons",
};

export function StatusBadge({ status, dataSource }: StatusBadgeProps) {
  return (
    <span
      title={dataSource ? `Provenance: ${dataSource}` : undefined}
      className={`status-badge ${statusStyles[status] || "bg-muted text-muted-foreground"}`}
    >
      {STATUS_TEXT[status] || status}
    </span>
  );
}
