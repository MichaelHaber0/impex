"""Entry point: normal play, plus --bench (measured autopilot run) and --demo (watch the autopilot)."""
from __future__ import annotations

import argparse
import json
import sys
import time
import traceback

from . import config
from . import log as vlog


def _message_box(title: str, text: str) -> None:
    try:
        import ctypes
        ctypes.windll.user32.MessageBoxW(0, text, title, 0x10)
    except Exception:
        pass


def run_bench(app, seconds: float, start_sector: int, seed: int, shots: bool = False) -> dict:
    """Autopilot with an invulnerable hull in the real window; reports what the frame loop cost."""
    import pygame
    app.new_run(autopilot=True, god=True, seed=seed, start_sector=start_sector)
    peak = {"enemies": 0, "bullets": 0, "particles": 0}
    shot_at = [seconds * f for f in (0.35, 0.7)] if shots else []
    shot_paths = []
    t0 = time.perf_counter()
    last = t0
    sectors = set()
    while app.running and time.perf_counter() - t0 < seconds:
        now = time.perf_counter()
        dt = min(now - last, 1 / 20)
        last = now
        app.step(dt)
        pygame.display.flip()
        frame = app.clock.tick(config.FPS) / 1000.0
        app.profiler.record(frame, app.last_update_s, app.last_draw_s)
        if shot_at and time.perf_counter() - t0 >= shot_at[0]:
            shot_at.pop(0)
            p = app.screenshot()
            if p:
                shot_paths.append(str(p))
        w = getattr(app.scene, "world", None)
        if w is not None:
            sectors.add(w.sector)
            peak["enemies"] = max(peak["enemies"], len(w.enemies))
            peak["bullets"] = max(peak["bullets"], len(w.bullets) + len(w.ebullets))
            peak["particles"] = max(peak["particles"], len(w.particles.p))
    out = app.profiler.summary()
    out.update({"seconds": round(time.perf_counter() - t0, 1), "peak": peak, "sectors": sorted(sectors), "start_sector": start_sector, "version": config.VERSION, "screenshots": shot_paths, "display": list(pygame.display.get_window_size()), "fullscreen": bool(pygame.display.get_surface().get_flags() & pygame.FULLSCREEN)})
    return out


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="voidline", description=f"{config.TITLE} {config.VERSION}")
    ap.add_argument("--bench", type=float, metavar="SECONDS", help="run the autopilot for N seconds and write bench.json")
    ap.add_argument("--demo", action="store_true", help="watch the autopilot play")
    ap.add_argument("--start-sector", type=int, default=1, help="with --bench/--demo: begin at this sector")
    ap.add_argument("--shots", action="store_true", help="with --bench: save two screenshots")
    ap.add_argument("--fullscreen", action="store_true", help="with --bench: measure in fullscreen at the desktop resolution")
    ap.add_argument("--seed", type=int, default=None)
    ap.add_argument("--no-sound", action="store_true")
    ap.add_argument("--selftest-crash", action="store_true", help="raise on purpose to check the crash dialog and log")
    args = ap.parse_args(argv)
    log = vlog.setup()
    log.info("%s %s starting", config.TITLE, config.VERSION)
    try:
        from .game import App
        app = App(seed=args.seed, sound=not args.no_sound)
        if args.bench:
            if args.fullscreen:
                app.toggle_fullscreen()
            result = run_bench(app, args.bench, args.start_sector, args.seed or 1, args.shots)
            path = config.data_dir() / "bench.json"
            path.write_text(json.dumps(result, indent=1))
            print(json.dumps(result, indent=1))
            if args.fullscreen:
                app.toggle_fullscreen()          # leave the saved setting as the player had it
            app.shutdown()
            return 0
        if args.selftest_crash:
            raise RuntimeError("selftest-crash: this error is on purpose")
        if args.demo:
            app.new_run(autopilot=True, seed=args.seed or 1, start_sector=args.start_sector)
        app.run()
        return 0
    except Exception:
        log.exception("fatal error")
        tb = traceback.format_exc()
        _message_box(f"{config.TITLE} crashed", f"Something went wrong. The details were written to:\n{config.data_dir() / 'voidline.log'}\n\n{tb[-600:]}")
        return 1


if __name__ == "__main__":
    sys.exit(main())
