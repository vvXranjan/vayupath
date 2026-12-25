"""The contract every source follows."""

from math import isfinite
from typing import Any, Protocol

from vayupath.models import Batch, Mode


class SourceError(Exception):
    """The source could not answer. retry_after_s is set when it told us how long to wait.

    used_up means a long quota, such as a daily one, is spent. Trying sooner is pointless.
    """

    def __init__(
        self, message: str, retry_after_s: float | None = None, used_up: bool = False
    ) -> None:
        super().__init__(message)
        self.retry_after_s = retry_after_s
        self.used_up = used_up


class Source(Protocol):
    name: str
    mode: Mode
    attribution: str
    attribution_url: str

    async def next_batch(self) -> Batch: ...

    def delay_s(self) -> float:
        """How long to wait before the next call to next_batch."""
        ...

    async def close(self) -> None: ...


def retry_after(headers: Any, *names: str) -> float | None:
    for name in names:
        try:
            value = float(headers.get(name, ""))
        except ValueError:
            continue
        if value >= 0:
            return value
    return None


def number(value: Any) -> float | None:
    """Return a float, or None for anything that is not a real number."""
    if isinstance(value, bool) or not isinstance(value, int | float):
        return None
    try:
        value = float(value)
    except OverflowError:
        return None
    return value if isfinite(value) else None


def within(value: Any, low: float, high: float) -> float | None:
    """Like number, but also None when no aircraft could really send this."""
    n = number(value)
    return n if n is not None and low <= n <= high else None


def text(value: Any, longest: int = 12) -> str | None:
    """Callsigns, registrations and types. Only plain letters, digits, spaces and hyphens."""
    if not isinstance(value, str):
        return None
    value = value.strip().strip("@")
    ok = value.isascii() and all(c.isalnum() or c in " -+" for c in value)
    return value if value and ok and len(value) <= longest else None


def squawk(value: Any) -> str | None:
    """The four-digit code a crew sets on request of air traffic control."""
    ok = isinstance(value, str) and len(value) == 4 and all(c in "01234567" for c in value)
    return value if ok else None
