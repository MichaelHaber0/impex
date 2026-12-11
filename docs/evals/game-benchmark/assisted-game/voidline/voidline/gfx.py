"""Drawing helpers: cached glow sprites, text, the lightmap, particles, floors. All art is generated in code."""
from __future__ import annotations

import math
import random

import numpy as np
import pygame

from . import config
from .config import H, W

_glow_cache: dict = {}
_text_cache: dict = {}
_fonts: dict = {}


# ---------------------------------------------------------------- text
def font(size: int, bold: bool = False) -> pygame.font.Font:
    key = (size, bold)
    f = _fonts.get(key)
    if f is None:
        path = pygame.font.match_font("bahnschrift,segoeuisemibold,segoeui,arial", bold=bold)
        f = pygame.font.Font(path, size) if path else pygame.font.Font(None, int(size * 1.2))
        _fonts[key] = f
    return f


def text(s: str, size: int, color=config.WHITE, bold: bool = False) -> pygame.Surface:
    key = (s, size, color, bold)
    surf = _text_cache.get(key)
    if surf is None:
        if len(_text_cache) > 600:
            _text_cache.clear()
        surf = font(size, bold).render(s, True, color)
        _text_cache[key] = surf
    return surf


def blit_text(dst, s, size, pos, color=config.WHITE, bold=False, anchor="topleft", shadow=True):
    surf = text(s, size, color, bold)
    r = surf.get_rect(**{anchor: pos})
    if shadow:
        dst.blit(text(s, size, (0, 0, 0), bold), r.move(2, 2))
    dst.blit(surf, r)
    return r


# ---------------------------------------------------------------- glow
_BUCKETS = (8, 12, 18, 26, 36, 48, 64, 90, 128, 180, 240, 330, 460, 640)


def _bucket(radius: float) -> int:
    """Light radii snap to a short list, so animated sizes reuse a handful of cached sprites instead of making hundreds."""
    for b in _BUCKETS:
        if radius <= b:
            return b
    return _BUCKETS[-1]


def glow(radius: float, color, power: float = 2.0) -> pygame.Surface:
    """Soft round light on black, meant for BLEND_RGB_ADD. Cached on a coarse (radius, colour) grid."""
    r = _bucket(radius)
    c = (int(color[0]) // 24 * 24, int(color[1]) // 24 * 24, int(color[2]) // 24 * 24)
    key = (r, c, power)
    s = _glow_cache.get(key)
    if s is None:
        if len(_glow_cache) > 1500:
            _glow_cache.clear()
        ax = np.arange(-r, r, dtype=np.float32) + 0.5
        d = np.sqrt(ax[None, :] ** 2 + ax[:, None] ** 2) / r
        a = np.clip(1.0 - d, 0.0, 1.0) ** power
        arr = (a[..., None] * np.array(c, dtype=np.float32)[None, None, :]).astype(np.uint8)
        s = pygame.surfarray.make_surface(arr.swapaxes(0, 1)).convert()
        _glow_cache[key] = s
    return s


def draw_glow(dst, pos, radius, color, power: float = 2.0):
    g = glow(radius, color, power)
    dst.blit(g, (pos[0] - g.get_width() // 2, pos[1] - g.get_height() // 2), special_flags=pygame.BLEND_RGB_ADD)


# ---------------------------------------------------------------- lighting
class Lighting:
    """Ambient darkness plus additive lights, multiplied over the scene. Gives the dynamic-lighting look cheaply."""

    def __init__(self, size=(W, H)):
        self.map = pygame.Surface(size).convert()
        self.ambient = (60, 66, 96)
        self.enabled = True

    def begin(self, ambient=None):
        if ambient is not None:
            self.ambient = ambient
        self.map.fill(self.ambient)

    def add(self, pos, radius, color, power: float = 1.6):
        if -radius < pos[0] < W + radius and -radius < pos[1] < H + radius:
            draw_glow(self.map, pos, radius, color, power)

    def apply(self, scene: pygame.Surface):
        if self.enabled:
            scene.blit(self.map, (0, 0), special_flags=pygame.BLEND_RGB_MULT)


# ---------------------------------------------------------------- particles
class Particles:
    """Fixed-cap particle pool: sparks, smoke, debris, shock rings, floating numbers."""
    CAP = 700

    def __init__(self, rng: random.Random):
        self.rng = rng
        self.p: list[list] = []      # [x,y,vx,vy,life,maxlife,size,color,kind,drag]
        self.texts: list[list] = []  # [x,y,vy,life,str,color,size]

    def clear(self):
        self.p.clear()
        self.texts.clear()

    def spark(self, x, y, color, n=8, speed=220, life=0.45, size=2.5):
        r = self.rng
        for _ in range(n):
            if len(self.p) >= self.CAP:
                break
            a = r.uniform(0, math.tau)
            s = r.uniform(0.25, 1.0) * speed
            lf = life * r.uniform(0.5, 1.0)
            self.p.append([x, y, math.cos(a) * s, math.sin(a) * s, lf, lf, size * r.uniform(0.6, 1.2), color, 0, 3.5])

    def smoke(self, x, y, color=(90, 96, 120), n=4, size=7):
        r = self.rng
        for _ in range(n):
            if len(self.p) >= self.CAP:
                break
            a = r.uniform(0, math.tau)
            s = r.uniform(8, 50)
            lf = r.uniform(0.5, 1.0)
            self.p.append([x, y, math.cos(a) * s, math.sin(a) * s - 10, lf, lf, size * r.uniform(0.6, 1.4), color, 1, 1.8])

    def ring(self, x, y, color, radius=60, life=0.35):
        if len(self.p) < self.CAP:
            self.p.append([x, y, 0, 0, life, life, radius, color, 2, 0])

    def explosion(self, x, y, color, power=1.0):
        self.spark(x, y, color, int(18 * power), 300 * power, 0.6, 3)
        self.spark(x, y, config.WHITE, int(6 * power), 180 * power, 0.35, 2)
        self.smoke(x, y, n=int(5 * power), size=9 * power)
        self.ring(x, y, color, 70 * power, 0.4)

    def number(self, x, y, s, color=config.WHITE, size=18):
        if len(self.texts) < 60:
            self.texts.append([x, y, -55.0, 0.7, s, color, size])

    def update(self, dt):
        keep = []
        for q in self.p:
            q[4] -= dt
            if q[4] <= 0:
                continue
            d = max(0.0, 1.0 - q[9] * dt)
            q[2] *= d
            q[3] *= d
            q[0] += q[2] * dt
            q[1] += q[3] * dt
            keep.append(q)
        self.p = keep
        tk = []
        for t in self.texts:
            t[3] -= dt
            if t[3] > 0:
                t[1] += t[2] * dt
                t[2] *= max(0.0, 1.0 - 4 * dt)
                tk.append(t)
        self.texts = tk

    def draw(self, dst, cam, lights: Lighting | None = None):
        cx, cy = cam
        for x, y, vx, vy, life, maxlife, size, color, kind, _ in self.p:
            sx, sy = x - cx, y - cy
            if not (-80 < sx < W + 80 and -80 < sy < H + 80):
                continue
            f = life / maxlife
            if kind == 0:                      # spark: bright streak
                pygame.draw.line(dst, color, (sx, sy), (sx - vx * 0.03, sy - vy * 0.03), max(1, int(size * f)))
                if lights is not None and f > 0.5:
                    lights.add((sx, sy), 14, color, 2.0)
            elif kind == 1:                    # smoke
                c = (int(color[0] * f), int(color[1] * f), int(color[2] * f))
                pygame.draw.circle(dst, c, (int(sx), int(sy)), max(1, int(size * (1.6 - f))))
            else:                              # ring
                rad = int(size * (1 - f) + 4)
                pygame.draw.circle(dst, color, (int(sx), int(sy)), rad, max(1, int(3 * f)))
        for x, y, _, life, s, color, size in self.texts:
            surf = text(s, size, color, True)
            surf.set_alpha(min(255, int(life * 500)))
            dst.blit(surf, (x - cx - surf.get_width() // 2, y - cy))


# ---------------------------------------------------------------- floors and backgrounds
def make_floor(size, floor, line, accent, rng: random.Random) -> pygame.Surface:
    """Panelled sci-fi floor with seams, rivets, hazard strips and soft accent pools. Built once per sector."""
    surf = pygame.Surface(size).convert()
    surf.fill(floor)
    w, h = size
    tile = 80
    for gx in range(0, w, tile):
        for gy in range(0, h, tile):
            shade = rng.randint(-6, 6)
            c = tuple(max(0, min(255, v + shade)) for v in floor)
            pygame.draw.rect(surf, c, (gx + 2, gy + 2, tile - 4, tile - 4))
            for rx, ry in ((gx + 8, gy + 8), (gx + tile - 8, gy + 8), (gx + 8, gy + tile - 8), (gx + tile - 8, gy + tile - 8)):
                pygame.draw.circle(surf, line, (rx, ry), 2)
    for gx in range(0, w + 1, tile):
        pygame.draw.line(surf, line, (gx, 0), (gx, h), 2)
    for gy in range(0, h + 1, tile):
        pygame.draw.line(surf, line, (0, gy), (w, gy), 2)
    for _ in range(14):                       # hazard strips and decals
        x, y = rng.randrange(0, w - 160), rng.randrange(0, h - 40)
        for i in range(0, 120, 24):
            pygame.draw.polygon(surf, tuple(int(v * 0.55) for v in accent), [(x + i, y + 14), (x + i + 12, y + 14), (x + i + 24, y), (x + i + 12, y)])
    pools = pygame.Surface(size).convert()
    pools.fill((0, 0, 0))
    for _ in range(10):
        draw_glow(pools, (rng.randrange(w), rng.randrange(h)), rng.randrange(120, 260), tuple(int(v * 0.14) for v in accent), 1.4)
    surf.blit(pools, (0, 0), special_flags=pygame.BLEND_RGB_ADD)
    pygame.draw.rect(surf, accent, (0, 0, w, h), 6)
    return surf


class Starfield:
    """Parallax stars for the menu and the world edge."""

    def __init__(self, rng: random.Random, n=140):
        self.stars = [[rng.uniform(0, W), rng.uniform(0, H), rng.uniform(0.2, 1.0), rng.choice([(120, 160, 255), (255, 255, 255), (255, 190, 120)])] for _ in range(n)]

    def draw(self, dst, t, drift=(10.0, 4.0), tint=None):
        for s in self.stars:
            x = (s[0] + drift[0] * s[2] * t) % W
            y = (s[1] + drift[1] * s[2] * t) % H
            b = 0.4 + 0.6 * abs(math.sin(t * s[2] * 2 + s[0]))
            c = tuple(int(v * b * s[2]) for v in (tint or s[3]))
            dst.set_at((int(x), int(y)), c)
            if s[2] > 0.8:
                dst.set_at((int(x) + 1, int(y)), c)


def make_icon(size=64) -> pygame.Surface:
    """The game icon: a cyan chevron in a dark circle with a red core."""
    s = pygame.Surface((size, size), pygame.SRCALPHA)
    c = size // 2
    pygame.draw.circle(s, (10, 16, 30), (c, c), c - 1)
    pygame.draw.circle(s, config.CYAN, (c, c), c - 2, 3)
    pygame.draw.polygon(s, config.CYAN, [(c, size * 0.16), (size * 0.82, size * 0.78), (c, size * 0.62), (size * 0.18, size * 0.78)])
    pygame.draw.circle(s, config.RED, (c, int(size * 0.55)), max(3, size // 11))
    return s
