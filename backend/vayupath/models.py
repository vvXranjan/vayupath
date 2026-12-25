"""Data shapes shared by every source. All units are SI."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

AltSource = Literal["geo", "baro"]
Mode = Literal["live", "recording", "simulated"]


class Fix(BaseModel):
    """One reported aircraft position."""

    model_config = ConfigDict(frozen=True)

    hex: str = Field(pattern=r"^~?[0-9a-f]{6}$")
    t: float  # When the position was received, Unix seconds
    seen: float  # When any message was last received, Unix seconds
    lat: float = Field(ge=-90, le=90, allow_inf_nan=False)
    lon: float = Field(ge=-180, le=180, allow_inf_nan=False)
    callsign: str | None = None
    reg: str | None = None
    type: str | None = None
    ground: bool = False
    alt: float | None = Field(default=None, allow_inf_nan=False)
    alt_src: AltSource | None = None
    speed: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    track: float | None = Field(default=None, allow_inf_nan=False)
    vrate: float | None = Field(default=None, allow_inf_nan=False)
    turn: float | None = Field(default=None, allow_inf_nan=False)  # deg/s
    roll: float | None = Field(default=None, allow_inf_nan=False)  # Bank angle, degrees
    # What the crew has dialled into the autopilot, as sent by the aircraft
    set_alt: float | None = Field(default=None, allow_inf_nan=False)  # Metres
    set_heading: float | None = Field(default=None, allow_inf_nan=False)
    squawk: str | None = Field(default=None, pattern=r"^[0-7]{4}$")
    nic: int | None = None
    nac_p: int | None = None


class Batch(BaseModel):
    """What one request to a source returned."""

    t: float
    fixes: list[Fix]
    # Circle that was checked: lat, lon, radius in metres. None means the whole box.
    area: tuple[float, float, float] | None = None
    reset: bool = False  # True when a recording starts again from the beginning
