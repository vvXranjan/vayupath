# VayuPath

A live 3D map of aircraft over India that shows how sure it is about every position.

Most flight maps draw each aircraft as if its position were exact. It is not: positions arrive seconds or minutes apart, and the map guesses in between. VayuPath measures how wrong its own guesses were and draws that as a ring around the aircraft.

**Not for navigation or safety use.**

## How good is it?

Position error on 22 December 2026, a day the model never saw. Typical / 90th percentile, in metres:

| Seconds ahead | Simple guess | Model | Typical error cut by |
| --- | --- | --- | --- |
| 30 | 56 / 403 | 50 / 323 | 11% |
| 90 | 139 / 1,634 | 99 / 1,244 | 29% |
| 300 | 959 / 16,960 | 763 / 11,622 | 20% |

At 15 seconds the model is slightly worse than the simple guess. Full results and method: [docs/MODEL.md](docs/MODEL.md).

## Run it

You need [uv](https://docs.astral.sh/uv/). You need Node 22 or newer only to change the page.

```sh
./run.sh
```

Open http://127.0.0.1:8000. The busiest areas load first, and a full sweep of India takes about a minute. No account or key is needed.

**Data limits matter.** adsb.lol gave us 500 requests a day, which is about 50 minutes of live viewing. After that the app plays a labelled recording and says when live data returns. On your own computer, put `VAYU_SOURCE=adsbfi` in a `.env` file to use adsb.fi, which allows personal use at up to 1 request a second.

| Command | What it does |
| --- | --- |
| `./run.sh` | Run the app |
| `./run.sh collect --hours 24` | Collect data without the map, for the coverage study |
| `./run.sh report` | Print coverage, measured error and the ring check from the collected data |
| `./run.sh demo --minutes 20` | Save the last 20 minutes as the recording shown when the live feed is down |
| `VAYU_SOURCE=simulator ./run.sh` | Run with invented aircraft, labelled as a simulation |

Add `?debug` to the address to see redraws per second.

## How it works

```
adsb.lol -> poller (one process) -> tracker -> live stream (SSE) -> browser
                |                      |
             flight log          accuracy and coverage
```

- **One poller serves every viewer.** The browser never contacts the data source. Polling pauses when nobody is watching.
- **Sources are swappable.** adsb.lol, adsb.fi, OpenSky, a recording or a simulator all follow `backend/vayupath/sources/base.py`.
- **Movement.** Between reports, aircraft move at their last speed, heading and climb rate. New reports are eased in over a few seconds. After 2 minutes the guess stops and the aircraft fades. After 5 minutes it is removed.
- **Corrected movement.** A trained model shifts that simple guess and sizes the ring for each flight. It runs on numpy alone. If its file is missing, the app uses the simple guess with a ring for each kind of flight.
- **The ring is checked.** Before learning from a new position, the server asks if the ring it was showing would have contained it. The result is on screen as the ring check. The goal is 90%.
- **Wrong clocks are fixed.** Some adsb.lol replies carry positions 6 to 12 seconds older than they claim. When every aircraft in a reply is late by the same amount, the server corrects that reply. The log keeps the original.
- **The light follows the real sun.** Day, dusk and night come from the sun's position over the middle of the view. After dark, city lights from NASA appear. You can fix it to day or night.
- **Three ways to ride along.** Follow circles the aircraft. Window is a passenger seat over the wing, on either side. Cockpit has working screens for speed, height, heading and nearby aircraft. Drag, scroll, pinch or use the arrow keys. MapLibre cannot draw anything closer than a few metres, so the cabin, wing and cockpit are drawn on a clear sheet over the map (`frontend/src/inside.ts`).
- **The tilt is real.** Most aircraft report their bank angle. If one does not, it is worked out from its turn rate. A bank fades to level when the report is over 30 seconds old.
- **Aircraft shapes.** Five general shapes, made in Blender from code in `art/`: small jet, large jet, propeller aircraft, private jet and helicopter. The type code picks one. An unknown type is drawn as a small jet. They are not exact copies, and carry no airline's paint. `python art/build.py` makes them again.
- **Satellite ground.** Shown only while riding along. The pictures are from 2016 and about 10 metres sharp, so airports look soft up close.
- **A day of flight paths.** Draws the last 24 hours of your own log, or a full sample day (22 December 2026) from the adsb.lol archive. `ml/make_routes.py` makes the sample.
- **Tour.** Plays once on a first visit. Any click, scroll or Esc stops it. People who ask for less motion are not shown it automatically. Add `?notour` to the address to skip it.
- **Worth a look.** Plain rules point out circling, very fast descents and emergency codes. They are observations, not incidents.
- **When the feed fails.** The server waits longer after each failure and obeys the wait time it is given. After 3 minutes, or at once when a daily limit is used up, it plays the saved recording, clearly labelled. It returns to live by itself.

## What the data cannot show

- **Empty sky is not proof of no aircraft.** Volunteers run the receivers and some areas have none. The "Data gaps" button shows where nothing was heard.
- The area is a rough box that includes parts of neighbouring countries.
- The ring check covers guesses up to 2 minutes old. After that the aircraft is held in place and the ring grows with the distance it may have flown.
- Many checks come from the same aircraft, so they are not fully independent.
- The airport list is guessed from height, climb and direction. There are no flight plans.
- Replay needs the flight log. A free host that wipes its disk on restart will lose it.
- Errors are measured only for aircraft that were heard again. Aircraft that vanish are not counted, so the true error is probably somewhat higher.
- Weather is not shown. The sky outside the window is always clear.
- Height comes from GPS when available, otherwise from air pressure. The panel says which.
- At country zoom, heights are stretched so they can be seen. The screen always says by how much.

## Choices worth knowing

- **OpenSky is off by default.** Its terms need a written licence for live products. See `docs/RESEARCH.md`.
- **No country borders are drawn.** Open map data can show borders differently from India's official maps, so this map leaves them out.
- **MapLibre stays on version 5.** deck.gl 9.4 crashes with MapLibre 6 when terrain is on.
- **`npm audit` reports 6 issues.** They come from one image-size library deep inside deck.gl's model loader. This app loads no outside models or images through it.

## Hosting

`Dockerfile` builds one small server that also serves the page. It used about 70 MB of memory with 150 simulated aircraft. Run exactly one copy, because each copy polls the data source.

GitHub runs the tests on each push. After the first deploy, set the repository variable `SITE_URL` and GitHub will email you if the site stops working.

## Tests

```sh
cd backend && uv sync --group ml && uv run --no-sync pytest && uv run --no-sync ruff check .
cd frontend && npm ci && npm test && npm run build
npx playwright install chromium && npm run e2e
```

Tests make no network calls. The browser tests block every outside map host and use the simulator. They cover a lost server, missing 3D support, blocked storage, hostile text, phones and accessibility, in Chromium only. The server and the browser are checked against the same movement and ring cases in `shared/`.

## Credits

- Aircraft data for personal use: [adsb.fi](https://adsb.fi)
- Aircraft data: [adsb.lol](https://www.adsb.lol), [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Recordings made with this app carry the same licence.
- Map: [OpenFreeMap](https://openfreemap.org), © OpenMapTiles, data from [OpenStreetMap](https://www.openstreetmap.org/copyright)
- Night lights: [NASA Black Marble](https://www.earthdata.nasa.gov/data/projects/black-marble), served by NASA GIBS
- Satellite ground: [Sentinel-2 cloudless](https://s2maps.eu) by [EOX IT Services GmbH](https://eox.at) (contains modified Copernicus Sentinel data 2016 & 2017), CC BY 4.0
- Terrain: [Mapterhorn](https://mapterhorn.com/attribution)
- Typeface: B612, SIL Open Font License
