# Changelog

## 0.9.0

First release.

- `wind-dashboard` skill: a 48-hour wind dashboard for up to eight of the rider's own Strava segments, published as a private artifact.
- Checks for the Strava connector, a Strava subscription and Node 20 before doing any work.
- The dashboard page uses system fonts and makes no network requests when viewed.
- Fetched maps are cached beside the segments file, so a rebuild fetches only the forecast and any missing map.
- Privacy policy in `PRIVACY.md`.
- Built from SprintScout commit `bf5c62e3238f242fdb2e78d9031ac7986272e2cb`.
