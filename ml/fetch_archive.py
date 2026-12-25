"""Stream one day of the adsb.lol archive and keep only positions over India.

The archive is worldwide and several GB a day, so nothing but the India part is stored.
Data: adsb.lol, ODbL 1.0. Usage: python fetch_archive.py 2026.12.21 out_dir
"""

import gzip
import io
import sys
import tarfile
import time
import urllib.error
import urllib.request
from pathlib import Path

import numpy as np
import orjson

URL = (
    "https://github.com/adsblol/globe_history_{y}/releases/download/"
    "v{d}-planes-readsb-prod-0/v{d}-planes-readsb-prod-0.tar.{part}"
)
LAT, LON = (6.0, 37.5), (68.0, 97.5)
FT, KT = 0.3048, 1852 / 3600
COLUMNS = ("t", "lat", "lon", "alt", "speed", "track", "vrate", "roll", "stale")


class Parts(io.RawIOBase):
    """Read tar.aa, tar.ab, ... as one stream."""

    def __init__(self, day: str) -> None:
        self.day, self.letters, self.now, self.total = day, iter("abcdefgh"), None, 0
        self._open()

    def _open(self) -> bool:
        self.url = URL.format(y=self.day[:4], d=self.day, part="a" + next(self.letters))
        self.at = 0
        try:
            self.now = urllib.request.urlopen(self.url, timeout=60)
        except urllib.error.HTTPError as e:
            if e.code != 404 or self.total == 0:
                raise
            self.now = None
            return False
        self.size = int(self.now.headers["Content-Length"])
        return True

    def _resume(self) -> None:
        """Long downloads get cut off. Pick up from the same byte."""
        for wait in (1, 5, 15, 30, 60):
            time.sleep(wait)
            try:
                ask = urllib.request.Request(self.url, headers={"Range": f"bytes={self.at}-"})
                res = urllib.request.urlopen(ask, timeout=60)
                if res.status == 206:
                    self.now = res
                    return
            except OSError:
                continue
        raise SystemExit(f"{self.day}: gave up at byte {self.at}")

    def readable(self) -> bool:
        return True

    def readinto(self, buffer) -> int:
        while self.now is not None:
            try:
                data = self.now.read(min(len(buffer), 1 << 20))
            except OSError:
                data = b""
            if data:
                buffer[: len(data)] = data
                self.total += len(data)
                self.at += len(data)
                return len(data)
            if self.at < self.size:
                self._resume()
            else:
                self._open()
        return 0


def num(x) -> float:
    return float(x) if isinstance(x, int | float) and not isinstance(x, bool) else np.nan


def india_rows(body: dict) -> list[tuple]:
    start, rows = body["timestamp"], []
    for p in body["trace"]:
        lat, lon = p[1], p[2]
        if not (LAT[0] <= lat <= LAT[1] and LON[0] <= lon <= LON[1]) or p[3] == "ground":
            continue
        # Trace row: dt, lat, lon, baro alt ft, speed kt, track, flags, rate ft/min, details,
        # source, GPS alt ft, GPS rate ft/min, indicated speed, roll
        geo = num(p[10]) if len(p) > 10 else np.nan
        rate = num(p[11]) if len(p) > 11 else np.nan
        alt = geo if geo == geo else num(p[3])
        rate = rate if rate == rate else num(p[7])
        roll = num(p[13]) if len(p) > 13 else np.nan
        rows.append((start + p[0], lat, lon, alt * FT, num(p[4]) * KT, num(p[5]),
                     rate * FT / 60, roll, float(int(p[6]) & 1)))  # fmt: skip
    return rows


def main() -> None:
    day, out = sys.argv[1], Path(sys.argv[2])
    rows, planes, names, files = [], [], [], 0
    stream = Parts(day)
    with tarfile.open(fileobj=io.BufferedReader(stream, 1 << 20), mode="r|") as tar:
        for member in tar:
            if "trace_full_" not in member.name:
                continue
            files += 1
            raw = tar.extractfile(member).read()
            try:
                got = india_rows(
                    orjson.loads(gzip.decompress(raw) if raw[:2] == b"\x1f\x8b" else raw)
                )
            except (ValueError, KeyError, OSError):
                continue
            if len(got) >= 5:
                rows.extend(got)
                planes.extend([len(names)] * len(got))
                names.append(member.name.split("trace_full_")[1].split(".")[0])
    data = np.array(rows, dtype=np.float64)
    np.savez_compressed(
        out / f"{day}.npz", **{c: data[:, i] for i, c in enumerate(COLUMNS)},
        plane=np.array(planes, dtype=np.int32), hex=np.array(names),
    )  # fmt: skip
    print(f"{day}: read {stream.total / 1e9:.2f} GB, {files} aircraft worldwide, "
          f"{len(names)} over India, {len(rows)} positions", flush=True)  # fmt: skip


if __name__ == "__main__":
    main()
