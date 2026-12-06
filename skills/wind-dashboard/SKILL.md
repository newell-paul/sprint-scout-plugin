---
name: wind-dashboard
description: Build a SprintScout wind dashboard for the rider's own Strava segments. It shows the next 48 hours of Open-Meteo wind on an OpenStreetMap map, the ride cockpit, and a board ranking segments by their best hour, published as a private artifact. Use when the rider asks when to go for their segments, wants wind on their Strava segments, or asks for a SprintScout dashboard. Needs the claude.ai Strava connector.
---

# SprintScout wind dashboard

`scout.mjs` in this skill's directory does the work. It holds SprintScout's own wind maths (`wind-v1`, `ride-effect-v1`), so the numbers match the planner. It needs only Node 20 or later. Run it as `node <this skill's directory>/scout.mjs`. In a plugin install, that is `${CLAUDE_PLUGIN_ROOT}/skills/wind-dashboard/scout.mjs`.

Run every `node` command on its own: start the command with `node`, and don't chain it with `cd`, `&&`, `;` or pipes. That way the rider can allow just `node` commands, and nothing else needs shell access.

## Data rules

- **Whose data:** only the connected athlete's own data, read through the Strava connector.
- **Where files go:**
  - Streams, segment files, the map cache and the page go in the session scratchpad.
  - The script refuses any output path inside a git repository.
  - Delete the streams files when the page is built.
- **What leaves the machine:** building the page sends each segment's start coordinate to Open-Meteo, and the map area around each segment to the Overpass API (overpass-api.de) for OpenStreetMap data. Say so once and get a yes before the first build. Send coordinates nowhere else.
- **Sharing:** the artifact is private. Before the rider shares it, tell them it shows where they ride.

## Checks first

Do these before anything else. If one fails, stop, tell the rider what to fix, and do no other work.

- **Strava connector:** look for the Strava tools (`search_activities`, `get_activity_streams`), searching deferred tools if needed. If they are missing, ask the rider to connect Strava in claude.ai under Settings → Connectors, then try again.
- **Strava subscription:** call the connector's `eligibility` tool. If the account is not eligible, say the connector needs a Strava subscription.
- **Node:** run `node --version` as a command on its own. If it is missing or below 20, ask the rider to install Node 20 or later.

## Steps

1. **Choose segments.**
   - If the rider names segments, find a ride with each one: use `search_activities` (by name, date or `point_radius`), then `get_activity_performance`, then the entry in `segment_efforts`.
   - Otherwise, read `segment_efforts` from their last five or so rides and list the segments, with how often each was ridden. Let the rider pick up to eight.
   - For each effort, note the activity id, `distance`, `elapsed_time` and `avg_hr`.

2. **Get the streams once per activity.**
   - Call `get_activity_streams` with `location`, `distance`, `altitude`, `time` and `heart_rate`, and `resolution: 400`. Use 800 for rides over two hours.
   - Write the JSON exactly as returned to `<scratch>/<activity id>.streams.json`.
   - If `heart_rate` is missing, leave it out; matching then uses distance and time only.

3. **Cut each segment.** The connector has no segment geometry, so the script finds the stretch of the ride that matches the effort's distance, time and average heart rate:

   ```sh
   node scout.mjs cut --streams <file> --elapsed <s> --hr <avg_hr> \
     [--streams <file> --elapsed <s> --hr <avg_hr>] \
     --distance <m> --name "<segment>" --segment-id <id> --out <scratch>/rider.segments.json
   ```

   - **Several efforts:** give one `--streams`/`--elapsed`/`--hr` group per effort. The same file can repeat when one ride holds the segment twice. Every effort must agree on where the segment is.
   - **Read the JSON it prints:**
     - `check` should be `ok`.
     - When `method` says "confirm the road", ask the rider whether the map shows the right road once the page is up.
   - **When it refuses** ("match about equally", "don't agree"), add another effort on that segment from a different ride. Otherwise ask the rider where it starts and finishes: a landmark is enough to place the coordinates, but confirm them with the rider. Then cut with `--start LAT,LON --finish LAT,LON`.
   - **Never work around a refusal by picking a stretch yourself.**
   - **GPX files:** a GPX file of a segment from the rider goes in with `node scout.mjs gpx --file <f.gpx> --name "<segment>" --out <same file>`.

4. **Build the page:**

   ```sh
   node scout.mjs build --consent --segments <scratch>/rider.segments.json --out <scratch>/dashboard.html \
     [--power <W> --mass <kg> --cda <m²>] [--tz <IANA zone>]
   ```

   - `--consent` records the rider's yes to what leaves the machine. Pass it only after they have said yes in this session; the script sends nothing without it. Never add it to get past the refusal.
   - Without rider inputs, the page uses SprintScout's reference rider: 40 km/h in still air on a flat road.
   - The map can take a minute per segment, because Overpass is a shared public server. If it is busy, the build still finishes: that segment's `map` in the output is the reason, and the page shows a plain grid there. Tell the rider, and offer to rebuild later. `--no-map` skips the map.
   - Fetched maps are kept in `<segments file>.maps.json` beside the segments file, so a rebuild fetches only the forecast and any map it lacks. Delete that file to fetch the maps afresh.
   - Times show in this machine's time zone unless `--tz` is given.

5. **Publish:**
   - Use the Artifact tool with `file_path` set to the dashboard, `icon: "wind"`, and a one-line description.
   - The page already meets the artifact page contract: no network at view time, the data and map embedded, and system fonts only. Don't redesign it.
   - To refresh, rebuild from the same segments file and publish to the same `url`, so the link stays the same.

6. **Report:**
   - The link.
   - Each segment's best hour and the seconds gained or lost against still air.
   - Any segment that was refused, and why.
   - Any segment without a map, and why.
   - That estimates are for a reference rider on a flat road, not a prediction of the rider's time.
