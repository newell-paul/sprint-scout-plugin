![SprintScout banner: chase the tailwind, find your window](docs/images/banner.jpg)

[![CI](https://github.com/newell-paul/sprint-scout-plugin/actions/workflows/ci.yml/badge.svg)](https://github.com/newell-paul/sprint-scout-plugin/actions/workflows/ci.yml)

# sprint-scout plugin

A Claude Code plugin that builds a 48-hour wind dashboard for your own Strava segments, using [SprintScout](https://github.com/newell-paul/sprint-scout)'s wind maths, and publishes it as a private Claude artifact.

```sh
/plugin marketplace add newell-paul/sprint-scout-plugin
/plugin install sprint-scout@sprint-scout-plugin
```

Then ask Claude: "when's the wind best for my Strava segments?"

**Needs:** Claude Code signed in to claude.ai, the claude.ai Strava connector (Strava subscription), and Node 20 or later.

**Sends out:** each segment's start coordinate to Open-Meteo and its map area to the Overpass API, after asking you. Nothing else.

How it works, limits, data, development and credits: [docs/details.md](docs/details.md). MIT licence. Not affiliated with Strava.
