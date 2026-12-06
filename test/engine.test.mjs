// Tests run against the built bundle, the file the skill actually runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildData,
  cutSegment,
  effortWindows,
  insideGitRepo,
  MAX_SAMPLES,
  MAX_SEGMENTS,
  upsertSegment,
  writeOutside,
  clipLine,
  clipRing,
  fetchMap,
  joinRings,
  mapArea,
  overpassQuery,
  renderHtml,
  shapeMap,
  USER_AGENT,
} from "../skills/wind-dashboard/scout.mjs";

// 0.0000898° of latitude is about 10 m.
function straightRide(seconds, speedMps = 10) {
  const location = [], distance = [], time = [], altitude = [], heart_rate = [];
  for (let s = 0; s <= seconds; s++) {
    location.push([51 + (s * speedMps * 0.00000898), 0]);
    distance.push(s * speedMps);
    time.push(s);
    altitude.push(20 + s * 0.01);
    heart_rate.push(s < seconds / 2 ? 120 : 150);
  }
  return { location, distance, time, altitude, heart_rate };
}

test("a ride that holds the effort once gives that stretch", () => {
  const streams = straightRide(300);
  // A slow middle stretch: only one window covers 500 m in 80 s.
  for (let s = 101; s <= 300; s++) streams.distance[s] = streams.distance[s] - (s <= 180 ? (s - 100) * 3.75 : 300);
  const cut = cutSegment([{ streams, distanceM: 500, elapsedS: 80 }]);
  assert.match(cut.method, /one matching pass|best of/);
  assert.ok(Math.abs(cut.elapsedS - 80) <= 3);
  assert.ok(cut.heightsM.length === cut.points.length);
});

test("a steady ride where many stretches fit is refused, not guessed", () => {
  const streams = straightRide(600);
  streams.heart_rate = streams.heart_rate.map(() => 130);
  assert.throws(
    () => cutSegment([{ streams, distanceM: 500, elapsedS: 50, avgHr: 130 }]),
    /about equally|anchors/,
  );
});

test("heart rate separates two passes that distance and time cannot", () => {
  const streams = straightRide(600);
  const first = effortWindows({ streams, distanceM: 500, elapsedS: 50, avgHr: 120 });
  const second = effortWindows({ streams, distanceM: 500, elapsedS: 50, avgHr: 150 });
  assert.ok(first.every((w) => w.finish <= 310));
  assert.ok(second.every((w) => w.start >= 290));
});

test("anchors pick the stretch between the start and the finish", () => {
  const streams = straightRide(300);
  const cut = cutSegment([{ streams, distanceM: 1000, elapsedS: 100 }], {
    start: [51 + 50 * 10 * 0.00000898, 0],
    finish: [51 + 150 * 10 * 0.00000898, 0],
  });
  assert.equal(cut.start, 50);
  assert.equal(cut.finish, 150);
  assert.equal(cut.method, "anchors");
});

function forecastStub(start, fromDegrees) {
  const time = Array.from({ length: 48 }, (_, i) => start / 1000 + i * 3600);
  const col = (v) => time.map(() => v);
  return {
    utc_offset_seconds: 0,
    hourly_units: {
      time: "unixtime", wind_speed_10m: "m/s", wind_direction_10m: "°", wind_gusts_10m: "m/s",
      precipitation: "mm", precipitation_probability: "%",
    },
    hourly: {
      time, wind_speed_10m: col(6), wind_direction_10m: col(fromDegrees), wind_gusts_10m: col(9),
      precipitation: col(0), precipitation_probability: col(10), weather_code: col(1), is_day: col(1),
    },
  };
}
const fakeFetch = (fromDegrees) => async (url) => {
  const u = new URL(String(url));
  if (u.hostname === "api.open-meteo.com") {
    const start = Date.parse(u.searchParams.get("start_hour") + ":00Z");
    return new Response(JSON.stringify(forecastStub(start, fromDegrees)));
  }
  throw new Error("unexpected request " + url);
};

test("a wind from behind makes the northbound segment faster every hour", async () => {
  const data = await buildData({
    consent: true,
    segments: [{ name: "North", points: [[0, 51], [0, 51.009]], source: "gpx" }],
    map: false,
    now: new Date("2026-11-01T10:30:00Z"),
    fetcher: fakeFetch(180),
    timeZone: "Europe/London",
  });
  const hours = data.segments[0].hours;
  assert.equal(hours.length, 48);
  assert.equal(hours[0].at, "2026-11-01T11:00:00.000Z");
  assert.ok(hours.every((h) => h.deltaS < 0 && h.tailwindMps > 5.9));
  assert.equal(hours[0].wind, "Tailwind");
});

test("a headwind makes it slower", async () => {
  const data = await buildData({
    consent: true,
    segments: [{ name: "North", points: [[0, 51], [0, 51.009]], source: "gpx" }],
    map: false,
    now: new Date("2026-11-01T10:30:00Z"),
    fetcher: fakeFetch(0),
  });
  assert.ok(data.segments[0].hours.every((h) => h.deltaS > 0));
});

test("the page carries the data and cannot be broken out of its script", () => {
  const html = renderHtml({ name: "</script><b>x" }, "<script>const DATA = /*__SCOUT_DATA__*/null;</script>");
  assert.ok(!html.includes("</script><b>"));
  assert.ok(html.includes("\\u003c/script>"));
});

test("output inside a git repository is refused", () => {
  const dir = mkdtempSync(join(tmpdir(), "scout-"));
  mkdirSync(join(dir, ".git"));
  assert.equal(insideGitRepo(join(dir, "out.html")), true);
  assert.equal(insideGitRepo(join(tmpdir(), "elsewhere", "out.html")), false);
});

test("the page links segments only as View on Strava and says it is not endorsed", () => {
  const template = readFileSync(new URL("../skills/wind-dashboard/template.html", import.meta.url), "utf8");
  assert.match(template, /<a id="seg-strava"[^>]*>View on Strava<\/a>/);
  assert.match(template, /not affiliated with or endorsed by Strava/);
});

test("the page loads nothing from the network when it is viewed", () => {
  const template = readFileSync(new URL("../skills/wind-dashboard/template.html", import.meta.url), "utf8");
  assert.doesNotMatch(template, /<link\b/i);
  assert.doesNotMatch(template, /<(script|img|iframe|video|audio|source)\b[^>]*\bsrc=/i);
  assert.doesNotMatch(template, /@import|@font-face|url\(\s*["']?(https?:)?\/\//i);
  assert.doesNotMatch(template, /\b(fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon)\b/);
});

test("every bundled package's licence ships beside the bundle", () => {
  const licences = readFileSync(new URL("../skills/wind-dashboard/THIRD_PARTY_LICENSES", import.meta.url), "utf8");
  for (const name of ["SprintScout", "@turf/distance", "@turf/bearing", "@turf/destination", "@turf/helpers", "@turf/invariant", "zod"])
    assert.ok(licences.includes(`\n${name}`), `missing ${name}`);
  assert.ok((licences.match(/Permission is hereby granted/g) ?? []).length >= 7);
});

test("the map area covers the route with room to spare, in 4:3", () => {
  const { bbox: [w, s, e, n], detail } = mapArea([[-0.43, 51.37], [-0.42, 51.365]]);
  assert.ok(w < -0.43 && e > -0.42 && s < 51.365 && n > 51.37);
  const kx = Math.cos((51.37 * Math.PI) / 180) * 111320;
  assert.ok(Math.abs(((e - w) * kx) / ((n - s) * 110540) - 4 / 3) < 0.01);
  assert.equal(detail, "full");
  assert.equal(mapArea([[-0.5, 51.3], [-0.3, 51.4]]).detail, "major");
});

test("the Overpass query asks for the area as south, west, north, east", () => {
  const q = overpassQuery({ bbox: [-0.44, 51.36, -0.41, 51.38], detail: "full" });
  assert.match(q, /\[bbox:51\.36,-0\.44,51\.38,-0\.41\]/);
  assert.match(q, /cycleway/);
  assert.doesNotMatch(overpassQuery({ bbox: [-0.44, 51.36, -0.41, 51.38], detail: "major" }), /cycleway|residential/);
});

test("lines are cut at the map edge and keep their inside runs", () => {
  const box = [0, 0, 10, 10];
  assert.deepEqual(clipLine([[-5, 5], [5, 5], [15, 5]], box), [[[0, 5], [5, 5], [10, 5]]]);
  assert.deepEqual(clipLine([[5, 5], [5, 15], [6, 5]], box).length, 2);
  assert.deepEqual(clipLine([[20, 20], [30, 30]], box), []);
});

test("areas are clipped to the box and split ways join into rings", () => {
  const clipped = clipRing([[-5, -5], [5, -5], [5, 5], [-5, 5]], [0, 0, 10, 10]);
  assert.ok(clipped.every(([x, y]) => x >= 0 && x <= 10 && y >= 0 && y <= 10));
  assert.equal(clipped.length, 4);
  const [ring] = joinRings([[[0, 0], [1, 0], [1, 1]], [[0, 0], [0, 1], [1, 1]]]);
  assert.deepEqual(ring, [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]);
});

const geom = (pts) => pts.map(([lon, lat]) => ({ lon, lat }));
const osmFixture = {
  elements: [
    { type: "way", tags: { highway: "primary" }, geometry: geom([[-1, 51.0045], [1, 51.0045]]) },
    { type: "way", tags: { highway: "residential" }, geometry: geom([[0.001, 51.002], [0.001, 51.006]]) },
    { type: "way", tags: { name: "no class" }, geometry: geom([[0, 51], [0, 51.01]]) },
    {
      type: "relation",
      tags: { natural: "water", type: "multipolygon" },
      members: [
        { type: "way", role: "outer", geometry: geom([[-0.002, 51.003], [0.002, 51.003], [0.002, 51.006]]) },
        { type: "way", role: "outer", geometry: geom([[-0.002, 51.003], [-0.002, 51.006], [0.002, 51.006]]) },
      ],
    },
  ],
};

test("OSM data becomes compact lines and areas inside the map area", () => {
  const area = mapArea([[0, 51], [0, 51.009]]);
  const map = shapeMap(osmFixture, area);
  const [w, s, e, n] = area.bbox;
  assert.equal(map.lines.major.length, 1);
  const road = map.lines.major[0];
  assert.deepEqual([road[0], road[road.length - 2]], [w, e]);
  assert.equal(map.lines.minor.length, 1);
  assert.equal(map.areas.water.length, 1);
  const all = [...Object.values(map.lines).flat(), ...Object.values(map.areas).flat(2)];
  for (const xs of all)
    for (let k = 0; k < xs.length; k += 2) assert.ok(xs[k] >= w && xs[k] <= e && xs[k + 1] >= s && xs[k + 1] <= n);
});

test("the build fetches the map from Overpass with an identifying User-Agent", async () => {
  const seen = [];
  const forecast = fakeFetch(180);
  const fetcher = async (url, init) => {
    if (new URL(String(url)).hostname !== "overpass-api.de") return forecast(url, init);
    seen.push(init);
    return new Response(JSON.stringify(osmFixture));
  };
  const data = await buildData({
    consent: true,
    segments: [{ name: "North", points: [[0, 51], [0, 51.009]], source: "gpx" }],
    now: new Date("2026-11-01T10:30:00Z"),
    fetcher,
  });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].headers["User-Agent"], USER_AGENT);
  assert.match(USER_AGENT, /https:\/\/github\.com\/newell-paul\/sprint-scout-plugin/);
  assert.equal(data.segments[0].map.lines.major.length, 1);
  assert.equal(data.segments[0].mapError, null);
});

test("a failed map leaves the page without one and says why", async () => {
  const forecast = fakeFetch(180);
  const fetcher = async (url, init) =>
    new URL(String(url)).hostname === "overpass-api.de" ? new Response("busy", { status: 400 }) : forecast(url, init);
  const data = await buildData({
    consent: true,
    segments: [{ name: "North", points: [[0, 51], [0, 51.009]], source: "gpx" }],
    now: new Date("2026-11-01T10:30:00Z"),
    fetcher,
  });
  assert.equal(data.segments[0].map, null);
  assert.equal(data.segments[0].mapError, "Overpass returned 400");
});

test("a rebuild takes a cached map and fetches only the ones it lacks", async () => {
  let mapCalls = 0;
  let up = true;
  const forecast = fakeFetch(180);
  const fetcher = async (url, init) => {
    if (new URL(String(url)).hostname !== "overpass-api.de") return forecast(url, init);
    mapCalls++;
    return up ? new Response(JSON.stringify(osmFixture)) : new Response("", { status: 400 });
  };
  const north = { name: "North", points: [[0, 51], [0, 51.009]], source: "gpx" };
  const east = { name: "East", points: [[0.1, 51], [0.11, 51]], source: "gpx" };
  const now = new Date("2026-11-01T10:30:00Z");
  const mapCache = {};
  await buildData({ consent: true, segments: [north], now, fetcher, mapCache });
  assert.equal(mapCalls, 1);
  assert.equal(Object.keys(mapCache).length, 1);
  up = false;
  const again = await buildData({ consent: true, segments: [north, east], now, fetcher, mapCache });
  assert.equal(mapCalls, 2);
  assert.equal(again.segments[0].map.lines.major.length, 1);
  assert.equal(again.segments[1].map, null);
  assert.equal(Object.keys(mapCache).length, 1);
});

test("a busy Overpass is retried, up to three tries in all", async () => {
  let calls = 0;
  const flaky = async () => (++calls < 3 ? new Response("", { status: 504 }) : new Response(JSON.stringify(osmFixture)));
  const map = await fetchMap([[0, 51], [0, 51.009]], flaky, 1);
  assert.equal(calls, 3);
  assert.equal(map.lines.major.length, 1);
  calls = 0;
  const down = async () => (++calls, new Response("", { status: 502 }));
  await assert.rejects(fetchMap([[0, 51], [0, 51.009]], down, 1), /Overpass returned 502/);
  assert.equal(calls, 3);
});

const gpxSeg = (name, lon = 0) => ({ name, points: [[lon, 51], [lon, 51.009]], source: "gpx" });

test("a build without the rider's consent sends nothing", async () => {
  let calls = 0;
  const fetcher = async () => (calls++, new Response("{}"));
  for (const consent of [undefined, false, "true"])
    await assert.rejects(buildData({ consent, segments: [gpxSeg("North")], fetcher }), /needs --consent/);
  assert.equal(calls, 0);
});

test("a shape the script did not cut is refused before any request", async () => {
  let calls = 0;
  const fetcher = async () => (calls++, new Response("{}"));
  await assert.rejects(
    buildData({ consent: true, segments: [{ ...gpxSeg("North"), source: "elsewhere" }], fetcher }),
    /must come from this script/,
  );
  assert.equal(calls, 0);
});

test("more than eight segments are refused before any request", async () => {
  let calls = 0;
  const fetcher = async () => (calls++, new Response("{}"));
  const segments = Array.from({ length: MAX_SEGMENTS + 1 }, (_, i) => gpxSeg(`S${i}`, i / 100));
  await assert.rejects(buildData({ consent: true, segments, fetcher }), /up to 8 segments/);
  await assert.rejects(buildData({ consent: true, segments: [], fetcher }), /no segments/);
  assert.equal(calls, 0);
});

test("the map request sends no cookies or referrer and follows no redirect", async () => {
  let init;
  await fetchMap([[0, 51], [0, 51.009]], async (_url, i) => ((init = i), new Response(JSON.stringify(osmFixture))), 1);
  assert.equal(init.redirect, "error");
  assert.equal(init.credentials, "omit");
  assert.equal(init.referrerPolicy, "no-referrer");
});

test("an oversized or misshapen map response is refused", async () => {
  const line = [[0, 51], [0, 51.009]];
  const big = async () => new Response(JSON.stringify(osmFixture));
  await assert.rejects(fetchMap(line, big, 1, 10), /too much data/);
  for (const body of ["{}", '{"elements":{}}', '{"elements":[null]}', "[]"])
    await assert.rejects(fetchMap(line, async () => new Response(body), 1), /unexpected shape/);
});

test("a link into a git repository is refused by the write itself", () => {
  const repo = mkdtempSync(join(tmpdir(), "scout-repo-"));
  mkdirSync(join(repo, ".git"));
  const scratch = mkdtempSync(join(tmpdir(), "scout-scratch-"));
  symlinkSync(repo, join(scratch, "linked"));
  symlinkSync(join(repo, "later.html"), join(scratch, "dangling.html"));
  assert.throws(() => writeOutside(join(scratch, "linked", "out.html"), "x"), /Refusing to write/);
  assert.throws(() => writeOutside(join(scratch, "dangling.html"), "x"), /Refusing to write/);
  assert.equal(existsSync(join(repo, "out.html")), false);
  assert.equal(existsSync(join(repo, "later.html")), false);
  writeOutside(join(scratch, "out.html"), "x");
  assert.equal(readFileSync(join(scratch, "out.html"), "utf8"), "x");
});

test("a ride with too many samples is refused", () => {
  const n = MAX_SAMPLES + 1;
  const streams = { location: [], distance: Array.from({ length: n }, (_, i) => i), time: Array.from({ length: n }, (_, i) => i) };
  assert.throws(() => effortWindows({ streams, distanceM: 100, elapsedS: 100 }), /resolution 400 or 800/);
});

test("segments are told apart by Strava id, then by name", () => {
  const a = { ...gpxSeg("Hill"), stravaSegmentId: "1" };
  const b = { ...gpxSeg("Hill"), stravaSegmentId: "2" };
  assert.equal(upsertSegment([a], b).length, 2);
  assert.deepEqual(upsertSegment([a, b], { ...a, name: "Hill, renamed" }).map((s) => s.name), ["Hill", "Hill, renamed"]);
  assert.equal(upsertSegment([gpxSeg("Hill")], a).length, 1);
  assert.equal(upsertSegment([a], gpxSeg("Other")).length, 2);
});
