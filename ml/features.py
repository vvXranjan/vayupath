"""Turn archived tracks into examples shaped like what the live app sees.

The app hears an aircraft about once a minute. So each example starts from one report, knows
at most one earlier report from about a minute before, and has to say where the aircraft
is some seconds later. The answer is a real later position, never an interpolated one.
"""

import sys
from itertools import pairwise
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).parents[1] / "backend"))
from vayupath.model import FEATURES, make_features

HORIZONS = (15, 30, 60, 90, 120, 180, 300)
R = 6_371_008.8
MAX_SPEED = 600.0


def distance(lat1, lon1, lat2, lon2):
    p1, p2 = np.radians(lat1), np.radians(lat2)
    a = (
        np.sin((p2 - p1) / 2) ** 2
        + np.cos(p1) * np.cos(p2) * np.sin(np.radians(lon2 - lon1) / 2) ** 2
    )
    return 2 * R * np.arcsin(np.minimum(1, np.sqrt(a)))


def offset(lat1, lon1, lat2, lon2):
    """East and north metres from 1 to 2 along the great circle."""
    d = distance(lat1, lon1, lat2, lon2)
    p1, p2, dl = np.radians(lat1), np.radians(lat2), np.radians(lon2 - lon1)
    b = np.arctan2(
        np.sin(dl) * np.cos(p2), np.cos(p1) * np.sin(p2) - np.sin(p1) * np.cos(p2) * np.cos(dl)
    )
    return d * np.sin(b), d * np.cos(b)


def examples(
    path: Path, horizons, seed: int, per_start: int | None = None
) -> dict[str, np.ndarray]:
    """per_start limits how many horizons each start gets, to keep training sets small."""
    z = np.load(path)
    rng = np.random.default_rng(seed)
    order = np.lexsort((z["t"], z["plane"]))
    c = {
        k: z[k][order]
        for k in ("t", "lat", "lon", "alt", "speed", "track", "vrate", "roll", "plane")
    }
    starts = np.flatnonzero(np.r_[True, np.diff(c["plane"]) != 0, True])
    out = {k: [] for k in ("i", "j", "prev", "h")}
    jumps = 0
    for a, b in pairwise(starts):
        t, lat, lon = c["t"][a:b], c["lat"][a:b], c["lon"][a:b]
        # Break the track where the position jumps faster than any airliner, as the app does.
        dt = np.maximum(np.diff(t), 1)
        bad = distance(lat[:-1], lon[:-1], lat[1:], lon[1:]) / dt > MAX_SPEED
        jumps += int(bad.sum())
        piece = np.r_[0, np.cumsum(bad)]
        # One start a minute at a random phase, so dense parts of a track are not favoured.
        ticks = np.arange(t[0] + rng.uniform(0, 60), t[-1], 60.0)
        i = np.unique(np.searchsorted(t, ticks, side="right") - 1)
        i = i[(i >= 0) & np.isfinite(c["speed"][a:b][i]) & np.isfinite(c["track"][a:b][i])]
        i = i[c["speed"][a:b][i] > 25]
        if not len(i):
            continue
        # The newest earlier report that is 30 to 120 s old, nearest to a minute.
        k = np.clip(np.searchsorted(t, t[i] - 60), 0, len(t) - 1)
        gap = t[i] - t[k]
        prev = np.where((gap >= 30) & (gap <= 120) & (piece[k] == piece[i]), k, -1)
        use = np.tile(np.arange(len(horizons)), (len(i), 1))
        if per_start:
            use = rng.permuted(use, axis=1)[:, :per_start]
        for col in range(use.shape[1]):
            want = t[i] + np.array(horizons)[use[:, col]]
            j = np.clip(np.searchsorted(t, want), 1, len(t) - 1)
            j = np.where(np.abs(t[j - 1] - want) < np.abs(t[j] - want), j - 1, j)
            h = np.array(horizons)[use[:, col]]
            ok = (np.abs(t[j] - want) <= 0.2 * h) & (j > i) & (piece[j] == piece[i])
            out["i"].append(a + i[ok])
            out["j"].append(a + j[ok])
            out["prev"].append(np.where(prev[ok] >= 0, a + prev[ok], -1))
            out["h"].append(h[ok])
    i, j, prev, h = (np.concatenate(out[k]) for k in ("i", "j", "prev", "h"))
    dt = c["t"][j] - c["t"][i]
    now = {k: c[k][i] for k in ("lat", "lon", "alt", "speed", "track", "vrate", "roll")}
    before = {
        k: np.where(prev >= 0, c[k][prev], np.nan) for k in ("alt", "speed", "track", "vrate")
    }
    before["age"] = np.where(prev >= 0, c["t"][i] - c["t"][prev], np.nan)
    x = make_features(now, before, dt)
    east, north = offset(now["lat"], now["lon"], c["lat"][j], c["lon"][j])
    tr = np.radians(now["track"])
    along = east * np.sin(tr) + north * np.cos(tr)
    cross = east * np.cos(tr) - north * np.sin(tr)
    flown = now["speed"] * dt
    turning = np.degrees(9.80665 * np.tan(np.radians(now["roll"])) / now["speed"])
    busy = ~(now["alt"] >= 4500) | (np.abs(np.nan_to_num(turning)) > 0.3)
    kind = np.where(busy, 2, np.where(np.abs(np.nan_to_num(now["vrate"])) > 2.5, 1, 0))
    return {
        "x": x, "h": h, "dt": dt, "flown": flown, "along": along - flown, "cross": cross,
        "turning": np.nan_to_num(turning), "kind": kind, "plane": c["plane"][i],
        "jumps": np.array(jumps),
    }  # fmt: skip


assert len(FEATURES) == 18
