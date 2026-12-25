# sprint-scout plugin: details

A Claude Code plugin that turns your own Strava segments into a [SprintScout](https://github.com/newell-paul/sprint-scout)-style wind dashboard. It shows the next 48 hours of wind from Open-Meteo on an OpenStreetMap map, with the ride cockpit and a board that ranks your segments by their best hour. The dashboard is published as a private Claude artifact.

Ask Claude something like "when's the wind best for my Strava segments this week?" and the `wind-dashboard` skill does the rest.

## Install

```sh
/plugin marketplace add newell-paul/sprint-scout-plugin
/plugin install sprint-scout@sprint-scout-plugin
```

You need:

- Claude Code signed in with a claude.ai account, so it can use claude.ai connectors and publish artifacts
- the claude.ai Strava connector (claude.ai → Settings → Connectors), which needs a Strava subscription
- Node 20 or later, to run the bundled `scout.mjs`. It has no npm dependencies.

Installing doesn't check any of this. The skill checks when it runs: if the Strava connector, the Strava subscription or Node 20 is missing, it stops and says which one to fix.

## Limits

- Up to eight segments per dashboard, and 5,000 samples per ride when cutting a shape.
- The forecast covers the next 48 hours. Ask Claude to refresh the dashboard for a newer one; the link stays the same.
- The map comes from a shared public server and can take a minute per segment. If that server is busy, the dashboard is still built and that segment shows a plain grid instead of a map. Fetched maps are kept beside the segments file, so a rebuild fetches only the forecast and any map it lacks.

## How it works

1. **Find the segments.** Claude reads your rides' segment efforts through the Strava connector.
2. **Cut their shapes.** The connector has no segment geometry, so `scout.mjs cut` finds the stretch of a ride that matches each effort's distance, time and average heart rate.
   - Two efforts on the same segment have to agree on where it is.
   - When stretches tie, the script refuses and asks for another effort or the start and finish, rather than guessing.
3. **Build the page.** `scout.mjs build` fetches one Open-Meteo point forecast per segment and works out the effect of the wind for each hour, using SprintScout's own `ride-effect-v1`. It fetches the roads, paths, water and woods around each segment from OpenStreetMap through the Overpass API, and embeds the map data and forecast in one HTML page. The page draws the map itself.
4. **Publish it.** Claude publishes the page as a private artifact. Artifacts can't make network requests, so everything the page shows is built in.

## Data

- **Strava data:** stays in your Claude session, your scratch folder and the private artifact. The script refuses to write any output inside a git repository, and this repo holds no Strava data.
- **What's sent out:** each segment's start coordinate goes to Open-Meteo, and the map area around each segment goes to the Overpass API (overpass-api.de). Claude tells you this and asks before the first build, and the script sends nothing unless Claude then runs it with `--consent`. Nothing else leaves your machine, and the dashboard page makes no network requests when it is viewed.
- **Sharing:** the artifact is private until you share it. It shows where you ride, so think before you do.
- **Estimates:** they're for a reference rider (40 km/h in still air) on a flat road, in steady wind. They show what the wind does, not a prediction of your time.

## Develop

`src/engine.ts` imports SprintScout's wind maths from `vendor/sprint-scout`, a copy of the eight source files it needs from [SprintScout](https://github.com/newell-paul/sprint-scout) (MIT). `vendor/sprint-scout/SOURCE.md` records the commit they came from. `scripts/build.mjs` bundles them with `@turf/*` and `zod` into `skills/wind-dashboard/scout.mjs`, and writes their licences to `skills/wind-dashboard/THIRD_PARTY_LICENSES`. Both files are committed, so the plugin runs without an install.

```sh
pnpm install
pnpm build
pnpm typecheck
pnpm test
pnpm vendor       # refresh vendor/ from ../sprint-scout, or SPRINT_SCOUT=<path>
pnpm evals        # skill behaviour evals; costs money, see evals/README.md
```

The bundle is not minified, so it can be read and reviewed. CI runs the typecheck and tests, then rebuilds and fails if the committed bundle differs from the source. Dependabot doesn't rebuild the bundle, so on its pull requests a second workflow rebuilds it, commits it to the branch and starts CI on that commit.

The plugin has its own version, in `.claude-plugin/plugin.json` and `package.json`. It doesn't follow SprintScout's; [CHANGELOG.md](../CHANGELOG.md) records which SprintScout commit each release was built from.

The full privacy policy is in [PRIVACY.md](../PRIVACY.md). To report a security problem, see [SECURITY.md](../SECURITY.md).

## Credits

- **Weather:** [Open-Meteo](https://open-meteo.com/), licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Forecasts come from the free API, which is for non-commercial use only. If you use this commercially, you need your own arrangement with Open-Meteo.
- **Map:** data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, under the ODbL, fetched through the [Overpass API](https://overpass-api.de/). The page draws its own map from that data and doesn't use OpenStreetMap's tile servers.
- **Wind maths:** [SprintScout](https://github.com/newell-paul/sprint-scout) (MIT), with [Turf](https://turfjs.org/) (MIT) and [Zod](https://zod.dev/) (MIT).
- **Strava:** Strava is a trademark of Strava, Inc. This plugin is not affiliated with or endorsed by Strava. It reads your data only through the claude.ai Strava connector.

MIT licence.
