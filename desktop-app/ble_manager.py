"""BLE heart-rate scanner and resilient client built on bleak.

The manager runs one background asyncio task owned by the application loop:
  * no device selected -> idle until select_device() / start() is called;
  * selected device     -> connect, subscribe to Heart Rate Measurement
                           (0x2A37), publish BPM through on_bpm;
  * any failure         -> emit state, wait with exponential backoff, retry
                           forever until stopped or another device is chosen.

No OS-level pairing is required: the sensor is used directly over GATT.
"""
from __future__ import annotations

import asyncio
import logging
import time
from contextlib import suppress
from typing import Any, Awaitable, Callable, Iterable

from bleak import BleakClient, BleakScanner

logger = logging.getLogger("pulsebridge.ble")

HEART_RATE_SERVICE_UUID = "0000180d-0000-1000-8000-00805f9b34fb"
HEART_RATE_MEASUREMENT_UUID = "00002a37-0000-1000-8000-00805f9b34fb"
MIN_BPM = 25
MAX_BPM = 250

BpmCallback = Callable[[int], Any]
StateCallback = Callable[[dict[str, Any]], Any]


def parse_heart_rate_measurement(data: bytes | bytearray | memoryview) -> int | None:
    """Parse a Heart Rate Measurement (0x2A37) notification.

    Flags bit 0 selects the value format: 0 = uint8 BPM, 1 = uint16 LE BPM.
    Returns None for truncated data or physiologically implausible values.
    """
    if data is None:
        return None
    raw = bytes(data)
    if len(raw) < 2:
        return None
    flags = raw[0]
    if flags & 0x01:
        if len(raw) < 3:
            return None
        bpm = int.from_bytes(raw[1:3], "little")
    else:
        bpm = raw[1]
    if MIN_BPM <= bpm <= MAX_BPM:
        return bpm
    return None


def _uuid_is_heart_rate(uuid: Any) -> bool:
    text = str(uuid).lower()
    return text == "180d" or text.startswith("0000180d")


class BleManager:
    """Async BLE scanner + auto-reconnecting heart-rate client."""

    def __init__(
        self,
        address: str = "",
        name: str = "",
        on_bpm: BpmCallback | None = None,
        on_state: StateCallback | None = None,
        connect_timeout: float = 10.0,
    ) -> None:
        self._desired_address = (address or "").strip()
        self._desired_name = (name or "").strip()
        self._on_bpm: BpmCallback = on_bpm or (lambda _bpm: None)
        self._on_state: StateCallback = on_state or (lambda _state: None)
        self._connect_timeout = float(connect_timeout)

        self._wake = asyncio.Event()
        self._disconnected = asyncio.Event()
        self._stop = asyncio.Event()
        self._task: asyncio.Task[None] | None = None
        self._client: BleakClient | None = None
        self._scan_lock = asyncio.Lock()
        self._scanning = False
        self._state: dict[str, Any] = {
            "status": "idle",
            "connected": False,
            "device_address": self._desired_address,
            "device_name": self._desired_name,
            "error": "",
            "last_bpm": None,
            "last_update": None,
            "scanning": False,
        }

    # ------------------------------- lifecycle ------------------------------

    def start(self) -> None:
        """Start the background connection loop on the current event loop."""
        if self._task is not None and not self._task.done():
            return
        self._task = asyncio.create_task(self._run(), name="pulsebridge-ble")

    async def stop(self, timeout: float = 6.0) -> None:
        """Stop the loop and close any active BLE connection."""
        self._stop.set()
        self._wake.set()
        self._disconnected.set()
        task = self._task
        self._task = None
        if task is not None:
            try:
                await asyncio.wait_for(task, timeout=timeout)
            except asyncio.TimeoutError:
                task.cancel()
                with suppress(asyncio.CancelledError, Exception):
                    await task
            except asyncio.CancelledError:
                task.cancel()
                with suppress(asyncio.CancelledError, Exception):
                    await task
                raise
            except Exception:
                logger.exception("BLE loop stopped with an error")
        self._state.update(connected=False, last_bpm=None, last_update=None, scanning=False)

    # ------------------------------- selection ------------------------------

    @property
    def desired_address(self) -> str:
        return self._desired_address

    @property
    def desired_name(self) -> str:
        return self._desired_name

    def select_device(self, address: str, name: str = "") -> None:
        """Remember a sensor and reconnect to it. Safe to call from the loop thread."""
        address = (address or "").strip()
        name = (name or "").strip()
        if not address:
            self.clear_device()
            return
        changed = address != self._desired_address or name != self._desired_name
        self._desired_address = address
        self._desired_name = name
        if changed:
            self._state.update(device_address=address, device_name=name)
            # Drop an existing connection/attempt; the loop will start over.
            self._disconnected.set()
            self._wake.set()
        elif not self._state["connected"]:
            # Same device requested while idle/reconnecting: wake the loop now.
            self._wake.set()

    def clear_device(self) -> None:
        self._desired_address = ""
        self._desired_name = ""
        self._state.update(device_address="", device_name="")
        self._disconnected.set()
        self._wake.set()

    def reconnect(self) -> None:
        """Force an immediate reconnect of the currently selected sensor."""
        if not self._desired_address:
            return
        self._disconnected.set()
        self._wake.set()

    # --------------------------------- state --------------------------------

    def get_state(self) -> dict[str, Any]:
        snapshot = dict(self._state)
        snapshot["scanning"] = self._scanning
        snapshot["device_address"] = self._desired_address
        snapshot["device_name"] = self._desired_name
        return snapshot

    def _set_state(self, **changes: Any) -> dict[str, Any]:
        self._state.update(changes)
        snapshot = self.get_state()
        try:
            self._on_state(snapshot)
        except Exception:  # a bad listener must never kill the BLE loop
            logger.exception("BLE state callback failed")
        return snapshot

    # -------------------------------- scanning ------------------------------

    async def scan(self, timeout: float = 6.0) -> list[dict[str, Any]]:
        """Scan the BLE air and return sensors sorted by usefulness.

        Heart-rate capable devices (advertising 0x180D) come first, then by
        RSSI descending. Scanning does not interrupt an active connection.
        """
        timeout = max(1.0, min(20.0, float(timeout)))
        async with self._scan_lock:
            self._scanning = True
            self._state["scanning"] = True
            try:
                try:
                    discovered = await BleakScanner.discover(timeout=timeout, return_adv=True)
                except TypeError:
                    # Very old bleak without return_adv.
                    discovered = await BleakScanner.discover(timeout=timeout)
                return self._normalize_discovery(discovered)
            finally:
                self._scanning = False
                self._state["scanning"] = False

    @staticmethod
    def _normalize_discovery(discovered: Any) -> list[dict[str, Any]]:
        if isinstance(discovered, dict):
            entries: Iterable[Any] = discovered.values()
        else:
            entries = ((device, None) for device in (discovered or []))

        devices: list[dict[str, Any]] = []
        for entry in entries:
            if isinstance(entry, (tuple, list)) and len(entry) == 2:
                device, advertisement = entry
            else:
                device, advertisement = entry, None
            address = str(getattr(device, "address", "") or "").strip()
            if not address:
                continue
            adv_name = str(getattr(advertisement, "local_name", "") or "") if advertisement else ""
            dev_name = str(getattr(device, "name", "") or "")
            # Empty names are localized by the dashboard (RU/EN).
            name = adv_name or dev_name or ""
            rssi_value = getattr(advertisement, "rssi", None) if advertisement else None
            if rssi_value is None:
                rssi_value = getattr(device, "rssi", None)
            try:
                rssi = int(rssi_value) if rssi_value is not None else -999
            except (TypeError, ValueError):
                rssi = -999
            uuids = [str(u) for u in (getattr(advertisement, "service_uuids", None) or [])]
            has_heart_rate = any(_uuid_is_heart_rate(u) for u in uuids)
            devices.append(
                {
                    "address": address,
                    "name": name,
                    "rssi": rssi,
                    "has_heart_rate": has_heart_rate,
                    "service_uuids": uuids,
                }
            )

        devices.sort(key=lambda d: (not d["has_heart_rate"], -d["rssi"], d["name"].lower(), d["address"].lower()))
        return devices

    # ------------------------------ connection ------------------------------

    def _handle_notification(self, _characteristic: Any, data: bytearray | bytes | None) -> None:
        if data is None:
            return
        bpm = parse_heart_rate_measurement(data)
        if bpm is None:
            return
        self._state["last_bpm"] = bpm
        self._state["last_update"] = time.time()
        try:
            self._on_bpm(bpm)
        except Exception:
            logger.exception("BLE bpm callback failed")

    def _on_disconnect(self, _client: Any) -> None:
        # Called by bleak from the event loop when the link drops.
        self._disconnected.set()

    @staticmethod
    def _friendly_error(exc: BaseException) -> str:
        text = str(exc).strip()
        message = f"{type(exc).__name__}: {text}" if text else type(exc).__name__
        return message[:240]

    @staticmethod
    async def _wait_any(events: Iterable[asyncio.Event]) -> None:
        tasks = [asyncio.create_task(event.wait()) for event in events]
        try:
            _done, pending = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
            for task in pending:
                task.cancel()
        finally:
            for task in tasks:
                if not task.done():
                    task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)

    async def _wait_retry(self, delay: float) -> bool:
        """Wait delay seconds. Returns True if woken early by _wake (not stop)."""
        wake_task = asyncio.create_task(self._wake.wait())
        stop_task = asyncio.create_task(self._stop.wait())
        try:
            done, _pending = await asyncio.wait(
                {wake_task, stop_task}, timeout=delay, return_when=asyncio.FIRST_COMPLETED
            )
            if self._stop.is_set():
                return False
            if wake_task in done and wake_task.result():
                self._wake.clear()
                return True
            return False
        finally:
            for task in (wake_task, stop_task):
                if not task.done():
                    task.cancel()
            await asyncio.gather(wake_task, stop_task, return_exceptions=True)

    async def _close_client(self, client: BleakClient | None) -> None:
        if client is None:
            return
        with suppress(Exception):
            if client.is_connected:
                await asyncio.wait_for(client.disconnect(), timeout=3.0)

    async def _run(self) -> None:
        backoff = 1.0
        try:
            while not self._stop.is_set():
                address = self._desired_address
                if not address:
                    if self._state["status"] != "idle" or self._state["connected"]:
                        self._set_state(
                            status="idle", connected=False, last_bpm=None, last_update=None, error=""
                        )
                    self._wake.clear()
                    await self._wait_any((self._wake, self._stop))
                    continue

                name = self._desired_name
                self._wake.clear()
                self._disconnected.clear()
                self._set_state(
                    status="connecting",
                    connected=False,
                    device_address=address,
                    device_name=name,
                    error="",
                    last_bpm=None,
                    last_update=None,
                )

                client: BleakClient | None = None
                connected_ok = False
                try:
                    client = BleakClient(
                        address,
                        disconnected_callback=self._on_disconnect,
                        timeout=self._connect_timeout,
                    )
                    self._client = client
                    await client.connect()
                    if self._stop.is_set() or self._disconnected.is_set() or address != self._desired_address:
                        continue
                    await client.start_notify(HEART_RATE_MEASUREMENT_UUID, self._handle_notification)
                    if self._stop.is_set() or self._disconnected.is_set() or address != self._desired_address:
                        continue

                    connected_ok = True
                    backoff = 1.0
                    self._set_state(
                        status="connected",
                        connected=True,
                        device_address=address,
                        device_name=name,
                        error="",
                    )
                    await self._wait_any((self._disconnected, self._stop))
                except asyncio.CancelledError:
                    raise
                except Exception as exc:
                    if not self._stop.is_set() and address == self._desired_address:
                        connected_ok = False
                        self._set_state(
                            status="error",
                            connected=False,
                            error=self._friendly_error(exc),
                            last_bpm=None,
                            last_update=None,
                        )
                finally:
                    self._client = None
                    await self._close_client(client)
                    if connected_ok and not self._stop.is_set() and address == self._desired_address:
                        # Link dropped after a successful connection: reconnect quickly.
                        backoff = 1.0
                        self._set_state(
                            status="disconnected",
                            connected=False,
                            error="",
                            last_bpm=None,
                            last_update=None,
                        )

                if self._stop.is_set():
                    break
                if self._desired_address != address:
                    backoff = 1.0
                    continue

                woken = await self._wait_retry(backoff)
                if self._stop.is_set():
                    break
                if woken or self._desired_address != address:
                    backoff = 1.0
                else:
                    backoff = min(30.0, max(1.0, backoff * 2.0))
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("Unexpected BLE loop failure")
        finally:
            self._client = None
            self._set_state(status="idle", connected=False, last_bpm=None, last_update=None)
