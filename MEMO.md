# VayuPath memo

Agreed 24 December 2026. Change this file first if the plan changes.

- **What is this?** A live 3D map of aircraft over India that shows how sure it is about every position.
- **Who is it for?** One person: a hiring manager for AI and ML roles, who gives it about two minutes.
- **What is it not?** Not for navigation or safety, not a complete picture of Indian air traffic, not commercial, and no accounts or mobile app.
- **What does done look like?** A public URL that runs 7 days without help, stays smooth with 500 aircraft on a mid-range laptop, and publishes its measured position error at 30, 90 and 300 seconds.
- **What is the smallest version that proves it?** Real aircraft moving in 3D, with the app reporting how wrong its own position guesses were.
- **When?** Version 1, with the trained model, by 10 January 2027. This project does not depend on GATE (changed 24 December).
- **What does it cost?** Nothing. Free hosting only.
- **Where does the data come from?** The public site uses adsb.lol (open licence, 500 requests a day, about 50 minutes of live viewing). My own Mac uses adsb.fi, which allows personal use. OpenSky, or adsb.fi on the public site, only if they agree in writing (changed 24 December).

## Features

**Version 1, core**

1. 3D map with terrain
2. Aircraft at their altitude and heading, moving smoothly between updates
3. Error halo: grows with data age, sized by measured error
4. Details panel with callsign, address, altitude and its source, speed, heading, vertical rate and last contact
5. Short trails
6. Search by callsign
7. Data age, a clear stale state and attribution

**Version 1, extras**

8. Coverage map: shows where empty sky means no data
9. Recorded demo mode: always labelled as a recording
10. Ring check: tests if 9 in 10 later positions really fall inside the ring, and shows the result (added 24 December)
11. Light that follows the real sun, a day of flight paths, and a 30-second tour (added 25 December)
12. Follow, cockpit and top-down cameras. First to be cut if we run late

**Also in version 1 (moved up on 24 December)**

13. A model that corrects the baseline, compared honestly with it
14. 24-hour replay and an airport view. Traffic density is shown by the coverage map
15. Rule-based observations such as holding patterns and emergency codes

## Two conflicts we settled

- The model was first planned for after GATE. On 24 December we built it early, using adsb.lol's open archives instead of waiting for our own data.
- "Free hosting" and "runs 7 days without help" can clash because free servers sleep. Sleeping is allowed. Needing a manual restart is not.
