"""Constants and paths. Nothing here touches pygame so it can be imported anywhere."""
from __future__ import annotations

import os
import sys
from pathlib import Path

TITLE = "VOIDLINE"
SUBTITLE = "Descent into the Dead Fleet"
VERSION = "1.0.0"

W, H = 960, 540            # internal resolution, scaled to the window (GPU scaling, letterboxed)
FPS = 60
WORLD_W, WORLD_H = 1700, 1000

SECTORS_PER_BIOME = 4      # sectors 4, 8 and 12 end in a boss
FINAL_SECTOR = 12

WHITE = (240, 244, 255)
BLACK = (6, 8, 14)
RED = (255, 70, 80)
GREEN = (110, 255, 150)
CYAN = (60, 220, 255)
AMBER = (255, 190, 60)
VIOLET = (170, 110, 255)
GREY = (120, 130, 150)


def resource_path(*parts: str) -> Path:
    """Where bundled read-only files live (PyInstaller unpacks to _MEIPASS)."""
    base = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent.parent))
    return base.joinpath(*parts)


def data_dir() -> Path:
    """Per-user writable folder for the save file, settings and logs. Falls back to the working folder."""
    override = os.environ.get("VOIDLINE_DATA")
    candidates = [Path(override)] if override else []
    appdata = os.environ.get("APPDATA")
    if appdata:
        candidates.append(Path(appdata) / "Voidline")
    candidates.append(Path.home() / ".voidline")
    candidates.append(Path.cwd() / "voidline-data")
    for p in candidates:
        try:
            p.mkdir(parents=True, exist_ok=True)
            probe = p / ".write-test"
            probe.write_text("ok")
            probe.unlink()
            return p
        except OSError:
            continue
    raise RuntimeError("no writable data folder")
