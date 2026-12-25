# The model

Aircraft are heard about once a minute. Between reports the map has to guess. This page says how good the guesses are.

All errors are in metres, as **typical (median) / 90th percentile**.

## Result on 22 December 2026, a day the model never saw

| Flight | Seconds ahead | Tests | Simple guess | Model | Ring holds |
| --- | --- | --- | --- | --- | --- |
| Cruising | 15 | 17,231 | 26 / 88 | 24 / 85 | 91% |
| Cruising | 30 | 28,472 | 37 / 151 | 30 / 121 | 92% |
| Cruising | 60 | 117,780 | 59 / 140 | 37 / 127 | 91% |
| Cruising | 90 | 118,490 | 98 / 268 | 62 / 250 | 90% |
| Cruising | 120 | 118,671 | 129 / 445 | 85 / 416 | 89% |
| Cruising | 300 | 115,313 | 482 / 4,129 | 408 / 3,749 | 90% |
| Climbing or descending | 15 | 27,212 | 25 / 70 | 24 / 72 | 92% |
| Climbing or descending | 30 | 35,994 | 54 / 150 | 41 / 126 | 92% |
| Climbing or descending | 60 | 40,604 | 166 / 523 | 101 / 402 | 89% |
| Climbing or descending | 90 | 40,873 | 349 / 1,263 | 203 / 1,003 | 89% |
| Climbing or descending | 120 | 40,739 | 611 / 2,428 | 343 / 2,009 | 89% |
| Climbing or descending | 300 | 39,421 | 4,040 / 16,575 | 2,059 / 13,681 | 89% |
| Low or turning | 15 | 25,614 | 40 / 449 | 60 / 268 | 87% |
| Low or turning | 30 | 31,080 | 120 / 1,348 | 124 / 682 | 86% |
| Low or turning | 60 | 34,806 | 425 / 3,992 | 333 / 2,358 | 87% |
| Low or turning | 90 | 34,417 | 1,013 / 7,561 | 712 / 4,828 | 89% |
| Low or turning | 120 | 33,886 | 1,899 / 11,745 | 1,243 / 7,609 | 89% |
| Low or turning | 300 | 30,585 | 12,485 / 43,102 | 6,152 / 27,372 | 90% |
| All | 15 | 70,057 | 29 / 163 | 32 / 150 | 90% |
| All | 30 | 95,546 | 56 / 403 | 50 / 323 | 90% |
| All | 60 | 193,190 | 78 / 686 | 57 / 539 | 90% |
| All | 90 | 193,780 | 139 / 1,634 | 99 / 1,244 | 89% |
| All | 120 | 193,296 | 197 / 2,980 | 144 / 2,251 | 89% |
| All | 300 | 185,319 | 959 / 16,960 | 763 / 11,622 | 90% |

## Result on 20 December 2026, also never seen

| Flight | Seconds ahead | Tests | Simple guess | Model | Ring holds |
| --- | --- | --- | --- | --- | --- |
| All | 15 | 72,975 | 28 / 154 | 31 / 149 | 90% |
| All | 30 | 100,428 | 56 / 390 | 49 / 318 | 90% |
| All | 60 | 205,313 | 80 / 674 | 57 / 522 | 90% |
| All | 90 | 206,028 | 142 / 1,570 | 98 / 1,184 | 90% |
| All | 120 | 205,587 | 200 / 2,831 | 143 / 2,142 | 90% |
| All | 300 | 197,196 | 986 / 16,229 | 766 / 10,896 | 90% |

## What it shows

- From 30 seconds on, the model beats the simple guess on typical and 90th percentile error for all flights together.
- The biggest gain is for climbing and descending aircraft, where the typical error at 2 minutes is about halved.
- **It is slightly worse at 15 seconds.** The typical error is a few metres higher, and for low or turning aircraft it is about 20 m higher.
- For low or turning aircraft at 30 seconds, only the 90th percentile improves. The typical error does not.
- The ring holds 89 to 90% of all flights from 15 seconds to 5 minutes. For low or turning aircraft under 90 seconds it holds 86 to 87%, a little below the goal.

## How it works

- **Baseline:** keep the last speed, heading and climb rate (dead reckoning).
- **Model:** gradient-boosted trees predict how far the aircraft will be from that guess, along its track and to the side. They use position, height, speed, climb, bank angle, the change since the last report, and the nearest large airport.
- **Ring:** a third set of trees predicts the 90th percentile of the error that is left, for this flight and this age.
- **A physics rival:** assuming the current turn continues was worse than the simple guess beyond 30 seconds, except in the worst cases for turning aircraft.
- **Height** still uses the simple guess.

## How we kept the test fair

| Days in December 2026 | Used for |
| --- | --- |
| 2, 5, 8, 11, 14 | Learning the correction (1.8 million examples) |
| 17 | Learning the ring |
| 19 | Scaling the ring to 90% |
| 20, 22 | Final test only |

- No flight is in two groups, because the groups are whole days.
- Every answer is a real later position. None are filled in.
- Examples copy what the live app sees: one report a minute and at most one earlier report.
- The settings were tried once with fewer days and tested on 22 December. They were not changed after that.

## Limits

- All days are in December, in one season. Winds and routes change, so test it again in other months.
- The same airframes fly on many days. Flights are not shared, but aircraft are.
- Aircraft that go silent are never tested, so the true error is probably a little higher.
- On our first 20 minutes of live data the ring held 95%, so it was too cautious there. That log did not include bank angle. The app records it from now on.

## Do it again

```sh
cd backend && uv sync --group ml && cd ../ml
mkdir -p ../data/archive
for d in 02 05 08 11 14 17 19 20 22; do ../backend/.venv/bin/python fetch_archive.py 2026.12.$d ../data/archive; done
PYTHONPATH=../backend ../backend/.venv/bin/python train.py ../data/archive --train 2026.12.02 2026.12.05 2026.12.08 2026.12.11 2026.12.14 --ring 2026.12.17 --scale 2026.12.19 --test 2026.12.20 2026.12.22
```

Each day streams about 3.5 GB, and only the India part (about 30 MB) is saved. Training needs about 4 GB of free memory, so it is heavy for an 8 GB laptop.

Data: adsb.lol daily archives, ODbL 1.0.
