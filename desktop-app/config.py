"""Persistent settings for PulseBridge Desktop (settings.json).

The file stores the selected BLE sensor (address + name), local server
host/port/room, UI theme and overlay design settings. Writes are atomic so a
crash or power loss cannot leave a half-written settings.json.
"""
from __future__ import annotations

import json
import logging
import math
import os
import re
import sys
import tempfile
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Any

APP_NAME = "PulseBridge"
DEFAULT_PORT = 8765
DEFAULT_MAX_HR = 190
ROOM_RE = re.compile(r"^[A-Za-z0-9_-]{3,64}$")
SKIN_IDS = ("pulse", "glass", "monitor", "minimal", "terminal", "ribbon", "orbit", "arcade")

DEFAULT_OVERLAY: dict[str, Any] = {
    "showGraph": True,
    "showZone": True,
    "showLabel": True,
    "label": "PulseBridge",
    "scale": 1.0,
    "maxHr": DEFAULT_MAX_HR,
    "lang": "ru",
    "skin": "pulse",
}

logger = logging.getLogger("pulsebridge.config")


def default_config_path() -> Path:
    """Portable settings.json location.

    - PULSEBRIDGE_CONFIG overrides everything.
    - Source checkout: desktop-app/settings.json.
    - Frozen Windows/Linux build: next to the executable (portable).
    - Frozen macOS .app: ~/Library/Application Support/PulseBridge/settings.json
      because the app bundle may be read-only.
    """
    override = os.environ.get("PULSEBRIDGE_CONFIG")
    if override:
        return Path(override).expanduser()
    if getattr(sys, "frozen", False):
        if sys.platform == "darwin":
            return Path.home() / "Library" / "Application Support" / APP_NAME / "settings.json"
        return Path(sys.executable).resolve().parent / "settings.json"
    return Path(__file__).resolve().parent / "settings.json"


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


def sanitize_overlay(raw: Any) -> dict[str, Any]:
    """Clamp overlay settings. Mirrors shared/overlay/overlay.js."""
    src = raw if isinstance(raw, dict) else {}

    def flag(key: str) -> bool:
        value = src.get(key, DEFAULT_OVERLAY[key])
        return value if isinstance(value, bool) else bool(DEFAULT_OVERLAY[key])

    label = src.get("label", DEFAULT_OVERLAY["label"])
    if not isinstance(label, str):
        label = DEFAULT_OVERLAY["label"]
    label = label.strip()[:24]

    return {
        "showGraph": flag("showGraph"),
        "showZone": flag("showZone"),
        "showLabel": flag("showLabel"),
        "label": label,
        "scale": round(_number(src.get("scale"), 0.6, 1.6, float(DEFAULT_OVERLAY["scale"])), 2),
        "maxHr": int(round(_number(src.get("maxHr"), 120, 220, float(DEFAULT_OVERLAY["maxHr"])))),
        "lang": src.get("lang") if src.get("lang") in ("ru", "en") else DEFAULT_OVERLAY["lang"],
        "skin": src.get("skin") if src.get("skin") in SKIN_IDS else DEFAULT_OVERLAY["skin"],
    }


def _clean_text(value: Any, limit: int) -> str:
    if not isinstance(value, str):
        return ""
    return value.strip()[:limit]


def _clean_port(value: Any) -> int:
    if isinstance(value, bool) or value is None:
        return DEFAULT_PORT
    try:
        port = int(value)
    except (TypeError, ValueError):
        return DEFAULT_PORT
    return port if 1024 <= port <= 65535 else DEFAULT_PORT


@dataclass
class DeviceConfig:
    address: str = ""
    name: str = ""

    def normalized(self) -> "DeviceConfig":
        address = _clean_text(self.address, 128)
        name = _clean_text(self.name, 64) if address else ""
        return DeviceConfig(address=address, name=name)


@dataclass
class ServerConfig:
    host: str = "0.0.0.0"
    port: int = DEFAULT_PORT
    room: str = "default"

    def normalized(self) -> "ServerConfig":
        host = _clean_text(self.host, 64)
        if host not in {"0.0.0.0", "127.0.0.1", "localhost"}:
            host = "0.0.0.0"
        room = _clean_text(self.room, 64)
        if not ROOM_RE.fullmatch(room):
            room = "default"
        return ServerConfig(host=host, port=_clean_port(self.port), room=room)


class Config:
    """Loads, validates and atomically saves settings.json."""

    def __init__(self, path: str | os.PathLike[str] | None = None) -> None:
        self.path = Path(path).expanduser() if path else default_config_path()
        self._lock = threading.RLock()
        self.device = DeviceConfig()
        self.server = ServerConfig()
        self.theme = "dark"
        self.overlay = sanitize_overlay(None)
        self.load()

    # ------------------------------ persistence -----------------------------

    def load(self) -> "Config":
        with self._lock:
            self.device = DeviceConfig()
            self.server = ServerConfig()
            self.theme = "dark"
            self.overlay = sanitize_overlay(None)
            try:
                raw_text = self.path.read_text(encoding="utf-8")
            except FileNotFoundError:
                return self
            except OSError as exc:
                logger.warning("Cannot read %s: %s", self.path, exc)
                return self

            try:
                data = json.loads(raw_text)
            except ValueError as exc:
                logger.warning("Invalid JSON in %s (%s); using defaults", self.path, exc)
                return self
            if not isinstance(data, dict):
                logger.warning("Unexpected settings.json root in %s; using defaults", self.path)
                return self

            device = data.get("device") if isinstance(data.get("device"), dict) else {}
            server = data.get("server") if isinstance(data.get("server"), dict) else {}
            self.device = DeviceConfig(
                address=device.get("address", ""), name=device.get("name", "")
            ).normalized()
            self.server = ServerConfig(
                host=server.get("host", "0.0.0.0"),
                port=server.get("port", DEFAULT_PORT),
                room=server.get("room", "default"),
            ).normalized()
            theme = data.get("theme", "dark")
            self.theme = theme if theme in {"dark", "light"} else "dark"
            self.overlay = sanitize_overlay(data.get("overlay"))
            return self

    def to_dict(self) -> dict[str, Any]:
        with self._lock:
            return {
                "device": {"address": self.device.address, "name": self.device.name},
                "server": {
                    "host": self.server.host,
                    "port": self.server.port,
                    "room": self.server.room,
                },
                "theme": self.theme,
                "overlay": dict(self.overlay),
            }

    def save(self) -> None:
        with self._lock:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            payload = json.dumps(self.to_dict(), ensure_ascii=False, indent=2) + "\n"
            tmp_path: Path | None = None
            try:
                with tempfile.NamedTemporaryFile(
                    "w",
                    encoding="utf-8",
                    dir=str(self.path.parent),
                    prefix=".settings-",
                    suffix=".tmp",
                    delete=False,
                ) as handle:
                    tmp_path = Path(handle.name)
                    handle.write(payload)
                    handle.flush()
                    os.fsync(handle.fileno())
                os.replace(tmp_path, self.path)
                tmp_path = None
            finally:
                if tmp_path is not None:
                    try:
                        tmp_path.unlink(missing_ok=True)
                    except OSError:
                        pass

    # ------------------------------- mutators -------------------------------

    def set_device(self, address: str, name: str = "") -> DeviceConfig:
        with self._lock:
            self.device = DeviceConfig(address=address or "", name=name or "").normalized()
            self.save()
            return self.device

    def clear_device(self) -> DeviceConfig:
        return self.set_device("", "")

    def set_overlay(self, raw: Any) -> dict[str, Any]:
        with self._lock:
            settings = sanitize_overlay(raw)
            if settings != self.overlay:
                self.overlay = settings
                self.save()
            return dict(self.overlay)

    @property
    def port(self) -> int:
        return self.server.port

    @property
    def host(self) -> str:
        return self.server.host

    @property
    def room(self) -> str:
        return self.server.room
