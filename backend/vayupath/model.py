"""The trained correction to dead reckoning. Runs on numpy alone.

ml/train.py fits the trees with scikit-learn and saves them as plain arrays. This file
only reads those arrays, so the server does not need scikit-learn.
"""

from pathlib import Path

import numpy as np

# Large airports in and around India. Traffic near them follows set paths.
AIRPORTS = np.array([
    (28.56, 77.10), (19.09, 72.87), (13.20, 77.71), (17.24, 78.43), (12.99, 80.17),
    (22.65, 88.45), (23.07, 72.63), (10.15, 76.40), (18.58, 73.92), (15.38, 73.83),
    (15.74, 73.86), (26.10, 91.58), (26.76, 80.88), (26.82, 75.81), (25.59, 85.09),
    (20.24, 85.82), (17.72, 83.22), (8.48, 76.92), (11.14, 75.95), (21.09, 79.05),
    (22.72, 75.80), (30.67, 76.79), (31.71, 74.80), (33.99, 74.77), (34.14, 77.55),
    (32.69, 74.84), (23.29, 77.34), (25.45, 82.86), (26.68, 88.33), (23.89, 91.24),
    (24.76, 93.90), (11.03, 77.04), (27.70, 85.36), (23.84, 90.40), (7.18, 79.88),
    (31.52, 74.40), (24.91, 67.16),
])  # fmt: skip
FEATURES = (
    "ahead", "lat", "lon", "alt", "speed", "vrate", "track_sin", "track_cos", "turn",
    "prev_age", "prev_turn", "prev_speed_change", "prev_climb_change", "prev_alt_rate",
    "airport_km", "airport_bearing_off", "airport_closing", "airport",
)  # fmt: skip
G = 9.80665


def make_features(now: dict, before: dict, ahead: np.ndarray) -> np.ndarray:
    """Every input is an array. Missing values are NaN, which the trees handle."""
    lat, lon, speed, track = now["lat"], now["lon"], now["speed"], now["track"]
    tr = np.radians(track)
    north = np.radians(AIRPORTS[:, 0][None] - lat[:, None])
    east = np.radians(AIRPORTS[:, 1][None] - lon[:, None]) * np.cos(np.radians(lat))[:, None]
    away = np.hypot(north, east) * 6371.0
    near = away.argmin(axis=1)
    row = np.arange(len(lat))
    to_airport = np.arctan2(east[row, near], north[row, near])
    off = np.degrees(np.angle(np.exp(1j * (to_airport - tr))))
    with np.errstate(invalid="ignore", divide="ignore"):
        turn = np.degrees(G * np.tan(np.radians(now["roll"])) / speed)
        age = before["age"]
        columns = (
            ahead, lat, lon, now["alt"], speed, now["vrate"], np.sin(tr), np.cos(tr), turn,
            age, ((track - before["track"] + 540) % 360 - 180) / age,
            (speed - before["speed"]) / age, (now["vrate"] - before["vrate"]) / age,
            (now["alt"] - before["alt"]) / age,
            away[row, near], off, np.cos(np.radians(off)) * speed, near.astype(float),
        )  # fmt: skip
    return np.column_stack(columns).astype(np.float64)


class Trees:
    """A boosted ensemble stored as flat arrays."""

    def __init__(self, a: dict[str, np.ndarray], name: str) -> None:
        def get(key: str) -> np.ndarray:
            return a[f"{name}_{key}"]

        self.start, self.base = float(get("base")), get("roots").astype(np.int64)
        self.feature, self.cut = get("feature").astype(np.int64), get("cut").astype(np.float64)
        self.left, self.right = get("left").astype(np.int64), get("right").astype(np.int64)
        self.nan_left, self.leaf = get("nan_left").astype(bool), get("leaf").astype(bool)
        self.value = get("value").astype(np.float64)

    def predict(self, x: np.ndarray) -> np.ndarray:
        # In pieces, because following every tree for every row at once needs a lot of memory.
        return np.concatenate([self._some(x[i : i + 20_000]) for i in range(0, len(x), 20_000)])

    def _some(self, x: np.ndarray) -> np.ndarray:
        rows = np.arange(len(x))[:, None]
        at = np.tile(self.base, (len(x), 1))
        while not self.leaf[at].all():
            v = x[rows, self.feature[at]]
            go_left = np.where(np.isnan(v), self.nan_left[at], v <= self.cut[at])
            at = np.where(self.leaf[at], at, np.where(go_left, self.left[at], self.right[at]))
        return self.start + self.value[at].sum(axis=1)


class Model:
    def __init__(self, path: Path) -> None:
        with np.load(path) as z:
            a = {k: z[k] for k in z.files}
        self.along, self.cross, self.ring = (Trees(a, n) for n in ("along", "cross", "ring"))
        self.ring_ages, self.ring_scale = a["ring_ages"], a["ring_scale"]
        self.trained_on = str(a["trained_on"])

    def predict(self, x: np.ndarray, flown: np.ndarray) -> tuple[np.ndarray, ...]:
        """Metres to move the simple guess along and across its track, and the ring size."""
        scale = np.interp(x[:, 0], self.ring_ages, self.ring_scale)
        return (
            self.along.predict(x) * flown,
            self.cross.predict(x) * flown,
            np.exp(self.ring.predict(x)) * scale,
        )
