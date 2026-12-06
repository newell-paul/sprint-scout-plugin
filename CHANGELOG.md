# Changelog

## 0.9.1

Fixes from a code review.

- `build` needs `--consent` and sends nothing without it. Claude passes the flag only after the rider's yes.
- The map request now has the same terms as the forecast request: no cookies, no referrer, no redirects, a size limit and a shape check on the answer.
- The git-repository check follows symbolic links, and the map cache goes through it too.
- The script enforces the limit of eight segments, and of 5,000 samples per ride in `cut`.
- Segments are told apart by Strava id, so two with the same name no longer overwrite each other.

## 0.9.0

First release.

- `wind-dashboard` skill: a 48-hour wind dashboard for up to eight of the rider's own Strava segments, published as a private artifact.
- Checks for the Strava connector, a Strava subscription and Node 20 before doing any work.
- The dashboard page uses system fonts and makes no network requests when viewed.
- Fetched maps are cached beside the segments file, so a rebuild fetches only the forecast and any missing map.
- Privacy policy in `PRIVACY.md`.
- Built from SprintScout commit `bf5c62e3238f242fdb2e78d9031ac7986272e2cb`.
