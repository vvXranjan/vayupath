"""Web server: the live stream, a few JSON endpoints and the built frontend."""

import asyncio
import contextlib
import logging
import zlib
from collections.abc import AsyncGenerator, AsyncIterator

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from vayupath import history
from vayupath.ask import LONGEST, Asker, AskError
from vayupath.config import Settings
from vayupath.metar import AirportWeather
from vayupath.pictures import LAYERS, Pictures
from vayupath.routes import Routes
from vayupath.service import Service
from vayupath.weather import Clouds

log = logging.getLogger(__name__)


# Only what the page really uses. Anything else, such as an injected script, is refused.
POLICY = "; ".join([
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' data: blob:",
    "worker-src blob:",
    "connect-src 'self' https://tiles.openfreemap.org https://tiles.mapterhorn.com "
    "https://gibs.earthdata.nasa.gov https://tiles.maps.eox.at "
    "https://ibasemaps-api.arcgis.com "
    "https://api.rainviewer.com https://tilecache.rainviewer.com",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'self'",
])  # fmt: skip


class Question(BaseModel):
    # A little more than is allowed, so that too long gets a plain answer and huge gets none.
    question: str = Field(max_length=LONGEST * 4)


class SafeHeaders:
    """Adds security and caching headers. Written as plain ASGI so streams are not held back."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            return await self.app(scope, receive, send)

        async def add(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                headers["Content-Security-Policy"] = POLICY
                headers["X-Content-Type-Options"] = "nosniff"
                headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
                if scope["path"].startswith("/assets/") and message["status"] < 400:
                    # File names change with their content, so they never go stale.
                    headers["Cache-Control"] = "public, max-age=31536000, immutable"
                elif "cache-control" not in headers:
                    headers["Cache-Control"] = "no-cache"
            await send(message)

        await self.app(scope, receive, add)


async def squeezed(events: AsyncGenerator[str]) -> AsyncIterator[bytes]:
    """The live stream as gzip. Each event is flushed, so none waits for the next one."""
    packer = zlib.compressobj(wbits=31)
    async with contextlib.aclosing(events):
        async for event in events:
            yield packer.compress(event.encode()) + packer.flush(zlib.Z_SYNC_FLUSH)
    yield packer.flush()


def create_app(
    settings: Settings | None = None,
    service: Service | None = None,
    clouds: Clouds | None = None,
    asker: Asker | None = None,
    pictures: Pictures | None = None,
    airport_weather: AirportWeather | None = None,
) -> FastAPI:
    settings = settings or Settings()
    sky = clouds or (Clouds() if settings.weather else None)
    reports = airport_weather or (AirportWeather() if settings.weather else None)
    gallery = pictures or (Pictures(settings.data_dir / "pictures") if settings.pictures else None)
    reader = asker or Asker(
        settings.llm_url,
        settings.llm_key,
        settings.llm_model,
        settings.llm_per_minute,
        settings.llm_per_day,
    )

    @contextlib.asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        svc = service or Service(settings)
        app.state.service = svc
        await asyncio.to_thread(svc.warm_start)
        task = asyncio.create_task(svc.run())

        def crashed(t: asyncio.Task) -> None:
            if not t.cancelled() and t.exception():
                log.critical("the poller stopped", exc_info=t.exception())

        task.add_done_callback(crashed)
        app.state.task = task
        if gallery:
            gallery.warm()
        yield
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError, Exception):
            await task
        await svc.close()
        await reader.close()
        if reports:
            await reports.close()
        if gallery:
            await gallery.close()
        if sky:
            await sky.close()

    app = FastAPI(
        title="VayuPath", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None
    )
    one_at_a_time = asyncio.Lock()
    routes = Routes(settings.log_dir)
    # Leaves the live stream alone, which is compressed on its own above.
    app.add_middleware(GZipMiddleware, minimum_size=1000)
    app.add_middleware(SafeHeaders)
    origins = [o.strip() for o in settings.cors_origins.split(",") if o.strip()]
    if origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=origins,
            allow_methods=["GET", "POST"],
            allow_headers=["Content-Type"],
        )

    @app.get("/api/stream")
    async def stream(request: Request) -> StreamingResponse:
        svc: Service = request.app.state.service
        if svc.full:
            raise HTTPException(503, "Too many viewers right now. Try again in a minute.")
        headers = {
            "Cache-Control": "no-store",
            "X-Accel-Buffering": "no",
            "Vary": "Accept-Encoding",
        }
        events = svc.stream()
        # Free hosts allow little traffic, and this is most of ours.
        if "gzip" in request.headers.get("accept-encoding", ""):
            events, headers["Content-Encoding"] = squeezed(events), "gzip"
        return StreamingResponse(events, media_type="text/event-stream", headers=headers)

    @app.get("/api/config")
    async def page_config() -> dict:
        """What the page may know. Never add a secret here."""
        return {
            "arcgis_key": settings.arcgis_key.strip() or None,
            "ask": reader.ready,
            "pictures": gallery is not None,
        }

    @app.post("/api/ask")
    async def ask(question: Question) -> dict:
        try:
            return await reader.read(question.question)
        except AskError as e:
            raise HTTPException(e.status, str(e)) from None

    @app.get("/api/clouds")
    async def clouds_now() -> dict:
        if not sky:
            return {"taken_at": None, "loading": False, "box": None}
        return sky.look()

    @app.get("/api/clouds/{taken_at}.jpg")
    async def cloud_picture(taken_at: int) -> Response:
        if not sky or not sky.picture or taken_at != sky.taken_at:
            raise HTTPException(404, "That picture is gone. Ask for the newest.")
        return Response(
            sky.picture,
            media_type="image/jpeg",
            headers={"Cache-Control": "public, max-age=86400, immutable"},
        )

    @app.get("/api/airports")
    async def airports_now(request: Request) -> dict:
        """The latest weather report and the time lost before landing, airport by airport."""
        svc: Service = request.app.state.service
        weather = reports.look() if reports else {"reports": [], "loading": False}
        live = svc.current is svc.main
        return weather | {"delays": svc.delays.summary(svc.clock()) if live else {}}

    @app.get("/api/pictures/{layer}/{z}/{x}/{y}")
    async def picture(layer: str, z: int, x: int, y: int) -> Response:
        if not gallery or not gallery.allowed(layer, z, x, y):
            raise HTTPException(404, "No such picture.")
        body = await gallery.get(layer, z, x, y)
        if body is None:
            raise HTTPException(503, "NASA is not answering.", {"Cache-Control": "no-store"})
        return Response(
            body,
            media_type=LAYERS[layer][2],
            headers={"Cache-Control": "public, max-age=31536000, immutable"},
        )

    @app.get("/api/health")
    async def health(request: Request) -> dict:
        body = request.app.state.service.health()
        body["ok"] = body["ok"] and not request.app.state.task.done()
        return body

    @app.get("/api/history")
    async def history_hours(request: Request) -> dict:
        svc: Service = request.app.state.service
        return {"hours": history.hours(svc.settings.log_dir, svc.clock())}

    @app.get("/api/history/{hour}")
    async def history_hour(request: Request, hour: int) -> dict:
        svc: Service = request.app.state.service
        async with one_at_a_time:  # Reading an hour is heavy, so requests take turns
            body = await asyncio.to_thread(
                history.load_hour, svc.settings.log_dir, hour, svc.clock()
            )
        if body is None:
            raise HTTPException(404, "No data for that hour.")
        return body

    @app.get("/api/routes")
    async def day_of_routes(request: Request) -> dict:
        svc: Service = request.app.state.service
        async with one_at_a_time:
            return await asyncio.to_thread(routes.last_day, svc.clock())

    @app.get("/api/routes/sample")
    async def sample_routes() -> FileResponse:
        if not settings.sample_routes.is_file():
            raise HTTPException(404, "The sample day is not installed.")
        # Already compressed. Every browser that can run this map accepts gzip.
        return FileResponse(
            settings.sample_routes,
            media_type="application/json",
            headers={"Content-Encoding": "gzip", "Cache-Control": "public, max-age=86400"},
        )

    @app.get("/api/accuracy")
    async def accuracy(request: Request) -> dict:
        return request.app.state.service.current_accuracy.summary()

    @app.get("/api/coverage")
    async def coverage(request: Request) -> dict:
        return request.app.state.service.coverage.summary()

    if settings.web_dir.is_dir():
        app.mount("/", StaticFiles(directory=settings.web_dir, html=True), name="web")
    return app
