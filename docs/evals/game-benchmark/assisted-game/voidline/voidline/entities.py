"""Player, projectiles, pickups, and the collision helpers they share."""
from __future__ import annotations

import math

import pygame

from . import config
from .weapons import Weapon


# ---------------------------------------------------------------- helpers
def push_out(x: float, y: float, r: float, rects) -> tuple[float, float, bool]:
    """Move a circle out of any rectangle it overlaps. Returns the new position and whether it hit something."""
    hit = False
    for rc in rects:
        cx = min(max(x, rc.left), rc.right)
        cy = min(max(y, rc.top), rc.bottom)
        dx, dy = x - cx, y - cy
        d2 = dx * dx + dy * dy
        if d2 < r * r:
            hit = True
            if d2 > 1e-6:
                d = math.sqrt(d2)
                x += dx / d * (r - d)
                y += dy / d * (r - d)
            else:   # centre inside the rectangle: leave by the nearest side
                left, right, top, bottom = x - rc.left, rc.right - x, y - rc.top, rc.bottom - y
                m = min(left, right, top, bottom)
                if m == left:
                    x = rc.left - r
                elif m == right:
                    x = rc.right + r
                elif m == top:
                    y = rc.top - r
                else:
                    y = rc.bottom + r
    return x, y, hit


def seg_point_dist(ax, ay, bx, by, px, py) -> float:
    dx, dy = bx - ax, by - ay
    l2 = dx * dx + dy * dy
    if l2 < 1e-9:
        return math.hypot(px - ax, py - ay)
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / l2))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


def ray_rect(ox, oy, dx, dy, rc: pygame.Rect, max_t: float) -> float | None:
    """Distance along a ray to a rectangle (slab test), or None."""
    tmin, tmax = 0.0, max_t
    for o, d, lo, hi in ((ox, dx, rc.left, rc.right), (oy, dy, rc.top, rc.bottom)):
        if abs(d) < 1e-9:
            if o < lo or o > hi:
                return None
        else:
            t1, t2 = (lo - o) / d, (hi - o) / d
            if t1 > t2:
                t1, t2 = t2, t1
            tmin, tmax = max(tmin, t1), min(tmax, t2)
            if tmin > tmax:
                return None
    return tmin


# ---------------------------------------------------------------- projectiles
class Bullet:
    __slots__ = ("x", "y", "vx", "vy", "r", "dmg", "life", "color", "friendly", "pierce", "hit", "crit", "aoe", "bounce", "big", "trail")

    def __init__(self, x, y, ang, speed, dmg, r, life, color, friendly, pierce=0, crit=False, aoe=0.0, bounce=0, big=False):
        self.x, self.y = x, y
        self.vx, self.vy = math.cos(ang) * speed, math.sin(ang) * speed
        self.r, self.dmg, self.life, self.color = r, dmg, life, color
        self.friendly, self.pierce, self.crit, self.aoe, self.bounce, self.big = friendly, pierce, crit, aoe, bounce, big
        self.hit: set[int] = set()
        self.trail: list[tuple[float, float]] = []


class Pickup:
    __slots__ = ("x", "y", "vx", "vy", "kind", "value", "age")

    def __init__(self, x, y, kind, value, vx=0.0, vy=0.0):
        self.x, self.y, self.kind, self.value = x, y, kind, value
        self.vx, self.vy, self.age = vx, vy, 0.0


# ---------------------------------------------------------------- player
class Player:
    R = 11
    MAX_WEAPONS = 3

    def __init__(self, x: float, y: float, stats, weapon_ids: list[str]):
        self.x, self.y = x, y
        self.vx = self.vy = 0.0
        self.stats = stats
        self.hp = stats.max_hp
        self.weapons = [Weapon(w) for w in weapon_ids]
        self.cur = 0
        self.face = 0.0
        self.dash_t = 0.0          # time left in the current dash
        self.dash_cd = 0.0
        self.dash_dir = (1.0, 0.0)
        self.invuln = 0.0
        self.hurt_flash = 0.0
        self.alive = True
        self.kills = 0
        self.damage_taken = 0.0
        self.trail: list[list[float]] = []

    @property
    def weapon(self) -> Weapon:
        return self.weapons[self.cur]

    def apply_stats(self, stats):
        """Swap in recomputed stats, keeping the hull fraction (a max-hull perk also heals by the gain)."""
        gain = stats.max_hp - self.stats.max_hp
        self.stats = stats
        if gain > 0:
            self.hp = min(stats.max_hp, self.hp + gain)
        self.hp = min(self.hp, stats.max_hp)

    def add_weapon(self, wid: str) -> None:
        if any(w.d.id == wid for w in self.weapons):
            return
        if len(self.weapons) < self.MAX_WEAPONS:
            self.weapons.append(Weapon(wid))
            self.cur = len(self.weapons) - 1
        else:
            self.weapons[self.cur] = Weapon(wid)

    def switch(self, idx: int):
        if 0 <= idx < len(self.weapons):
            self.cur = idx

    def cycle(self, step: int):
        self.cur = (self.cur + step) % len(self.weapons)

    def heal(self, amount: float):
        self.hp = min(self.stats.max_hp, self.hp + amount)

    def hurt(self, dmg: float) -> bool:
        """Returns True if the hit landed (not during invulnerability)."""
        if self.invuln > 0 or not self.alive:
            return False
        dmg *= (1 - self.stats.armor)
        self.hp -= dmg
        self.damage_taken += dmg
        self.invuln = 0.6
        self.hurt_flash = 0.25
        if self.hp <= 0:
            self.hp = 0
            self.alive = False
        return True

    def try_dash(self, dx: float, dy: float) -> bool:
        if self.dash_cd > 0 or self.dash_t > 0 or not self.alive:
            return False
        m = math.hypot(dx, dy)
        if m < 0.1:
            dx, dy, m = math.cos(self.face), math.sin(self.face), 1.0
        self.dash_dir = (dx / m, dy / m)
        self.dash_t = 0.17
        self.dash_cd = self.stats.dash_cooldown
        self.invuln = max(self.invuln, 0.3)
        return True

    def update(self, dt: float, move: tuple[float, float], w) -> None:
        s = self.stats
        for wp in self.weapons:
            wp.update(dt)
        self.dash_cd = max(0.0, self.dash_cd - dt)
        self.invuln = max(0.0, self.invuln - dt)
        self.hurt_flash = max(0.0, self.hurt_flash - dt)
        if s.regen and self.alive:
            self.heal(s.regen * dt)
        if self.dash_t > 0:
            self.dash_t -= dt
            self.vx, self.vy = self.dash_dir[0] * 820, self.dash_dir[1] * 820
            self.trail.append([self.x, self.y, 0.25])
        else:
            tx, ty = move[0] * s.speed, move[1] * s.speed
            k = min(1.0, 14.0 * dt)
            self.vx += (tx - self.vx) * k
            self.vy += (ty - self.vy) * k
        for t in self.trail:
            t[2] -= dt
        self.trail = [t for t in self.trail if t[2] > 0]
        self.x += self.vx * dt
        self.y += self.vy * dt
        self.x, self.y, _ = push_out(self.x, self.y, self.R, w.obstacles)
        self.x = min(max(self.x, self.R + 8), w.width - self.R - 8)
        self.y = min(max(self.y, self.R + 8), w.height - self.R - 8)

    def draw(self, dst, cam, t: float):
        cx, cy = self.x - cam[0], self.y - cam[1]
        for tx, ty, life in self.trail:
            pygame.draw.circle(dst, (int(40 + 150 * life), int(120 + 400 * life) % 256, 255), (int(tx - cam[0]), int(ty - cam[1])), int(self.R * (0.4 + life * 2)), 2)
        if self.invuln > 0 and int(t * 30) % 2 == 0 and self.dash_t <= 0:
            return
        a = self.face
        ca, sa = math.cos(a), math.sin(a)
        pts = [(self.R * 1.5, 0), (-self.R, self.R * 0.95), (-self.R * 0.45, 0), (-self.R, -self.R * 0.95)]
        poly = [(cx + px * ca - py * sa, cy + px * sa + py * ca) for px, py in pts]
        body = (230, 244, 255) if self.hurt_flash <= 0 else config.RED
        pygame.draw.polygon(dst, (24, 44, 70), [(x + 1, y + 1) for x, y in poly])
        pygame.draw.polygon(dst, body, poly)
        pygame.draw.polygon(dst, config.CYAN, poly, 2)
        fx, fy = cx - ca * self.R * 0.9, cy - sa * self.R * 0.9
        flick = 3 + 2 * math.sin(t * 40)
        pygame.draw.circle(dst, (80, 200, 255), (int(fx), int(fy)), int(flick))
        gx, gy = cx + ca * self.R * 1.2, cy + sa * self.R * 1.2
        pygame.draw.circle(dst, self.weapon.d.color, (int(gx), int(gy)), 3)
