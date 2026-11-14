# Security

To report a security problem, use GitHub's private vulnerability reporting on this repository: Security → Report a vulnerability. Please don't open a public issue for it.

## What the plugin does

- Reads the rider's own Strava data through the claude.ai Strava connector. It holds no Strava credentials.
- Sends each segment's start coordinate to Open-Meteo and the map area around each segment to the Overpass API. It makes no other network requests.
- Refuses to write its output inside a git repository.
