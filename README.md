![SprintScout banner: chase the tailwind, find your window](docs/images/banner.jpg)

[![CI](https://github.com/newell-paul/sprint-scout-plugin/actions/workflows/ci.yml/badge.svg)](https://github.com/newell-paul/sprint-scout-plugin/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/tag/newell-paul/sprint-scout-plugin?label=release)](https://github.com/newell-paul/sprint-scout-plugin/tags)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue.svg)](LICENSE)

# sprint-scout plugin

A Claude Code plugin that builds a 48-hour wind dashboard for your own Strava segments, using [SprintScout](https://github.com/newell-paul/sprint-scout)'s wind maths, and publishes it as a private Claude artifact.

```sh
/plugin marketplace add newell-paul/sprint-scout-plugin
/plugin install sprint-scout@sprint-scout-plugin
```

Then ask Claude: "when's the wind best for my Strava segments?"

**Needs:** Claude Code signed in to claude.ai, the claude.ai Strava connector (Strava subscription), and Node 20 or later.

**Sends out:** each segment's start coordinate to Open-Meteo and its map area to the Overpass API, after asking you. Nothing else.

**Commercial use:** forecasts come from Open-Meteo's free API, which is for non-commercial use only. To use this commercially, you need your own arrangement with Open-Meteo.

**Bundle:** `skills/wind-dashboard/scout.mjs` is large (about 790 KB) because it is an unminified, readable bundle of `src/`, `vendor/`, Turf and Zod, so the plugin runs without an install. `pnpm build` reproduces it, and CI fails if the committed file differs.

How it works, limits, data, development and credits: [docs/details.md](docs/details.md).

[Changelog](CHANGELOG.md) · [Privacy](PRIVACY.md) · [Security](SECURITY.md) · [Issues](https://github.com/newell-paul/sprint-scout-plugin/issues) · [MIT licence](LICENSE). Not affiliated with Strava.
