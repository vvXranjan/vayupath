"""Make the sample day of flight paths from one saved archive day.

    python make_routes.py ../data/archive/2026.12.22.npz

Data: adsb.lol, ODbL 1.0. The result is a derived database, so it carries the same licence.
"""

import gzip
import json
import sys
from itertools import pairwise
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).parents[1] / "backend"))
from vayupath.routes import pack

OUT = Path(__file__).parents[1] / "data" / "routes-sample.json.gz"


def main() -> None:
    source = Path(sys.argv[1])
    z = np.load(source)
    order = np.lexsort((z["t"], z["plane"]))
    plane = z["plane"][order]
    columns = np.column_stack(
        [z["t"][order], z["lon"][order], z["lat"][order], np.nan_to_num(z["alt"][order])]
    )
    cuts = np.flatnonzero(np.r_[True, np.diff(plane) != 0, True])

    def points(a: int, b: int) -> list[tuple]:
        rows = columns[a:b]
        # One point every 10 s is plenty before simplifying.
        slot = (rows[:, 0] // 10).astype(np.int64)
        return [tuple(r) for r in rows[np.r_[True, np.diff(slot) != 0]].tolist()]

    body = pack(points(a, b) for a, b in pairwise(cuts))
    y, m, d = source.stem.split(".")
    body = {"day": f"{y}-{m}-{d}", "source": "adsb.lol archive, ODbL 1.0", **body}
    OUT.parent.mkdir(exist_ok=True)
    with gzip.GzipFile(OUT, "wb", mtime=0) as f:
        f.write(json.dumps(body, separators=(",", ":")).encode())
    n = sum(len(p) // 3 for p in body["paths"])
    print(f"{body['aircraft']} aircraft, {len(body['paths'])} paths, {n} points, "
          f"{OUT.stat().st_size / 1e6:.2f} MB")  # fmt: skip


if __name__ == "__main__":
    main()
