"""System tray icon for PulseBridge Desktop (Windows / macOS / Linux).

The icon is drawn programmatically with Pillow, so no .ico/.png assets are
needed and its color reflects the BLE connection state:
  green = connected, amber = connecting/reconnecting, red = error, slate = idle.

pystray is imported here; main.py loads this module lazily so the server can
still run headless (--no-tray) on machines without a tray/GTK backend.
"""
from __future__ import annotations

import logging
import threading
import webbrowser
from contextlib import suppress
from typing import Any, Callable

import pystray
from PIL import Image, ImageDraw

logger = logging.getLogger("pulsebridge.tray")

STATUS_COLORS: dict[str, str] = {
    "connected": "#22c55e",
    "connecting": "#f59e0b",
    "disconnected": "#f59e0b",
    "scanning": "#f59e0b",
    "error": "#ef4444",
    "idle": "#64748b",
}

STATUS_LABELS: dict[str, str] = {
    "connected": "датчик подключён",
    "connecting": "подключение…",
    "disconnected": "переподключение…",
    "error": "ошибка подключения",
    "idle": "датчик не выбран",
}


def _hex_to_rgb(color: str) -> tuple[int, int, int]:
    clean = color.lstrip("#")
    if len(clean) == 3:
        clean = "".join(ch * 2 for ch in clean)
    return tuple(int(clean[i : i + 2], 16) for i in (0, 2, 4))  # type: ignore[return-value]


def draw_tray_icon(status: str = "idle", size: int = 64) -> Image.Image:
    """Draw an anti-aliased colored circle with a white heart and ECG pulse."""
    color = STATUS_COLORS.get(status, STATUS_COLORS["idle"])
    rgb = _hex_to_rgb(color)
    scale = 4
    canvas_size = 64 * scale
    image = Image.new("RGBA", (canvas_size, canvas_size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)

    pad = 3 * scale
    draw.ellipse(
        (pad, pad, canvas_size - pad, canvas_size - pad),
        fill=rgb + (255,),
    )
    # Soft inner rim.
    draw.ellipse(
        (pad + 2 * scale, pad + 2 * scale, canvas_size - pad - 2 * scale, canvas_size - pad - 2 * scale),
        outline=(255, 255, 255, 46),
        width=scale,
    )

    # Heart: two overlapping lobes + a triangle, then rounded by the pulse line.
    draw.ellipse((15 * scale, 15 * scale, 36 * scale, 36 * scale), fill=(255, 255, 255, 255))
    draw.ellipse((28 * scale, 15 * scale, 49 * scale, 36 * scale), fill=(255, 255, 255, 255))
    draw.polygon(
        [(15 * scale, 28 * scale), (49 * scale, 28 * scale), (32 * scale, 53 * scale)],
        fill=(255, 255, 255, 255),
    )

    # ECG line cut through the heart in the status color.
    points = [
        (18 * scale, 33 * scale),
        (25 * scale, 33 * scale),
        (28 * scale, 26 * scale),
        (32 * scale, 42 * scale),
        (36 * scale, 29 * scale),
        (39 * scale, 33 * scale),
        (46 * scale, 33 * scale),
    ]
    draw.line(points, fill=rgb + (255,), width=2 * scale, joint="curve")

    return image.resize((size, size), Image.Resampling.LANCZOS)


class TrayApp:
    """pystray icon + menu. run() blocks the calling thread (main thread)."""

    def __init__(
        self,
        dashboard_url: str,
        overlay_url: str,
        on_reconnect: Callable[[], Any],
        on_quit: Callable[[], Any],
        open_url: Callable[[str], Any] = webbrowser.open,
    ) -> None:
        self.dashboard_url = dashboard_url
        self.overlay_url = overlay_url
        self._on_reconnect = on_reconnect
        self._on_quit = on_quit
        self._open_url = open_url
        self._lock = threading.Lock()
        self._last_visual: tuple[Any, ...] | None = None
        self._status = "idle"
        self._title = "PulseBridge by mijkeeee — датчик не выбран"

        menu = pystray.Menu(
            pystray.MenuItem("Открыть панель", self._open, default=True),
            pystray.MenuItem("Переподключить датчик", self._reconnect),
            pystray.Menu.SEPARATOR,
            pystray.MenuItem("Выход", self._quit),
        )
        self._icon = pystray.Icon(
            "pulsebridge",
            draw_tray_icon("idle"),
            self._title,
            menu,
        )

    # ------------------------------- callbacks ------------------------------

    def _open(self, _icon: Any = None, _item: Any = None) -> None:
        try:
            self._open_url(self.dashboard_url)
        except Exception:
            logger.exception("Could not open dashboard URL")

    def _reconnect(self, _icon: Any = None, _item: Any = None) -> None:
        try:
            self._on_reconnect()
        except Exception:
            logger.exception("Reconnect callback failed")

    def _quit(self, _icon: Any = None, _item: Any = None) -> None:
        try:
            self._on_quit()
        except Exception:
            logger.exception("Quit callback failed")
        finally:
            with suppress(Exception):
                self._icon.stop()

    # --------------------------------- state --------------------------------

    @staticmethod
    def _make_title(status: str, bpm: int | None, device_name: str | None, error: str | None) -> str:
        label = STATUS_LABELS.get(status, status)
        if status == "connected":
            label = f"пульс {bpm} BPM" if isinstance(bpm, int) else "датчик подключён"
        elif status == "idle":
            label = "датчик не выбран"
        title = f"PulseBridge by mijkeeee — {label}"
        if device_name and status != "idle":
            title += f" · {device_name}"
        if error and status == "error":
            title += f" ({error[:60]})"
        return title[:120]

    def update_status(
        self,
        status: str,
        bpm: int | None = None,
        device_name: str | None = None,
        error: str | None = None,
    ) -> None:
        """Thread-safe status update, callable from the asyncio loop thread."""
        status = status if status in STATUS_COLORS else "idle"
        key = (status, bpm, device_name, error)
        with self._lock:
            if key == self._last_visual:
                return
            self._last_visual = key
            self._status = status
            title = self._make_title(status, bpm, device_name, error)
            self._title = title
            image = draw_tray_icon(status)
            with suppress(Exception):
                self._icon.title = title
                self._icon.icon = image

    @property
    def status(self) -> str:
        return self._status

    @property
    def title(self) -> str:
        return self._title

    # ------------------------------- lifecycle ------------------------------

    def run(self) -> None:
        """Run the tray event loop. Blocks until stop() or Quit is selected."""
        self._icon.run()

    def stop(self) -> None:
        with suppress(Exception):
            self._icon.stop()
