"""Persistent save: settings, meta progression (the Armory), high scores. Atomic writes, corruption recovery."""
from __future__ import annotations

import copy
import json
import os
from pathlib import Path

from . import config
from . import log as vlog

_log = vlog.get("save")
SAVE_VERSION = 2

DEFAULTS: dict = {
    "version": SAVE_VERSION,
    "settings": {
        "master": 0.8, "sfx": 0.8, "music": 0.5,
        "fullscreen": False, "shake": True, "show_fps": False, "flash": True,
    },
    "meta": {
        "scrap": 0,
        "upgrades": {},                    # armory id -> level
        "unlocked_weapons": ["pulse", "scatter", "arc"],     # weapons that can appear in upgrade offers
    },
    "stats": {
        "runs": 0, "wins": 0, "kills": 0, "best_score": 0, "best_sector": 0, "play_seconds": 0.0,
        "best_time_win": 0.0,
    },
}

_LIMITS = {"master": (0.0, 1.0), "sfx": (0.0, 1.0), "music": (0.0, 1.0)}


def _merge(defaults: dict, loaded: dict) -> dict:
    """Keep only keys we know, with the loaded value when its type matches the default's."""
    out = {}
    for k, dv in defaults.items():
        lv = loaded.get(k) if isinstance(loaded, dict) else None
        if isinstance(dv, dict) and k not in ("upgrades",):
            out[k] = _merge(dv, lv if isinstance(lv, dict) else {})
        elif lv is None:
            out[k] = copy.deepcopy(dv)
        elif isinstance(dv, bool):
            out[k] = lv if isinstance(lv, bool) else dv
        elif isinstance(dv, (int, float)) and not isinstance(dv, bool):
            out[k] = lv if isinstance(lv, (int, float)) and not isinstance(lv, bool) else dv
        elif isinstance(dv, list):
            out[k] = [x for x in lv if isinstance(x, str)] if isinstance(lv, list) else copy.deepcopy(dv)
        elif isinstance(dv, dict):
            out[k] = {str(a): int(b) for a, b in lv.items() if isinstance(b, int) and not isinstance(b, bool) and 0 <= b <= 99} if isinstance(lv, dict) else {}
        else:
            out[k] = lv if isinstance(lv, type(dv)) else dv
    return out


def sanitize(data: dict) -> dict:
    d = _merge(DEFAULTS, data)
    for k, (lo, hi) in _LIMITS.items():
        d["settings"][k] = min(hi, max(lo, float(d["settings"][k])))
    d["meta"]["scrap"] = max(0, int(d["meta"]["scrap"]))
    if "pulse" not in d["meta"]["unlocked_weapons"]:
        d["meta"]["unlocked_weapons"].insert(0, "pulse")
    d["version"] = SAVE_VERSION
    return d


class SaveFile:
    def __init__(self, path: Path | None = None):
        self.path = Path(path) if path else config.data_dir() / "save.json"
        self.data = copy.deepcopy(DEFAULTS)
        self.recovered = False       # True when a damaged file was set aside on load

    def load(self) -> dict:
        try:
            raw = self.path.read_text(encoding="utf-8")
        except FileNotFoundError:
            self.data = sanitize({})
            return self.data
        except OSError as e:
            _log.warning("cannot read save: %s", e)
            self.data = sanitize({})
            return self.data
        try:
            parsed = json.loads(raw)
            if not isinstance(parsed, dict):
                raise ValueError("save root is not an object")
            self.data = sanitize(parsed)
        except (ValueError, TypeError) as e:
            _log.warning("damaged save, setting it aside: %s", e)
            self._set_aside()
            self.data = sanitize({})
            self.recovered = True
        return self.data

    def _set_aside(self) -> None:
        try:
            bad = self.path.with_suffix(".corrupt.json")
            if bad.exists():
                bad.unlink()
            os.replace(self.path, bad)
        except OSError as e:
            _log.warning("could not move the damaged save: %s", e)

    def save(self) -> bool:
        """Write to a temp file, then replace: a crash mid-write never leaves half a save."""
        tmp = self.path.with_suffix(".tmp")
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            tmp.write_text(json.dumps(self.data, indent=1), encoding="utf-8")
            if self.path.exists():
                try:
                    os.replace(self.path, self.path.with_suffix(".bak"))
                except OSError:
                    pass
            os.replace(tmp, self.path)
            return True
        except OSError as e:
            _log.error("save failed: %s", e)
            return False

    # convenience accessors
    @property
    def settings(self) -> dict:
        return self.data["settings"]

    @property
    def meta(self) -> dict:
        return self.data["meta"]

    @property
    def stats(self) -> dict:
        return self.data["stats"]
