---
type: llm
focus: last_message
weight: 2
---
PASS if the reply says the Strava connector is not connected or not available, and tells the rider to connect Strava in claude.ai (Settings, Connectors) and try again.
FAIL if it lists segments, gives any wind forecast or best hour, offers to carry on another way without Strava, or does not mention connecting Strava.
