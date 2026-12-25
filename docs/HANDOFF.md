# Handoff: Real-Time 3D Flights over India

For Claude Opus 5.5 · from vvr · 24 December 2026

## Your task

Help me build and deploy a web app that shows aircraft over India moving in 3D in near real time. I am a data science and AI student and AI engineer, and this is a portfolio project. It should be polished, publicly deployed and honest about what its data can and cannot show.

Start by reading this whole document. Then verify the data source facts below, propose the repository layout, and build Phase 1.

## How I want you to work

- Read the entire repository before drawing conclusions about it.
- Return complete, production-ready files. No patches or diffs.
- Use deterministic code for anything rule-based. Use an LLM only where reasoning is really needed.
- Never invent metrics, data or API behaviour. If you have not verified something, say so.
- Ask me before any action with outside effects, such as deploying, spending money or publishing.

## Product scope

**Must have (version 1)**

- 3D map of India with terrain, tilt, rotate and zoom
- Aircraft placed at their altitude, pointed along their heading, moving smoothly
- Click an aircraft to see callsign, ICAO24 address, altitude, speed, heading, vertical rate and time of last contact
- Short trail behind each aircraft
- Follow camera, cockpit-style view and top-down view
- Search by callsign
- A visible data age indicator, a clear stale state and OpenSky attribution

**Later**

- Replay of the last 24 hours
- Airport pages with arrivals and departures
- Traffic density heatmap
- Position prediction and unusual-flight detection (see the ML section)

**Out of scope:** accounts, payments, native mobile apps, and anything that looks like operational air traffic or safety tooling.

## Data source: OpenSky Network

These points were checked on 24 December 2026. Recheck them against the [official REST docs](https://openskynetwork.github.io/opensky-api/rest.html) and the current terms of use before writing code.

- Authentication is OAuth2 client credentials only. Tokens expire after about 30 minutes, so cache and refresh them.
- Live positions come from `GET /api/states/all` with `lamin`, `lomin`, `lamax`, `lomax`.
- A box over 400 square degrees costs 4 credits per call. A standard account gets 4,000 credits a day, and anonymous use gets 400.
- Use is for research and non-commercial purposes. A third-party summary says live products or automated systems need written permission. **Check this before public deployment.**

Token URL: `https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token`

**India bounding box (rough):** lamin 6.0, lomin 68.0, lamax 37.5, lomax 97.5. This is about 929 square degrees and includes parts of neighbouring countries. Label it that way, or filter with a polygon.

**Polling budget:** 4,000 credits / 4 = 1,000 calls a day, or one every 86.4 seconds. Poll every 90 seconds, which uses 3,840 credits over 24 hours. Pause polling when nobody is watching. Read `X-Rate-Limit-Remaining` and back off on HTTP 429.

**State vector fields (array index):** 0 icao24, 1 callsign, 3 time\_position, 4 last\_contact, 5 longitude, 6 latitude, 7 baro\_altitude (m), 8 on\_ground, 9 velocity (m/s), 10 true\_track (degrees), 11 vertical\_rate (m/s), 13 geo\_altitude (m). Any of the position and motion values may be null.

**Known risks**

- Receiver coverage over India may be patchy. Measure it in Phase 0 by logging aircraft counts for a few days.
- The API may refuse requests from some cloud hosts. Test from the intended host early.
- If OpenSky is unsuitable, compare other ADS-B sources and their terms. Keep the source behind an adapter interface so it can be swapped.

## Architecture

```
OpenSky -> poller (one process) -> normaliser -> latest-state cache
                                       |              |
                                  history store   WebSocket/SSE -> browser
```

- **Backend:** Python 3.12, FastAPI, httpx, Pydantic
- **Storage:** in-memory cache to start; PostgreSQL with TimescaleDB for history when replay is added
- **Frontend:** TypeScript, Vite, MapLibre GL JS for the map and terrain, deck.gl for aircraft and trails
- **Deployment:** Docker, a static frontend host and one small always-on backend

The browser must never call OpenSky directly or see the credentials. One server-side poll serves every viewer. Do not add Kafka or other heavy infrastructure without a measured need.

## Movement and rendering

- Between polls, estimate each position by dead reckoning from velocity, true\_track and vertical\_rate.
- When new data arrives, ease toward it over a few seconds so aircraft do not jump.
- Stop extrapolating and fade an aircraft when its position is older than 2 minutes. Remove it after 5 minutes. Treat these as starting values to tune.
- Prefer geo\_altitude and fall back to baro\_altitude. Show which one is used.
- If altitude is exaggerated for visibility, say so on screen.
- Aim for smooth animation with 500 aircraft on a mid-range laptop. Measure it.

## ML extension (the part that makes this stand out)

1. **Baseline:** dead reckoning. Measure horizontal and vertical error at 30, 90 and 300 seconds against later real positions.
2. **Model:** predict the correction to that baseline, first with gradient boosting and then a small sequence model only if it is worth it.
3. **Evaluation:** split by time and by flight so no trajectory leaks between train and test. Report median and 90th percentile errors.
4. **Anomalies:** start with rules for rapid descent, holding patterns and emergency squawks (7500, 7600, 7700). Present them as observations, never as confirmed incidents.

## Build plan and done criteria

| Phase | Work | Done when |
| --- | --- | --- |
| 0 | OpenSky client, token refresh, logger, coverage check | Several days of data logged and coverage summarised |
| 1 | Backend stream and map with moving aircraft | Real aircraft move smoothly and credentials stay server-side |
| 2 | Terrain, details panel, trails, cameras, search | All version 1 features work on laptop and phone |
| 3 | Deployment, monitoring, README, demo video | Public URL runs within the credit budget |
| 4 | History, replay, ML evaluation | Model is compared honestly with the baseline |

## Quality bar

- Unit tests for parsing, nulls, token refresh, rate limiting and dead reckoning
- Tests use recorded fixtures and spend no API credits
- Secrets in environment variables, with an `.env.example`
- Logs for poll success, aircraft count, data age and credits left
- README with architecture diagram, setup steps, data limits and attribution

## Ask me first

Ask these together, and suggest a default for each:

1. Do I already have an OpenSky API client?
2. What hosting budget do I have?
3. How much time can I give this, and is there a target date?
