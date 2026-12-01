/** Plain-language status pill for each persisted booking status (operator screens). */
export const STATUS_PILL: Record<string, { label: string; style: string }> = {
  pending: { label: "Awaiting review", style: "bg-warning/20 text-warning" },
  "info-requested": { label: "Awaiting customer (information)", style: "bg-primary/20 text-primary" },
  offered: { label: "Awaiting customer (offer)", style: "bg-primary/20 text-primary" },
  "awaiting-resources": { label: "Awaiting wagons", style: "bg-warning/20 text-warning" },
  deferred: { label: "Deferred", style: "bg-muted text-muted-foreground" },
  approved: { label: "Approved", style: "bg-success/20 text-success" },
  "in-transit": { label: "In transit", style: "bg-primary/20 text-primary" },
  delivered: { label: "Delivered", style: "bg-success/20 text-success" },
  closed: { label: "Closed", style: "bg-success/20 text-success" },
  rejected: { label: "Rejected", style: "bg-destructive/20 text-destructive" },
  cancelled: { label: "Cancelled", style: "bg-muted text-muted-foreground" },
};
