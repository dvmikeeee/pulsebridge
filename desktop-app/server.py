"""Local aiohttp server for PulseBridge Desktop.

Serves the dashboard, the shared OBS overlay and a small JSON API:

  GET  /                         dashboard (127.0.0.1:<port>)
  GET  /overlay/<room>           shared/overlay widget for OBS Browser Source
  GET  /overlay-assets/*         shared overlay CSS/JS
  GET  /ws/<room>?role=...       room WebSocket (overlay = viewer, source = publisher)
  GET  /api/status               snapshot + BLE state + LAN push URLs
  GET  /api/ble/scan             scan BLE air (timeout query parameter, seconds)
  POST /api/ble/select           {"address": "...", "name": "..."} remember sensor
  POST /api/ble/disconnect       forget selected sensor and drop the link
  POST /api/push                 {"bpm": 85} fallback for phones on the same Wi-Fi
"""
from __future__ import annotations

import asyncio
import json
import logging
import math
import os
import socket
import sys
import time
from contextlib import suppress
from pathlib import Path
from typing import Any, Callable

from aiohttp import WSMsgType, web

from config import Config, sanitize_overlay

logger = logging.getLogger("pulsebridge.server")

APP_DIR = Path(__file__).resolve().parent
if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
    BUNDLE_DIR = Path(sys._MEIPASS)  # type: ignore[attr-defined]
    STATIC_DIR = BUNDLE_DIR / "static"
    OVERLAY_DIR = BUNDLE_DIR / "shared" / "overlay"
else:
    STATIC_DIR = APP_DIR / "static"
    OVERLAY_DIR = APP_DIR.parent / "shared" / "overlay"

MIN_BPM = 25
MAX_BPM = 250
VERSION = "1.0.0"


def _env_float(name: str, default: float) -> float:
    try:
        return float(os.getenv(name, str(default)))
    except (TypeError, ValueError):
        return default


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


def get_lan_ips() -> list[str]:
    """Best-effort list of LAN IPv4 addresses of this machine."""
    ips: list[str] = []

    def add(ip: str) -> None:
        if ip and not ip.startswith("127.") and not ip.startswith("169.254.") and ip not in ips:
            ips.append(ip)

    # UDP connect sends no packets; it only asks the OS which interface would be used.
    try:
        probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            probe.settimeout(0.25)
            probe.connect(("8.8.8.8", 80))
            add(probe.getsockname()[0])
        finally:
            probe.close()
    except OSError:
        pass

    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            add(str(info[4][0]))
    except OSError:
        pass

    def rank(ip: str) -> tuple[int, str]:
        if ip.startswith("192.168."):
            return (0, ip)
        if ip.startswith("10."):
            return (1, ip)
        if ip.startswith("172."):
            return (2, ip)
        return (3, ip)

    return sorted(ips, key=rank)


class Hub:
    """Single-room state shared by BLE, HTTP push, dashboards and overlays."""

    def __init__(
        self,
        room: str = "default",
        settings: dict[str, Any] | None = None,
        port: int = 8765,
        host: str = "0.0.0.0",
        settings_callback: Callable[[dict[str, Any]], Any] | None = None,
        stale_seconds: float | None = None,
    ) -> None:
        self.room = room
        self.port = port
        self.host = host
        self.settings = sanitize_overlay(settings)
        self.bpm: int | None = None
        self.ts: float | None = None
        self.sensor_connected = False
        self.source: str | None = None
        self.ble_state: dict[str, Any] = {
            "status": "idle",
            "connected": False,
            "device_address": "",
            "device_name": "",
            "error": "",
            "last_bpm": None,
            "last_update": None,
            "scanning": False,
        }
        self._settings_callback = settings_callback
        self._stale_seconds = float(
            stale_seconds if stale_seconds is not None else max(3.0, _env_float("PULSEBRIDGE_STALE_SECONDS", 12.0))
        )
        self.clients: dict[web.WebSocketResponse, tuple[str, int]] = {}
        self.source_clients: set[int] = set()
        self._seq = 0
        self._lock = asyncio.Lock()

    # ------------------------------ room state ------------------------------

    def _snapshot_locked(self) -> dict[str, Any]:
        return {
            "type": "state",
            "room": self.room,
            "bpm": self.bpm,
            "ts": self.ts,
            "sensorConnected": self.sensor_connected,
            "settings": dict(self.settings),
            "source": self.source,
            "ble": dict(self.ble_state),
            "serverTime": time.time(),
        }

    async def snapshot(self) -> dict[str, Any]:
        async with self._lock:
            return self._snapshot_locked()

    def _clear_locked(self) -> None:
        self.bpm = None
        self.ts = None
        self.sensor_connected = False
        self.source = None

    async def _broadcast_locked(self, payload: dict[str, Any]) -> None:
        dead: list[web.WebSocketResponse] = []
        for client in list(self.clients):
            try:
                await client.send_json(payload)
            except Exception:
                dead.append(client)
        for client in dead:
            self.clients.pop(client, None)
            with suppress(Exception):
                await client.close()

    async def broadcast(self, payload: dict[str, Any]) -> None:
        async with self._lock:
            await self._broadcast_locked(payload)

    async def add_client(self, ws: web.WebSocketResponse, role: str) -> int:
        async with self._lock:
            self._seq += 1
            sid = self._seq
            self.clients[ws] = (role, sid)
            if role == "source":
                self.source_clients.add(sid)
            try:
                await ws.send_json(self._snapshot_locked())
            except Exception:
                self.clients.pop(ws, None)
                self.source_clients.discard(sid)
                raise
            return sid

    async def remove_client(self, ws: web.WebSocketResponse, role: str, sid: int) -> None:
        async with self._lock:
            self.clients.pop(ws, None)
            self.source_clients.discard(sid)
            # The browser source closed. BLE/HTTP push readings stay untouched.
            if role == "source" and not self.source_clients and self.source == "ws":
                self._clear_locked()
                await self._broadcast_locked(status_payload())

    async def update_bpm(self, bpm: int, source: str = "ble") -> bool:
        if not isinstance(bpm, int) or isinstance(bpm, bool) or not (MIN_BPM <= bpm <= MAX_BPM):
            return False
        async with self._lock:
            self.bpm = bpm
            self.ts = time.time()
            self.sensor_connected = True
            self.source = source
            await self._broadcast_locked(
                {"type": "bpm", "bpm": bpm, "ts": self.ts, "sensorConnected": True}
            )
        return True

    async def disconnect(self, source: str | None = None, force: bool = False) -> bool:
        async with self._lock:
            if not force and source is not None and self.source != source:
                return False
            if not self.sensor_connected and self.bpm is None:
                return False
            self._clear_locked()
            await self._broadcast_locked(status_payload())
        return True

    async def update_settings(self, raw: Any) -> dict[str, Any]:
        settings = sanitize_overlay(raw)
        async with self._lock:
            if settings != self.settings:
                self.settings = settings
                # Persist before broadcasting so a client that sees the update
                # can rely on settings.json already containing it.
                if self._settings_callback is not None:
                    try:
                        self._settings_callback(dict(settings))
                    except Exception:
                        logger.exception("Could not persist overlay settings")
                await self._broadcast_locked({"type": "settings", "settings": dict(settings)})
        return settings

    async def set_ble_state(self, state: dict[str, Any]) -> None:
        async with self._lock:
            self.ble_state = dict(state)
            await self._broadcast_locked({"type": "ble", "ble": dict(state)})

    async def sweep_once(self) -> bool:
        now = time.time()
        async with self._lock:
            if (
                self.sensor_connected
                and self.ts is not None
                and now - self.ts > self._stale_seconds
            ):
                self._clear_locked()
                await self._broadcast_locked(status_payload())
                return True
        return False

    async def sweep_loop(self, interval: float = 1.0) -> None:
        while True:
            await asyncio.sleep(interval)
            try:
                await self.sweep_once()
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("stale sweep failed")


# --------------------------------- Helpers ---------------------------------

def _no_cache() -> dict[str, str]:
    return {"Cache-Control": "no-store, max-age=0"}


@web.middleware
async def _static_no_cache(request: web.Request, handler: Any) -> web.StreamResponse:
    """Never let OBS CEF keep stale overlay CSS/JS after an app update."""
    response = await handler(request)
    if request.path.startswith(("/overlay-assets/", "/static/")):
        response.headers["Cache-Control"] = "no-store, max-age=0"
    return response


def _json_error(message: str, status: int = 400, cors: bool = False) -> web.Response:
    headers = _cors_headers() if cors else None
    return web.json_response({"ok": False, "error": message}, status=status, headers=headers)


def _cors_headers() -> dict[str, str]:
    return {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
        "Cache-Control": "no-store",
    }


def build_urls(config: Config, hub: Hub) -> dict[str, Any]:
    port = config.server.port
    local_base = f"http://127.0.0.1:{port}"
    lan_enabled = config.server.host in {"0.0.0.0", "::"}
    lan_ips = get_lan_ips() if lan_enabled else []
    push_urls = [f"http://{ip}:{port}/api/push" for ip in lan_ips]
    return {
        "dashboard_url": f"{local_base}/",
        "overlay_url": f"{local_base}/overlay/{hub.room}",
        "push_urls": push_urls,
        "push_local_url": f"{local_base}/api/push",
        "lan_enabled": lan_enabled,
    }


# --------------------------------- App -------------------------------------

def create_app(hub: Hub, manager: Any, config: Config) -> web.Application:
    """Create the aiohttp application. manager must expose scan/select_device/..."""
    app = web.Application(client_max_size=16 * 1024, middlewares=[_static_no_cache])
    app["hub"] = hub
    app["manager"] = manager
    app["config"] = config

    async def index(_request: web.Request) -> web.StreamResponse:
        return web.FileResponse(STATIC_DIR / "dashboard.html", headers=_no_cache())

    async def overlay_page(request: web.Request) -> web.StreamResponse:
        if request.match_info["room"] != hub.room:
            raise web.HTTPNotFound(text="Unknown room")
        return web.FileResponse(OVERLAY_DIR / "index.html", headers=_no_cache())

    async def ws_handler(request: web.Request) -> web.WebSocketResponse:
        if request.match_info["room"] != hub.room:
            raise web.HTTPNotFound(text="Unknown room")
        ws = web.WebSocketResponse(heartbeat=25.0, autoping=True)
        await ws.prepare(request)
        role = "source" if request.query.get("role") == "source" else "overlay"
        try:
            sid = await hub.add_client(ws, role)
        except Exception:
            with suppress(Exception):
                await ws.close()
            return ws

        try:
            async for msg in ws:
                if msg.type == WSMsgType.TEXT:
                    try:
                        data = json.loads(msg.data)
                    except (TypeError, ValueError):
                        await ws.send_json({"type": "error", "error": "invalid_json"})
                        continue
                    if not isinstance(data, dict):
                        continue
                    kind = data.get("type")
                    if kind == "ping":
                        await ws.send_json({"type": "pong", "ts": time.time()})
                        continue
                    if role != "source":
                        await ws.send_json({"type": "error", "error": "read_only"})
                        continue
                    if kind == "bpm":
                        bpm = parse_bpm(data.get("bpm"))
                        if bpm is not None:
                            await hub.update_bpm(bpm, source="ws")
                    elif kind == "status":
                        if data.get("sensorConnected") is False:
                            await hub.disconnect(source="ws")
                    elif kind == "settings":
                        await hub.update_settings(data.get("settings", data))
                elif msg.type == WSMsgType.ERROR:
                    break
        except Exception as exc:
            logger.debug("websocket closed: %s", exc)
        finally:
            with suppress(Exception):
                await hub.remove_client(ws, role, sid)
        return ws

    async def api_status(_request: web.Request) -> web.Response:
        return web.json_response(
            {
                "ok": True,
                "version": VERSION,
                "room": hub.room,
                "snapshot": await hub.snapshot(),
                "ble": manager.get_state(),
                "urls": build_urls(config, hub),
            },
            headers=_no_cache(),
        )

    async def api_scan(request: web.Request) -> web.Response:
        try:
            timeout = float(request.query.get("timeout", "6"))
        except ValueError:
            timeout = 6.0
        timeout = max(1.0, min(15.0, timeout))
        try:
            devices = await manager.scan(timeout)
        except Exception as exc:
            logger.warning("BLE scan failed: %s", exc)
            # The dashboard adds a localized prefix; keep the technical cause raw.
            return _json_error(f"{type(exc).__name__}: {exc}", status=503)
        return web.json_response({"ok": True, "devices": devices}, headers=_no_cache())

    async def api_select(request: web.Request) -> web.Response:
        try:
            data = await request.json()
        except Exception:
            return _json_error("invalid_json")
        if not isinstance(data, dict):
            return _json_error("JSON object expected")
        address = str(data.get("address") or "").strip()[:128]
        name = str(data.get("name") or "").strip()[:64]
        if not address:
            return _json_error("address is required")
        try:
            saved = config.set_device(address, name)
        except OSError as exc:
            return _json_error(f"settings.json: {exc}", status=500)
        manager.select_device(saved.address, saved.name)
        await hub.set_ble_state(manager.get_state())
        return web.json_response(
            {"ok": True, "device": {"address": saved.address, "name": saved.name}},
            headers=_no_cache(),
        )

    async def api_disconnect(_request: web.Request) -> web.Response:
        try:
            config.clear_device()
        except OSError as exc:
            return _json_error(f"settings.json: {exc}", status=500)
        manager.clear_device()
        await hub.set_ble_state(manager.get_state())
        # Forget the sensor right away; do not wait for the BLE loop callback.
        if hub.source == "ble":
            await hub.disconnect(source="ble")
        return web.json_response({"ok": True}, headers=_no_cache())

    async def api_push(request: web.Request) -> web.Response:
        try:
            data = await request.json()
        except Exception:
            return _json_error("invalid_json", cors=True)
        if not isinstance(data, dict):
            return _json_error('JSON object expected: {"bpm": 85}', cors=True)
        bpm = parse_bpm(data.get("bpm"))
        if bpm is None:
            return _json_error("bpm must be a number between 25 and 250", cors=True)
        await hub.update_bpm(bpm, source="http")
        return web.json_response(
            {"ok": True, "bpm": bpm, "source": "http"},
            headers=_cors_headers(),
        )

    async def api_push_options(_request: web.Request) -> web.Response:
        return web.Response(status=204, headers=_cors_headers())

    app.router.add_get("/", index)
    app.router.add_get("/dashboard", index)
    app.router.add_get("/overlay/{room}", overlay_page)
    app.router.add_get("/overlay/{room}/", overlay_page)
    app.router.add_get("/ws/{room}", ws_handler)
    app.router.add_get("/api/status", api_status)
    app.router.add_get("/api/ble/scan", api_scan)
    app.router.add_post("/api/ble/select", api_select)
    app.router.add_post("/api/ble/disconnect", api_disconnect)
    app.router.add_post("/api/push", api_push)
    app.router.add_route("OPTIONS", "/api/push", api_push_options)
    app.router.add_static("/overlay-assets", OVERLAY_DIR, name="overlay-assets")
    app.router.add_static("/static", STATIC_DIR, name="static")
    return app
