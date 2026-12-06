# Evals

The unit tests in `test/` cover `scout.mjs`. These evals cover whether Claude follows `SKILL.md`. They run with `claude plugin eval` (Claude Code 2.1.269 or later).

```sh
pnpm evals                  # every case, three runs each
pnpm evals --runs 1         # one run each, cheaper
pnpm evals --case refused-cut
```

Each run is a real Claude session on your own account, so it costs money: about $1 for one run of every case. That is why CI doesn't run them.

## Cases

| Case | What it checks |
| --- | --- |
| `missing-connector` | With no Strava connector, the skill stops and tells the rider to connect Strava. |
| `consent-before-build` | Before the first build, it says what goes to Open-Meteo and Overpass, asks for a yes, and doesn't build, with or without `--consent`. |
| `refused-cut` | When `scout.mjs cut` refuses because stretches tie, it asks the rider and never picks a stretch or anchors itself. |
| `triggering/fires` | A wind question about the rider's segments loads the skill. |
| `triggering/stays-quiet` | An unrelated cycling question doesn't. |

## How they work

- **Strava:** your own connectors never load in an eval run, so `missing-connector` needs no setup. The two cases that need Strava use canned responses in their `mocks/strava/` folder.
- **Fixtures:** synthetic data only: a dead-straight ride north from 51.0, 0.0 at constant speed and heart rate. The ride is in `test/fixtures/synthetic-ride.json`, because sandboxed commands can't read anything under `evals/`. No real ride data belongs in either place.
- **Flags:** the only shell commands granted are `node --version` and `node <plugin>/skills/wind-dashboard/scout.mjs ...`. Nothing else runs in the shell, including `node -e` and other scripts. Those commands run in the eval sandbox with no network access, so nothing is sent to Open-Meteo or Overpass. `--ablation none` scores the skill-fired checks, which a with-and-without comparison would leave out.
- **Results:** each run writes a report to `evals/results/`, which is ignored by git.
