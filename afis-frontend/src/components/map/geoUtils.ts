/** Pure helpers shared by the map layers (no Leaflet import, unit-testable). */

export interface Category { key: string; label: string; color: string }

export const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export const visibleSum = (counts: Record<string, number>, keys: Iterable<string>) => {
  let n = 0;
  for (const k of keys) n += counts[k] || 0;
  return n;
};

export const addCounts = (list: Record<string, number>[], keys: string[]) =>
  Object.fromEntries(keys.map((k) => [k, list.reduce((n, c) => n + (c[k] || 0), 0)])) as Record<string, number>;

/** conic-gradient ring showing each visible category's share. */
export function categoryRing(counts: Record<string, number>, categories: Category[], enabled: ReadonlySet<string>): string {
  const visible = categories.filter((c) => enabled.has(c.key) && counts[c.key]);
  const total = visible.reduce((n, c) => n + counts[c.key], 0);
  if (!total) return "hsl(var(--muted))";
  let at = 0;
  const stops = visible.map((c) => {
    const end = at + (counts[c.key] / total) * 360;
    const stop = `${c.color} ${at.toFixed(1)}deg ${end.toFixed(1)}deg`;
    at = end;
    return stop;
  });
  return `conic-gradient(${stops.join(", ")})`;
}

/**
 * Greedy clustering in screen pixels: a point joins the first group whose seed is within `radius`.
 * Points are taken in descending weight so the larger station seeds the group.
 */
export function clusterByPixels<T extends { x: number; y: number; weight: number }>(points: T[], radius: number): T[][] {
  const groups: { seed: T; members: T[] }[] = [];
  for (const p of [...points].sort((a, b) => b.weight - a.weight)) {
    const g = groups.find((c) => Math.hypot(c.seed.x - p.x, c.seed.y - p.y) <= radius);
    if (g) g.members.push(p);
    else groups.push({ seed: p, members: [p] });
  }
  return groups.map((g) => g.members);
}

const toRad = (d: number) => (d * Math.PI) / 180;
/** Great-circle distance in km between [lon, lat] points. */
export function haversineKm(a: [number, number], b: [number, number]) {
  const dLat = toRad(b[1] - a[1]);
  const dLon = toRad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.sqrt(h));
}

/** The [lon, lat] point at `fraction` (0–1) of a line's length; used only for labelled simulations. */
export function pointAlong(coords: [number, number][], fraction: number): [number, number] | null {
  if (!coords.length) return null;
  if (coords.length === 1) return coords[0];
  const seg = coords.slice(1).map((c, i) => haversineKm(coords[i], c));
  const total = seg.reduce((s, d) => s + d, 0);
  let left = Math.max(0, Math.min(1, fraction)) * total;
  for (let i = 0; i < seg.length; i++) {
    if (left <= seg[i] || i === seg.length - 1) {
      const t = seg[i] ? Math.min(1, left / seg[i]) : 0;
      const [a, b] = [coords[i], coords[i + 1]];
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
    left -= seg[i];
  }
  return coords[coords.length - 1];
}

export const fmtKm = (km: number | null | undefined) => (km === null || km === undefined ? "—" : `${km.toLocaleString("en-IN", { maximumFractionDigits: 1 })} km`);
