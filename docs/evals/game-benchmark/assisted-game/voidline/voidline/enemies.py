"""Enemy types, each with its own behaviour, and the three bosses (attack patterns written as generators)."""
from __future__ import annotations

import itertools
import math

import pygame

from . import config
from .entities import push_out

_ids = itertools.count(1)
TAU = math.tau


def ang_to(ax, ay, bx, by) -> float:
    return math.atan2(by - ay, bx - ax)


def _poly(dst, color, cx, cy, ang, pts, width=0):
    ca, sa = math.cos(ang), math.sin(ang)
    p = [(cx + x * ca - y * sa, cy + x * sa + y * ca) for x, y in pts]
    pygame.draw.polygon(dst, color, p, width)


class Enemy:
    kind = "enemy"
    boss = False
    immobile = False
    R = 10
    BASE_HP = 20
    SPEED = 100
    CONTACT = 8
    COLOR = (255, 100, 100)
    SCORE = 10
    SCRAP = 1
    COST = 1.0

    def __init__(self, x: float, y: float, hp_scale: float = 1.0, dmg_scale: float = 1.0, mini: bool = False):
        self.id = next(_ids)
        self.x, self.y = x, y
        self.mini = mini
        self.hp = self.max_hp = self.BASE_HP * hp_scale * (0.45 if mini else 1.0)
        self.dmg_scale = dmg_scale
        self.r = self.R * (0.65 if mini else 1.0)
        self.vx = self.vy = 0.0
        self.kx = self.ky = 0.0
        self.t = (self.id * 0.37) % 6.0
        self.flash = 0.0
        self.alive = True
        self.face = 0.0
        self.contact_cd = 0.0

    # -- behaviour hooks
    def think(self, dt: float, w) -> None:
        pass

    def on_death(self, w) -> None:
        pass

    def update(self, dt: float, w) -> None:
        self.t += dt
        self.flash = max(0.0, self.flash - dt)
        self.contact_cd = max(0.0, self.contact_cd - dt)
        self.think(dt, w)
        if not self.immobile:
            self.x += (self.vx + self.kx) * dt
            self.y += (self.vy + self.ky) * dt
            self.x, self.y, hit = push_out(self.x, self.y, self.r, w.obstacles)
            self.x = min(max(self.x, self.r + 8), w.width - self.r - 8)
            self.y = min(max(self.y, self.r + 8), w.height - self.r - 8)
            d = max(0.0, 1.0 - 9.0 * dt)
            self.kx *= d
            self.ky *= d
        p = w.player
        if p.alive and self.CONTACT > 0 and self.contact_cd <= 0 and math.hypot(p.x - self.x, p.y - self.y) < self.r + p.R:
            self.contact_cd = 0.5
            w.hurt_player(self.CONTACT * self.dmg_scale, self.x, self.y)

    def hurt(self, dmg: float, kx: float = 0.0, ky: float = 0.0) -> bool:
        self.hp -= dmg
        self.flash = 0.09
        if not self.immobile and not self.boss:
            self.kx += kx
            self.ky += ky
        return self.hp <= 0

    def light(self, w):
        w.light(self.x, self.y, 38, self.COLOR)

    def draw(self, dst, cam, w) -> None:
        pass

    def body_color(self):
        return (255, 255, 255) if self.flash > 0 else self.COLOR


# ---------------------------------------------------------------- regular enemies
class Drone(Enemy):
    kind = "drone"
    R, BASE_HP, SPEED, CONTACT, COLOR, SCORE, COST = 9, 16, 150, 7, (255, 110, 90), 10, 1.0

    def think(self, dt, w):
        p = w.player
        a = ang_to(self.x, self.y, p.x, p.y) + math.sin(self.t * 3.1 + self.id) * 0.55
        sx, sy = w.separation(self)
        self.vx = math.cos(a) * self.SPEED + sx * 110
        self.vy = math.sin(a) * self.SPEED + sy * 110
        self.face = a

    def draw(self, dst, cam, w):
        cx, cy = self.x - cam[0], self.y - cam[1]
        c = self.body_color()
        r = self.r
        _poly(dst, c, cx, cy, self.face, [(r * 1.3, 0), (-r, r * 0.9), (-r * 0.4, 0), (-r, -r * 0.9)])
        pygame.draw.circle(dst, (255, 240, 200), (int(cx + math.cos(self.face) * r * 0.5), int(cy + math.sin(self.face) * r * 0.5)), max(2, int(r * 0.25)))


class Gunner(Enemy):
    kind = "gunner"
    R, BASE_HP, SPEED, CONTACT, COLOR, SCORE, COST = 12, 42, 95, 6, (255, 170, 60), 20, 2.0

    def __init__(self, *a, **k):
        super().__init__(*a, **k)
        self.cd = 1.0 + (self.id % 7) * 0.2
        self.burst = 0
        self.burst_cd = 0.0
        self.dir = 1 if self.id % 2 else -1
        self.flip = 2.0

    def think(self, dt, w):
        p = w.player
        d = math.hypot(p.x - self.x, p.y - self.y)
        a = ang_to(self.x, self.y, p.x, p.y)
        self.face = a
        self.flip -= dt
        if self.flip <= 0:
            self.dir = -self.dir
            self.flip = w.rng.uniform(1.5, 3.5)
        if d > 330:
            mx, my = math.cos(a), math.sin(a)
        elif d < 210:
            mx, my = -math.cos(a), -math.sin(a)
        else:
            mx, my = -math.sin(a) * self.dir, math.cos(a) * self.dir
        sx, sy = w.separation(self)
        self.vx, self.vy = mx * self.SPEED + sx * 80, my * self.SPEED + sy * 80
        self.cd -= dt
        if self.burst > 0:
            self.burst_cd -= dt
            if self.burst_cd <= 0:
                self.burst -= 1
                self.burst_cd = 0.11
                w.spawn_enemy_bullet(self.x, self.y, a, 285, 8 * self.dmg_scale, self.COLOR, 5, 3.5)
                w.audio_play("pulse", 0.35)
        elif self.cd <= 0 and d < 560:
            self.burst = 3
            self.cd = 2.3
            w.audio_play("warn", 0.3)

    def draw(self, dst, cam, w):
        cx, cy = self.x - cam[0], self.y - cam[1]
        r = self.r
        c = self.body_color()
        pygame.draw.circle(dst, c, (int(cx), int(cy)), int(r))
        pygame.draw.circle(dst, (60, 30, 10), (int(cx), int(cy)), int(r), 2)
        _poly(dst, (50, 30, 20), cx, cy, self.face, [(r * 1.5, -3), (r * 0.2, -3), (r * 0.2, 3), (r * 1.5, 3)])
        if self.burst > 0:
            pygame.draw.circle(dst, (255, 255, 255), (int(cx + math.cos(self.face) * r * 1.5), int(cy + math.sin(self.face) * r * 1.5)), 4)


class Charger(Enemy):
    kind = "charger"
    R, BASE_HP, SPEED, CONTACT, COLOR, SCORE, COST = 15, 60, 115, 0, (255, 70, 110), 25, 2.5

    def __init__(self, *a, **k):
        super().__init__(*a, **k)
        self.state = "approach"
        self.timer = 0.0
        self.dir = (1.0, 0.0)

    def think(self, dt, w):
        p = w.player
        a = ang_to(self.x, self.y, p.x, p.y)
        d = math.hypot(p.x - self.x, p.y - self.y)
        if self.state == "approach":
            self.face = a
            self.vx, self.vy = math.cos(a) * self.SPEED, math.sin(a) * self.SPEED
            if d < 340:
                self.state, self.timer = "windup", 0.75
                self.dir = (math.cos(a), math.sin(a))
                w.audio_play("warn", 0.5)
        elif self.state == "windup":
            self.vx = self.vy = 0.0
            self.timer -= dt
            a2 = ang_to(self.x, self.y, p.x, p.y)
            if self.timer > 0.3:     # tracks the player until the last moment
                self.dir = (math.cos(a2), math.sin(a2))
            self.face = math.atan2(self.dir[1], self.dir[0])
            if self.timer <= 0:
                self.state, self.timer = "dash", 0.7
        elif self.state == "dash":
            self.vx, self.vy = self.dir[0] * 560, self.dir[1] * 560
            self.timer -= dt
            if self.contact_cd <= 0 and p.alive and math.hypot(p.x - self.x, p.y - self.y) < self.r + p.R + 2:
                self.contact_cd = 0.4
                w.hurt_player(20 * self.dmg_scale, self.x, self.y)
            if self.timer <= 0:
                self.state, self.timer = "recover", 1.0
            else:
                ox, oy = self.x, self.y
                nx, ny, hit = push_out(self.x + self.vx * dt, self.y + self.vy * dt, self.r, w.obstacles)
                if hit:
                    self.state, self.timer = "stunned", 1.3
                    w.shake(5)
                    w.particles.spark(self.x, self.y, self.COLOR, 10)
                    w.audio_play("hit")
        elif self.state in ("recover", "stunned"):
            self.vx = self.vy = 0.0
            self.timer -= dt
            if self.timer <= 0:
                self.state = "approach"

    def hurt(self, dmg, kx=0.0, ky=0.0):
        if self.state in ("recover", "stunned"):
            dmg *= 1.5
        return super().hurt(dmg, kx, ky)

    def draw(self, dst, cam, w):
        cx, cy = self.x - cam[0], self.y - cam[1]
        r = self.r
        c = self.body_color()
        if self.state == "windup":
            ex, ey = cx + self.dir[0] * 420, cy + self.dir[1] * 420
            pygame.draw.line(dst, (255, 60, 60), (cx, cy), (ex, ey), 2 if int(self.t * 20) % 2 else 4)
            c = (255, 255, 255) if int(self.t * 24) % 2 else c
        _poly(dst, c, cx, cy, self.face, [(r * 1.3, 0), (r * 0.2, r), (-r, r * 0.7), (-r, -r * 0.7), (r * 0.2, -r)])
        _poly(dst, (60, 10, 20), cx, cy, self.face, [(r * 1.3, 0), (r * 0.2, r), (-r, r * 0.7), (-r, -r * 0.7), (r * 0.2, -r)], 2)
        if self.state == "stunned":
            for i in range(3):
                a = self.t * 8 + i * TAU / 3
                pygame.draw.circle(dst, config.AMBER, (int(cx + math.cos(a) * r), int(cy - r - 4 + math.sin(a) * 4)), 2)


class Splitter(Enemy):
    kind = "splitter"
    R, BASE_HP, SPEED, CONTACT, COLOR, SCORE, COST = 19, 80, 62, 10, (140, 255, 120), 30, 3.0

    def think(self, dt, w):
        p = w.player
        a = ang_to(self.x, self.y, p.x, p.y) + math.sin(self.t * 1.3) * 0.4
        self.face = a
        self.vx, self.vy = math.cos(a) * self.SPEED, math.sin(a) * self.SPEED

    def on_death(self, w):
        for i in range(3):
            a = i * TAU / 3 + w.rng.uniform(-0.3, 0.3)
            w.spawn_enemy("drone", self.x + math.cos(a) * 14, self.y + math.sin(a) * 14, mini=True, instant=True, kx=math.cos(a) * 340, ky=math.sin(a) * 340)

    def draw(self, dst, cam, w):
        cx, cy = self.x - cam[0], self.y - cam[1]
        r = self.r * (1 + 0.06 * math.sin(self.t * 6))
        c = self.body_color()
        pygame.draw.circle(dst, c, (int(cx), int(cy)), int(r))
        pygame.draw.circle(dst, (30, 90, 30), (int(cx), int(cy)), int(r), 3)
        for i in range(3):
            a = self.t * 1.5 + i * TAU / 3
            pygame.draw.circle(dst, (20, 60, 20), (int(cx + math.cos(a) * r * 0.5), int(cy + math.sin(a) * r * 0.5)), int(r * 0.28))


class Sniper(Enemy):
    kind = "sniper"
    R, BASE_HP, SPEED, CONTACT, COLOR, SCORE, COST = 11, 34, 88, 5, (255, 90, 255), 30, 3.0

    def __init__(self, *a, **k):
        super().__init__(*a, **k)
        self.cd = 1.5 + (self.id % 5) * 0.3
        self.aim_t = 0.0
        self.aim_dir = 0.0

    def think(self, dt, w):
        p = w.player
        d = math.hypot(p.x - self.x, p.y - self.y)
        a = ang_to(self.x, self.y, p.x, p.y)
        if self.aim_t > 0:      # locked on: stands still, line shows where the shot goes
            self.vx = self.vy = 0.0
            self.aim_t -= dt
            if self.aim_t > 0.3:
                self.aim_dir = a
            self.face = self.aim_dir
            if self.aim_t <= 0:
                w.spawn_enemy_bullet(self.x, self.y, self.aim_dir, 560, 24 * self.dmg_scale, self.COLOR, 5, 2.2)
                w.audio_play("rail", 0.4)
                self.cd = 2.6
            return
        self.face = a
        if d < 300:
            mx, my = -math.cos(a), -math.sin(a)
        elif d > 460:
            mx, my = math.cos(a), math.sin(a)
        else:
            mx, my = -math.sin(a) * 0.6, math.cos(a) * 0.6
        self.vx, self.vy = mx * self.SPEED, my * self.SPEED
        self.cd -= dt
        if self.cd <= 0 and d < 700:
            self.aim_t = 1.1
            self.aim_dir = a
            w.audio_play("warn", 0.5)

    def draw(self, dst, cam, w):
        cx, cy = self.x - cam[0], self.y - cam[1]
        r = self.r
        if self.aim_t > 0:
            ex, ey = cx + math.cos(self.aim_dir) * 900, cy + math.sin(self.aim_dir) * 900
            width = 1 if self.aim_t > 0.3 else 3
            pygame.draw.line(dst, (255, 80, 255) if self.aim_t > 0.3 else (255, 255, 255), (cx, cy), (ex, ey), width)
        c = self.body_color()
        _poly(dst, c, cx, cy, self.face, [(r * 1.6, 0), (-r * 0.2, r * 0.9), (-r, 0), (-r * 0.2, -r * 0.9)])
        pygame.draw.circle(dst, (255, 220, 255), (int(cx), int(cy)), 3)


class Turret(Enemy):
    kind = "turret"
    immobile = True
    R, BASE_HP, SPEED, CONTACT, COLOR, SCORE, COST = 17, 120, 0, 0, (255, 210, 80), 35, 3.0

    def __init__(self, *a, **k):
        super().__init__(*a, **k)
        self.cd = 1.5
        self.spin = 0.0
        self.n = 0

    def think(self, dt, w):
        p = w.player
        self.spin += dt * 1.4
        self.face = ang_to(self.x, self.y, p.x, p.y)
        self.cd -= dt
        if self.cd <= 0 and math.hypot(p.x - self.x, p.y - self.y) < 700:
            self.n += 1
            self.cd = 2.4
            if self.n % 2:
                for i in range(8):
                    a = self.spin + i * TAU / 8
                    w.spawn_enemy_bullet(self.x, self.y, a, 200, 7 * self.dmg_scale, self.COLOR, 5, 4.0)
            else:
                for k in (-0.2, 0.0, 0.2):
                    w.spawn_enemy_bullet(self.x, self.y, self.face + k, 330, 9 * self.dmg_scale, self.COLOR, 5, 3.0)
            w.audio_play("plasma", 0.3)

    def draw(self, dst, cam, w):
        cx, cy = self.x - cam[0], self.y - cam[1]
        r = self.r
        c = self.body_color()
        pygame.draw.circle(dst, (50, 44, 30), (int(cx), int(cy)), int(r + 4))
        pygame.draw.circle(dst, c, (int(cx), int(cy)), int(r), 4)
        for i in range(4):
            a = self.spin + i * TAU / 4
            pygame.draw.line(dst, c, (cx + math.cos(a) * 6, cy + math.sin(a) * 6), (cx + math.cos(a) * (r + 6), cy + math.sin(a) * (r + 6)), 3)
        pygame.draw.circle(dst, (255, 90, 60), (int(cx), int(cy)), 5)


class Layer(Enemy):
    kind = "layer"
    R, BASE_HP, SPEED, CONTACT, COLOR, SCORE, COST = 12, 48, 105, 6, (80, 255, 220), 30, 3.0

    def __init__(self, *a, **k):
        super().__init__(*a, **k)
        self.cd = 1.2

    def think(self, dt, w):
        p = w.player
        d = math.hypot(p.x - self.x, p.y - self.y)
        a = ang_to(self.x, self.y, p.x, p.y)
        self.face = a
        side = math.sin(self.t * 0.8)
        if d < 220:
            mx, my = -math.cos(a), -math.sin(a)
        elif d > 380:
            mx, my = math.cos(a), math.sin(a)
        else:
            mx, my = -math.sin(a) * side, math.cos(a) * side
        self.vx, self.vy = mx * self.SPEED, my * self.SPEED
        self.cd -= dt
        if self.cd <= 0:
            self.cd = 2.2
            w.add_mine(self.x, self.y, 18 * self.dmg_scale)

    def draw(self, dst, cam, w):
        cx, cy = self.x - cam[0], self.y - cam[1]
        r = self.r
        c = self.body_color()
        pygame.draw.circle(dst, c, (int(cx), int(cy)), int(r), 3)
        _poly(dst, c, cx, cy, self.t * 2, [(r * 0.7, 0), (-r * 0.35, r * 0.6), (-r * 0.35, -r * 0.6)])


# ---------------------------------------------------------------- bosses
class Boss(Enemy):
    boss = True
    NAME = "BOSS"
    SCRAP = 40
    SCORE = 600

    def __init__(self, *a, **k):
        super().__init__(*a, **k)
        self.gen = None
        self.wait = 1.5
        self.rest = 1.2
        self.phase = 1
        self.intro = 2.0           # not damageable, roars, while the bar fills
        self.attack_no = 0

    def hurt(self, dmg, kx=0.0, ky=0.0):
        if self.intro > 0:
            return False
        return super().hurt(dmg, 0, 0)

    def pick_attack(self, w):
        raise NotImplementedError

    def move(self, dt, w):
        pass

    def think(self, dt, w):
        frac = self.hp / self.max_hp
        ph = 1 + (frac < 0.66) + (frac < 0.33)
        if ph != self.phase:
            self.phase = ph
            w.shake(10)
            w.audio_play("roar")
            w.particles.ring(self.x, self.y, self.COLOR, 160, 0.6)
            w.banner(f"{self.NAME} — PHASE {ph}")
        if self.intro > 0:
            self.intro -= dt
            self.vx = self.vy = 0.0
            return
        self.move(dt, w)
        if self.gen is None:
            self.rest -= dt
            if self.rest <= 0:
                self.attack_no += 1
                self.gen = self.pick_attack(w)
                self.wait = 0.0
        if self.gen is not None:
            self.wait -= dt
            if self.wait <= 0:
                try:
                    self.wait = next(self.gen)
                except StopIteration:
                    self.gen = None
                    self.rest = max(0.5, 1.5 - 0.3 * self.phase)

    # shared attack building blocks (generators yield the pause before their next step)
    def ring(self, w, n, speed, offset=0.0, gap=None, color=None, dmg=9):
        for i in range(n):
            a = offset + i * TAU / n
            if gap is not None and abs(((a - gap + math.pi) % TAU) - math.pi) < 0.32:
                continue
            w.spawn_enemy_bullet(self.x, self.y, a, speed, dmg * self.dmg_scale, color or self.COLOR, 5, 6.0)
        w.audio_play("plasma", 0.5)

    def aimed(self, w, count, spread, speed, dmg=9):
        a = ang_to(self.x, self.y, w.player.x, w.player.y)
        for i in range(count):
            off = (i - (count - 1) / 2) * spread
            w.spawn_enemy_bullet(self.x, self.y, a + off, speed, dmg * self.dmg_scale, self.COLOR, 5, 5.0)
        w.audio_play("pulse", 0.5)

    def draw_bar_color(self):
        return self.COLOR


class Warden(Boss):
    kind = "warden"
    NAME = "THE WARDEN"
    R, BASE_HP, SPEED, CONTACT, COLOR, COST = 36, 2400, 70, 14, (255, 90, 90), 0

    def move(self, dt, w):
        p = w.player
        a = ang_to(self.x, self.y, p.x, p.y)
        d = math.hypot(p.x - self.x, p.y - self.y)
        self.face = a
        want = 280
        k = 1 if d > want else -1
        s = self.SPEED * (1 + 0.25 * (self.phase - 1))
        self.vx = math.cos(a) * s * k * 0.6 - math.sin(a) * s * 0.5
        self.vy = math.sin(a) * s * k * 0.6 + math.cos(a) * s * 0.5
        if getattr(self, "slam", False):
            self.vx = self.vy = 0.0

    def pick_attack(self, w):
        opts = [self.a_rings, self.a_burst]
        if self.phase >= 2:
            opts.append(self.a_summon)
        if self.phase >= 3:
            opts.append(self.a_slam)
        return opts[(self.attack_no + w.rng.randrange(len(opts))) % len(opts)](w)

    def a_rings(self, w):
        for k in range(2 + self.phase):
            self.ring(w, 16 + 2 * self.phase, 190, offset=k * 0.18)
            yield 0.55

    def a_burst(self, w):
        for _ in range(3 + self.phase):
            self.aimed(w, 3 + self.phase, 0.16, 330)
            yield 0.28

    def a_summon(self, w):
        w.audio_play("roar", 0.6)
        for i in range(3):
            a = i * TAU / 3
            w.spawn_enemy("drone", self.x + math.cos(a) * 60, self.y + math.sin(a) * 60)
        yield 1.0

    def a_slam(self, w):
        self.slam = True
        for _ in range(2):
            w.add_hazard(w.player.x, w.player.y, 90, 0.9, 22 * self.dmg_scale, self.COLOR)
            w.audio_play("warn", 0.7)
            yield 1.05
        self.slam = False
        self.ring(w, 24, 230)
        yield 0.4

    def draw(self, dst, cam, w):
        cx, cy = self.x - cam[0], self.y - cam[1]
        r = self.r
        c = self.body_color()
        for i in range(6):
            a = self.t * 0.6 + i * TAU / 6
            pygame.draw.line(dst, (110, 40, 40), (cx, cy), (cx + math.cos(a) * (r + 16), cy + math.sin(a) * (r + 16)), 6)
            pygame.draw.circle(dst, c, (int(cx + math.cos(a) * (r + 16)), int(cy + math.sin(a) * (r + 16))), 7)
        pygame.draw.circle(dst, (50, 18, 22), (int(cx), int(cy)), int(r))
        pygame.draw.circle(dst, c, (int(cx), int(cy)), int(r), 5)
        pygame.draw.circle(dst, (255, 230, 200), (int(cx + math.cos(self.face) * 9), int(cy + math.sin(self.face) * 9)), 12)
        pygame.draw.circle(dst, (20, 0, 0), (int(cx + math.cos(self.face) * 12), int(cy + math.sin(self.face) * 12)), 6)
        if self.intro > 0:
            pygame.draw.circle(dst, (255, 255, 255), (int(cx), int(cy)), int(r + 10 + 10 * math.sin(self.t * 12)), 2)


class HiveQueen(Boss):
    kind = "queen"
    NAME = "THE HIVE QUEEN"
    R, BASE_HP, SPEED, CONTACT, COLOR, COST = 40, 3600, 65, 16, (130, 255, 110), 0

    def __init__(self, *a, **k):
        super().__init__(*a, **k)
        self.charge = None

    def move(self, dt, w):
        p = w.player
        a = ang_to(self.x, self.y, p.x, p.y)
        self.face = a
        if self.charge is not None:
            ca, t = self.charge
            self.vx, self.vy = math.cos(ca) * 640, math.sin(ca) * 640
            self.charge = (ca, t - dt)
            if t - dt <= 0:
                self.charge = None
            return
        d = math.hypot(p.x - self.x, p.y - self.y)
        s = self.SPEED * (1 + 0.3 * (self.phase - 1))
        k = 1 if d > 220 else -0.5
        self.vx, self.vy = math.cos(a) * s * k, math.sin(a) * s * k

    def pick_attack(self, w):
        opts = [self.a_brood, self.a_spit, self.a_charge]
        if self.phase >= 3:
            opts.append(self.a_rain)
        return opts[(self.attack_no + w.rng.randrange(len(opts))) % len(opts)](w)

    def a_brood(self, w):
        w.audio_play("roar", 0.6)
        for i in range(2 + self.phase):
            a = w.rng.uniform(0, TAU)
            w.spawn_enemy("splitter" if i % 2 == 0 and self.phase > 1 else "drone", self.x + math.cos(a) * 70, self.y + math.sin(a) * 70)
            yield 0.25
        yield 0.8

    def a_spit(self, w):
        for _ in range(2 + self.phase):
            self.aimed(w, 7, 0.17, 250, 8)
            yield 0.55

    def a_charge(self, w):
        p = w.player
        a = ang_to(self.x, self.y, p.x, p.y)
        w.add_beam(self.x, self.y, a, 0.9, 0.35, 70, 0, (255, 80, 80), telegraph_only=True)
        w.audio_play("warn", 0.7)
        self.vx = self.vy = 0.0
        yield 0.9
        self.charge = (a, 0.8)
        w.audio_play("roar", 0.6)
        yield 1.1

    def a_rain(self, w):
        for _ in range(7):
            p = w.player
            w.add_hazard(p.x + w.rng.uniform(-170, 170), p.y + w.rng.uniform(-130, 130), 62, 0.85, 16 * self.dmg_scale, self.COLOR)
            yield 0.3
        yield 0.5

    def draw(self, dst, cam, w):
        cx, cy = self.x - cam[0], self.y - cam[1]
        r = self.r
        c = self.body_color()
        for i in range(8):
            a = self.t * 1.2 + i * TAU / 8
            lx, ly = cx + math.cos(a) * (r + 6), cy + math.sin(a) * (r + 6)
            pygame.draw.line(dst, (40, 100, 40), (cx, cy), (lx + math.cos(a) * 14, ly + math.sin(a) * 14), 6)
        pygame.draw.ellipse(dst, (36, 70, 34), (cx - r, cy - r * 0.8, r * 2, r * 1.6))
        pygame.draw.ellipse(dst, c, (cx - r, cy - r * 0.8, r * 2, r * 1.6), 5)
        for sx in (-1, 1):
            pygame.draw.circle(dst, (255, 240, 120), (int(cx + math.cos(self.face) * 14 + sx * math.sin(self.face) * -10), int(cy + math.sin(self.face) * 14 + sx * math.cos(self.face) * 10)), 7)
        if self.charge is not None:
            pygame.draw.circle(dst, (255, 255, 255), (int(cx), int(cy)), int(r + 6), 3)
        if self.intro > 0:
            pygame.draw.circle(dst, (255, 255, 255), (int(cx), int(cy)), int(r + 10 + 10 * math.sin(self.t * 12)), 2)


class Singularity(Boss):
    kind = "singularity"
    NAME = "THE SINGULARITY"
    R, BASE_HP, SPEED, CONTACT, COLOR, COST = 38, 5600, 55, 18, (255, 70, 190), 0

    def __init__(self, *a, **k):
        super().__init__(*a, **k)
        self.pull = 0.0
        self.orbit = 0.0

    def move(self, dt, w):
        p = w.player
        self.face = ang_to(self.x, self.y, p.x, p.y)
        self.orbit += dt * (0.5 + 0.2 * self.phase)
        tx = w.width / 2 + math.cos(self.orbit) * 250
        ty = w.height / 2 + math.sin(self.orbit * 1.3) * 160
        a = ang_to(self.x, self.y, tx, ty)
        self.vx, self.vy = math.cos(a) * self.SPEED * 1.3, math.sin(a) * self.SPEED * 1.3
        if self.pull > 0:
            self.pull -= dt
            pa = ang_to(p.x, p.y, self.x, self.y)
            w.push_player(math.cos(pa) * 150, math.sin(pa) * 150, dt)

    def pick_attack(self, w):
        opts = [self.a_spiral, self.a_beams, self.a_gaps]
        if self.phase >= 2:
            opts.append(self.a_pull)
        return opts[(self.attack_no + w.rng.randrange(len(opts))) % len(opts)](w)

    def a_spiral(self, w):
        n = 36 + 10 * self.phase
        for i in range(n):
            for arm in range(2 if self.phase < 3 else 3):
                a = i * 0.29 + arm * TAU / (2 if self.phase < 3 else 3)
                w.spawn_enemy_bullet(self.x, self.y, a, 215, 8 * self.dmg_scale, self.COLOR, 5, 6.0)
            if i % 4 == 0:
                w.audio_play("pulse", 0.25)
            yield 0.07

    def a_beams(self, w):
        w.audio_play("warn", 0.8)
        base = w.rng.uniform(0, TAU)
        n = 3 + self.phase
        for i in range(n):
            w.add_beam(self.x, self.y, base + i * TAU / n, 1.1, 1.0, 26, 22 * self.dmg_scale, self.COLOR, rot=0.5 if self.phase > 1 else 0.28, follow=self)
        yield 2.4

    def a_gaps(self, w):
        for k in range(4 + self.phase):
            gap = ang_to(self.x, self.y, w.player.x, w.player.y)
            self.ring(w, 30, 175, gap=gap + w.rng.uniform(-0.2, 0.2))
            yield 0.75

    def a_pull(self, w):
        w.audio_play("roar", 0.7)
        self.pull = 3.0
        for _ in range(5):
            self.aimed(w, 5, 0.22, 290)
            yield 0.55

    def draw(self, dst, cam, w):
        cx, cy = self.x - cam[0], self.y - cam[1]
        r = self.r
        for i in range(3):
            a = self.t * (1.4 + i * 0.5)
            pygame.draw.ellipse(dst, (180, 60, 150), (cx - r - 16 + i * 5, cy - 8 - i * 4, 2 * r + 32 - i * 10, 16 + i * 8), 2)
        pygame.draw.circle(dst, (6, 0, 12), (int(cx), int(cy)), int(r))
        pygame.draw.circle(dst, self.body_color(), (int(cx), int(cy)), int(r), 4)
        pygame.draw.circle(dst, (255, 190, 245), (int(cx + math.cos(self.face) * 8), int(cy + math.sin(self.face) * 8)), 9)
        if self.pull > 0:
            pygame.draw.circle(dst, (255, 120, 220), (int(cx), int(cy)), int(r + 20 + 12 * math.sin(self.t * 14)), 1)
        if self.intro > 0:
            pygame.draw.circle(dst, (255, 255, 255), (int(cx), int(cy)), int(r + 10 + 10 * math.sin(self.t * 12)), 2)


ENEMY_TYPES: dict[str, type[Enemy]] = {c.kind: c for c in (Drone, Gunner, Charger, Splitter, Sniper, Turret, Layer, Warden, HiveQueen, Singularity)}
UNLOCK_SECTOR = {"drone": 1, "gunner": 1, "charger": 2, "splitter": 3, "sniper": 4, "turret": 5, "layer": 6}
REGULAR = ["drone", "gunner", "charger", "splitter", "sniper", "turret", "layer"]
BOSS_FOR = {4: "warden", 8: "queen", 12: "singularity"}


def boss_kind(sector: int) -> str | None:
    if sector % 4 != 0:
        return None
    return ["warden", "queen", "singularity"][(sector // 4 - 1) % 3]
