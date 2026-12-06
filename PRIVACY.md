# Privacy policy

Last updated: 6 December 2026.

The sprint-scout plugin runs on your own machine, inside your Claude Code session. Its author runs no server, collects nothing, and has no access to your data. There are no analytics, no telemetry and no accounts.

## What the plugin reads

- Your own Strava data, through the claude.ai Strava connector: your rides' segment efforts, and the GPS, time and heart-rate streams of the rides it cuts segment shapes from.
- It reads no other athlete's data and holds no Strava credentials.

## Where that data goes

- **Your Claude session.** Claude reads the Strava data to find and cut your segments, under [Anthropic's privacy policy](https://www.anthropic.com/legal/privacy) and your connector's permissions.
- **Your scratch folder.** Ride streams, segment shapes, the fetched map data and the built page are written to the session's scratch folder. The streams files are deleted when the page is built. The script refuses to write inside a git repository, including through a symbolic link.
- **A private Claude artifact.** The dashboard is published to your claude.ai account as a private artifact. It contains your segments' names, shapes and Strava segment ids, with the forecast and map data. Only you can see it until you share it. It shows where you ride.

## What is sent to third parties

Claude tells you this and asks before the first build. If you say no, nothing is sent and no dashboard is built. The script sends nothing unless it is run with `--consent`. Claude passes that flag for you, so your answer is carried by Claude following the skill's instructions, not by the script alone.

- **[Open-Meteo](https://open-meteo.com/en/terms):** the start coordinate of each segment, to fetch its forecast.
- **[Overpass API](https://overpass-api.de/)** (OpenStreetMap data): the map area around each segment, to fetch the roads, paths, water and woods drawn on the map.

Both services see your IP address, as any web request does. Neither is sent your name, your Strava identity, your ride data, your times or your heart rate. The plugin makes no other network requests, and the dashboard page makes none when it is viewed.

## Retention and deletion

- The plugin keeps nothing between sessions.
- To delete a dashboard, delete the artifact in claude.ai.
- To stop the plugin reading Strava data, disconnect the Strava connector in claude.ai, or uninstall the plugin.
- Open-Meteo and the Overpass API keep their own server logs under their own policies.

## Changes and contact

Changes to this policy are recorded in this file's git history and in the [changelog](CHANGELOG.md). For questions, open an [issue](https://github.com/newell-paul/sprint-scout-plugin/issues). For security problems, see [SECURITY.md](SECURITY.md).
