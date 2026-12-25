"""Write and read the flight log: gzip files with one JSON batch per line."""

import gzip
import json
import logging
from collections.abc import Iterator
from datetime import UTC, datetime
from pathlib import Path

from vayupath.models import Batch

log = logging.getLogger(__name__)


class Recorder:
    def __init__(self, log_dir: Path) -> None:
        self.log_dir = log_dir

    def write(self, batch: Batch) -> None:
        day_hour = datetime.fromtimestamp(batch.t, UTC)
        path = self.log_dir / f"{day_hour:%Y-%m-%d}" / f"{day_hour:%H}.jsonl.gz"
        path.parent.mkdir(parents=True, exist_ok=True)
        line = batch.model_dump_json(exclude_none=True, exclude_defaults=True)
        with gzip.open(path, "ab") as f:
            f.write(line.encode() + b"\n")


def read_file(path: Path) -> Iterator[Batch]:
    """Yield batches. A half-written end of file (after a crash) is skipped, not fatal."""
    try:
        with gzip.open(path, "rt", encoding="utf-8", errors="replace") as f:
            for line in f:
                try:
                    yield Batch.model_validate(json.loads(line))
                except ValueError:
                    log.warning("skipped a damaged line in %s", path.name)
    except (EOFError, OSError) as e:
        log.warning("stopped early in %s (%s)", path.name, type(e).__name__)


def read_log(log_dir: Path, since: float = 0.0) -> Iterator[Batch]:
    for path in sorted(log_dir.glob("*/*.jsonl.gz")):
        try:
            start = datetime.strptime(
                f"{path.parent.name} {path.name[:2]} +0000", "%Y-%m-%d %H %z"
            ).timestamp()
        except ValueError:
            continue
        if start + 3600 <= since:
            continue
        for batch in read_file(path):
            if batch.t >= since:
                yield batch
