"""Where a flight usually goes, looked up by its callsign.

Aircraft do not send their route. Volunteers keep a list of which callsign flies where, and
airlines change those plans, so an entry can be wrong. The page checks each one against where the
aircraft is and which way it flies (trip.ts) before it shows it, and calls it probable.
"""

import gzip
import json
import logging
from functools import cached_property
from pathlib import Path

log = logging.getLogger(__name__)

FILE = Path(__file__).with_name("flights.json.gz")
Stop = tuple[str, str, float, float]  # Code, city, latitude, longitude


class Flights:
    def __init__(self, file: Path = FILE) -> None:
        self._file = file

    @cached_property
    def _data(self) -> tuple[dict[str, str], dict[str, list]]:
        try:
            body = json.loads(gzip.decompress(self._file.read_bytes()))
            return body["routes"], body["airports"]
        except (OSError, EOFError, ValueError, KeyError, TypeError) as e:
            log.warning("no route list, so routes are not shown: %s", type(e).__name__)
            return {}, {}

    def route(self, callsign: str | None) -> list[Stop] | None:
        """The stops in order, two or more, or None."""
        routes, airports = self._data
        line = routes.get(callsign or "")
        return [tuple(airports[c]) for c in line.split("-")] if line else None
