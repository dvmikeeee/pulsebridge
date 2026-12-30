"""System tray icon for PulseBridge Desktop © 2026 by mijkeeee.

The icon is drawn programmatically with Pillow, so no .ico/.png assets are
needed and its color reflects the BLE connection state:
  green = connected, amber = connecting/reconnecting, red = error, slate = idle.

The tray menu and tooltip follow the UI language (RU/EN) from settings.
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

STATUS_LABELS: dict[str, dict[str, str]] = {
    "ru": {
        "connected": "датчик подключён",
        "connecting": "подключение…",
        "disconnected": "переподключение…",
        "error": "ошибка подключения",
        "idle": "датчик не выбран",
    },
    "en": {
        "connected": "sensor connected",
        "connecting": "connecting…",
        "disconnected": "reconnecting…",
        "error": "connection error",
        "idle": "no sensor selected",
    },
}

MENU_LABELS: dict[str, dict[str, str]] = {
    "ru": {
        "open": "Открыть панель",
        "reconnect": "Переподключить датчик",
        "donate": "Поддержать проект",
        "quit": "Выход",
    },
    "en": {
        "open": "Open dashboard",
        "reconnect": "Reconnect sensor",
        "donate": "♥ Donate",
        "quit": "Quit",
    },
}

TITLE_PREFIX = "PulseBridge by mijkeeee — "
DONATE_URL = "https://www.donationalerts.com/r/mijkeeee"


def _normalize_lang(lang: Any) -> str:
    return "en" if lang == "en" else "ru"


def _hex_to_rgb(color: str) -> tuple[int, int, int]:
    clean = color.lstrip("#")
    if len(clean) == 3:
        clean = "".join(ch * 2 for ch in clean)
    return tuple(int(clean[i : i + 2], 16) for i in (0, 2, 4))  # type: ignore[return-value]


def draw_tray_icon(status: str = "idle", size: int = 64) -> Image.Image:
    """Draw the PulseBridge flat icon: rounded square + cream ECG + node dots."""
    color = STATUS_COLORS.get(status, STATUS_COLORS["idle"])
    rgb = _hex_to_rgb(color)
    scale = 4
    canvas_size = 64 * scale
    image = Image.new("RGBA", (canvas_size, canvas_size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)

    pad = 2 * scale
    radius = 15 * scale
    draw.rounded_rectangle(
        (pad, pad, canvas_size - pad, canvas_size - pad),
        radius=radius,
        fill=rgb + (255,),
    )
    # Soft inner rim.
    draw.rounded_rectangle(
        (pad + scale, pad + scale, canvas_size - pad - scale, canvas_size - pad - scale),
        radius=radius - scale,
        outline=(255, 255, 255, 40),
        width=scale,
    )

    cream = _hex_to_rgb("#F4EFE6") + (255,)
    # ECG pulse from the PulseBridge icon (512-grid coordinates / 8).
    pulse = [
        (8.5, 33.0), (21.0, 33.0), (26.75, 23.0), (33.0, 43.0),
        (39.25, 26.5), (43.5, 33.0), (55.5, 33.0),
    ]
    pts = [(round(x * scale), round(y * scale)) for x, y in pulse]
    stroke = round(5.5 * scale)
    draw.line(pts, fill=cream, width=stroke, joint="curve")
    cap_r = stroke / 2
    for x, y in (pts[0], pts[-1]):
        draw.ellipse((x - cap_r, y - cap_r, x + cap_r, y + cap_r), fill=cream)

    # Ink and yellow nodes from the same design.
    node_r = 2.6 * scale
    for (nx, ny), node_color in (
        ((26.75, 23.0), (20, 20, 20, 255)),
        ((33.0, 43.0), (255, 210, 63, 255)),
    ):
        cx, cy = nx * scale, ny * scale
        draw.ellipse((cx - node_r, cy - node_r, cx + node_r, cy + node_r), fill=node_color)

    return image.resize((size, size), Image.Resampling.LANCZOS)


class TrayApp:
    """pystray icon + menu (RU/EN). run() blocks the calling thread (main thread)."""

    def __init__(
        self,
        dashboard_url: str,
        overlay_url: str,
        on_reconnect: Callable[[], Any],
        on_quit: Callable[[], Any],
        open_url: Callable[[str], Any] = webbrowser.open,
        lang: str = "ru",
    ) -> None:
        self.dashboard_url = dashboard_url
        self.overlay_url = overlay_url
        self._on_reconnect = on_reconnect
        self._on_quit = on_quit
        self._open_url = open_url
        self._lock = threading.Lock()
        self._last_visual: tuple[Any, ...] | None = None
        self._last_args: tuple[str, int | None, str | None, str | None] | None = None
        self._lang = _normalize_lang(lang)
        self._status = "idle"
        self._title = self._make_title("idle", None, None, None, self._lang)

        self._icon = pystray.Icon(
            "pulsebridge",
            draw_tray_icon("idle"),
            self._title,
            self._make_menu(),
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

    def _donate(self, _icon: Any = None, _item: Any = None) -> None:
        try:
            self._open_url(DONATE_URL)
        except Exception:
            logger.exception("Could not open donation URL")

    def _quit(self, _icon: Any = None, _item: Any = None) -> None:
        try:
            self._on_quit()
        except Exception:
            logger.exception("Quit callback failed")
        finally:
            with suppress(Exception):
                self._icon.stop()

    def _make_menu(self) -> pystray.Menu:
        labels = MENU_LABELS[self._lang]
        return pystray.Menu(
            pystray.MenuItem(labels["open"], self._open, default=True),
            pystray.MenuItem(labels["reconnect"], self._reconnect),
            pystray.MenuItem(labels["donate"], self._donate),
            pystray.Menu.SEPARATOR,
            pystray.MenuItem(labels["quit"], self._quit),
        )

    # --------------------------------- state --------------------------------

    @staticmethod
    def _make_title(
        status: str,
        bpm: int | None,
        device_name: str | None,
        error: str | None,
        lang: str = "ru",
    ) -> str:
        lang = _normalize_lang(lang)
        labels = STATUS_LABELS[lang]
        label = labels.get(status, status)
        if status == "connected":
            if isinstance(bpm, int):
                label = f"пульс {bpm} BPM" if lang == "ru" else f"heart rate {bpm} BPM"
            else:
                label = labels["connected"]
        elif status == "idle":
            label = labels["idle"]
        title = f"{TITLE_PREFIX}{label}"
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
            self._last_args = (status, bpm, device_name, error)
            if key == self._last_visual:
                return
            self._last_visual = key
            self._status = status
            title = self._make_title(status, bpm, device_name, error, self._lang)
            self._title = title
            image = draw_tray_icon(status)
            with suppress(Exception):
                self._icon.title = title
                self._icon.icon = image

    def set_language(self, lang: Any) -> None:
        """Switch tray menu/tooltip language (RU/EN); safe to call from any thread."""
        new_lang = _normalize_lang(lang)
        with self._lock:
            if new_lang == self._lang:
                return
            self._lang = new_lang
            with suppress(Exception):
                self._icon.menu = self._make_menu()
            if self._last_args is not None:
                status, bpm, device_name, error = self._last_args
                self._title = self._make_title(status, bpm, device_name, error, self._lang)
                with suppress(Exception):
                    self._icon.title = self._title

    @property
    def status(self) -> str:
        return self._status

    @property
    def title(self) -> str:
        return self._title

    @property
    def language(self) -> str:
        return self._lang

    # ------------------------------- lifecycle ------------------------------

    def run(self) -> None:
        """Run the tray event loop. Blocks until stop() or Quit is selected."""
        self._icon.run()

    def stop(self) -> None:
        with suppress(Exception):
            self._icon.stop()
