"""Reproducible Windows build:  py -3.11 build.py [--out DIR]

Creates assets/voidline.ico, runs the test suite (the build stops if it fails), packages one windowed .exe with PyInstaller,
and writes dist/VOIDLINE/ with the exe, README.txt and a build manifest (versions and SHA-256).
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import platform
import shutil
import struct
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
os.environ.setdefault("SDL_VIDEODRIVER", "dummy")
os.environ.setdefault("PYGAME_HIDE_SUPPORT_PROMPT", "1")


def make_ico(path: Path) -> None:
    """A multi-size .ico (PNG-compressed entries) drawn by the game's own icon function."""
    import pygame
    from voidline import gfx
    pygame.init()
    pygame.display.set_mode((16, 16))
    sizes = (256, 64, 48, 32, 16)
    blobs = []
    for s in sizes:
        surf = gfx.make_icon(s)
        tmp = path.with_suffix(f".{s}.png")
        pygame.image.save(surf, str(tmp))
        blobs.append(tmp.read_bytes())
        tmp.unlink()
    out = struct.pack("<HHH", 0, 1, len(sizes))
    offset = 6 + 16 * len(sizes)
    for s, b in zip(sizes, blobs):
        out += struct.pack("<BBBBHHII", s % 256, s % 256, 0, 0, 1, 32, len(b), offset)
        offset += len(b)
    path.write_bytes(out + b"".join(blobs))
    pygame.quit()


def version_file(path: Path, version: str) -> None:
    v = tuple(int(x) for x in version.split(".")) + (0,)
    path.write_text(f"""VSVersionInfo(
  ffi=FixedFileInfo(filevers={v}, prodvers={v}, mask=0x3f, flags=0x0, OS=0x40004, fileType=0x1, subtype=0x0, date=(0, 0)),
  kids=[StringFileInfo([StringTable('040904B0', [
    StringStruct('CompanyName', 'IMPEX benchmark'), StringStruct('FileDescription', 'VOIDLINE - sci-fi action roguelike'),
    StringStruct('FileVersion', '{version}'), StringStruct('InternalName', 'VOIDLINE'), StringStruct('OriginalFilename', 'VOIDLINE.exe'),
    StringStruct('ProductName', 'VOIDLINE'), StringStruct('ProductVersion', '{version}')])]),
    VarFileInfo([VarStruct('Translation', [1033, 1200])])])
""", encoding="utf-8")


def sha256(p: Path) -> str:
    h = hashlib.sha256()
    h.update(p.read_bytes())
    return h.hexdigest()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(ROOT / "dist" / "VOIDLINE"))
    ap.add_argument("--skip-tests", action="store_true")
    a = ap.parse_args()
    from voidline import config

    if not a.skip_tests:
        print("== tests")
        r = subprocess.run([sys.executable, "-m", "unittest", "discover", "-s", "tests", "-t", "."], cwd=ROOT)
        if r.returncode != 0:
            print("tests failed: not building")
            return 1
    (ROOT / "assets").mkdir(exist_ok=True)
    ico = ROOT / "assets" / "voidline.ico"
    make_ico(ico)
    vf = ROOT / "build" / "version.txt"
    vf.parent.mkdir(exist_ok=True)
    version_file(vf, config.VERSION)
    print("== pyinstaller")
    t0 = time.time()
    cmd = [sys.executable, "-m", "PyInstaller", "--noconfirm", "--clean", "--onefile", "--windowed", "--name", "VOIDLINE",
           "--icon", str(ico), "--version-file", str(vf), "--distpath", str(ROOT / "build" / "dist"), "--workpath", str(ROOT / "build" / "work"),
           "--specpath", str(ROOT / "build"), "--paths", str(ROOT),
           "--exclude-module", "tkinter", "--exclude-module", "matplotlib", "--exclude-module", "scipy", "--exclude-module", "PIL",
           "--exclude-module", "pytest", "--exclude-module", "unittest", str(ROOT / "run_voidline.py")]
    if subprocess.run(cmd, cwd=ROOT).returncode != 0:
        print("PyInstaller failed")
        return 1
    exe = ROOT / "build" / "dist" / "VOIDLINE.exe"
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    shutil.copy2(exe, out / "VOIDLINE.exe")
    readme = ROOT / "README.txt"
    if readme.exists():
        shutil.copy2(readme, out / "README.txt")
    manifest = {
        "game": config.TITLE, "version": config.VERSION, "built": time.strftime("%Y-%m-%d %H:%M:%S"),
        "python": platform.python_version(), "platform": platform.platform(),
        "exe_bytes": (out / "VOIDLINE.exe").stat().st_size, "exe_sha256": sha256(out / "VOIDLINE.exe"),
        "build_seconds": round(time.time() - t0, 1),
    }
    (out / "build-manifest.json").write_text(json.dumps(manifest, indent=1))
    print(json.dumps(manifest, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
