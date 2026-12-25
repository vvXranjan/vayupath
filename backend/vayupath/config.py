"""Settings. Every value can be set with a VAYU_ environment variable or a .env file."""

from pathlib import Path
from typing import Literal

from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="VAYU_", env_file=ROOT / ".env", extra="ignore", env_ignore_empty=True
    )

    source: Literal["adsblol", "adsbfi", "opensky", "recording", "simulator"] = "adsblol"

    # Seconds between requests. A sweep of India is 10 to 13 requests.
    # adsb.lol refused more than about 10 a minute, and allows 500 a day.
    adsblol_interval_s: float = 6.5
    adsbfi_interval_s: float = 4.0
    # adsb.fi is for personal use. Set this only if they agree to a public site.
    adsbfi_public_allowed: bool = False

    opensky_client_id: str = ""
    opensky_client_secret: SecretStr = SecretStr("")
    opensky_interval_s: float = 90.0
    # OpenSky needs a written licence for live products. Set this only once you have one,
    # or for private, non-profit research.
    opensky_terms_accepted: bool = False

    simulator_aircraft: int = 150

    data_dir: Path = ROOT / "data"
    write_log: bool = True
    # Poll even when nobody is watching. Off by default to be polite to a free service.
    always_poll: bool = False
    idle_pause_s: float = 20.0

    # Switch to the demo recording after the live feed has failed for this long.
    demo_after_s: float = 180.0
    live_retry_s: float = 60.0

    expire_s: float = 300.0
    trail_points: int = 40
    max_viewers: int = 200
    warm_start_hours: int = 24
    # Use the trained correction. If the file is missing, the simple guess is used.
    use_model: bool = True
    model_file: Path = Path(__file__).with_name("model.npz")
    # The model is slower than the simple guess, so a restart replays fewer hours through it.
    model_warm_hours: float = 1.0

    # Free key from location.arcgis.com for sharp satellite pictures. The browser needs it, so
    # it is not a secret: limit it to your own web address when you create it.
    arcgis_key: str = ""

    # Clouds from EUMETSAT, one picture an hour. Turn off to make no requests there.
    weather: bool = True

    # Keep NASA's night lights and Blue Marble on our disk, about 50 MB. Off: browsers ask NASA.
    pictures: bool = True

    # Ask the map. Any service that speaks OpenAI's chat format works. The default is Google's,
    # which has a free tier. Without a key, only simple wording is understood.
    llm_key: SecretStr = SecretStr("")
    llm_url: str = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions"
    llm_model: str = "gemini-3.5-flash-lite"
    llm_per_minute: int = 8
    llm_per_day: int = 200

    # Comma-separated web origins, needed only when the frontend is hosted elsewhere.
    cors_origins: str = ""
    web_dir: Path = ROOT / "frontend" / "dist"

    @property
    def log_dir(self) -> Path:
        # Kept apart, because each source has its own licence.
        return self.data_dir / ("log" if self.source == "adsblol" else f"log-{self.source}")

    @property
    def sample_routes(self) -> Path:
        return self.data_dir / "routes-sample.json.gz"

    @property
    def demo_file(self) -> Path:
        return self.data_dir / "demo.jsonl.gz"
