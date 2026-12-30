"""PulseBridge Desktop entry point — © 2026 by mijkeeee.

Architecture:
  * The asyncio runtime (BLE manager + aiohttp server + stale sweep) runs in a
    dedicated background thread with its own event loop.
  * The main thread owns the pystray icon. This is required on macOS, where
    the tray/UI must run on the main thread, and works on Windows/Linux too.
  * Tray actions call back into the loop via Runtime.call / request_stop.

Run with --no-tray for headless servers/Raspberry Pi/SSH sessions.
"""
from __future__ import annotations

import argparse
import asyncio
import logging
import signal
import sys
import threading
import time
import webbrowser
from contextlib import suppress
from typing import Any

from aiohttp import web

from ble_manager import BleManager
from config import Config
from server import Hub, build_urls, create_app

APP_VERSION = "1.0.0"
logger = logging.getLogger("pulsebridge.main")


def _tell(message: str, error: bool = False) -> None:
    """print() that is safe in windowed PyInstaller builds (stdout may be None)."""
    stream = sys.stderr if error else sys.stdout
    if stream is None:
        (logger.error if error else logger.info)(message)
        return
    try:
        print(message, file=stream, flush=True)
    except Exception:
        (logger.error if error else logger.info)(message)


def _configure_logging(config: Config) -> None:
    handlers: list[logging.Handler] = []
    if sys.stderr is not None:
        handlers.append(logging.StreamHandler(sys.stderr))
    else:
        try:
            config.path.parent.mkdir(parents=True, exist_ok=True)
            handlers.append(logging.FileHandler(config.path.parent / "pulsebridge.log", encoding="utf-8"))
        except OSError:
            handlers.append(logging.NullHandler())
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
        handlers=handlers,
        force=True,
    )


class Runtime:
    """Shared state between the tray/main thread and the asyncio loop thread."""

    def __init__(self, config: Config) -> None:
        self.config = config
        self.loop: asyncio.AbstractEventLoop | None = None
        self.shutdown_event: asyncio.Event | None = None
        self.manager: BleManager | None = None
        self.hub: Hub | None = None
        self.tray: Any = None
        self.fatal_error: str | None = None

    def attach_loop(self, loop: asyncio.AbstractEventLoop, shutdown_event: asyncio.Event) -> None:
        self.loop = loop
        self.shutdown_event = shutdown_event

    def request_stop(self) -> None:
        loop = self.loop
        event = self.shutdown_event
        if loop is None or event is None or loop.is_closed():
            return
        with suppress(RuntimeError):
            loop.call_soon_threadsafe(event.set)

    def call(self, fn: Any, *args: Any) -> None:
        loop = self.loop
        if loop is None or loop.is_closed():
            return
        with suppress(RuntimeError):
            loop.call_soon_threadsafe(fn, *args)


def refresh_tray(runtime: Runtime, bpm: int | None = None) -> None:
    """Push the latest BLE status/BPM to the tray icon (safe from any thread)."""
    tray = runtime.tray
    manager = runtime.manager
    if tray is None or manager is None:
        return
    state = manager.get_state()
    status = state.get("status", "idle")
    if bpm is None and runtime.hub is not None:
        bpm = runtime.hub.bpm
    try:
        tray.update_status(
            status,
            bpm if status == "connected" or bpm is not None else None,
            state.get("device_name") or runtime.config.device.name or None,
            state.get("error") or None,
        )
    except Exception:
        logger.exception("tray update failed")


async def run_runtime(config: Config, runtime: Runtime, ready: threading.Event) -> None:
    loop = asyncio.get_running_loop()
    shutdown = asyncio.Event()
    runtime.attach_loop(loop, shutdown)

    def on_settings(settings: dict[str, Any]) -> None:
        try:
            config.set_overlay(settings)
        except Exception:
            logger.exception("Could not persist overlay settings")
        tray = runtime.tray
        if tray is not None:
            try:
                tray.set_language(settings.get("lang", "ru"))
            except Exception:
                logger.exception("Could not switch tray language")

    hub = Hub(
        room=config.server.room,
        settings=config.overlay,
        port=config.server.port,
        host=config.server.host,
        settings_callback=on_settings,
    )
    runtime.hub = hub

    def on_bpm(bpm: int) -> None:
        if shutdown.is_set():
            return
        asyncio.create_task(hub.update_bpm(bpm, source="ble"), name="pb-ble-bpm")
        refresh_tray(runtime, bpm)

    def on_ble_state(state: dict[str, Any]) -> None:
        if shutdown.is_set():
            return

        async def apply_state() -> None:
            await hub.set_ble_state(state)
            # A new connection attempt or a dropped link invalidates the old BLE reading.
            if not state.get("connected") and hub.source == "ble":
                await hub.disconnect(source="ble")

        asyncio.create_task(apply_state(), name="pb-ble-state")
        refresh_tray(runtime, None)

    manager = BleManager(
        address=config.device.address,
        name=config.device.name,
        on_bpm=on_bpm,
        on_state=on_ble_state,
    )
    runtime.manager = manager
    hub.ble_state = manager.get_state()

    app = create_app(hub, manager, config)
    runner = web.AppRunner(app, access_log=None)
    sweep_task: asyncio.Task[None] | None = None
    started = False
    try:
        await runner.setup()
        site = web.TCPSite(runner, config.server.host, config.server.port)
        try:
            await site.start()
        except OSError as exc:
            runtime.fatal_error = (
                f"Не удалось запустить локальный сервер на {config.server.host}:{config.server.port}: {exc}"
            )
            return
        started = True
        sweep_task = asyncio.create_task(hub.sweep_loop(), name="pb-sweep")
        manager.start()
        ready.set()
        await shutdown.wait()
    finally:
        try:
            await manager.stop()
        except Exception:
            logger.exception("Error while stopping BLE manager")
        if sweep_task is not None:
            sweep_task.cancel()
            with suppress(asyncio.CancelledError, Exception):
                await sweep_task
        if started:
            with suppress(Exception):
                await runner.cleanup()
        ready.set()


def runtime_thread(config: Config, runtime: Runtime, ready: threading.Event) -> None:
    loop = asyncio.new_event_loop()
    asyncio.set_event_loop(loop)
    try:
        loop.run_until_complete(run_runtime(config, runtime, ready))
    except Exception as exc:
        logger.exception("Runtime crashed")
        runtime.fatal_error = runtime.fatal_error or f"Критическая ошибка: {type(exc).__name__}: {exc}"
        ready.set()
    finally:
        try:
            pending = [task for task in asyncio.all_tasks(loop) if not task.done()]
            for task in pending:
                task.cancel()
            if pending:
                loop.run_until_complete(asyncio.gather(*pending, return_exceptions=True))
            loop.run_until_complete(loop.shutdown_asyncgens())
        except Exception:
            pass
        loop.close()


def _port(value: str) -> int:
    try:
        port = int(value)
    except ValueError as exc:
        raise argparse.ArgumentTypeError("порт должен быть числом") from exc
    if not 1024 <= port <= 65535:
        raise argparse.ArgumentTypeError("порт должен быть в диапазоне 1024–65535")
    return port


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        prog="PulseBridge",
        description="PulseBridge Desktop — BLE-пульс в OBS без браузера.",
    )
    parser.add_argument("--no-tray", action="store_true", help="Запустить без системного трея (headless-режим)")
    parser.add_argument("--no-browser", action="store_true", help="Не открывать панель в браузере при старте с треем")
    parser.add_argument("--host", choices=["0.0.0.0", "127.0.0.1", "localhost"], help="Переопределить адрес локального сервера")
    parser.add_argument("--port", type=_port, help="Переопределить порт локального сервера (1024–65535)")
    parser.add_argument("--config", help="Путь к settings.json")
    parser.add_argument("--version", action="version", version=f"PulseBridge Desktop {APP_VERSION}")
    return parser.parse_args(argv)


def _wait_ready(runtime: Runtime, thread: threading.Thread, ready: threading.Event, timeout: float = 20.0) -> bool:
    deadline = time.monotonic() + timeout
    while not ready.wait(0.1):
        if not thread.is_alive():
            break
        if time.monotonic() >= deadline:
            runtime.fatal_error = runtime.fatal_error or f"Превышено время запуска ({timeout:.0f} с)."
            return False
    return ready.is_set() and not runtime.fatal_error


def _install_signal_handlers(runtime: Runtime) -> None:
    def handler(_signum: int, _frame: Any) -> None:
        runtime.request_stop()

    signals_to_handle = [
        getattr(signal, "SIGINT", None),
        getattr(signal, "SIGTERM", None),
        getattr(signal, "SIGBREAK", None),  # Windows Ctrl+Break
    ]
    for sig in signals_to_handle:
        if sig is None:
            continue
        with suppress(ValueError, OSError):
            signal.signal(sig, handler)


def _run_without_tray(runtime: Runtime, thread: threading.Thread, reason: str | None = None) -> int:
    if reason:
        _tell(f"[PulseBridge] {reason}")
    try:
        thread.join()
    except KeyboardInterrupt:
        runtime.request_stop()
        thread.join(timeout=10)
    if thread.is_alive():
        _tell("[PulseBridge] Не удалось корректно остановить фоновые задачи.", error=True)
        return 1
    if runtime.fatal_error:
        _tell(f"[PulseBridge] {runtime.fatal_error}", error=True)
        return 1
    return 0


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    try:
        config = Config(args.config)
    except Exception as exc:
        _tell(f"[PulseBridge] Не удалось загрузить настройки: {exc}", error=True)
        return 1
    _configure_logging(config)

    if args.host:
        config.server.host = args.host
    if args.port:
        config.server.port = args.port
    config.server = config.server.normalized()

    runtime = Runtime(config)
    ready = threading.Event()
    thread = threading.Thread(
        target=runtime_thread,
        args=(config, runtime, ready),
        name="pulsebridge-runtime",
        daemon=True,
    )
    thread.start()

    if not _wait_ready(runtime, thread, ready):
        message = runtime.fatal_error or "Не удалось запустить PulseBridge."
        _tell(f"[PulseBridge] {message}", error=True)
        runtime.request_stop()
        thread.join(timeout=8)
        return 1

    port = config.server.port
    dashboard_url = f"http://127.0.0.1:{port}/"
    if runtime.hub is None:
        _tell("[PulseBridge] Внутренняя ошибка: сервер не инициализирован.", error=True)
        runtime.request_stop()
        thread.join(timeout=8)
        return 1
    overlay_url = build_urls(config, runtime.hub)["overlay_url"]

    _tell(f"[PulseBridge] Панель управления: {dashboard_url}")
    _tell(f"[PulseBridge] Оверлей для OBS:   {overlay_url}")
    _install_signal_handlers(runtime)

    if args.no_tray:
        return _run_without_tray(runtime, thread)

    try:
        import tray as tray_module
    except Exception as exc:
        return _run_without_tray(runtime, thread, f"Системный трей недоступен ({exc}). Работаем без трея; панель: {dashboard_url}")

    try:
        tray_app = tray_module.TrayApp(
            dashboard_url=dashboard_url,
            overlay_url=overlay_url,
            on_reconnect=lambda: runtime.call(runtime.manager.reconnect) if runtime.manager is not None else None,
            on_quit=runtime.request_stop,
            lang=config.overlay.get("lang", "ru"),
        )
    except Exception as exc:
        return _run_without_tray(runtime, thread, f"Не удалось создать иконку трея ({exc}). Работаем без трея; панель: {dashboard_url}")

    runtime.tray = tray_app
    tray_app.set_language(config.overlay.get("lang", "ru"))
    refresh_tray(runtime)

    # If the runtime dies unexpectedly, stop the tray loop so the process exits.
    def watch_runtime() -> None:
        thread.join()
        try:
            tray_app.stop()
        except Exception:
            pass

    threading.Thread(target=watch_runtime, name="pulsebridge-watch", daemon=True).start()

    if not args.no_browser:
        with suppress(Exception):
            webbrowser.open(dashboard_url)

    try:
        tray_app.run()
    except KeyboardInterrupt:
        pass
    finally:
        runtime.request_stop()
        try:
            tray_app.stop()
        except Exception:
            pass
        thread.join(timeout=10)

    if thread.is_alive():
        _tell("[PulseBridge] Фоновые задачи не завершились за 10 секунд.", error=True)
        return 1
    if runtime.fatal_error:
        _tell(f"[PulseBridge] {runtime.fatal_error}", error=True)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
