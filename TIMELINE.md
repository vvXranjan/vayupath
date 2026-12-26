# Timeline

What we did and when. Times are IST. Newest day last.

## 24 December 2026

| Time | What happened | Result |
| --- | --- | --- |
| 18:01 | Project started from the handoff | Goal: real-time 3D flights over India |
| 18:02 | Checked OpenSky docs and terms | Public live use needs a written licence |
| 18:04 | Measured live coverage from three sources | OpenSky 296, adsb.fi 239, adsb.lol 135 aircraft in one snapshot |
| 18:04 | Created the project folder and saved the research | `docs/RESEARCH.md` |
| 18:07 | Agreed the memo after two rounds of questions | `MEMO.md` |
| 18:14 | Built the server: swappable sources, tracking, error measurement, coverage, flight log | 86 tests. One caught that Lakshadweep was outside every search circle. Fixed |
| 18:18 | Built the 3D map and ran it in a browser with simulated aircraft | Found MapLibre 6 crashes with deck.gl when terrain is on. Pinned MapLibre 5 |
| 18:20 | Tested with 500 simulated aircraft, then cut the feed on purpose | Labelled recording took over and live data came back by itself |
| 18:24 | Tested mouse and phone taps | Taps never selected an aircraft. Fixed, then 8 of 8 worked |
| 18:27 | Copied the project to the Desktop | Not yet run on the Mac with live data |
| 18:32 | First live run on the Mac | 179 real aircraft and real map tiles. Loading was slow |
| 18:38 | Fixed slow loading | Aircraft waited for all terrain tiles. In a slow-terrain test: 42 s before, 0.8 s after. Faster terrain host, busiest areas first |
| 18:42 | Checked loading on the Mac | 184 aircraft with full terrain |
| 18:49 | Studied the first 20 minutes of real data | Low or turning aircraft are far harder to predict than cruising ones. One ring for all held only 70% of them |
| 18:55 | Built the ring check, with a ring for each kind of flight | 87% inside over 5,375 checks. Goal is 90%. Low or turning rose from 70% to 84% |
| 18:55 | Saved a real 15-minute recording for demo mode | `data/demo.jsonl.gz` |
| 19:07 | Found a hidden data fault | Some replies carry positions 6 to 12 s older than they claim. Fixing 6 of 175 replies cut the cruising 90th percentile error at 60 s from 1,279 m to 121 m |
| 19:22 | Downloaded nine days of open archive data | About 30 GB streamed, only India kept |
| 19:36 | The trained model beats the simple guess on two unseen days | Typical error at 60 s: 57 m against 78 m on 22 December. The ring holds 90%. See `docs/MODEL.md` |
| 19:38 | Built replay, airport view, "worth a look" rules, clearer labels, hosting files | 150 tests pass. The container image is not built yet |
| 19:49 | Installed this update on the Mac | |
| 19:52 | Second live run on the Mac | Model, replay and restart all work. 192 aircraft in replay |
| 19:53 | Made the app stop cleanly | Stopping with a viewer connected printed errors. Now it closes in under a second |
| 19:54 | Live data had stopped | adsb.lol allows 500 requests a day and we had used them all. We had planned non-stop polling without measuring this limit |
| 19:56 | Added adsb.fi for personal use, and daily-limit handling | The Mac now collects from adsb.fi. The public site will use adsb.lol within its limit, then a labelled recording |

## 25 December 2026

| Time | What happened | Result |
| --- | --- | --- |
| 09:55 | Checked the overnight run | 90,060 positions from 1,437 aircraft on adsb.fi. Gaps after midnight, probably the Mac sleeping |
| 10:20 | Built the new look | Height-coloured arrows, day, dusk and night from the real sun, a day of flight paths, a 30-second tour |
| 10:20 | Rough testing: garbage data, broken files, full disk, wrong clocks, 200 viewers, restarts | Found and fixed 6 weaknesses. The worst: one unexpected error could stop live data for good |
| 10:20 | Added a browser test suite | 207 tests in all: 150 server, 37 page, 20 browser |
| 10:24 | Installed on the Mac | |
| 10:29 | Speed test on the Mac (M2, real map, small window) | 60 frames a second with 500 aircraft, and with 1,500. Slowest frame 20 ms with 500 |
| 10:29 | Fixed: on small screens the details panel hid the followed aircraft | Now 208 tests |
| 12:34 | First push to GitHub | Server, page and browser tests passed on GitHub. The container built, but its test step failed: Docker names need two letters |
| 13:27 | Five aircraft shapes, a cabin and a cockpit, made in Blender from code (`art/`) | Seven files, about 2 MB, downloaded only when needed |
| 13:27 | New Window view, a real cockpit with working screens, a Follow camera that circles, smooth moves between them | Uses the bank angle most aircraft report |
| 13:27 | Satellite ground for close views: Sentinel-2 cloudless 2016 by EOX, CC BY 4.0 | Later years are non-commercial only |
| 13:27 | Speed on the Mac: about 10 ms a frame in Follow, Window and Cockpit, without satellite pictures | A 60 Hz screen allows 16.7 ms. Slow devices get less detail automatically |
| 13:27 | Fixed: aircraft drawn one frame behind the camera, and a Cessna 172 drawn as a jumbo jet | |
| 14:55 | Pushed the new views | Server, page and container checks passed on GitHub. Browser check still running when last seen |
| 16:05 | Saw the satellite ground on the Mac and tuned it: sharper in Follow, brighter, no bare patches seen | 8 ms a frame in Follow and Window, 10.5 ms in Cockpit. All 27 browser tests pass |
| 16:43 | Complete cabin and cockpit, made again in Blender | Seats, bins, aisle, far wall, second pilot's seat, overhead switches. No more holes |
| 16:43 | Satellite pictures from 2024, with a NASA picture underneath | No clouds over Lucknow, no empty patches while loading. Non-commercial licence |
| 16:43 | Sharper ground: smaller pieces, more of them kept | 8 to 12 ms a frame on the Mac |
| 16:43 | Airports from above: runways, taxiways, gates and 3D terminals. New Airports and Satellite buttons | From OpenStreetMap |
| 16:43 | Ready for sharp Esri pictures with a free key | Tested with a false key only: it falls back by itself |
| 16:43 | Tried and undone: no hills when high up | It lost the followed aircraft and the haze |
| 17:35 | Fixed: streaks across the view from aircraft on the ground | The map hid everything nearer than about 190 m. Airports are now flat ground up close |
| 17:35 | Aircraft on the ground stand on wheels. Runways have stripes, numbers and aiming blocks | Taxiing aircraft stop after 8 s without news, so they do not drift over grass |
| 17:35 | Ground is fetched when an aircraft is picked, and hills need fewer pieces | Window view fully loaded in 3.6 to 4.3 s in 4 tries, was 7.3 s in 1 try. Seat ready in about 2.5 s, as before |
| 17:35 | All tests pass | 264: 160 server, 74 page, 30 browser |
| 18:38 | Share links | Opens the same aircraft, view and place. Says so when the flight has ended |
| 18:38 | Landing camera: outside, cockpit, window, then beside the runway | Seen on live arrivals at Delhi. Found and fixed: the picture vanished when the camera looked up |
| 18:38 | Airport board with likely arrivals and departures | On 25 December, not used to set its times: right airport 96% of the time within 10 minutes of landing, 85% overall |
| 18:38 | Ask the map | Rules read simple wording. A language model can read the rest, once there is a key. Not scored yet |
| 18:38 | Weather: Meteosat clouds each hour, RainViewer rain every 10 minutes | Tested with invented pictures. Not yet seen on the Mac, needs a restart |
| 18:38 | Engine and cabin sound, off by default | Made in the browser, no recordings |
| 18:38 | Fixed: all aircraft were drawn 20 to 105 m too low | GPS height is not height above the sea. Corrected with the EGM96 model |
| 19:29 | Weather seen working on the Mac | Meteosat clouds, and rain from RainViewer |
| 19:29 | Aircraft drawn as bright shapes of five kinds, with names on hover | Before, they were thin dark arrows |
| 19:29 | Probable routes with progress and time left | From a public-domain list. On 25 December: right destination 85% from the list alone, 96% after our own check |
| 19:29 | Right now panel, filters, bookmarks and the real edge of the night | Bookmarks stay in the browser |
| 20:42 | Night from the cockpit: runway, approach and glide path lamps, street lamps, lit windows, lamps of other aircraft | Seen on live arrivals at Delhi and Bengaluru. The grey fog on the ground is gone |
| 20:42 | Flight details moved to the left in the seats | They no longer cover the instruments |
| 20:42 | 22 control towers, and a view from the tower | Places from OpenStreetMap. Only Delhi and Bengaluru have a published height. Mumbai, Chennai and Kolkata are not on the open map |
| 20:42 | Counted how many flights we show | About 6 in 10 in India. Delhi, Mumbai, Bengaluru and Chennai look complete. 33 of 58 airports have no receiver near enough. It is on the page |
| 20:42 | Airport board covers 58 airports, was 30 | Right airport 95% within 10 minutes of landing, 84% overall. Slightly worse than with 30 |
| 20:42 | Fixed: a lost aircraft sank into the town. Ground kept its night colours when the light changed | Descents are now guessed for 45 s at most |
| 20:42 | All tests pass | 416: 204 server, 150 page, 62 browser |
| 21:41 | Fixed: zoom broke up and lost sharpness | NASA forbids browsers to keep its pictures, so each zoom loaded them again, up to 3 s each. Our server now keeps them. Needs a restart |
| 21:41 | Indian time on the page, with morning, afternoon, evening and night by themselves | From the real sun over the middle of the map |
| 21:41 | New sky, sun, moon, 58 stars, clouds and town lights from the seats | Clouds stand where Meteosat saw them. Lamps are placed by NASA's night picture. Seen on live flights on the Mac |
| 21:41 | Cockpit from the middle seat, with a lit overhead panel and autopilot window | Buttons fade after 5 s. Taxiway lamps in green and blue |
| 21:41 | Near me: which aircraft can be seen from here, and where to look | The place stays in the browser |
| 21:41 | Fixed: a plane 5 km from landing showed 10 minutes left | Time left with under 120 km to go: half within 4 minutes, 9 in 10 within 10 |
| 21:41 | README: what is measured, what is guessed and what is invented | With samples, dates and limits. No promise of 100% |
| 21:41 | All tests pass | 444: 214 server, 163 page, 67 browser |
| 23:00 | Airport weather, and mist from the seats that follows it | From official reports, about 22 airports. Older than 2 hours is dropped |
| 23:00 | Minutes that arrivals lose before landing, for each airport | Recorded 24 and 25 December: Delhi 9 at the median, Bengaluru 3. It looks back, it is not a forecast |
| 23:00 | Alerts for saved flights | Only while the page is open |
| 23:00 | Point at the sky | On a phone it needs https, so not before the site is online. Not tested on a real phone |
| 23:00 | Tried to break the site | 1,040 random actions, broken messages, 0 and 1,000 aircraft, graphics reset, wrong clocks, 7 minutes with 4 server kills |
| 23:00 | Fixed: broken server message, graphics reset, damaged or stuck picture file | Each now has a test, except the stuck file on iCloud itself |
| 23:00 | All tests pass | 538: 266 server, 188 page, 84 browser |
| 26 Dec, 01:00 | Lights on the aircraft: red left, green right, white tail, red beacons, white flashes, landing lights when low | Usual practice. Aircraft do not report which lights are on |
| 26 Dec, 01:00 | Two browser tests waited too little on a slow test computer | Corrected and repeated 7 times each |
| 26 Dec, 09:10 | GitHub checks failed: server, container and browser | Server: `circles.py` was missing from the updates, so the autopilot window had no values on the Mac either. Container: a page test read a file from the server's folder. Browser: a test waited too little |
| 26 Dec, 09:10 | Fixed. Updates now carry every file by git's own list | A clean copy of the GitHub code with the update: 266 server, 195 page, 85 browser, all pass. The container was imitated, not built with Docker |
| 26 Dec, 21:55 | Fixed for free hosting: the server stood still while the recording loaded, and the live stream was not compressed | The stream is 5 times smaller: 35 KB instead of 180 KB in 25 s with 300 simulated aircraft |
| 26 Dec, 21:55 | Chose Render as the free host and wrote the steps | Not deployed yet. Whether adsb.lol answers it can only be seen there |

## Next

- [x] Agree the memo
- [x] Build Phase 1, plus most of Phase 2 (terrain, details, trails, cameras, search)
- [x] First live run on the Mac
- [x] Confirm loading is fast on the Mac
- [x] Build the ring check
- [ ] Test the ring check on 3 or more days, and on days not used to design it
- [x] Check speed with 500 simulated aircraft on the Mac
- [ ] Phase 0: collect 3 or more days of data, then run the report
- [ ] Send the permission emails
- [x] Save a real recording for demo mode
- [x] Choose a free host: Render
- [ ] Phase 3: deploy with docs/DEPLOY.md, then check that adsb.lol answers there
- [x] The correction model, compared with the baseline
- [x] Replay, airport view and unusual-flight rules
- [x] Hosting files and automatic tests
- [x] New look: night mode, flight paths, tour
- [x] See the new look on the Mac with real map tiles
- [ ] Save the flight-path picture for the README and LinkedIn
- [x] Push to GitHub
- [ ] See all four GitHub checks green after the next push
- [x] See the satellite ground on the Mac, after a restart
- [x] Push the new views
- [x] Push the cabin, airports, ground, features, towers, night and sky update
- [x] Push airport weather, waiting, alerts, sky view and the fixes
- [ ] Make a free ArcGIS key and check the sharp pictures
- [x] See the weather on the Mac
- [x] See real routes on the Mac
- [ ] Restart for airport weather and waiting times
- [x] Move the project out of the Desktop folder, because iCloud takes files away
- [ ] Try Point at the sky on a real phone, once online
- [ ] Make a free language model key and run `./run.sh ask-check`
