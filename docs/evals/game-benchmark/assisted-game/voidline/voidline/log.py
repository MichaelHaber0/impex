"""Logging and the frame profiler."""
from __future__ import annotations

import logging
import logging.handlers
import time
from collections import deque

from . import config

_configured = False


def setup(level: int = logging.INFO) -> logging.Logger:
    """Rotating log file in the data folder (1 MB x 3) plus stderr for warnings. Safe to call twice."""
    global _configured
    log = logging.getLogger("voidline")
    if _configured:
        return log
    log.setLevel(level)
    fmt = logging.Formatter("%(asctime)s %(levelname)s %(name)s: %(message)s")
    try:
        fh = logging.handlers.RotatingFileHandler(config.data_dir() / "voidline.log", maxBytes=1_000_000, backupCount=3, encoding="utf-8")
        fh.setFormatter(fmt)
        log.addHandler(fh)
    except (OSError, RuntimeError):
        pass
    sh = logging.StreamHandler()
    sh.setLevel(logging.WARNING)
    sh.setFormatter(fmt)
    log.addHandler(sh)
    _configured = True
    return log


def get(name: str) -> logging.Logger:
    return logging.getLogger("voidline." + name)


class Profiler:
    """Rolling frame statistics: update and draw cost, whole-frame time, percentile spikes."""

    def __init__(self, window: int = 240):
        self.frames: deque[float] = deque(maxlen=window)
        self.update_ms: deque[float] = deque(maxlen=window)
        self.draw_ms: deque[float] = deque(maxlen=window)
        self.total_frames = 0
        self.slow_frames = 0       # frames over 20 ms (below 50 FPS)
        self._t0 = time.perf_counter()

    def record(self, frame_s: float, update_s: float, draw_s: float) -> None:
        self.frames.append(frame_s * 1000)
        self.update_ms.append(update_s * 1000)
        self.draw_ms.append(draw_s * 1000)
        self.total_frames += 1
        if frame_s > 0.020:
            self.slow_frames += 1

    @staticmethod
    def _avg(d: deque[float]) -> float:
        return sum(d) / len(d) if d else 0.0

    @staticmethod
    def _pct(d: deque[float], p: float) -> float:
        if not d:
            return 0.0
        s = sorted(d)
        return s[min(len(s) - 1, int(len(s) * p))]

    def fps(self) -> float:
        a = self._avg(self.frames)
        return 1000.0 / a if a > 0 else 0.0

    def summary(self) -> dict:
        return {
            "frames": self.total_frames,
            "fps_avg": round(self.fps(), 1),
            "frame_ms_avg": round(self._avg(self.frames), 2),
            "frame_ms_p95": round(self._pct(self.frames, 0.95), 2),
            "frame_ms_p99": round(self._pct(self.frames, 0.99), 2),
            "update_ms_avg": round(self._avg(self.update_ms), 2),
            "draw_ms_avg": round(self._avg(self.draw_ms), 2),
            "slow_frames": self.slow_frames,
        }
