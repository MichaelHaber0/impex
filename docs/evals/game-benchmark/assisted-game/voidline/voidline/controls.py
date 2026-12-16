"""What the player wants this frame (Intent), read from keyboard/mouse/gamepad, or decided by the autopilot Bot."""
from __future__ import annotations

import math
from dataclasses import dataclass

import pygame

from .config import H, W
from .entities import ray_rect


def _blocked(world, x0, y0, x1, y1) -> bool:
    dx, dy = x1 - x0, y1 - y0
    d = math.hypot(dx, dy)
    if d < 1:
        return False
    for rc in world.obstacles:
        t = ray_rect(x0, y0, dx / d, dy / d, rc, d)
        if t is not None:
            return True
    return False


def _range(wd) -> float:
    if wd.kind == "rail":
        return 1200.0
    if wd.kind == "arc":
        return 260.0
    return wd.speed * wd.life


def _best_weapon(p, dist: float) -> int:
    """Index of the weapon that can reach `dist` with the best damage rate, else the longest-reaching one."""
    best_i, best_s = 0, -1.0
    for i, wp in enumerate(p.weapons):
        d = wp.d
        reach = _range(d)
        dps = d.damage * d.pellets / max(d.cooldown, 0.05) * (0.5 if d.kind == "spread" else 1.0)
        score = dps if reach >= dist * 0.9 else reach * 0.001
        if score > best_s:
            best_i, best_s = i, score
    return best_i


def _waypoint(world, p, target):
    """Corner of an obstacle to head for when a wall hides the target: the visible corner with the shortest detour."""
    best, pick = 1e18, None
    for rc in world.obstacles:
        for cx, cy in ((rc.left - 56, rc.top - 56), (rc.right + 56, rc.top - 56), (rc.left - 56, rc.bottom + 56), (rc.right + 56, rc.bottom + 56)):
            if not (30 < cx < world.width - 30 and 30 < cy < world.height - 30) or _blocked(world, p.x, p.y, cx, cy):
                continue
            cost = math.hypot(cx - p.x, cy - p.y) + math.hypot(target.x - cx, target.y - cy) * (1.6 if _blocked(world, cx, cy, target.x, target.y) else 1.0)
            if cost < best:
                best, pick = cost, (cx, cy)
    return pick


@dataclass
class Intent:
    move: tuple[float, float] = (0.0, 0.0)
    aim: float = 0.0
    fire: bool = False
    dash: bool = False
    switch: int | None = None
    cycle: int = 0


class HumanInput:
    """Polls held keys for movement and consumes discrete events (dash, weapon switch) so none are lost between frames."""

    def __init__(self):
        self._dash = False
        self._switch: int | None = None
        self._cycle = 0
        self.stick_aim: tuple[float, float] | None = None
        self.pad = None
        self._pad_dash_prev = False
        self._refresh_pad()

    def _refresh_pad(self):
        try:
            if pygame.joystick.get_count() > 0:
                self.pad = pygame.joystick.Joystick(0)
                self.pad.init()
        except pygame.error:
            self.pad = None

    def event(self, ev: pygame.event.Event) -> None:
        if ev.type == pygame.KEYDOWN:
            if ev.key in (pygame.K_SPACE, pygame.K_LSHIFT, pygame.K_RSHIFT):
                self._dash = True
            elif ev.key in (pygame.K_1, pygame.K_2, pygame.K_3):
                self._switch = ev.key - pygame.K_1
            elif ev.key == pygame.K_q:
                self._cycle -= 1
            elif ev.key == pygame.K_e:
                self._cycle += 1
        elif ev.type == pygame.MOUSEBUTTONDOWN:
            if ev.button == 3:
                self._dash = True
        elif ev.type == pygame.MOUSEWHEEL:
            self._cycle += -1 if ev.y > 0 else 1 if ev.y < 0 else 0
        elif ev.type in (pygame.JOYDEVICEADDED, pygame.JOYDEVICEREMOVED):
            self._refresh_pad()

    def read(self, player, cam) -> Intent:
        keys = pygame.key.get_pressed()
        mx = (keys[pygame.K_d] or keys[pygame.K_RIGHT]) - (keys[pygame.K_a] or keys[pygame.K_LEFT])
        my = (keys[pygame.K_s] or keys[pygame.K_DOWN]) - (keys[pygame.K_w] or keys[pygame.K_UP])
        fire = bool(pygame.mouse.get_pressed()[0])
        mxp, myp = pygame.mouse.get_pos()
        aim = math.atan2(myp + cam[1] - player.y, mxp + cam[0] - player.x)
        if self.pad is not None:
            try:
                lx, ly = self.pad.get_axis(0), self.pad.get_axis(1)
                if math.hypot(lx, ly) > 0.25:
                    mx, my = lx, ly
                rx, ry = self.pad.get_axis(2), self.pad.get_axis(3)
                if math.hypot(rx, ry) > 0.35:
                    aim = math.atan2(ry, rx)
                    fire = True
                if self.pad.get_button(0) and not self._pad_dash_prev:
                    self._dash = True
                self._pad_dash_prev = bool(self.pad.get_button(0))
            except pygame.error:
                self.pad = None
        m = math.hypot(mx, my)
        if m > 1:
            mx, my = mx / m, my / m
        it = Intent((float(mx), float(my)), aim, fire, self._dash, self._switch, self._cycle)
        self._dash, self._switch, self._cycle = False, None, 0
        return it


class Bot:
    """A simple autopilot: kites, dodges, shoots the nearest threat. Used for soak tests, benchmarks and the attract demo."""

    def __init__(self):
        self.t = 0.0
        self.free = False
        self.dir = 1.0
        self.switch_t = 0.0

    def intent(self, world, dt: float) -> Intent:
        self.t += dt
        p = world.player
        enemies = [e for e in world.enemies if e.alive]
        mx = my = 0.0
        target = None
        best = 1e9
        for e in enemies:
            d = math.hypot(e.x - p.x, e.y - p.y)
            dd = d - (200 if e.boss else 0)
            if dd < best:
                best, target = dd, e
            if d < 230:                           # back away from anything close
                k = (230 - d) / 230
                mx -= (e.x - p.x) / max(d, 1) * k * 2.2
                my -= (e.y - p.y) / max(d, 1) * k * 2.2
        threatened = False
        for b in world.ebullets:
            dx, dy = b.x - p.x, b.y - p.y
            d = math.hypot(dx, dy)
            if d < 150:
                vx, vy = b.vx, b.vy
                if dx * vx + dy * vy < 0:         # heading our way: sidestep perpendicular to its path
                    sp = math.hypot(vx, vy) or 1
                    px, py = -vy / sp, vx / sp
                    side = 1 if (dx * px + dy * py) < 0 else -1
                    mx += px * side * 1.6
                    my += py * side * 1.6
                    threatened = d < 70
        if not enemies:                           # nothing to shoot: collect pickups, else drift to the middle
            if world.pickups:
                pk = min(world.pickups, key=lambda q: math.hypot(q.x - p.x, q.y - p.y))
                dx, dy = pk.x - p.x, pk.y - p.y
                d = math.hypot(dx, dy) or 1
                mx += dx / d
                my += dy / d
            else:
                dx, dy = world.width / 2 - p.x, world.height / 2 - p.y
                d = math.hypot(dx, dy) or 1
                mx += dx / d * 0.6
                my += dy / d * 0.6
        elif target is not None and (best > 420 or not target.boss) and _blocked(world, p.x, p.y, target.x, target.y) and not self.free:
            wp = _waypoint(world, p, target)         # a wall hides it: go round
            tx, ty = wp if wp else (target.x, target.y)
            dx, dy = tx - p.x, ty - p.y
            d = math.hypot(dx, dy) or 1
            mx += dx / d * 1.3
            my += dy / d * 1.3
        elif best > 420 and target is not None:   # engage
            dx, dy = target.x - p.x, target.y - p.y
            d = math.hypot(dx, dy) or 1
            mx += dx / d * 0.8
            my += dy / d * 0.8
        elif target is not None:                  # circle-strafe
            dx, dy = target.x - p.x, target.y - p.y
            d = math.hypot(dx, dy) or 1
            sx, sy = -dy / d * self.dir, dx / d * self.dir
            if _blocked(world, p.x + sx * 90, p.y + sy * 90, target.x, target.y):   # strafing would put a wall in the line of fire
                self.dir = -self.dir
                sx, sy = -sx, -sy
            mx += sx * 0.7
            my += sy * 0.7
        for rc in world.obstacles:                # stay off walls
            cx, cy = min(max(p.x, rc.left), rc.right), min(max(p.y, rc.top), rc.bottom)
            d = math.hypot(p.x - cx, p.y - cy)
            if d < 70:
                mx += (p.x - cx) / max(d, 1) * (70 - d) / 35
                my += (p.y - cy) / max(d, 1) * (70 - d) / 35
        for lo, hi, axis in ((60, world.width - 60, 0), (60, world.height - 60, 1)):
            v = p.x if axis == 0 else p.y
            if v < lo:
                mx, my = (mx + 1.5, my) if axis == 0 else (mx, my + 1.5)
            elif v > hi:
                mx, my = (mx - 1.5, my) if axis == 0 else (mx, my - 1.5)
        m = math.hypot(mx, my)
        if m > 1:
            mx, my = mx / m, my / m
        aim, fire = p.face, False
        if target is not None:
            spd = max(200.0, p.weapon.d.speed)
            d = math.hypot(target.x - p.x, target.y - p.y)
            lead = d / spd if p.weapon.d.speed else 0
            aim = math.atan2(target.y + target.vy * lead - p.y, target.x + target.vx * lead - p.x)
            fire = d < 640 and not _blocked(world, p.x, p.y, target.x, target.y)
        switch = None
        self.switch_t -= dt
        if target is not None and self.switch_t <= 0:
            want = _best_weapon(p, math.hypot(target.x - p.x, target.y - p.y))
            if want != p.cur:
                switch, self.switch_t = want, 1.2
        return Intent((mx, my), aim, fire, threatened and p.dash_cd <= 0, switch, 0)
