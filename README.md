# VayuPath

A live 3D map of aircraft over India that shows how sure it is about every position.

Most flight maps draw each aircraft as if its position were exact. It is not: positions arrive seconds or minutes apart, and the map guesses in between. VayuPath measures how wrong its own guesses were and draws that as a ring around the aircraft.

**Not for navigation or safety use.**

## How good is it?

**Not 100%, and it never will be.** Aircraft send their own positions, volunteers pick them up, and this map fills the gaps with guesses. Some flights are missing. This is what we have measured, how, and what each number does not prove.

| Question | Measured | From what | What it does not prove |
| --- | --- | --- | --- |
| How many of India's flights are here? | **About 6 in 10** | 9 hours on 24 and 25 December 2026, against the official October count | An estimate. Different months, few hours, mostly daytime |
| How far off is a position 30 seconds after the last report? | **50 m typical, 323 m for 9 in 10** | 95,546 tests on 22 December 2026, a day the model never saw | Compared with later reports from the same aircraft, not with radar. A wrong GPS on board would not show |
| Is the aircraft inside the ring we draw? | **93%**, goal 90% | 96,399 live checks on 666 aircraft, 25 December 2026, 21:20 IST | Aircraft that went silent are not counted. Low or turning ones: 91% |
| Is the probable destination right? | **96%** of those shown | 6,968 moments on 25 December 2026. 9% of routes were hidden as doubtful | "Right" means our own landing detection agreed |
| Is the guessed landing airport right? | **95%** within 10 minutes of landing, **84%** overall | 588 aircraft that landed on 25 December 2026 | One day only. 1,189 guesses could not be checked |
| Does "minutes lost before landing" warn the next pilot? | **Only weakly** | 142 cases, 17 to 22 December 2026. After an hour with a median of 7 minutes or more, the next arrivals lost 5 | It looks back at the last hour. It is not a forecast, and not a timetable delay |
| Is the language model for questions right? | **Not measured** | Needs a key, then `./run.sh ask-check` | Nothing yet |

### What is real, what is guessed, what is invented

| Real | Guessed | Invented, for the picture only |
| --- | --- | --- |
| Position, height, speed, heading and climb, as the aircraft sent them. Old by the seconds shown. Bank too, or worked out from the turn | Everything between two reports. The ring says how sure we are | Cockpit, cabin and aircraft shapes. No airline's real paint |
| Autopilot height and heading in the cockpit window, when sent. Otherwise dashes | Route, arrival airport and time left | Which windows of a town are lit, and the exact place of each lamp |
| Time in India, and the place of the sun, moon and 58 bright stars. Checked in the tests against eclipses and the pole star | Height of the clouds, from how cold they look to Meteosat | The exact shape of each cloud |
| Where there is cloud, from Meteosat's last hourly picture. Low cloud and fog hardly show | Height of 20 of the 22 control towers | Colours of the sky, painted by eye after photos |
| How bright each town is at night, from NASA (2016) | | Engine sound, and which lights an aircraft has on |
| Wind, sight, cloud and temperature at about 22 airports, from their own weather reports (METAR). Usually under an hour old | Mist between airports: the nearest report is used, and fades out with distance | How the mist looks |
| Runways, taxiways, buildings, roads and 22 towers, from OpenStreetMap | Runway and taxiway lamps, by the usual international pattern | |

### Positions in detail

Position error on 22 December 2026, a day the model never saw. Typical / 90th percentile, in metres:

| Seconds ahead | Simple guess | Model | Typical error cut by |
| --- | --- | --- | --- |
| 30 | 56 / 403 | 50 / 323 | 11% |
| 90 | 139 / 1,634 | 99 / 1,244 | 29% |
| 300 | 959 / 16,960 | 763 / 11,622 | 20% |

At 15 seconds the model is slightly worse than the simple guess. Full results and method: [docs/MODEL.md](docs/MODEL.md).

### Airports and routes

The airport board guesses who is landing where. Tested on 25 December 2026, a day not used to set its times, with 588 aircraft that landed (positions from adsb.fi):

| Likely minutes to go | Guesses checked | Right airport | Landed in the range we gave, when the airport was right |
| --- | --- | --- | --- |
| Under 5 | 1,613 | 98% | 96% |
| 5 to 10 | 1,495 | 92% | 90% |
| 10 to 20 | 3,083 | 83% | 86% |
| Over 20 | 2,920 | 74% | 92% |

It is one guess a minute for each aircraft, so many come from the same landing. It found 69% of the landings that were less than 15 minutes away. A further 1,189 guesses could not be checked, because the aircraft went silent. A landing we did not hear counts as real when the aircraft was last heard low, sinking and near an airport. The board now covers 58 airports instead of 30. That made far guesses a little worse, because there are more airports to confuse. Repeat it on your own data with `npm run check:arrivals` in `frontend/`, while the app runs.

Aircraft do not send their route, so it is looked up by callsign in a public list. The list alone named the right destination 85% of the time on that day. After checking each route against the flight's position and heading it was 96%, with 9% of the routes hidden (6,968 moments, one each 5 minutes per flight). The time left was within 7 minutes for half of them. For 9 in 10 it was within 10 minutes with less than 120 km to go, 13 up to 1,000 km, and 19 beyond. The list is from the same day, so an older one will do worse. Repeat it with `npm run check:routes`.

### Are all flights here?

No. We estimate about 6 in 10 flights in India. Counted over nine full hours on 24 and 25 December 2026 (positions from adsb.fi), against the official monthly count for October 2026 (239,826 aircraft movements, DGCA figures as reported by The Core):

| Take-offs and landings an hour | We heard | Official average |
| --- | --- | --- |
| Delhi | 58 | 56 |
| Mumbai | 38 | 35 |
| Bengaluru | 40 | 31 |
| Chennai | 18 | 16 |
| Hyderabad | 16 | 21 |
| Navi Mumbai | 2 | 5 |
| Ahmedabad | 0 | 10 |
| All India | 217 | 322 |

That is 67% by plain count. The official figure is an average of day and night, and most of our hours were busy daytime ones. Allowing for that gives about 60%. It is an estimate: different months, and only nine hours. At 33 of the 58 airports on our list we heard nobody land or leave, among them Ahmedabad, Goa, Lucknow, Guwahati and Srinagar. More receivers are the only cure. Repeat the count with `npm run check:complete`.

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
| `./run.sh ask-check` | Score the language model on questions with a known answer. Needs a key |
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
- **Real time, by the sun.** The clock shows Indian time. Morning, afternoon, evening and night come by themselves, from the sun's real position over the middle of the view. India has one time zone but not one sunset, so Guwahati gets dark over an hour before Mumbai. You can fix it to day or night.
- **The view from a seat.** The sky, sun, moon, stars, haze, clouds and town lights are drawn in `frontend/src/outside.ts`. Colours change with the height of the sun (`frontend/src/heavens.ts`). The town lights are placed by NASA's night picture, so dark country stays dark. In a seat the buttons fade after 5 seconds. Move the mouse or tap to get them back.
- **Smooth zoom.** NASA tells browsers not to keep its pictures, so every zoom loaded them again, up to 3 seconds each. Now our server keeps them (`backend/vayupath/pictures.py`, about 50 MB in `data/pictures`) and browsers may keep them too. Hills change height in small steps and no longer throw away the finished ground.
- **Near me.** Which aircraft you could see from where you stand, which way to look and how high, and when the next one passes. Your place stays in your browser. If you do not share it, the middle of the map is used.
- **Three ways to ride along.** Follow circles the aircraft. Window is a passenger seat over the wing, on either side. Cockpit has working screens for speed, height, heading and nearby aircraft, seen from the middle seat or the pilot's seat. Drag, scroll, pinch or use the arrow keys. MapLibre cannot draw anything closer than a few metres, so the cabin, wing and cockpit are drawn on a clear sheet over the map (`frontend/src/inside.ts`).
- **The tilt is real.** Most aircraft report their bank angle. If one does not, it is worked out from its turn rate. A bank fades to level when the report is over 30 seconds old.
- **Aircraft shapes.** Five general shapes, made in Blender from code in `art/`: small jet, large jet, propeller aircraft, private jet and helicopter. The type code picks one. An unknown type is drawn as a small jet. They are not exact copies, and carry no airline's paint. `python art/build.py` makes them again.
- **Satellite ground.** Sentinel-2 pictures from 2024, about 10 metres sharp, with a rough NASA picture underneath so there are no holes while they load. With a free ArcGIS key (`VAYU_ARCGIS_KEY`), the map uses Esri World Imagery instead, which is much sharper. If the key stops working, the open pictures come back by themselves.
- **Airports at night.** Below about 750 metres after dark, the runway, approach, taxiway and glide path lamps light up, with street lamps, lit windows and the lamps of other aircraft. The four glide path lamps are worked out from the aircraft's real height and distance: two white and two red means a normal descent. Runway lamps follow the usual international pattern and are not surveyed (`frontend/src/lights.ts`). Which windows are lit is invented. Street lamps follow real streets, but not real lamp posts.
- **Control towers.** 22 towers, at their places in OpenStreetMap. Choose an airport, then "View from the tower". Only Delhi (102 m) and Bengaluru (65 m) have a published height here. The others are drawn 30 m tall, and the page says so. All use one general shape. The main towers of Mumbai, Chennai, Kolkata, Kochi and Pune are not on the open map, so they are left out.
- **Airports from above.** Press Airports and choose one. Runways, taxiways, aprons, gates and 3D buildings come from OpenStreetMap, so some airports have more detail than others. Runway stripes and numbers are drawn by us from each runway's line (`frontend/src/runways.ts`), so their exact places are not surveyed. Aircraft on the ground stand on their wheels. A taxiing aircraft is only carried forward 8 seconds after its last report, because it turns at corners.
- **Loading ahead.** Picking an aircraft starts fetching the ground around it, before you open a view (`frontend/src/ahead.ts`). Hills load at a level where one step is about 75 metres, which is far less to fetch.
- **Lights on the aircraft.** Red on the left wing tip, green on the right, white at the tail, red beacons, white flashes, and landing lights below 3,048 metres (10,000 feet). Aircraft do not report which lights are on, so this is usual practice (`frontend/src/planelights.ts`). Other aircraft show only what you would really see from your side: red alone means you see its left side. On the one you follow, the red and green stay on from behind too, which a real one would not show. No flashes for people who ask for less motion.
- **Aircraft from far away.** Flat shapes with a dark edge, coloured by height: small jets, large jets, propeller aircraft, private jets and helicopters (`frontend/src/icons.ts`). Point at one to see its name.
- **Probable routes.** Where the flight comes from, where it goes and roughly how long is left (`frontend/src/trip.ts`). `ml/make_flights.py` renews the list.
- **Right now.** The next landing to watch, the highest, fastest and longest flights, the busiest airports, and what you saved. Saved flights stay in your browser.
- **Filter.** By airline, kind, height and what the aircraft is doing.
- **Night on the map.** The shadow edge is worked out from the sun, in four steps from sunset to full darkness (`frontend/src/night.ts`).
- **Landing camera.** Press Landing. It picks an aircraft about to land and follows it down: outside, cockpit, window, then a camera beside the runway. It says when it is guessing, when the signal is lost, and when the guess was wrong.
- **Ask the map.** Type a question in the search box. Rules read simple wording. Anything else goes to a language model, if the server has a key (`VAYU_LLM_KEY`). The model only fills in a strict form, and plain code finds the answer (`backend/vayupath/ask.py`, `frontend/src/ask.ts`). It never sees the aircraft and never writes text on the page. The page always shows how the question was read.
- **Share.** Copies a link to the same aircraft, view and place. If the flight has ended, the link says so.
- **Weather.** High clouds from Meteosat, one picture an hour, fetched once by our server for everyone. Rain from RainViewer's radar, every 10 minutes. The footer gives both times.
- **Airport weather.** About 22 Indian airports publish reports, and some stop at night. Our server asks once for all viewers, every 10 minutes (`backend/vayupath/metar.py`). Reports older than 2 hours are dropped. The mist you see from a seat follows the nearest report. "Real haze" turns that off.
- **Waiting to land.** For each airport, how many minutes recent arrivals lost between 75 and 12 km out, against a quick arrival from the same side (`backend/vayupath/delays.py`). The quick times come from 5,134 landings on 2 to 14 December 2026. It needs 4 landings in the last hour, otherwise it says nothing. One rule serves every airport, and Delhi had no arrivals in the data it came from, so Delhi's minutes are less certain. Mumbai rarely has enough landings we can measure.
- **Alerts.** Press "Alert me" on a saved flight. You hear when it appears, when it is about to land and when it has landed. If nobody hears the landing, you are not told. Only while the page is open, because there is no account and no push server.
- **Point at the sky.** Names the aircraft where you hold your phone. Phones allow this only on a secure (https) address. On a computer, drag to look around. A phone compass can be well off, so you can line it up with the sun or moon. **Not yet tested on a real phone.**
- **Sound.** Engine and cabin noise made in the browser from the aircraft's speed and climb. No recordings. Off until you press it.
- **Heights are above the sea.** GPS heights in India read 20 to 105 metres too low, because GPS measures from a smooth model of the Earth. The page corrects this with the EGM96 model (`frontend/src/sea.ts`), so landing aircraft meet the runway.
- **A day of flight paths.** Draws the last 24 hours of your own log, or a full sample day (22 December 2026) from the adsb.lol archive. `ml/make_routes.py` makes the sample.
- **Tour.** Plays once on a first visit. Any click, scroll or Esc stops it. People who ask for less motion are not shown it automatically. Add `?notour` to the address to skip it.
- **Worth a look.** Plain rules point out circling, very fast descents and emergency codes. They are observations, not incidents.
- **When the feed fails.** The server waits longer after each failure and obeys the wait time it is given. After 3 minutes, or at once when a daily limit is used up, it plays the saved recording, clearly labelled. It returns to live by itself.

## What the data cannot show

- **Empty sky is not proof of no aircraft.** Volunteers run the receivers and some areas have none. The "Data gaps" button shows where nothing was heard.
- The area is a rough box that includes parts of neighbouring countries.
- The ring check covers guesses up to 2 minutes old. After that the aircraft is held in place and the ring grows with the distance it may have flown.
- When an aircraft goes silent while sinking, its descent is only guessed for 45 seconds. Its place moves on, but it does not sink into the town.
- Many checks come from the same aircraft, so they are not fully independent.
- The airport list is guessed from height, climb and direction. There are no flight plans, only the usual route of each callsign, which can be out of date.
- Replay needs the flight log. A free host that wipes its disk on restart will lose it.
- Errors are measured only for aircraft that were heard again. Aircraft that vanish are not counted, so the true error is probably somewhat higher.
- On the map, clouds lie flat on the ground. From a seat they are one layer at a guessed height, moved a little if it would be at our own height. Low cloud and fog hardly show to a satellite.
- Mist is only known near an airport with a fresh report. Elsewhere the haze is a fixed, ordinary one.
- The town lights are from 2016. Newer suburbs are too dark.
- Rain is only known where a radar looks. The rest is shaded a little darker.
- The language model has not been scored yet. That needs a key.
- Height comes from GPS when available, otherwise from air pressure. The panel says which.
- At country zoom, heights are stretched so they can be seen. The screen always says by how much.

## Choices worth knowing

- **OpenSky is off by default.** Its terms need a written licence for live products. See `docs/RESEARCH.md`.
- **No country borders are drawn.** Open map data can show borders differently from India's official maps, so this map leaves them out.
- **MapLibre stays on version 5.** deck.gl 9.4 crashes with MapLibre 6 when terrain is on.
- **`npm audit` reports 6 issues.** They come from one image-size library deep inside deck.gl's model loader. This app loads no outside models or images through it.

## Keys

Everything works without a key. Two free ones make it better. Put them in `.env`, never in the code or in a chat.

| Name in `.env` | What for | Where | Cost |
| --- | --- | --- | --- |
| `VAYU_ARCGIS_KEY` | Sharp satellite ground, where you can see single aircraft and houses | [location.arcgis.com](https://location.arcgis.com) | 2 million pictures a month are free. Pay-as-you-go is off at the start. Leave it off: at the limit the sharp pictures then stop, and the open ones come back |
| `VAYU_LLM_KEY` | Free wording in "Ask the map" | [aistudio.google.com/apikey](https://aistudio.google.com/apikey) | Free, no card. Google may use the questions to improve its products |

Browsers can see the ArcGIS key, so limit it to your own web address when you make it. The other key stays on the server.

## Hosting

Free, on Render, with `render.yaml`. The steps and the limits are in [docs/DEPLOY.md](docs/DEPLOY.md).

`Dockerfile` builds one small server that also serves the page. It used about 70 MB of memory with 150 simulated aircraft. Run exactly one copy, because each copy polls the data source.

GitHub runs the tests on each push. After the first deploy, set the repository variable `SITE_URL` and GitHub will email you if the site stops working.

## Tests

```sh
cd backend && uv sync --group ml && uv run --no-sync pytest && uv run --no-sync ruff check .
cd frontend && npm ci && npm test && npm run build
npx playwright install chromium && npm run e2e
```

`e2e/stress.spec.ts` tries to break the page: 1,000 random clicks and moves, broken messages, aircraft that vanish while you ride in them, 0 and 1,000 aircraft, a graphics card reset, odd screen sizes, wrong clocks, and models and services that do not answer.

Tests make no network calls. The browser tests block every outside map host and use the simulator. They cover a lost server, missing 3D support, blocked storage, hostile text, phones and accessibility, in Chromium only. The server and the browser are checked against the same movement and ring cases in `shared/`.

## Credits

- Aircraft data for personal use: [adsb.fi](https://adsb.fi)
- Aircraft data: [adsb.lol](https://www.adsb.lol), [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Recordings made with this app carry the same licence.
- Map: [OpenFreeMap](https://openfreemap.org), © OpenMapTiles, data from [OpenStreetMap](https://www.openstreetmap.org/copyright)
- Control towers: OpenStreetMap contributors, ODbL 1.0
- Night lights: [NASA Black Marble](https://www.earthdata.nasa.gov/data/projects/black-marble), served by NASA GIBS
- Satellite ground: [EOxCloudless](https://cloudless.eox.at) by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2024), CC BY-NC-SA 4.0. **Non-commercial use only.** For anything commercial, use `s2cloudless_3857` (2016, CC BY 4.0) or an ArcGIS key
- Rough ground: [Blue Marble](https://visibleearth.nasa.gov/collection/1484/blue-marble), NASA
- With a key: Powered by Esri. Esri, Vantor, Earthstar Geographics, and the GIS User Community
- Terrain: [Mapterhorn](https://mapterhorn.com/attribution)
- Clouds: contains modified EUMETSAT Meteosat data 2026, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Only pictures taken on the hour are used, because only those are free
- Airport weather: [Aviation Weather Center](https://aviationweather.gov), NOAA National Weather Service
- Rain: [RainViewer](https://www.rainviewer.com), for personal, educational and small community use
- Routes: [Virtual Radar Server standing data](https://github.com/vradarserver/standing-data), CC0 1.0
- Sea level: EGM96, NGA and NASA
- Typeface: B612, SIL Open Font License
