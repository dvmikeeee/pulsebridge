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
import re
import shlex
import shutil
import subprocess
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DESKTOP_DIR = ROOT / "desktop-app"
STATIC_DIR = DESKTOP_DIR / "static"
SHARED_DIR = ROOT / "shared" / "overlay"
ASSETS_DIR = ROOT / "assets"
ICON_SVG = ASSETS_DIR / "icon.svg"
DEFAULT_NAME = "PulseBridge"

BLUETOOTH_USAGE = "PulseBridge использует Bluetooth для чтения пульса с датчика."


def _svg_color(value: str | None) -> tuple[int, int, int, int] | None:
    if not value or value.strip().lower() == "none":
        return None
    text = value.strip()
    if text.startswith("#"):
        raw = text[1:]
        if len(raw) == 3:
            raw = "".join(ch * 2 for ch in raw)
        if len(raw) >= 6:
            try:
                return (int(raw[0:2], 16), int(raw[2:4], 16), int(raw[4:6], 16), 255)
            except ValueError:
                return None
    return None


def render_icon(svg_path: Path, size: int = 1024):
    """Rasterize the simple PulseBridge SVG (rect/polyline/circle) with Pillow.

    Keeps the app icon in sync with assets/icon.svg without any extra SVG
    dependency (Pillow is already required for the tray icon).
    """
    from PIL import Image, ImageDraw

    root = ET.parse(svg_path).getroot()
    view_box = [float(v) for v in root.attrib.get("viewBox", "0 0 512 512").replace(",", " ").split()]
    vb_x, vb_y, vb_w, vb_h = view_box
    scale = size / max(vb_w, vb_h)

    image = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image, "RGBA")

    def tx(value: object) -> float:
        return (float(value) - vb_x) * scale

    def ty(value: object) -> float:
        return (float(value) - vb_y) * scale

    for element in root.iter():
        tag = element.tag.split("}")[-1]
        if tag == "rect":
            x, y = tx(element.attrib.get("x", 0)), ty(element.attrib.get("y", 0))
            w = float(element.attrib.get("width", 0)) * scale
            h = float(element.attrib.get("height", 0)) * scale
            radius = float(element.attrib.get("rx", 0)) * scale
            fill = _svg_color(element.attrib.get("fill"))
            if fill and w > 0 and h > 0:
                draw.rounded_rectangle((x, y, x + w - 1, y + h - 1), radius=radius, fill=fill)
        elif tag == "polyline":
            numbers = [float(n) for n in re.findall(r"[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?", element.attrib.get("points", ""))]
            points = [(tx(numbers[i]), ty(numbers[i + 1])) for i in range(0, len(numbers) - 1, 2)]
            stroke = _svg_color(element.attrib.get("stroke"))
            width = float(element.attrib.get("stroke-width", 1)) * scale
            if stroke and len(points) >= 2 and width > 0:
                draw.line(points, fill=stroke, width=max(1, round(width)), joint="curve")
                cap = width / 2.0
                for px, py in points:
                    draw.ellipse((px - cap, py - cap, px + cap, py + cap), fill=stroke)
        elif tag == "circle":
            cx, cy = tx(element.attrib.get("cx", 0)), ty(element.attrib.get("cy", 0))
            radius = float(element.attrib.get("r", 0)) * scale
            fill = _svg_color(element.attrib.get("fill"))
            if fill and radius > 0:
                draw.ellipse((cx - radius, cy - radius, cx + radius, cy + radius), fill=fill)
    return image


def ensure_icon(system: str | None = None) -> Path | None:
    """Return a fresh .ico (Windows) or .icns (macOS) built from assets/icon.svg."""
    system = system or platform.system()
    if system == "Windows":
        target, fmt = ASSETS_DIR / "icon.ico", "ICO"
    elif system == "Darwin":
        target, fmt = ASSETS_DIR / "icon.icns", "ICNS"
    else:
        return None

    svg_mtime = ICON_SVG.stat().st_mtime if ICON_SVG.is_file() else 0.0
    if target.is_file() and (not ICON_SVG.is_file() or target.stat().st_mtime >= svg_mtime):
        return target
    if not ICON_SVG.is_file():
        return target if target.is_file() else None
    try:
        from PIL import Image

        image = render_icon(ICON_SVG, 1024)
        if fmt == "ICO":
            base = image.resize((256, 256), Image.Resampling.LANCZOS)
            base.save(target, format="ICO", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
        else:
            image.save(target, format="ICNS")
        print(f"[build] Icon: {target}")
        return target
    except Exception as exc:  # pragma: no cover - Pillow missing/unusual SVG
        print(f"[build] Warning: could not generate {target.name}: {exc}", file=sys.stderr)
        return target if target.is_file() else None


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

    icon = ensure_icon(system)
    if icon is not None:
        cmd += ["--icon", str(icon)]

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
