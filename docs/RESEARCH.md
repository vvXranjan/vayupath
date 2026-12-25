# Research: what we checked before building

Checked on 24 December 2026. "Measured" means we called the live feed ourselves.
"Read" means we read the provider's page (through a page reader, so re-read the original before relying on exact wording).

## 1. Main finding: OpenSky cannot power the public site by default

- Read: OpenSky's terms require a prior written licence for REST API use in any live product, service or automated system. Non-profit status does not change this. They also limit redistribution. Source: https://opensky-network.org/about/terms-of-use
- This applies to an always-on public site that polls OpenSky, which is what the handoff describes.
- Options: get written permission, or use a different source for the public site.

## 2. Sources compared

| Source | Terms | Limits | Position quality fields (NIC, NACp) |
| --- | --- | --- | --- |
| OpenSky | Research and education. Live products need a written licence | 4,000 credits a day. Box over 400 sq deg costs 4 | Not in the REST state vector |
| adsb.lol | Data under ODbL 1.0, attribution needed | Dynamic. We got HTTP 429 on the 10th call at about 1.5 s spacing | Yes (measured) |
| adsb.fi | Personal, non-commercial. Must credit and link | 1 request a second, 250 NM radius | Yes (measured) |
| airplanes.live | Paid plans only, according to a third-party comparison | Not tested | Not tested |

Links: https://openskynetwork.github.io/opensky-api/rest.html, https://www.adsb.lol/docs/open-data/historical/, https://github.com/adsbfi/opendata, https://flyitalyadsb.com/en/dati/confronto/

Not verified: whether adsb.fi counts a public portfolio site as "personal" use. Ask them.
Not verified: whether OpenSky blocks our future host. A third party reports blocks for unauthenticated cloud traffic.

## 3. Live coverage over India (measured, one snapshot, about 18:03 to 18:04 IST)

Aircraft within 250 NM of each city. Circles overlap, so do not add them up.

| Centre | adsb.lol | adsb.fi | OpenSky |
| --- | --- | --- | --- |
| Delhi | 9 | 76 | 86 |
| Mumbai | 11 | 10 | 28 |
| Kolkata | 28 | 55 | 63 |
| Bengaluru | 74 | 60 | 53 |
| Hyderabad | 64 | 53 | 31 |
| Kochi | 42 | 24 | not counted |
| Nagpur | 18 | 43 | not counted |
| Ahmedabad | 6 | 16 | not counted |
| Guwahati | 8 | 17 | not counted |

Unique aircraft in the India box: adsb.lol 135, adsb.fi 239, OpenSky 296.
The first two come from nine circles that do not fill the box, so the totals are not like for like. They were also taken about a minute apart.

What this says:
- There is enough traffic to build a real product.
- The openly licensed source is thin around Delhi and Mumbai and strong in the south.
- One snapshot is not a coverage study. Phase 0 still needs several days of logging.

## 4. Similar projects

- https://github.com/kewonit/aeris already uses MapLibre and deck.gl for 3D flights, with trails.
- https://sysadmindoc.github.io/projects/SkyTrack/ has a 3D globe, aircraft models and smooth movement.

So "aircraft on a 3D map" is not enough to stand out.

## 5. Changes proposed to the handoff

1. **Source adapter from day one.** adsb.lol for the public site. Others only if their owner agrees.
2. **Show uncertainty.** Each aircraft gets a halo that grows with data age. Its size comes from measured prediction error, not from a guess.
3. **Show coverage.** Mark areas where we rarely receive anything, so empty sky is not read as "no flights".
4. **Position quality layer.** NIC and NACp can hint at GPS interference. Interference near the India-Pakistan border is documented (https://ops.group/dashboard/wp-content/uploads/2024/09/GPS-Spoofing-Technical-Guide-WG2024-OG2.pdf). Our snapshot had only 2 low-NIC aircraft in the Delhi circle, so measure first. Low NIC is a hint, not proof.
5. **Start ML earlier.** adsb.lol publishes daily archives under ODbL, so we need not wait weeks for our own logs.
6. **Recorded demo mode.** If the feed is down when a recruiter opens the link, play a clearly labelled recording.
7. **Smaller storage.** SQLite or Parquet with DuckDB before TimescaleDB. It suits an 8 GB laptop and a small host.

## 6. Map tiles

- Base map: OpenFreeMap. No key. Attribution required. https://openfreemap.org
- Terrain: Mapterhorn. Attribution required. Timed from the Mac, two runs of nine tiles: middle tile 906 and 710 ms, against 2,547 and 1,212 ms for AWS Terrain Tiles. Each tile also covers four times the area.

## 7. Found while building

- deck.gl 9.4 reads a MapLibre internal that version 6 removed. With terrain on, nothing draws. MapLibre 5.24 works.
- adsb.lol also sends turn rate for most airborne aircraft. The log keeps it, because it may improve predictions in turns.
- As far as we know, open map data can show borders differently from India's official maps. The map draws no borders. Check the rules before publishing one that does.

## 8. First look at real error (24 December, 18:29 to 18:49 IST)

175 requests, 277 aircraft. This is 20 minutes, so treat it as an early result.

Error of the simple guess, in metres:

| Flight | Seconds ahead | Samples | Median | 90th percentile |
| --- | --- | --- | --- | --- |
| Cruising | 60 | 908 | 62 | 1,279 |
| Climbing or descending | 60 | 346 | 153 | 1,214 |
| Low or turning | 60 | 300 | 399 | 2,820 |
| Low or turning | 90 | 325 | 861 | 5,943 |

Share of later positions inside the ring. The goal is 90%:

| Flight | Checks | Ring for each kind of flight | One ring for all |
| --- | --- | --- | --- |
| Cruising | 3,248 | 88.3% | 91.7% |
| Climbing or descending | 1,147 | 87.2% | 87.1% |
| Low or turning | 980 | 83.9% | 70.0% |
| All | 5,375 | 87.3% | 86.8% |

- The totals look the same. The difference is in who gets misled: with one ring, low or turning aircraft were outside it 3 times in 10.
- The rings are still slightly too small. We have not tuned them, because tuning on 20 minutes would only fit this evening.
- The kinds of flight were chosen after looking at this same data. A fair test needs later days.

## 9. Wrong clocks in the feed

In our first 20 minutes, 6 of 175 adsb.lol replies had every aircraft behind its path by the same 6 to 12 seconds. The replies claimed to be current. The cause is not known; a lagging server is our guess. The app now detects and corrects this.

| Cruising, 60 s ahead | Before | After |
| --- | --- | --- |
| Typical error | 62 m | 57 m |
| 90th percentile error | 1,279 m | 121 m |

This explains most of the large cruising errors in section 8. The ring check for all flights rose from 87.3% to 89.9% with no other change.

## 10. adsb.lol has a daily limit

Measured on 24 December 2026 from its reply headers: `x-ratelimit-limit: 500, 500;w=86400`. That is 500 requests a day. The count reset at midnight UTC (05:30 IST). Our log also shows it stopped answering after about 10 requests in the same minute.

- This corrects section 2, which said the limit was only "dynamic".
- One sweep of India takes 10 to 13 requests, so 500 is about 50 minutes of live viewing a day.
- We will not work around it. The options are to ask for a higher limit, to get permission from adsb.fi or OpenSky, or to show a recording for the rest of the day.
- adsb.fi publishes 1 request a second and names no daily limit. Its replies carried no limit headers.
