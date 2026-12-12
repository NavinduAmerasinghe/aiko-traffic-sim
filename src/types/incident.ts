/** public/incident_data.json, written by aiko-fintraffic/incident_impact/05_export.py. */

export interface IncidentStation {
  tms: number;
  name: string;
  lat: number;
  lon: number;
  chain_km: number;
}

export interface IncidentLink {
  name: string;
  dir1: string;
  dir2: string;
  stations: IncidentStation[];
  /** polylines of [lat, lon] */
  road: [number, number][][];
}

export interface PastIncident {
  event_id: string;
  link: string;
  event_type: string;
  group: string;
  lanes: string;
  direction: 1 | 2;
  affected_direction: string;
  tms: number;
  station_dist_km: number | null;
  dist_band: string;
  hour: number;
  period: string;
  day_type: string;
  impact: boolean;
  congestion: boolean;
  congestion_start_min: number | null;
  speed_drop_kmh: number | null;
  min_speed_ratio: number | null;
  normal_speed_kmh: number | null;
  lowest_speed_kmh: number | null;
  duration_min: number | null;
  recovered: boolean | null;
  volume_change_vph: number | null;
  volume_change_pct: number | null;
  normal_vph: number | null;
  place: string;
  down_tms: number | null;
  down_dist_km: number | null;
  down_volume_change_pct: number | null;
  down_speed_drop_kmh: number | null;
  down_empty_share: number | null;
  lat: number | null;
  lon: number | null;
  chain_km: number | null;
  start_local: string;
  text: string;
}

export interface IncidentCurve {
  tms: number;
  t: number[];
  speed: (number | null)[];
  speed_normal: (number | null)[];
  vph: (number | null)[];
  vph_normal: (number | null)[];
}

export interface IncidentData {
  generated_at: string;
  lam_period: [string, string] | null;
  counts: {
    incidents_in_bulletins_on_chain: number;
    incidents_with_lam_data: number;
    incidents_usable: number;
    bulletin_years: number[];
  };
  estimator: {
    k: number;
    k_by_group?: Record<string, number>;
    weights: { dist_band: number; period: number; day_type: number; direction: number };
    groups: Record<string, string>;
    periods: [number, number, string][];
    dist_bands: [number, number, string][];
  };
  definitions: Record<string, string>;
  evaluation: {
    k: number;
    incidents_in_history: number;
    by_group: Record<string, Record<string, unknown>>;
  } | null;
  links: Record<string, IncidentLink>;
  history: PastIncident[];
  curves: Record<string, { upstream?: IncidentCurve; downstream?: IncidentCurve }>;
}

export type DayType = "weekday" | "saturday" | "sunday";
export type QueryType = "accident" | "lane_closed_other" | "road_closed" | "tunnel_closed";

export interface IncidentQuery {
  link: string;
  eventType: QueryType;
  direction: 1 | 2;
  hour: number;
  dayType: DayType;
  /** position along the link's station chain, km from its first station */
  chainKm: number;
  lat: number;
  lon: number;
}
