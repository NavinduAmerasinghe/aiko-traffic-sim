/**
 * The incident estimate, the same rules as incident_impact/04_estimate.py: the K most similar past incidents of the
 * same link and group, ranked by distance band, time period, day type and direction, then the median and quartiles
 * of their measured outcomes. Nothing is fitted here.
 */
import type { IncidentData, IncidentLink, IncidentQuery, PastIncident } from "@/types/incident";

const LAT0 = 61.4; // as in 01_events.py

export function xy(lat: number, lon: number): [number, number] {
  return [lon * 111.32 * Math.cos((LAT0 * Math.PI) / 180), lat * 110.57];
}

/** Position of a point along the station chain: km from the first station and distance from the chain. */
export function projectOnChain(link: IncidentLink, lat: number, lon: number): { chainKm: number; offKm: number } {
  const [px, py] = xy(lat, lon);
  let best = { chainKm: NaN, offKm: Infinity };
  const st = link.stations;
  for (let i = 0; i + 1 < st.length; i++) {
    const [x1, y1] = xy(st[i].lat, st[i].lon);
    const [x2, y2] = xy(st[i + 1].lat, st[i + 1].lon);
    const dx = x2 - x1;
    const dy = y2 - y1;
    const l2 = dx * dx + dy * dy;
    const u = l2 ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / l2)) : 0;
    const d = Math.hypot(px - (x1 + u * dx), py - (y1 + u * dy));
    if (d < best.offKm) best = { chainKm: st[i].chain_km + u * (st[i + 1].chain_km - st[i].chain_km), offKm: d };
  }
  return best;
}

/** Nearest point on the drawn road (for snapping a click), or null when the road is not drawn there. */
export function snapToRoad(link: IncidentLink, lat: number, lon: number): [number, number] | null {
  const [px, py] = xy(lat, lon);
  let best: [number, number] | null = null;
  let bestD = Infinity;
  for (const line of link.road) {
    for (const [la, lo] of line) {
      const [x, y] = xy(la, lo);
      const d = Math.hypot(x - px, y - py);
      if (d < bestD) {
        bestD = d;
        best = [la, lo];
      }
    }
  }
  return bestD <= 1.0 ? best : null;
}

/** The station traffic reaches before the incident (upstream) and its distance. TMS direction 1 = increasing km. */
export function upstreamStation(link: IncidentLink, chainKm: number, direction: 1 | 2) {
  const st = link.stations;
  const up = direction === 1 ? [...st].reverse().find((s) => s.chain_km <= chainKm) : st.find((s) => s.chain_km > chainKm);
  const down = direction === 1 ? st.find((s) => s.chain_km > chainKm) : [...st].reverse().find((s) => s.chain_km <= chainKm);
  return { up, down, distKm: up ? Math.abs(chainKm - up.chain_km) : null };
}

export function periodOf(data: IncidentData, hour: number): string {
  return data.estimator.periods.find(([a, b]) => hour >= a && hour < b)?.[2] ?? "day";
}

export function distBandOf(data: IncidentData, km: number | null): string {
  if (km == null) return "unknown";
  return data.estimator.dist_bands.find(([a, b]) => km > a - 1e-9 && km <= b)?.[2] ?? "over 5 km";
}

/** pandas' default quantile (linear interpolation). */
function quantile(values: number[], p: number): number | null {
  const v = values.filter((x) => x != null && Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const pos = (v.length - 1) * p;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return Math.round((v[lo] + (v[hi] - v[lo]) * (pos - lo)) * 10) / 10;
}

export interface Spread {
  median: number | null;
  p25: number | null;
  p75: number | null;
}

export interface Summary {
  n: number;
  impactProbability: number | null;
  congestionProbability: number | null;
  speedDrop: Spread;
  duration: Spread;
  durationIfImpact: number | null;
  speedDropIfImpact: number | null;
  volumePct: Spread;
  downVolumePct: Spread & { n: number };
  downEmptyShare: number | null;
}

const spread = (rows: PastIncident[], f: (r: PastIncident) => number | null): Spread => {
  const v = rows.map(f).filter((x): x is number => x != null);
  return { median: quantile(v, 0.5), p25: quantile(v, 0.25), p75: quantile(v, 0.75) };
};

export function summarise(rows: PastIncident[]): Summary {
  const share = (f: (r: PastIncident) => boolean) => (rows.length ? Math.round((rows.filter(f).length / rows.length) * 100) / 100 : null);
  const withImpact = rows.filter((r) => r.impact);
  return {
    n: rows.length,
    impactProbability: share((r) => r.impact),
    congestionProbability: share((r) => r.congestion),
    speedDrop: spread(rows, (r) => r.speed_drop_kmh),
    duration: spread(rows, (r) => r.duration_min),
    durationIfImpact: withImpact.length ? quantile(withImpact.map((r) => r.duration_min ?? 0), 0.5) : null,
    speedDropIfImpact: withImpact.length ? quantile(withImpact.map((r) => r.speed_drop_kmh ?? 0), 0.5) : null,
    volumePct: spread(rows, (r) => r.volume_change_pct),
    downVolumePct: { ...spread(rows, (r) => r.down_volume_change_pct), n: rows.filter((r) => r.down_volume_change_pct != null).length },
    downEmptyShare: quantile(rows.map((r) => r.down_empty_share).filter((x): x is number => x != null), 0.5),
  };
}

export interface Estimate {
  group: string;
  distKm: number | null;
  distBand: string;
  period: string;
  upstreamTms: number | null;
  similar: (PastIncident & { score: number })[];
  estimate: Summary;
  ofGroup: Summary;
  warnings: string[];
}

export function estimate(data: IncidentData, q: IncidentQuery): Estimate {
  const link = data.links[q.link];
  const group = data.estimator.groups[q.eventType] ?? "other";
  const { up, distKm } = upstreamStation(link, q.chainKm, q.direction);
  const band = distBandOf(data, distKm);
  const period = periodOf(data, q.hour);
  const w = data.estimator.weights;
  const cand = data.history
    .filter((h) => h.link === q.link && h.group === group)
    .map((h) => ({
      ...h,
      score:
        w.dist_band * Number(h.dist_band === band) +
        w.period * Number(h.period === period) +
        w.day_type * Number(h.day_type === q.dayType) +
        w.direction * Number(h.direction === q.direction),
    }))
    .sort((a, b) => b.score - a.score || b.start_local.localeCompare(a.start_local));
  const similar = cand.slice(0, data.estimator.k_by_group?.[group] ?? data.estimator.k);
  const warnings: string[] = [];
  if (!up) warnings.push("No LAM station before this point in this direction: the impact cannot be measured here.");
  else if (distKm != null && distKm > 5)
    warnings.push(`The nearest station before this point is ${distKm.toFixed(1)} km away. Past incidents that far away showed no measurable impact at the station.`);
  if (similar.length < 5) warnings.push(`Only ${similar.length} similar past incidents.`);
  if (similar.length && similar[0].score < w.dist_band) warnings.push("None of the past incidents is at a similar distance from a station.");
  return { group, distKm, distBand: band, period, upstreamTms: up?.tms ?? null, similar, estimate: summarise(similar), ofGroup: summarise(cand), warnings };
}

/** Median speed ratio (observed / normal, %) over the similar incidents' upstream curves, per minute offset. */
export function medianRatioCurve(data: IncidentData, ids: string[]) {
  const byT = new Map<number, number[]>();
  for (const id of ids) {
    const c = data.curves[id]?.upstream;
    if (!c) continue;
    c.t.forEach((t, i) => {
      const s = c.speed[i];
      const n = c.speed_normal[i];
      if (s != null && n != null && n > 0) (byT.get(t) ?? byT.set(t, []).get(t)!).push((s / n) * 100);
    });
  }
  return [...byT.entries()].sort((a, b) => a[0] - b[0]).map(([t, v]) => ({ t, median: quantile(v, 0.5) }));
}
