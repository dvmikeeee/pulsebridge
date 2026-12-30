"""PulseBridge web app — © 2026 by mijkeeee: FastAPI + WebSocket relay for OBS overlay rooms.

Each room is identified by a permanent, user-chosen/random room_id. The
dashboard (role=source) publishes BPM, connection status and overlay settings;
the OBS overlay (role=overlay) and other dashboards receive the shared state.
State lives in memory: restarting the container clears live data, but every
existing /overlay/<room_id> link keeps working.
"""
from __future__ import annotations

import asyncio
import json
import logging
import math
import os
import re
import time
from contextlib import asynccontextmanager, suppress
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import uvicorn
from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

logger = logging.getLogger("pulsebridge.web")

BASE_DIR = Path(__file__).resolve().parent
REPO_DIR = BASE_DIR.parent
STATIC_DIR = BASE_DIR / "static"
OVERLAY_DIR = REPO_DIR / "shared" / "overlay"

ROOM_RE = re.compile(r"^[A-Za-z0-9_-]{3,64}$")
MIN_BPM = 25
MAX_BPM = 250
SKIN_IDS = ("pulse", "glass", "monitor", "minimal", "terminal", "ribbon", "orbit", "arcade")

DEFAULT_SETTINGS: dict[str, Any] = {
    "showGraph": True,
    "showZone": True,
    "showLabel": True,
    "label": "PulseBridge",
    "scale": 1.0,
    "maxHr": 190,
    "lang": "ru",
    "skin": "pulse",
}


def _env_float(name: str, default: float) -> float:
    try:
        return float(os.getenv(name, str(default)))
    except (TypeError, ValueError):
        return default


STALE_SECONDS = max(3.0, _env_float("PULSEBRIDGE_STALE_SECONDS", 12.0))


def _number(value: Any, low: float, high: float, fallback: float) -> float:
    if isinstance(value, bool) or value is None:
        return fallback
    try:
        number = float(value)
    except (TypeError, ValueError):
        return fallback
    if not math.isfinite(number):
        return fallback
    return min(high, max(low, number))


def sanitize_settings(raw: Any) -> dict[str, Any]:
    """Clamp and normalize overlay settings. Mirrors shared/overlay/overlay.js."""
    src = raw if isinstance(raw, dict) else {}

    def flag(key: str) -> bool:
        value = src.get(key, DEFAULT_SETTINGS[key])
        return value if isinstance(value, bool) else bool(DEFAULT_SETTINGS[key])

    label = src.get("label", DEFAULT_SETTINGS["label"])
    if not isinstance(label, str):
        label = DEFAULT_SETTINGS["label"]
    label = label.strip()[:24]

    return {
        "showGraph": flag("showGraph"),
        "showZone": flag("showZone"),
        "showLabel": flag("showLabel"),
        "label": label,
        "scale": round(_number(src.get("scale"), 0.6, 1.6, float(DEFAULT_SETTINGS["scale"])), 2),
        "maxHr": int(round(_number(src.get("maxHr"), 120, 220, float(DEFAULT_SETTINGS["maxHr"])))),
        "lang": src.get("lang") if src.get("lang") in ("ru", "en") else DEFAULT_SETTINGS["lang"],
        "skin": src.get("skin") if src.get("skin") in SKIN_IDS else DEFAULT_SETTINGS["skin"],
    }


def default_settings() -> dict[str, Any]:
    return sanitize_settings(DEFAULT_SETTINGS)


def parse_bpm(value: Any) -> int | None:
    """Return an integer BPM in [25, 250], or None for invalid input."""
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, str):
        value = value.strip()
        if not value:
            return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(number):
        return None
    bpm = int(round(number))
    if bpm < MIN_BPM or bpm > MAX_BPM:
        return None
    return bpm


def status_payload() -> dict[str, Any]:
    return {"type": "status", "sensorConnected": False, "bpm": None, "ts": None}


@dataclass
class Room:
    room_id: str
    settings: dict[str, Any] = field(default_factory=default_settings)
    clients: dict[WebSocket, tuple[str, int]] = field(default_factory=dict)
    source_clients: set[int] = field(default_factory=set)
    client_seq: int = 0
    bpm: int | None = None
    ts: float | None = None
    sensor_connected: bool = False
    source: str | None = None
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)

    def snapshot(self) -> dict[str, Any]:
        return {
            "type": "state",
            "room": self.room_id,
            "bpm": self.bpm,
            "ts": self.ts,
            "sensorConnected": self.sensor_connected,
            "settings": dict(self.settings),
            "source": self.source,
            "serverTime": time.time(),
        }

    def _clear_locked(self) -> None:
        self.bpm = None
        self.ts = None
        self.sensor_connected = False
        self.source = None

    async def _broadcast_locked(self, payload: dict[str, Any]) -> None:
        dead: list[WebSocket] = []
        for client in list(self.clients):
            try:
                await client.send_json(payload)
            except Exception:  # closed socket, cancelled send, etc.
                dead.append(client)
        for client in dead:
            info = self.clients.pop(client, None)
            if info is not None:
                role, sid = info
                if role == "source":
                    self.source_clients.discard(sid)

    async def add_client(self, websocket: WebSocket, role: str) -> int:
        async with self.lock:
            self.client_seq += 1
            sid = self.client_seq
            self.clients[websocket] = (role, sid)
            if role == "source":
                self.source_clients.add(sid)
            try:
                await websocket.send_json(self.snapshot())
            except Exception:
                self.clients.pop(websocket, None)
                self.source_clients.discard(sid)
                raise
            return sid

    async def remove_client(self, websocket: WebSocket, role: str, sid: int) -> None:
        async with self.lock:
            self.clients.pop(websocket, None)
            self.source_clients.discard(sid)
            # The browser tab that produced the BPM closed: clear the reading.
            # Local/other sources (none in web-app, but kept for parity) are not touched.
            if role == "source" and not self.source_clients and self.source == "ws":
                self._clear_locked()
                await self._broadcast_locked(status_payload())

    async def update_bpm(self, bpm: int, source: str = "ws") -> bool:
        if not isinstance(bpm, int) or isinstance(bpm, bool) or not (MIN_BPM <= bpm <= MAX_BPM):
            return False
        async with self.lock:
            self.bpm = bpm
            self.ts = time.time()
            self.sensor_connected = True
            self.source = source
            await self._broadcast_locked(
                {"type": "bpm", "bpm": bpm, "ts": self.ts, "sensorConnected": True}
            )
        return True

    async def disconnect(self, source: str | None = None) -> bool:
        async with self.lock:
            if source is not None and self.source != source:
                return False
            if not self.sensor_connected and self.bpm is None:
                return False
            self._clear_locked()
            await self._broadcast_locked(status_payload())
        return True

    async def update_settings(self, raw: Any) -> dict[str, Any]:
        settings = sanitize_settings(raw)
        async with self.lock:
            if settings != self.settings:
                self.settings = settings
                await self._broadcast_locked({"type": "settings", "settings": dict(settings)})
        return settings

    async def sweep(self, now: float, stale_seconds: float) -> None:
        async with self.lock:
            if (
                self.sensor_connected
                and self.ts is not None
                and now - self.ts > stale_seconds
            ):
                self._clear_locked()
                await self._broadcast_locked(status_payload())


class RoomRegistry:
    def __init__(self, stale_seconds: float) -> None:
        self.rooms: dict[str, Room] = {}
        self.stale_seconds = stale_seconds

    def get(self, room_id: str) -> Room:
        room = self.rooms.get(room_id)
        if room is None:
            room = Room(room_id)
            self.rooms[room_id] = room
        return room

    async def sweep_loop(self) -> None:
        while True:
            await asyncio.sleep(1.0)
            now = time.time()
            for room in list(self.rooms.values()):
                try:
                    await room.sweep(now, self.stale_seconds)
                except Exception:
                    logger.exception("stale sweep failed for room %s", room.room_id)


registry = RoomRegistry(STALE_SECONDS)


@asynccontextmanager
async def lifespan(app: FastAPI):
    sweep_task = asyncio.create_task(registry.sweep_loop(), name="pulsebridge-sweep")
    app.state.sweep_task = sweep_task
    try:
        yield
    finally:
        sweep_task.cancel()
        with suppress(asyncio.CancelledError):
            await sweep_task


app = FastAPI(
    title="PulseBridge by mijkeeee",
    description="Web Bluetooth heart-rate relay with a transparent OBS overlay. Author: mijkeeee.",
    version="1.0.0",
    lifespan=lifespan,
)


def _no_cache_headers() -> dict[str, str]:
    return {"Cache-Control": "no-store, max-age=0"}


@app.middleware("http")
async def disable_static_cache(request: Request, call_next):
    """Never let OBS CEF keep stale overlay CSS/JS after an update."""
    response = await call_next(request)
    if request.url.path.startswith(("/overlay-assets/", "/static/")):
        response.headers["Cache-Control"] = "no-store, max-age=0"
    return response


@app.get("/", include_in_schema=False)
async def index() -> FileResponse:
    return FileResponse(STATIC_DIR / "index.html", media_type="text/html", headers=_no_cache_headers())


@app.get("/api/health")
async def health() -> dict[str, Any]:
    rooms = list(registry.rooms.values())
    return {
        "ok": True,
        "rooms": len(rooms),
        "clients": sum(len(room.clients) for room in rooms),
        "staleSeconds": registry.stale_seconds,
    }


@app.get("/overlay/{room_id}", include_in_schema=False)
@app.get("/overlay/{room_id}/", include_in_schema=False)
async def overlay_page(room_id: str) -> FileResponse:
    if not ROOM_RE.fullmatch(room_id):
        raise HTTPException(status_code=404, detail="Invalid room id")
    return FileResponse(OVERLAY_DIR / "index.html", media_type="text/html", headers=_no_cache_headers())


@app.websocket("/ws/{room_id}")
async def overlay_socket(websocket: WebSocket, room_id: str) -> None:
    if not ROOM_RE.fullmatch(room_id):
        await websocket.close(code=1008)
        return

    role = "source" if websocket.query_params.get("role") == "source" else "overlay"
    await websocket.accept()
    room = registry.get(room_id)
    try:
        sid = await room.add_client(websocket, role)
    except Exception:
        return

    try:
        while True:
            raw = await websocket.receive_text()
            try:
                message = json.loads(raw)
            except (TypeError, ValueError):
                await websocket.send_json({"type": "error", "error": "invalid_json"})
                continue
            if not isinstance(message, dict):
                continue

            kind = message.get("type")
            if kind == "ping":
                await websocket.send_json({"type": "pong", "ts": time.time()})
                continue
            if role != "source":
                await websocket.send_json({"type": "error", "error": "read_only"})
                continue

            if kind == "bpm":
                bpm = parse_bpm(message.get("bpm"))
                if bpm is not None:
                    await room.update_bpm(bpm, source="ws")
            elif kind == "status":
                if message.get("sensorConnected") is False:
                    await room.disconnect(source="ws")
            elif kind == "settings":
                raw_settings = message.get("settings", message)
                await room.update_settings(raw_settings)
    except WebSocketDisconnect:
        pass
    except Exception as exc:  # never let one bad socket break the room
        logger.debug("websocket %s closed: %s", room_id, exc)
    finally:
        with suppress(Exception):
            await room.remove_client(websocket, role, sid)


app.mount("/overlay-assets", StaticFiles(directory=str(OVERLAY_DIR)), name="overlay-assets")
app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    uvicorn.run(
        app,
        host=os.getenv("HOST", "0.0.0.0"),
        port=int(os.getenv("PORT", "8000")),
        proxy_headers=True,
        forwarded_allow_ips="*",
    )
