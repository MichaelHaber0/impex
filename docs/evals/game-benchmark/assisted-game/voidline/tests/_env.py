"""Headless test environment: no window, no sound device, a throw-away data folder. Import this first."""
import atexit
import os
import shutil
import sys
import tempfile
from pathlib import Path

os.environ.setdefault("SDL_VIDEODRIVER", "dummy")
os.environ.setdefault("SDL_AUDIODRIVER", "dummy")
os.environ.setdefault("PYGAME_HIDE_SUPPORT_PROMPT", "1")
_tmp = tempfile.mkdtemp(prefix="voidline-test-")
os.environ["VOIDLINE_DATA"] = _tmp
atexit.register(lambda: shutil.rmtree(_tmp, ignore_errors=True))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
