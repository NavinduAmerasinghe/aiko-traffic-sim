import { useEffect, useMemo, useRef, useState } from "react";
import maplibregl, { Map as MlMap } from "maplibre-gl";
import { AlertTriangle, Loader2, MapPin } from "lucide-react";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { cn } from "@/lib/utils";
import type { DayType, IncidentData, IncidentQuery, PastIncident, QueryType } from "@/types/incident";
import { estimate, medianRatioCurve, projectOnChain, snapToRoad, upstreamStation, type Spread } from "@/utils/incident";

export const INCIDENT_BANNER = "Estimate from measured past incidents (LAM); not a traffic simulation.";

const MAP_STYLE: maplibregl.StyleSpecification = {
  version: 8,
  sources: {
    osm: {
      type: "raster",
      tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
      tileSize: 256,
      maxzoom: 19,
      attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    },
  },
  layers: [{ id: "osm", type: "raster", source: "osm", paint: { "raster-saturation": -0.9, "raster-brightness-max": 0.85, "raster-contrast": -0.1 } }],
};

const TYPES: Record<string, { id: QueryType; label: string }[]> = {
  A: [
    { id: "accident", label: "Accident" },
    { id: "lane_closed_other", label: "Lane closed" },
    { id: "road_closed", label: "Road closed" },
  ],
  B: [
    { id: "tunnel_closed", label: "Tunnel closed" },
    { id: "accident", label: "Accident" },
  ],
};
const LINKS: { id: string; label: string }[] = [
  { id: "A", label: "vt3 Lempäälä – Tampere" },
  { id: "B", label: "Rantatunneli (vt12)" },
];
const DAY_TYPES: { id: DayType; label: string }[] = [
  { id: "weekday", label: "Weekday" },
  { id: "saturday", label: "Saturday" },
  { id: "sunday", label: "Sunday / holiday" },
];

/** Opening position per link: vt3 about 1 km after Multisilta (weekday 16:00); the tunnel between 452 and 457 (22:00). */
function defaultQuery(d: IncidentData, link: string): IncidentQuery {
  const L = d.links[link];
  let lat: number;
  let lon: number;
  if (link === "B") {
    const a = L.stations.find((s) => s.tms === 452) ?? L.stations[0];
    const b = L.stations.find((s) => s.tms === 457) ?? L.stations[L.stations.length - 1];
    [lat, lon] = snapToRoad(L, (a.lat + b.lat) / 2, (a.lon + b.lon) / 2) ?? [(a.lat + b.lat) / 2, (a.lon + b.lon) / 2];
  } else {
    const st = L.stations.find((s) => s.tms === 471) ?? L.stations[1];
    lat = st.lat + 0.008;
    lon = st.lon - 0.004;
  }
  return {
    link,
    eventType: link === "B" ? "tunnel_closed" : "accident",
    direction: link === "B" ? 2 : 1,
    hour: link === "B" ? 22 : 16,
    dayType: "weekday",
    chainKm: projectOnChain(L, lat, lon).chainKm,
    lat,
    lon,
  };
}

const pct = (p: number | null) => (p == null ? "–" : `${Math.round(p * 100)} %`);
const range = (s: Spread, unit: string, signed = false) => {
  if (s.median == null) return "–";
  const f = (v: number | null) => (v == null ? "–" : `${signed && v > 0 ? "+" : ""}${Math.round(v)}`);
  return `${f(s.median)} ${unit}  (${f(s.p25)} … ${f(s.p75)})`;
};

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-lg border border-border-subtle bg-bg-elevated px-3 py-2">
      <div className="text-xs uppercase tracking-wide text-text-muted">{label}</div>
      <div className="mt-0.5 font-mono text-sm text-text-primary">{value}</div>
      {sub && <div className="text-xs text-text-secondary">{sub}</div>}
    </div>
  );
}

function Seg<T extends string | number>({ value, options, onChange }: { value: T; options: { id: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-wrap gap-1">
      {options.map((o) => (
        <button
          key={String(o.id)}
          onClick={() => onChange(o.id)}
          className={cn(
            "rounded-md border px-2 py-1 text-xs",
            value === o.id ? "border-accent bg-accent-soft text-text-primary" : "border-border-subtle text-text-secondary hover:text-text-primary",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function IncidentView() {
  const [data, setData] = useState<IncidentData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState<IncidentQuery | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const mapRef = useRef<MlMap | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const markerRef = useRef<maplibregl.Marker | null>(null);
  const linkRef = useRef("A");
  useEffect(() => {
    if (q) linkRef.current = q.link;
  }, [q]);

  useEffect(() => {
    fetch(`${import.meta.env.BASE_URL}incident_data.json`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`incident_data.json: HTTP ${r.status}`))))
      .then((d: IncidentData) => {
        setData(d);
        setQ(defaultQuery(d, "A"));
      })
      .catch((e) => setError(`${e.message}. Run incident_impact/05_export.py --out <this app>/public first.`));
  }, []);

  const est = useMemo(() => (data && q ? estimate(data, q) : null), [data, q]);
  useEffect(() => setSelected(est?.similar[0]?.event_id ?? null), [est]);

  // map
  useEffect(() => {
    if (!data || !boxRef.current || mapRef.current) return;
    const all = Object.values(data.links);
    const map = new maplibregl.Map({ container: boxRef.current, style: MAP_STYLE, center: [23.75, 61.40], zoom: 9.6 });
    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    const b = new maplibregl.LngLatBounds();
    data.links.A.stations.forEach((s) => b.extend([s.lon, s.lat]));
    map.fitBounds(b, { padding: 40, duration: 0 });
    map.on("load", () => {
      map.addSource("road", {
        type: "geojson",
        data: {
          type: "FeatureCollection",
          features: all.flatMap((link) => [
            ...link.road.map((l) => ({ type: "Feature" as const, properties: {}, geometry: { type: "LineString" as const, coordinates: l.map(([la, lo]) => [lo, la]) } })),
            { type: "Feature" as const, properties: { chain: 1 }, geometry: { type: "LineString" as const, coordinates: link.stations.map((s) => [s.lon, s.lat]) } },
          ]),
        },
      });
      map.addLayer({ id: "road", type: "line", source: "road", filter: ["!has", "chain"], paint: { "line-color": "#5B7176", "line-width": 4, "line-opacity": 0.8 } });
      map.addLayer({ id: "chain", type: "line", source: "road", filter: ["has", "chain"], paint: { "line-color": "#6E8489", "line-width": 1.5, "line-dasharray": [2, 2] } });
      map.addSource("past", {
        type: "geojson",
        data: {
          type: "FeatureCollection",
          features: data.history
            .filter((h) => h.lat != null && h.lon != null)
            .map((h) => ({ type: "Feature" as const, properties: { id: h.event_id, c: h.congestion ? 2 : h.impact ? 1 : 0 }, geometry: { type: "Point" as const, coordinates: [h.lon!, h.lat!] } })),
        },
      });
      map.addLayer({
        id: "past",
        type: "circle",
        source: "past",
        paint: { "circle-radius": 4, "circle-color": ["match", ["get", "c"], 2, "#ef4444", 1, "#f97316", "#6E8489"], "circle-stroke-width": 1, "circle-stroke-color": "#E6EBEC" },
      });
      map.addSource("st", {
        type: "geojson",
        data: { type: "FeatureCollection", features: all.flatMap((link) => link.stations).map((s) => ({ type: "Feature" as const, properties: { name: `${s.tms} ${s.name}` }, geometry: { type: "Point" as const, coordinates: [s.lon, s.lat] } })) },
      });
      map.addLayer({ id: "st", type: "circle", source: "st", paint: { "circle-radius": 6, "circle-color": "#1C7C87", "circle-stroke-width": 2, "circle-stroke-color": "#13262A" } });
      // labels as HTML (the raster style has no glyphs for symbol layers)
      for (const s of all.flatMap((link) => link.stations)) {
        const el = document.createElement("div");
        el.className = "mt-5 whitespace-nowrap rounded bg-bg-base/80 px-1 text-xs text-text-primary";
        el.textContent = `${s.tms} ${s.name}`;
        new maplibregl.Marker({ element: el, anchor: "top" }).setLngLat([s.lon, s.lat]).addTo(map);
      }
      map.on("click", "past", (e) => {
        const id = e.features?.[0]?.properties?.id as string | undefined;
        if (id) setSelected(id);
      });
    });
    map.on("click", (e) => {
      if (map.queryRenderedFeatures(e.point, { layers: ["past"] }).length) return;
      const link = data.links[linkRef.current];
      const snapped = snapToRoad(link, e.lngLat.lat, e.lngLat.lng);
      const [lat, lon] = snapped ?? [e.lngLat.lat, e.lngLat.lng];
      const { chainKm, offKm } = projectOnChain(link, lat, lon);
      if (offKm > 2) return; // not on the measured road
      setQ((old) => (old ? { ...old, lat, lon, chainKm } : old));
    });
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, [data]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !data || !q) return;
    const b = new maplibregl.LngLatBounds();
    data.links[q.link].stations.forEach((s) => b.extend([s.lon, s.lat]));
    map.fitBounds(b, { padding: q.link === "B" ? 120 : 40, duration: 500, maxZoom: 13.5 });
  }, [data, q?.link]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !q) return;
    markerRef.current?.remove();
    const el = document.createElement("div");
    el.className = "h-4 w-4 rounded-full border-2 border-white bg-red-500 shadow";
    markerRef.current = new maplibregl.Marker({ element: el }).setLngLat([q.lon, q.lat]).addTo(map);
  }, [q]);

  if (error) return <div className="m-4 rounded-xl border border-border-subtle bg-bg-panel px-4 py-3 text-sm text-text-secondary">{error}</div>;
  if (!data || !q || !est) {
    return (
      <div className="flex items-center gap-2 px-4 py-10 text-sm text-text-muted">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading the incident data…
      </div>
    );
  }

  const link = data.links[q.link];
  const { up, down } = upstreamStation(link, q.chainKm, q.direction);
  const e = est.estimate;
  const ids = est.similar.map((s) => s.event_id);
  const ratio = medianRatioCurve(data, ids).map((row) => {
    const out: Record<string, number | null> = { t: row.t, median: row.median };
    for (const id of ids) {
      const c = data.curves[id]?.upstream;
      const i = c ? c.t.indexOf(row.t) : -1;
      const sp = i >= 0 ? c!.speed[i] : null;
      const n = i >= 0 ? c!.speed_normal[i] : null;
      out[id] = sp != null && n ? Math.round((sp / n) * 1000) / 10 : null;
    }
    return out;
  });
  const TICKS = [-60, 0, 60, 120, 180, 240];
  const sel: PastIncident | undefined = data.history.find((h) => h.event_id === selected);
  const selCurve = selected ? data.curves[selected]?.upstream : undefined;
  const selRows = selCurve ? selCurve.t.map((t, i) => ({ t, obs: selCurve.speed[i], normal: selCurve.speed_normal[i], vph: selCurve.vph[i], vphN: selCurve.vph_normal[i] })) : [];
  const set = (patch: Partial<IncidentQuery>) => setQ({ ...q, ...patch });

  return (
    <div className="grid gap-3 p-3 lg:grid-cols-[380px_1fr]">
      {/* controls and result */}
      <div className="space-y-3">
        <div className="space-y-3 rounded-xl border border-border-subtle bg-bg-panel p-3">
          <Seg value={q.link} options={LINKS} onChange={(v) => setQ(defaultQuery(data, v))} />
          <div className="font-serif text-lg font-semibold tracking-tight text-text-primary">Incident on {link.name}</div>
          <div className="flex items-start gap-2 text-xs text-text-secondary">
            <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              Click the road on the map to place the incident.{" "}
              {up ? (
                <>
                  Station before it: <b className="text-text-primary">{up.tms} {up.name}</b>, {est.distKm?.toFixed(1)} km
                  {down ? (
                    <>
                      ; after it: {down.tms} {down.name}
                    </>
                  ) : null}
                  .
                </>
              ) : (
                "No station before this point in this direction."
              )}
            </span>
          </div>
          <Seg value={q.eventType} options={TYPES[q.link]} onChange={(v) => set({ eventType: v })} />
          <Seg
            value={q.direction}
            options={[
              { id: 1 as const, label: link.dir1.replace(/^\w/, (c) => c.toUpperCase()) },
              { id: 2 as const, label: link.dir2.replace(/^\w/, (c) => c.toUpperCase()) },
            ]}
            onChange={(v) => set({ direction: v })}
          />
          <Seg value={q.dayType} options={DAY_TYPES} onChange={(v) => set({ dayType: v })} />
          <label className="block text-xs text-text-secondary">
            Time: <span className="font-mono text-text-primary">{String(q.hour).padStart(2, "0")}:00</span> ({est.period})
            <input type="range" min={0} max={23} value={q.hour} onChange={(ev) => set({ hour: Number(ev.target.value) })} className="mt-1 w-full accent-[#1C7C87]" />
          </label>
        </div>

        <div className="space-y-2 rounded-xl border border-border-subtle bg-bg-panel p-3">
          <div className="flex items-baseline justify-between">
            <div className="font-serif text-base font-semibold text-text-primary">Expected impact at {up ? `${up.tms} ${up.name}` : "–"}</div>
            <div className="text-xs text-text-muted">from {e.n} similar past incidents</div>
          </div>
          {est.warnings.map((w) => (
            <div key={w} className="flex gap-2 rounded-md border border-amber-700/50 bg-amber-950/30 px-2 py-1.5 text-xs text-amber-200">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {w}
            </div>
          ))}
          <div className="grid grid-cols-2 gap-2">
            <Stat label="Traffic slows down" value={pct(e.impactProbability)} sub="share of similar incidents" />
            <Stat label="Congestion" value={pct(e.congestionProbability)} sub="speed under 70 % of normal" />
            <Stat
              label="Speed drop when it slows"
              value={e.speedDropIfImpact != null ? `~${Math.round(e.speedDropIfImpact)} km/h` : "–"}
              sub={`all similar: ${range(e.speedDrop, "km/h")}`}
            />
            <Stat
              label="Back to normal"
              value={e.durationIfImpact == null ? "–" : e.durationIfImpact >= 235 ? "4 h or more" : `~${Math.round(e.durationIfImpact)} min`}
              sub={e.durationIfImpact != null && e.durationIfImpact >= 235 ? "not recovered within the 4 h measured" : "when it slows down"}
            />
            <Stat label="Flow, first hour" value={range(e.volumePct, "%", true)} sub="vs normal, at this station" />
            <Stat
              label={`Flow after it${down ? ` (${down.tms})` : ""}`}
              value={e.downVolumePct.n ? range(e.downVolumePct, "%", true) : "–"}
              sub={e.downVolumePct.n ? `vs normal, first hour${e.downEmptyShare ? `; ${Math.round(e.downEmptyShare * 100)} % of 5-min windows empty` : ""}` : "not measured for these incidents"}
            />
            <Stat label="All past incidents of this kind" value={`${est.ofGroup.n}`} sub={`slowed down: ${pct(est.ofGroup.impactProbability)}`} />
          </div>
        </div>

        <div className="rounded-xl border border-border-subtle bg-bg-panel p-3">
          <div className="mb-2 font-serif text-base font-semibold text-text-primary">Similar past incidents</div>
          <div className="max-h-64 space-y-1 overflow-auto">
            {est.similar.map((s) => (
              <button
                key={s.event_id}
                onClick={() => setSelected(s.event_id)}
                className={cn("w-full rounded-md border px-2 py-1.5 text-left text-xs", selected === s.event_id ? "border-accent bg-accent-soft" : "border-border-subtle hover:bg-bg-hover")}
              >
                <div className="flex justify-between text-text-primary">
                  <span>{s.start_local}</span>
                  <span className={s.congestion ? "text-red-400" : s.impact ? "text-orange-400" : "text-text-muted"}>
                    {s.congestion ? "congestion" : s.impact ? "slowed" : "no clear impact"}
                  </span>
                </div>
                <div className="text-text-secondary">
                  {s.tms}, {s.station_dist_km} km · −{Math.round(s.speed_drop_kmh ?? 0)} km/h · {s.duration_min ? `${s.duration_min} min` : "–"} · {s.place}
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* map and charts */}
      <div className="space-y-3">
        <div ref={boxRef} className="h-[380px] overflow-hidden rounded-xl border border-border-subtle" />
        <div className="flex flex-wrap gap-4 text-xs text-text-secondary">
          <span><span className="mr-1 inline-block h-2 w-2 rounded-full bg-accent" />LAM station</span>
          <span><span className="mr-1 inline-block h-2 w-2 rounded-full bg-red-500" />past incident with congestion</span>
          <span><span className="mr-1 inline-block h-2 w-2 rounded-full bg-orange-500" />slowed</span>
          <span><span className="mr-1 inline-block h-2 w-2 rounded-full bg-[#6E8489]" />no clear impact</span>
        </div>

        <div className="grid gap-3 xl:grid-cols-2">
          <div className="rounded-xl border border-border-subtle bg-bg-panel p-3">
            <div className="mb-1 font-serif text-base font-semibold text-text-primary">Speed vs normal, similar incidents (median)</div>
            <div className="mb-2 text-xs text-text-muted">At the station before the incident; 0 = bulletin time. Grey: each similar incident (dark: selected); orange: median</div>
            <ResponsiveContainer width="100%" height={200}>
              <LineChart data={ratio}>
                <CartesianGrid stroke="#D6DFE1" />
                <XAxis dataKey="t" type="number" domain={[-60, 240]} ticks={TICKS} stroke="#6E8489" fontSize={11} unit=" min" />
                <YAxis stroke="#6E8489" fontSize={11} domain={[30, 120]} unit="%" allowDataOverflow />
                <ReferenceLine y={100} stroke="#22c55e" strokeDasharray="3 3" />
                <ReferenceLine y={70} stroke="#ef4444" strokeDasharray="3 3" />
                <ReferenceLine x={0} stroke="#4A6267" />
                {ids.map((id) => (
                  <Line key={id} dataKey={id} stroke={id === selected ? "#13262A" : "#6E8489"} strokeOpacity={id === selected ? 0.9 : 0.45} dot={false} strokeWidth={1} isAnimationActive={false} />
                ))}
                <Line dataKey="median" stroke="#f97316" dot={false} strokeWidth={2.5} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <div className="rounded-xl border border-border-subtle bg-bg-panel p-3">
            <div className="mb-1 font-serif text-base font-semibold text-text-primary">{sel ? `${sel.start_local} at ${sel.tms}: measured` : "Select a past incident"}</div>
            <div className="mb-2 text-xs text-text-muted">Observed (orange) and normal (grey) speed, km/h</div>
            <ResponsiveContainer width="100%" height={200}>
              <LineChart data={selRows}>
                <CartesianGrid stroke="#D6DFE1" />
                <XAxis dataKey="t" type="number" domain={[-60, 240]} ticks={TICKS} stroke="#6E8489" fontSize={11} unit=" min" />
                <YAxis stroke="#6E8489" fontSize={11} domain={["auto", "auto"]} />
                <ReferenceLine x={0} stroke="#4A6267" />
                <Tooltip contentStyle={{ background: "#F3F6F6", border: "1px solid #BCCACD", fontSize: 12 }} />
                <Line dataKey="normal" name="normal" stroke="#6E8489" dot={false} strokeDasharray="4 3" />
                <Line dataKey="obs" name="observed" stroke="#f97316" dot={false} strokeWidth={2} />
              </LineChart>
            </ResponsiveContainer>
            {sel && <div className="mt-2 max-h-24 overflow-auto whitespace-pre-line text-xs text-text-muted">{sel.text}</div>}
          </div>
        </div>

        <div className="rounded-xl border border-border-subtle bg-bg-panel p-3 text-xs leading-relaxed text-text-secondary">
          <div className="mb-1 font-semibold text-text-primary">How we know</div>
          {data.counts.incidents_in_bulletins_on_chain} incidents on these roads in the Fintraffic bulletins ({data.counts.bulletin_years.join(", ")}); {data.counts.incidents_usable} of them are covered by
          LAM data so far ({data.lam_period?.join(" … ")}) and measured. Each was compared with the normal traffic of the same station, direction, day type and time
          ({data.definitions.normal}). Congestion = {data.definitions.congestion}. Points between stations are not measured; the estimate is for the station before the incident.
          Not covered: detour streets, queue length, two-lane closures, weather.
        </div>
      </div>
    </div>
  );
}
