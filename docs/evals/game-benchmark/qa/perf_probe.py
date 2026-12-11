# QA probe (written by Claude, not IMPEX): frame cost of the delivered game's update+render, headless (SDL dummy video).
import os, sys, time, random
os.environ["SDL_VIDEODRIVER"] = "dummy"; os.environ["SDL_AUDIODRIVER"] = "dummy"
sys.path.insert(0, sys.argv[1])
import pygame
from void_breach import main as m
g = m.Game(headless=False)
g.screen = pygame.display.set_mode((m.WIDTH, m.HEIGHT))
g.state = "RUNNING"; g.floor = 3; g.reset_run(); g.floor = 3; g.spawn_room()
shots = {"title": "TITLE", "shop": "SHOP", "running": "RUNNING", "pause": "PAUSE", "upgrade": "UPGRADE", "gameover": "GAMEOVER"}
out = sys.argv[2]
for name, st in shots.items():
    g.state = st
    try:
        for _ in range(5): g.update(0.016) if st == "RUNNING" else None
        g.render(); pygame.image.save(g.screen, os.path.join(out, f"{name}.png"))
    except Exception as e:
        print("RENDER FAIL", name, repr(e))
g.state = "RUNNING"; g.reset_run(); g.floor = 4; g.spawn_room(); g.hp = 10**6
ts = []
for i in range(600):
    g.px += 2; g.fire_cooldown = 0
    if not g.enemies: g.spawn_room()
    t = time.perf_counter(); g.update(0.016); g.render(); ts.append(time.perf_counter() - t)
ts.sort(); n = len(ts)
print(f"update+render ms: mean {1000*sum(ts)/n:.2f} p50 {1000*ts[n//2]:.2f} p99 {1000*ts[int(n*.99)]:.2f} max {1000*ts[-1]:.2f}; resolution {m.WIDTH}x{m.HEIGHT}")
