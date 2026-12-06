// The wind maths is SprintScout's own (ride-effect-v1, wind-v1), vendored so
// the numbers match the planner.
import { existsSync, lstatSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { distance } from "@turf/distance";
import {
  describeRouteWind,
  estimateRouteRideEffect,
  loadRouteWind,
  routeCrosswind,
  type RouteWindHour,
} from "@scout/application/route-wind";
import { parseGpx } from "@scout/application/gpx";
import {
  prepareGeometry,
  projectWind,
  referenceRider,
  riderFromPower,
  type Rider,
} from "@scout/analysis";
import { trackStretch, type LonLat } from "@scout/analysis/track-stretch";

export type Segment = {
  name: string;
  points: LonLat[];
  heightsM?: number[];
  source: string;
  stravaSegmentId?: string;
};

const here = dirname(fileURLToPath(import.meta.url));
const metres = (a: LonLat, b: LonLat) => distance(a, b, { units: "meters" });
const round = (n: number, dp = 1) => Math.round(n * 10 ** dp) / 10 ** dp;

// Rider data must never land in a git repository, where it could be committed and pushed.

// Links are resolved first, so a link in the scratch folder can't point a write into a repo.
function realParent(path: string): string | null {
  const full = resolve(path);
  try {
    return dirname(realpathSync(full));
  } catch {
    // A link with no target yet would still be followed by the write.
    if (lstatSync(full, { throwIfNoEntry: false })?.isSymbolicLink()) return null;
  }
  let dir = dirname(full);
  for (;;) {
    try {
      return realpathSync(dir);
    } catch {
      const up = dirname(dir);
      if (up === dir) return dir;
      dir = up;
    }
  }
}

export function insideGitRepo(path: string): boolean {
  let dir = realParent(path);
  if (dir === null) return true;
  for (;;) {
    if (existsSync(join(dir, ".git"))) return true;
    const up = dirname(dir);
    if (up === dir) return false;
    dir = up;
  }
}

export function writeOutside(path: string, body: string) {
  if (insideGitRepo(path))
    throw new Error(
      `Refusing to write ${path}: it is inside a git repository or links somewhere unknown, and Strava-derived data must stay out of repos.`,
    );
  writeFileSync(path, body);
}

export type Streams = {
  location: [number, number][]; // [lat, lng] as the Strava connector returns them
  distance?: number[];
  altitude?: number[];
  time?: number[];
  heart_rate?: number[];
};
export type Ride = { streams: Streams; distanceM: number; elapsedS: number; avgHr?: number };
type Window = { start: number; finish: number; error: number };
// The skill asks for 400 or 800 samples; a full-rate stream would make the window search slow.
export const MAX_SAMPLES = 5_000;

function median(values: number[]) {
  const s = [...values].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)]! : 0;
}

// The match can only be as tight as the stream's sampling resolves.
export function effortWindows(ride: Ride): Window[] {
  const { distance: d, time: t } = ride.streams;
  if (!d || !t || d.length !== t.length)
    throw new Error("Each ride needs distance and time streams of equal length.");
  if (d.length > MAX_SAMPLES)
    throw new Error(`A ride has ${d.length} samples; fetch its streams at resolution 400 or 800 (limit ${MAX_SAMPLES}).`);
  const gapsD = d.slice(1).map((v, i) => v - d[i]!);
  const gapsT = t.slice(1).map((v, i) => v - t[i]!);
  const tolD = Math.max(ride.distanceM * 0.03, 2 * median(gapsD));
  const tolT = Math.max(3, 2 * median(gapsT));
  const hr = ride.streams.heart_rate;
  const useHr = ride.avgHr !== undefined && hr !== undefined && hr.length === t.length;
  const tolHr = 3;
  // Time-weighted, because that is how Strava averages an effort.
  const meanHr = (i: number, j: number) => {
    let sum = 0;
    for (let k = i + 1; k <= j; k++) sum += ((hr![k]! + hr![k - 1]!) / 2) * (t[k]! - t[k - 1]!);
    return sum / (t[j]! - t[i]!);
  };
  const found: Window[] = [];
  for (let i = 0; i < d.length; i++) {
    for (let j = i + 1; j < d.length; j++) {
      const dd = d[j]! - d[i]!;
      if (dd > ride.distanceM + tolD) break;
      const dt = t[j]! - t[i]!;
      if (Math.abs(dd - ride.distanceM) > tolD || Math.abs(dt - ride.elapsedS) > tolT) continue;
      const hrOff = useHr ? Math.abs(meanHr(i, j) - ride.avgHr!) : 0;
      if (hrOff > tolHr) continue;
      found.push({
        start: i,
        finish: j,
        error: Math.abs(dd - ride.distanceM) / tolD + Math.abs(dt - ride.elapsedS) / tolT + hrOff / tolHr,
      });
    }
  }
  // Windows that mostly overlap are the same pass shifted by a sample or two;
  // keep the best of each pass.
  found.sort((a, b) => a.error - b.error || a.start - b.start);
  const kept: Window[] = [];
  const overlap = (a: Window, b: Window) =>
    (Math.min(a.finish, b.finish) - Math.max(a.start, b.start)) /
    Math.min(a.finish - a.start, b.finish - b.start);
  for (const w of found) if (!kept.some((k) => overlap(k, w) > 0.5)) kept.push(w);
  return kept;
}

export type Cut = {
  ride: number;
  start: number;
  finish: number;
  lengthM: number;
  elapsedS: number | null;
  points: LonLat[];
  heightsM?: number[];
  method: string;
};

function cutFrom(ride: Ride, rideIndex: number, w: { start: number; finish: number }, method: string): Cut {
  const track = ride.streams.location.map(([lat, lng]): LonLat => [lng, lat]);
  const stretch = trackStretch(track, w.start, w.finish);
  const alt = ride.streams.altitude;
  const heights = alt && stretch.indices.map((i) => alt[i]);
  const usable =
    heights && heights.every((h) => typeof h === "number" && Number.isFinite(h) && h > -500 && h < 9000);
  const t = ride.streams.time;
  return {
    ride: rideIndex,
    start: w.start,
    finish: w.finish,
    lengthM: round(stretch.lengthM),
    elapsedS: t ? t[w.finish]! - t[w.start]! : null,
    points: stretch.points.map(([x, y]) => [round(x, 6), round(y, 6)] as LonLat),
    ...(usable ? { heightsM: heights.map((h) => round(h as number)) } : {}),
    method,
  };
}

function nearest(track: Streams, at: [number, number], toleranceM: number, from = 0, to = Infinity) {
  let best = -1;
  let bestM = toleranceM;
  for (let i = from; i < Math.min(to, track.location.length); i++) {
    const [lat, lng] = track.location[i]!;
    const m = metres([lng, lat], [at[1], at[0]]);
    if (m < bestM) {
      best = i;
      bestM = m;
    }
  }
  return best;
}

// Refuses rather than guesses: a wrong stretch would give the rider a forecast for the wrong road.
export function cutSegment(
  rides: Ride[],
  anchors?: { start: [number, number]; finish: [number, number] },
): Cut {
  if (rides.length === 0) throw new Error("Give at least one ride.");
  if (anchors) {
    const ride = rides[0]!;
    const starts: number[] = [];
    const s = ride.streams;
    for (let i = 0; i < s.location.length; i++) {
      const [lat, lng] = s.location[i]!;
      if (metres([lng, lat], [anchors.start[1], anchors.start[0]]) < 40) {
        const prev = starts[starts.length - 1];
        if (prev === undefined || i - prev > 5) starts.push(i);
        else {
          const [plat, plng] = s.location[prev]!;
          if (metres([lng, lat], [anchors.start[1], anchors.start[0]]) < metres([plng, plat], [anchors.start[1], anchors.start[0]]))
            starts[starts.length - 1] = i;
        }
      }
    }
    const passes = starts
      .map((start) => ({ start, finish: nearest(s, anchors.finish, 40, start + 1) }))
      .filter((p) => p.finish > p.start)
      .map((p) => ({ ...p, cut: cutFrom(ride, 0, p, "anchors") }))
      .sort(
        (a, b) =>
          Math.abs((a.cut.elapsedS ?? 0) - ride.elapsedS) - Math.abs((b.cut.elapsedS ?? 0) - ride.elapsedS),
      );
    if (passes.length === 0) throw new Error("The ride never passes within 40 m of the start, then the finish.");
    return passes[0]!.cut;
  }
  const perRide = rides.map(effortWindows);
  perRide.forEach((w, i) => {
    if (w.length === 0) throw new Error(`Ride ${i + 1} has no stretch matching the effort's distance and time.`);
  });
  if (rides.length === 1) {
    const [first, second] = perRide[0]!;
    if (!second) return cutFrom(rides[0]!, 0, first!, "one matching pass");
    // A pass that scores at least three times better than the next is taken,
    // and the caller is told so it can confirm the road with the rider.
    if (second.error >= 3 * Math.max(first!.error, 0.05))
      return cutFrom(
        rides[0]!,
        0,
        first!,
        `best of ${perRide[0]!.length} passes (score ${first!.error.toFixed(2)}, next ${second.error.toFixed(2)}); confirm the road`,
      );
    throw new Error(
      `${perRide[0]!.length} passes of the ride match the effort about equally. Add another effort on the same segment, or give start and finish anchors.`,
    );
  }
  const at = (r: number, k: number): LonLat => {
    const p = rides[r]!.streams.location[k]!;
    return [p[1], p[0]];
  };
  const agreed = perRide[0]!.filter((w) =>
    perRide.slice(1).every((others, r) =>
      others.some(
        (o) =>
          !(rides[r + 1]!.streams === rides[0]!.streams && o.start === w.start) &&
          metres(at(0, w.start), at(r + 1, o.start)) < 50 &&
          metres(at(0, w.finish), at(r + 1, o.finish)) < 50,
      ),
    ),
  );
  if (agreed.length !== 1)
    throw new Error(
      agreed.length === 0
        ? "The rides don't agree on where the segment is. Give start and finish anchors."
        : `${agreed.length} stretches match in every ride. Give start and finish anchors.`,
    );
  return cutFrom(rides[0]!, 0, agreed[0]!, `agreed by ${rides.length} rides`);
}

export type HourOut = {
  at: string;
  isDay: boolean | null;
  speedMps: number | null;
  gustMps: number | null;
  fromDegrees: number | null;
  rainPct: number | null;
  rainMm: number | null;
  weatherCode: number | null;
  tailwindMps: number | null;
  crosswindMps: number | null;
  wind: string;
  calmTimeS: number | null;
  windTimeS: number | null;
  deltaS: number | null;
  lowS: number | null;
  highS: number | null;
};

export function segmentHours(points: LonLat[], hours: RouteWindHour[], retrievedAt: string, rider: Rider): HourOut[] {
  const legs = prepareGeometry({ type: "LineString", coordinates: points });
  return hours.map((h) => {
    const effect = estimateRouteRideEffect(points, h, retrievedAt, rider);
    const tail =
      h.speedMps === null
        ? null
        : legs.legs.reduce(
            (s, l) => s + (projectWind(h.speedMps!, h.fromDegrees, l.bearingDegrees).tailwindMps * l.distanceM) / legs.lengthM,
            0,
          );
    return {
      at: h.at,
      isDay: h.isDay,
      speedMps: h.speedMps,
      gustMps: h.gustMps ?? null,
      fromDegrees: h.fromDegrees,
      rainPct: h.precipitationProbabilityPct ?? null,
      rainMm: h.precipitationMm ?? null,
      weatherCode: h.weatherCode,
      tailwindMps: tail === null ? null : round(tail, 2),
      crosswindMps: (() => {
        const c = routeCrosswind(points, h);
        return c === null ? null : round(c, 2);
      })(),
      wind: describeRouteWind(points, h),
      calmTimeS: effect ? round(effect.calmTimeS, 2) : null,
      windTimeS: effect ? round(effect.windTimeS, 2) : null,
      deltaS: effect ? round(effect.windTimeS - effect.calmTimeS, 2) : null,
      lowS: effect?.timeRange ? round(effect.timeRange.lowS, 2) : null,
      highS: effect?.timeRange ? round(effect.timeRange.highS, 2) : null,
    };
  });
}

// The map is drawn from OSM data (ODbL), fetched once through the Overpass API.
// OSM's tile servers don't allow tiles to be stored for offline viewing; the data
// licence does, with attribution.

export const USER_AGENT = "sprint-scout-plugin/0.9.1 (+https://github.com/newell-paul/sprint-scout-plugin)";
const OVERPASS = "https://overpass-api.de/api/interpreter";
const MAP_BYTES = 32 * 1024 * 1024;
const M_PER_DEG_LAT = 110_540;
const M_PER_DEG_LON = 111_320;

export type MapArea = { bbox: [number, number, number, number]; detail: "full" | "major" };

// Bigger than the page's view of the segment, so the map always reaches the edges.
export function mapArea(points: LonLat[]): MapArea {
  const lons = points.map((p) => p[0]);
  const lats = points.map((p) => p[1]);
  const [w, e, s, n] = [Math.min(...lons), Math.max(...lons), Math.min(...lats), Math.max(...lats)];
  const kx = M_PER_DEG_LON * Math.cos((((s + n) / 2) * Math.PI) / 180);
  const dx = (e - w) * kx, dy = (n - s) * M_PER_DEG_LAT;
  const pad = Math.max(0.35 * Math.max(dx, dy), 250);
  const width = Math.max(dx + 2 * pad, ((dy + 2 * pad) * 4) / 3);
  const height = Math.max(dy + 2 * pad, (width * 3) / 4);
  const cx = (w + e) / 2, cy = (s + n) / 2;
  const hx = width / 2 / kx, hy = height / 2 / M_PER_DEG_LAT;
  return {
    bbox: [round(cx - hx, 5), round(cy - hy, 5), round(cx + hx, 5), round(cy + hy, 5)],
    detail: Math.max(dx, dy) <= 5000 ? "full" : "major",
  };
}

const MAJOR = "motorway|trunk|primary|secondary";
const MINOR = "tertiary|unclassified|residential|living_street";
const PATHS = "cycleway|path|track|footway|bridleway";

export function overpassQuery({ bbox: [w, s, e, n], detail }: MapArea) {
  const full = detail === "full";
  const roads = full ? `${MAJOR}|${MINOR}|${PATHS}` : `${MAJOR}|tertiary`;
  return [
    `[out:json][timeout:25][bbox:${s},${w},${n},${e}];`,
    "(",
    `way[highway~"^(${roads})(_link)?$"];`,
    `way[waterway~"^(river|canal${full ? "|stream" : ""})$"];`,
    `way[railway=rail];`,
    `nwr[natural=water];`,
    `nwr[natural=wood];nwr[landuse=forest];`,
    ...(full ? [`nwr[leisure=park];nwr[landuse~"^(grass|meadow|recreation_ground)$"];`] : []),
    ");",
    "out geom qt;",
  ].join("");
}

type OsmGeom = { lat: number; lon: number }[];
type OsmElement = {
  type: "node" | "way" | "relation";
  tags?: Record<string, string>;
  geometry?: OsmGeom;
  members?: { type: string; role: string; geometry?: OsmGeom }[];
};
type Line = LonLat[];
export type MapData = MapArea & {
  lines: Record<"major" | "minor" | "path" | "rail" | "waterway", number[][]>;
  areas: Record<"water" | "green", number[][][]>;
};

function lineClass(t: Record<string, string>): keyof MapData["lines"] | null {
  const hw = t.highway?.replace(/_link$/, "");
  if (hw && new RegExp(`^(${MAJOR})$`).test(hw)) return "major";
  if (hw && new RegExp(`^(${MINOR})$`).test(hw)) return "minor";
  if (hw && new RegExp(`^(${PATHS})$`).test(hw)) return "path";
  if (t.railway === "rail") return "rail";
  if (t.waterway) return "waterway";
  return null;
}
function areaClass(t: Record<string, string>): keyof MapData["areas"] | null {
  if (t.natural === "water") return "water";
  if (t.natural === "wood" || t.landuse === "forest" || t.leisure === "park" || /^(grass|meadow|recreation_ground)$/.test(t.landuse ?? ""))
    return "green";
  return null;
}

const toLine = (g: OsmGeom): Line => g.map((p) => [p.lon, p.lat]);
const same = (a: LonLat, b: LonLat) => a[0] === b[0] && a[1] === b[1];

// Multipolygon members arrive as split ways, which can't be filled until joined into rings.
export function joinRings(parts: Line[]): Line[] {
  const left = parts.filter((p) => p.length > 1).map((p) => [...p]);
  const rings: Line[] = [];
  while (left.length) {
    const ring = left.shift()!;
    for (let grew = true; grew && !same(ring[0]!, ring[ring.length - 1]!); ) {
      grew = false;
      const end = ring[ring.length - 1]!;
      const k = left.findIndex((p) => same(p[0]!, end) || same(p[p.length - 1]!, end));
      if (k >= 0) {
        const next = left.splice(k, 1)[0]!;
        ring.push(...(same(next[0]!, end) ? next : next.reverse()).slice(1));
        grew = true;
      }
    }
    rings.push(ring);
  }
  return rings;
}

type Box = [number, number, number, number];
const inside = (p: LonLat, [w, s, e, n]: Box) => p[0] >= w && p[0] <= e && p[1] >= s && p[1] <= n;

function clipSegment(a: LonLat, b: LonLat, [w, s, e, n]: Box): [LonLat, LonLat] | null {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  let t0 = 0, t1 = 1;
  for (const [p, q] of [[-dx, a[0] - w], [dx, e - a[0]], [-dy, a[1] - s], [dy, n - a[1]]] as const) {
    if (p === 0) { if (q < 0) return null; continue; }
    const r = q / p;
    if (p < 0) { if (r > t1) return null; if (r > t0) t0 = r; }
    else { if (r < t0) return null; if (r < t1) t1 = r; }
  }
  const at = (t: number): LonLat => [a[0] + t * dx, a[1] + t * dy];
  return [at(t0), at(t1)];
}

export function clipLine(line: Line, box: Box): Line[] {
  const runs: Line[] = [];
  let run: Line | null = null;
  for (let i = 1; i < line.length; i++) {
    const c = clipSegment(line[i - 1]!, line[i]!, box);
    if (!c) { run = null; continue; }
    if (run && same(run[run.length - 1]!, c[0])) run.push(c[1]);
    else runs.push((run = [c[0], c[1]]));
    if (!inside(line[i]!, box)) run = null;
  }
  return runs;
}

export function clipRing(ring: Line, [w, s, e, n]: Box): Line {
  const edges: [(p: LonLat) => boolean, (a: LonLat, b: LonLat) => LonLat][] = [
    [(p) => p[0] >= w, (a, b) => [w, a[1] + ((b[1] - a[1]) * (w - a[0])) / (b[0] - a[0])]],
    [(p) => p[0] <= e, (a, b) => [e, a[1] + ((b[1] - a[1]) * (e - a[0])) / (b[0] - a[0])]],
    [(p) => p[1] >= s, (a, b) => [a[0] + ((b[0] - a[0]) * (s - a[1])) / (b[1] - a[1]), s]],
    [(p) => p[1] <= n, (a, b) => [a[0] + ((b[0] - a[0]) * (n - a[1])) / (b[1] - a[1]), n]],
  ];
  let out = ring;
  for (const [isIn, cross] of edges) {
    const src = out;
    out = [];
    for (let i = 0; i < src.length; i++) {
      const cur = src[i]!, prev = src[(i + src.length - 1) % src.length]!;
      if (isIn(cur)) { if (!isIn(prev)) out.push(cross(prev, cur)); out.push(cur); }
      else if (isIn(prev)) out.push(cross(prev, cur));
    }
    if (!out.length) break;
  }
  return out;
}

// Longitude is scaled so the tolerance is the same both ways.
export function simplify(line: Line, tolDeg: number, kx: number): Line {
  if (line.length < 3) return line;
  const keep = new Uint8Array(line.length);
  keep[0] = keep[line.length - 1] = 1;
  const stack: [number, number][] = [[0, line.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop()!;
    const [ax, ay] = [line[i]![0] * kx, line[i]![1]], [bx, by] = [line[j]![0] * kx, line[j]![1]];
    const len = Math.hypot(bx - ax, by - ay);
    let far = -1, dmax = tolDeg;
    for (let k = i + 1; k < j; k++) {
      const px = line[k]![0] * kx, py = line[k]![1];
      const d = len === 0 ? Math.hypot(px - ax, py - ay) : Math.abs((bx - ax) * (ay - py) - (ax - px) * (by - ay)) / len;
      if (d > dmax) { dmax = d; far = k; }
    }
    if (far > 0) { keep[far] = 1; stack.push([i, far], [far, j]); }
  }
  return line.filter((_, k) => keep[k]);
}

const extent = (ring: Line, kx: number) => {
  const xs = ring.map((p) => p[0] * kx), ys = ring.map((p) => p[1]);
  return Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
};
const flat = (line: Line) => line.flatMap(([x, y]) => [round(x, 5), round(y, 5)]);
const MAP_BUDGET = 400_000;

export function shapeMap(osm: { elements: OsmElement[] }, area: MapArea): MapData {
  const box = area.bbox;
  const kx = Math.cos((((box[1] + box[3]) / 2) * Math.PI) / 180);
  const tol = Math.max(box[2] - box[0], box[3] - box[1]) / 1500;
  const lines: MapData["lines"] = { major: [], minor: [], path: [], rail: [], waterway: [] };
  const areas: MapData["areas"] = { water: [], green: [] };
  for (const el of osm.elements) {
    const t = el.tags ?? {};
    const ac = areaClass(t);
    if (ac) {
      const outer: Line[] = [], inner: Line[] = [];
      if (el.type === "way" && el.geometry) outer.push(toLine(el.geometry));
      for (const m of el.members ?? [])
        if (m.type === "way" && m.geometry) (m.role === "inner" ? inner : outer).push(toLine(m.geometry));
      const rings = [...joinRings(outer), ...joinRings(inner)]
        .map((r) => simplify(clipRing(r, box), tol * 2.5, kx))
        .filter((r) => r.length >= 3);
      // Skip areas too small to see at this scale, such as garden ponds on a long segment.
      if (rings.length && extent(rings[0]!, kx) >= tol * 10) areas[ac].push(rings.map(flat));
      continue;
    }
    const lc = lineClass(t);
    if (lc && el.type === "way" && el.geometry)
      for (const run of clipLine(toLine(el.geometry), box)) {
        const s = simplify(run, tol, kx);
        if (s.length >= 2) lines[lc].push(flat(s));
      }
  }
  const map: MapData = { ...area, lines, areas };
  // Busy areas can get big; drop the least useful layers until the map fits.
  const drops: (() => void)[] = [() => (lines.path = []), () => (areas.green = []), () => (lines.minor = [])];
  while (JSON.stringify(map).length > MAP_BUDGET && drops.length) drops.shift()!();
  return map;
}

async function cappedJson(res: Response, maxBytes: number): Promise<unknown> {
  const reader = res.body?.getReader();
  if (!reader) throw new Error("Overpass returned no body");
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new Error("Overpass returned too much data");
    }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

const isOsm = (v: unknown): v is { elements: OsmElement[] } =>
  typeof v === "object" &&
  v !== null &&
  Array.isArray((v as { elements?: unknown }).elements) &&
  (v as { elements: unknown[] }).elements.every((e) => typeof e === "object" && e !== null);

export async function fetchMap(
  points: LonLat[],
  fetcher: typeof fetch,
  pauseMs = 5_000,
  maxBytes = MAP_BYTES,
): Promise<MapData> {
  const area = mapArea(points);
  const body = new URLSearchParams({ data: overpassQuery(area) }).toString();
  let res: Response | undefined;
  // Overpass sheds load with 429 and 50x; back off and try twice more.
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, pauseMs * 3 ** (attempt - 1)));
    res = await fetcher(OVERPASS, {
      method: "POST",
      headers: { "User-Agent": USER_AGENT, "Content-Type": "application/x-www-form-urlencoded" },
      body,
      // The same terms as the forecast request: no cookies, no referrer, and no following a redirect to another host.
      credentials: "omit",
      referrerPolicy: "no-referrer",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(60_000),
    });
    if (![429, 502, 503, 504].includes(res.status)) break;
  }
  if (!res!.ok) throw new Error(`Overpass returned ${res!.status}`);
  const osm = await cappedJson(res!, maxBytes);
  if (!isOsm(osm)) throw new Error("Overpass returned data in an unexpected shape");
  return shapeMap(osm, area);
}

// The query holds the area and the detail, so a re-cut segment misses the cache.
export const mapKey = (points: LonLat[]) => overpassQuery(mapArea(points));
export type MapCache = Record<string, MapData>;

export const MAX_SEGMENTS = 8;
const NO_CONSENT =
  "build needs --consent, given only once the rider has agreed to send each segment's start to Open-Meteo and its map area to the Overpass API.";

export type BuildInput = {
  segments: Segment[];
  // The rider's yes to sending coordinates out; nothing is fetched without it.
  consent: boolean;
  rider?: { powerW: number; massKg: number; cdaM2: number };
  map?: boolean;
  mapCache?: MapCache;
  timeZone?: string;
  now?: Date;
  fetcher?: typeof fetch;
};

// A failed map fetch must not fail the build; the page falls back to a plain grid.
async function mapFor(seg: Segment, wanted: boolean, fetcher: typeof fetch, cache?: MapCache) {
  if (!wanted) return { map: null, mapError: "not requested" };
  try {
    const key = mapKey(seg.points);
    const map = cache?.[key] ?? (await fetchMap(seg.points, fetcher));
    if (cache) cache[key] = map;
    return { map, mapError: null };
  } catch (err) {
    return { map: null, mapError: err instanceof Error ? err.message : String(err) };
  }
}

export async function buildData(input: BuildInput) {
  if (input.consent !== true) throw new Error(NO_CONSENT);
  if (!Array.isArray(input.segments) || input.segments.length === 0) throw new Error("The segments file holds no segments.");
  if (input.segments.length > MAX_SEGMENTS)
    throw new Error(`A dashboard takes up to ${MAX_SEGMENTS} segments; the file holds ${input.segments.length}.`);
  const fetcher = input.fetcher ?? fetch;
  const now = input.now ?? new Date();
  const rider = input.rider ? riderFromPower(input.rider) : referenceRider;
  const out = [];
  for (const seg of input.segments) {
    if (!Array.isArray(seg.points) || seg.points.length < 2) throw new Error(`${seg.name}: needs at least two points.`);
    // SprintScout's gate wants a shape that didn't come from Strava's segment
    // data. Ours is cut from the rider's own ride streams or their own GPX.
    const ownShape = seg.source === "strava" || seg.source === "gpx";
    if (!ownShape) throw new Error(`${seg.name}: the shape must come from this script's cut or gpx command.`);
    const forecast = await loadRouteWind(
      { point: seg.points[0], independentConfirmed: ownShape, weatherConsent: input.consent },
      AbortSignal.timeout(20_000),
      fetcher,
      now,
    );
    const geometry = prepareGeometry({ type: "LineString", coordinates: seg.points });
    out.push({
      name: seg.name,
      source: seg.source,
      stravaSegmentId: seg.stravaSegmentId ?? null,
      points: seg.points,
      heightsM: seg.heightsM ?? null,
      lengthM: round(geometry.lengthM),
      retrievedAt: forecast.retrievedAt,
      hours: segmentHours(seg.points, forecast.hours, forecast.retrievedAt, rider),
      ...(await mapFor(seg, input.map !== false, fetcher, input.mapCache)),
    });
  }
  return {
    builtAt: now.toISOString(),
    timeZone: input.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
    rider: { calmSpeedKmh: round(rider.calmSpeedKmh, 1), reference: !input.rider },
    model: "SprintScout ride-effect-v1 (flat road, steady wind)",
    segments: out,
  };
}

export function renderHtml(data: unknown, template = readFileSync(join(here, "template.html"), "utf8")) {
  const json = JSON.stringify(data).replace(/</g, "\\u003c");
  if (!template.includes("/*__SCOUT_DATA__*/null")) throw new Error("Template has no data slot.");
  return template.replace("/*__SCOUT_DATA__*/null", () => json);
}

function args(argv: string[]) {
  const o: Record<string, string[]> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (!a.startsWith("--")) continue;
    const v = argv[i + 1] && !argv[i + 1]!.startsWith("--") ? argv[++i]! : "true";
    (o[a.slice(2)] ??= []).push(v);
  }
  return o;
}
const latLng = (s: string): [number, number] => {
  const [a, b] = s.split(",").map(Number);
  if (!Number.isFinite(a) || !Number.isFinite(b)) throw new Error(`Bad coordinate: ${s}`);
  return [a!, b!];
};

const mapCachePath = (segmentsPath: string) => `${segmentsPath.replace(/\.json$/, "")}.maps.json`;

function readMapCache(path: string): MapCache {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as MapCache;
  } catch {
    return {};
  }
}

// Two Strava segments can share a name, so the id decides when both have one.
export function upsertSegment(list: Segment[], seg: Segment): Segment[] {
  const same = (s: Segment) =>
    s.stravaSegmentId && seg.stravaSegmentId ? s.stravaSegmentId === seg.stravaSegmentId : s.name === seg.name;
  return [...list.filter((s) => !same(s)), seg];
}

function appendSegment(path: string, seg: Segment) {
  const list: Segment[] = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : [];
  const next = upsertSegment(list, seg);
  writeOutside(path, JSON.stringify(next, null, 1));
  return next.length;
}

export async function main(argv: string[]) {
  const [command, ...rest] = argv;
  const o = args(rest);
  const one = (k: string) => o[k]?.[0];
  if (command === "cut") {
    // One --streams and one --elapsed per effort, in the same order; the same
    // streams file may repeat when a ride holds the segment twice.
    const streams = o.streams ?? [];
    const dist = Number(one("distance"));
    const elapsedList = (o.elapsed ?? []).map(Number);
    if (
      !streams.length ||
      !Number.isFinite(dist) ||
      elapsedList.length !== streams.length ||
      !elapsedList.every(Number.isFinite) ||
      !one("name") ||
      !one("out")
    )
      throw new Error("cut needs --streams <file> and --elapsed <s> for each effort, --distance <m>, --name and --out");
    const elapsed = elapsedList[0]!;
    const hrList = (o.hr ?? []).map(Number);
    if (hrList.length && hrList.length !== streams.length) throw new Error("Give --hr for every effort or for none.");
    const parsed = new Map<string, Streams>();
    const read = (f: string) => {
      if (!parsed.has(f)) parsed.set(f, JSON.parse(readFileSync(f, "utf8")) as Streams);
      return parsed.get(f)!;
    };
    const rides = streams.map((f, i) => ({
      streams: read(f),
      distanceM: dist,
      elapsedS: elapsedList[i]!,
      ...(hrList.length ? { avgHr: hrList[i]! } : {}),
    }));
    const anchors = one("start") && one("finish") ? { start: latLng(one("start")!), finish: latLng(one("finish")!) } : undefined;
    const cut = cutSegment(rides, anchors);
    const count = appendSegment(one("out")!, {
      name: one("name")!,
      points: cut.points,
      ...(cut.heightsM ? { heightsM: cut.heightsM } : {}),
      source: "strava",
      ...(one("segment-id") ? { stravaSegmentId: one("segment-id")! } : {}),
    });
    const off = Math.abs(cut.lengthM - dist) / dist;
    console.log(
      JSON.stringify({
        name: one("name"),
        method: cut.method,
        lengthM: cut.lengthM,
        effortM: dist,
        elapsedS: cut.elapsedS,
        effortS: elapsed,
        points: cut.points.length,
        heights: Boolean(cut.heightsM),
        check: off <= 0.05 ? "ok" : `length is ${(off * 100).toFixed(1)}% off the effort; check the cut`,
        segmentsInFile: count,
      }),
    );
    return;
  }
  if (command === "gpx") {
    if (!one("file") || !one("name") || !one("out")) throw new Error("gpx needs --file, --name and --out");
    const track = parseGpx(readFileSync(one("file")!, "utf8"));
    const s = trackStretch(
      track.points.map((p) => [p.lon, p.lat] as LonLat),
      0,
      track.points.length - 1,
    );
    const heights = s.indices.map((i) => track.points[i]!.ele);
    const count = appendSegment(one("out")!, {
      name: one("name")!,
      points: s.points,
      ...(heights.every((h) => h !== null) ? { heightsM: heights.map((h) => round(h!)) } : {}),
      source: "gpx",
    });
    console.log(JSON.stringify({ name: one("name"), lengthM: round(s.lengthM), points: s.points.length, segmentsInFile: count }));
    return;
  }
  if (command === "build") {
    if (!one("segments") || !one("out")) throw new Error("build needs --segments <file> and --out <file.html>");
    if (one("consent") !== "true") throw new Error(NO_CONSENT);
    const segments = JSON.parse(readFileSync(one("segments")!, "utf8")) as Segment[];
    const power = one("power");
    const wantMap = one("no-map") !== "true";
    const cachePath = mapCachePath(one("segments")!);
    const mapCache = readMapCache(cachePath);
    const data = await buildData({
      segments,
      consent: true,
      map: wantMap,
      mapCache,
      ...(one("tz") ? { timeZone: one("tz")! } : {}),
      ...(power
        ? { rider: { powerW: Number(power), massKg: Number(one("mass") ?? 85), cdaM2: Number(one("cda") ?? 0.36) } }
        : {}),
    });
    // The cache shows where the rider rides, so it stays out of repos like the page does.
    if (wantMap && !insideGitRepo(cachePath)) {
      const live = segments.map((s) => mapKey(s.points)).filter((k) => mapCache[k]);
      writeOutside(cachePath, JSON.stringify(Object.fromEntries(live.map((k) => [k, mapCache[k]]))));
    }
    writeOutside(one("out")!, renderHtml(data));
    const best = data.segments.map((s) => {
      const usable = s.hours.filter((h) => h.deltaS !== null);
      const b = usable.reduce((a, h) => (h.deltaS! < a.deltaS! ? h : a), usable[0]!);
      return { name: s.name, bestAt: b?.at, bestDeltaS: b?.deltaS, map: s.map ? true : s.mapError };
    });
    console.log(JSON.stringify({ out: one("out"), segments: best }));
    return;
  }
  throw new Error("Usage: scout.mjs cut | gpx | build (see SKILL.md)");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main(process.argv.slice(2)).catch((e: Error) => {
    console.error(`Error: ${e.message}`);
    process.exit(1);
  });
