#!/usr/bin/env python3
"""Cross-platform PyInstaller build script for PulseBridge Desktop.

Usage (from anywhere):
    python desktop-app/build.py
    python desktop-app/build.py --name PulseBridge --debug

Outputs (relative to the repository root):
    Windows : dist/PulseBridge.exe            (one file, windowed)
    macOS   : dist/PulseBridge.app            (.app bundle, windowed)
    Linux   : dist/PulseBridge                (one file)

The script bundles desktop-app/static and shared/overlay so the frozen app can
serve the dashboard and OBS overlay from sys._MEIPASS.
"""
from __future__ import annotations

import argparse
import importlib.util
import os
import platform
import plistlib
import shlex
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DESKTOP_DIR = ROOT / "desktop-app"
STATIC_DIR = DESKTOP_DIR / "static"
SHARED_DIR = ROOT / "shared" / "overlay"
DEFAULT_NAME = "PulseBridge"

BLUETOOTH_USAGE = "PulseBridge использует Bluetooth для чтения пульса с датчика."


def build_command(name: str, debug: bool, system: str | None = None) -> list[str]:
    system = system or platform.system()
    cmd: list[str] = [
        sys.executable,
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--clean",
        "--name",
        name,
        "--paths",
        str(DESKTOP_DIR),
        # bleak selects its OS backend dynamically; make sure every backend is bundled.
        "--collect-submodules",
        "bleak",
        "--hidden-import",
        "tray",
    ]

    if system == "Windows":
        cmd.append("--onefile")
        if not debug:
            cmd.append("--windowed")
        cmd += ["--hidden-import", "pystray._win32"]
    elif system == "Darwin":
        if not debug:
            cmd.append("--windowed")
        cmd += [
            "--osx-bundle-identifier",
            "com.pulsebridge.desktop",
            "--hidden-import",
            "pystray._darwin",
        ]
    else:
        cmd.append("--onefile")
        cmd += [
            "--hidden-import",
            "pystray._xorg",
            "--hidden-import",
            "pystray._appindicator",
        ]

    cmd += [
        "--add-data",
        f"{STATIC_DIR}{os.pathsep}static",
        "--add-data",
        f"{SHARED_DIR}{os.pathsep}shared/overlay",
        str(DESKTOP_DIR / "main.py"),
    ]
    return cmd


def artifact_path(name: str, debug: bool, system: str | None = None) -> Path:
    system = system or platform.system()
    dist = ROOT / "dist"
    if system == "Darwin":
        if debug:
            return dist / name / name
        return dist / f"{name}.app"
    if system == "Windows":
        return dist / f"{name}.exe"
    return dist / name


def patch_macos_plist(app_path: Path) -> None:
    """Add Bluetooth usage descriptions and re-sign ad-hoc (best effort)."""
    plist_path = app_path / "Contents" / "Info.plist"
    if not plist_path.is_file():
        return
    try:
        with plist_path.open("rb") as handle:
            info = plistlib.load(handle)
        info["NSBluetoothAlwaysUsageDescription"] = BLUETOOTH_USAGE
        info["NSBluetoothPeripheralUsageDescription"] = BLUETOOTH_USAGE
        with plist_path.open("wb") as handle:
            plistlib.dump(info, handle)
    except Exception as exc:  # pragma: no cover - macOS only
        print(f"[build] Warning: could not patch Info.plist: {exc}", file=sys.stderr)
        return

    codesign = shutil.which("codesign")
    if codesign:
        result = subprocess.run(
            [codesign, "--force", "--deep", "--sign", "-", str(app_path)],
            check=False,
        )
        if result.returncode != 0:
            print("[build] Warning: ad-hoc codesign failed; app may need manual signing.", file=sys.stderr)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Build PulseBridge Desktop with PyInstaller")
    parser.add_argument("--name", default=DEFAULT_NAME, help="Executable / app name")
    parser.add_argument("--debug", action="store_true", help="Keep a console window for troubleshooting")
    args = parser.parse_args(argv)

    system = platform.system()
    for required in (DESKTOP_DIR / "main.py", STATIC_DIR, SHARED_DIR):
        if not required.exists():
            print(f"[build] Missing required path: {required}", file=sys.stderr)
            return 1

    if importlib.util.find_spec("PyInstaller") is None:
        print(
            "[build] PyInstaller is not installed. Run: pip install -r desktop-app/requirements.txt",
            file=sys.stderr,
        )
        return 1

    cmd = build_command(args.name, args.debug, system)
    display = " ".join(shlex.quote(str(part)) for part in cmd)
    print(f"[build] Platform: {system}")
    print(f"[build] Command: {display}")
    result = subprocess.run(cmd, cwd=str(ROOT))
    if result.returncode != 0:
        print(f"[build] PyInstaller failed with exit code {result.returncode}", file=sys.stderr)
        return result.returncode

    target = artifact_path(args.name, args.debug, system)
    if system == "Darwin" and not args.debug and target.exists():
        patch_macos_plist(target)

    if not target.exists():
        print(f"[build] Expected artifact was not created: {target}", file=sys.stderr)
        return 1
    print(f"[build] Done: {target}")
    if system == "Darwin":
        print("[build] The .app is ad-hoc signed only. Right-click -> Open on first launch, or sign/notarize it for distribution.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
