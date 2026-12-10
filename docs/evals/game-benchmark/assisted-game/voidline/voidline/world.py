"""One sector: arena, obstacles, waves, projectiles, hazards, pickups, and everything that happens in them."""
from __future__ import annotations

import math
import random
from dataclasses import dataclass

import pygame

from . import config, gfx
from .config import H, W, WORLD_H, WORLD_W
from .enemies import BOSS_FOR, ENEMY_TYPES, REGULAR, UNLOCK_SECTOR, boss_kind
from .entities import Bullet, Pickup, Player, ray_rect, seg_point_dist
from .weapons import fire

TAU = math.tau


@dataclass(frozen=True)
class Biome:
    name: str
    floor: tuple
    line: tuple
    accent: tuple
    ambient: tuple
    wall: tuple
    music: str


BIOMES = [
    Biome("DERELICT HANGAR", (16, 22, 36), (30, 44, 70), (0, 200, 255), (70, 80, 118), (40, 56, 86), "biome0"),
    Biome("BIO-FORGE", (12, 28, 22), (26, 62, 46), (110, 255, 140), (58, 94, 74), (34, 74, 56), "biome1"),
    Biome("CORE NEXUS", (30, 14, 26), (70, 28, 50), (255, 80, 150), (96, 58, 76), (82, 34, 60), "biome2"),
]


def biome_for(sector: int) -> Biome:
    return BIOMES[((sector - 1) // config.SECTORS_PER_BIOME) % len(BIOMES)]


def scaling(sector: int) -> tuple[float, float]:
    """(enemy hull multiplier, enemy damage multiplier) for a sector number. Endless sectors keep climbing."""
    loops = max(0, (sector - 1) // config.FINAL_SECTOR)
    hp = 1.0 + 0.15 * (sector - 1) + 0.35 * loops
    dm = 1.0 + 0.035 * (sector - 1) + 0.15 * loops
    return hp, dm


def plan_waves(sector: int, rng: random.Random) -> list[list[str]]:
    """Waves for a regular sector: three groups bought from a budget with the kinds unlocked so far."""
    budget = 30 + 8.5 * sector
    kinds = [k for k in REGULAR if UNLOCK_SECTOR[k] <= sector]
    fractions = (0.30, 0.34, 0.36)
    waves = []
    for f in fractions:
        left = budget * f
        wave: list[str] = []
        guard = 0
        while left > 0.9 and guard < 60:
            guard += 1
            k = rng.choice(kinds)
            if k == "drone" and rng.random() < 0.35:   # drones come in swarms
                n = rng.randint(3, 6)
                wave += ["drone"] * n
                left -= n * ENEMY_TYPES["drone"].COST * 0.7
                continue
            cost = ENEMY_TYPES[k].COST
            if cost > left + 0.8:
                continue
            wave.append(k)
            left -= cost
        waves.append(wave)
    return waves


def plan_boss_adds(sector: int, rng: random.Random) -> list[str]:
    kinds = [k for k in ("drone", "gunner", "charger", "sniper") if UNLOCK_SECTOR[k] <= sector]
    return [rng.choice(kinds) for _ in range(min(8, 3 + sector // 2))]


class Spawner:
    __slots__ = ("t", "kind", "x", "y", "mini", "kx", "ky", "total")

    def __init__(self, t, kind, x, y, mini=False, kx=0.0, ky=0.0):
        self.t = self.total = t
        self.kind, self.x, self.y, self.mini, self.kx, self.ky = kind, x, y, mini, kx, ky


class World:
    def __init__(self, sector: int, player: Player, rng: random.Random, audio, particles: gfx.Particles, shake_enabled: bool = True):
        self.sector = sector
        self.player = player
        self.rng = rng
        self.audio = audio
        self.particles = particles
        self.shake_enabled = shake_enabled
        self.width, self.height = WORLD_W, WORLD_H
        self.biome = biome_for(sector)
        self.hp_scale, self.dmg_scale = scaling(sector)
        self.boss_kind = boss_kind(sector)
        self.time = 0.0
        self.intro = 2.4
        self.enemies: list = []
        self.spawners: list[Spawner] = []
        self.bullets: list[Bullet] = []      # the player's
        self.ebullets: list[Bullet] = []
        self.pickups: list[Pickup] = []
        self.mines: list[list] = []          # [x, y, dmg, age]
        self.hazards: list[list] = []        # [x, y, r, delay, dmg, color, t, fired]
        self.beams: list[list] = []          # [x, y, ang, delay, dur, width, dmg, color, rot, t, follow, telegraph_only]
        self.fx: list[list] = []             # [points, color, life, maxlife, width]
        self.flashes: list[list] = []        # [x, y, radius, color, life, maxlife]
        self.obstacles: list[pygame.Rect] = []
        self.shake_amt = 0.0
        self.hurt_flash = 0.0
        self.slow_t = 0.0
        self.banner_text = ""
        self.banner_t = 0.0
        self.score = 0
        self.kills = 0
        self.scrap = 0
        self.combo = 0
        self.combo_t = 0.0
        self.best_combo = 0
        self.cleared = False
        self.clear_t = 0.0
        self.boss = None
        self.boss_dead = False
        self.over = False
        self.waves: list[list[str]] = []
        self.wave_i = 0
        self.wave_t = 0.0
        self.wave_total = 3
        self.adds_t = 0.0
        self._grid: dict = {}
        self._lighting: gfx.Lighting | None = None
        self._cam = (0.0, 0.0)
        self.events: list[str] = []          # one-shot notices for the scene ("boss_dead", "clear", ...)
        self._make_arena()
        self.floor = gfx.make_floor((self.width, self.height), self.biome.floor, self.biome.line, self.biome.accent, random.Random(sector * 7919))
        if self.boss_kind:
            self.waves = [[self.boss_kind]]
            self.wave_total = 1
        else:
            self.waves = plan_waves(sector, rng)
            self.wave_total = len(self.waves)

    # ------------------------------------------------------------ setup
    def _make_arena(self):
        rng = self.rng
        n = 3 if self.boss_kind else 6 + self.sector // 2
        cx, cy = self.width / 2, self.height / 2
        tries = 0
        while len(self.obstacles) < n and tries < 400:
            tries += 1
            wd, ht = rng.randint(70, 190), rng.randint(50, 130)
            x, y = rng.randint(90, self.width - 90 - wd), rng.randint(90, self.height - 90 - ht)
            rc = pygame.Rect(x, y, wd, ht)
            if rc.inflate(260, 260).collidepoint(cx, cy):
                continue
            if any(rc.inflate(120, 120).colliderect(o) for o in self.obstacles):
                continue
            self.obstacles.append(rc)

    def free_spot(self, min_dist: float = 330, margin: float = 70, radius: float = 20) -> tuple[float, float]:
        rng = self.rng
        px, py = self.player.x, self.player.y
        for _ in range(60):
            x, y = rng.uniform(margin, self.width - margin), rng.uniform(margin, self.height - margin)
            if math.hypot(x - px, y - py) < min_dist:
                continue
            if any(o.inflate(radius * 2, radius * 2).collidepoint(x, y) for o in self.obstacles):
                continue
            return x, y
        return self.width / 2 + rng.uniform(-100, 100), self.height / 2 + rng.uniform(-100, 100)

    # ------------------------------------------------------------ services used by enemies, weapons and the scene
    def audio_play(self, name, vol=1.0):
        self.audio.play(name, vol)

    def shake(self, amt: float):
        if self.shake_enabled:
            self.shake_amt = min(18.0, max(self.shake_amt, amt))

    def banner(self, text: str, t: float = 2.4):
        self.banner_text, self.banner_t = text, t

    def light(self, x, y, r, color, power=1.6):
        if self._lighting is not None:
            self._lighting.add((x - self._cam[0], y - self._cam[1]), r, color, power)

    def muzzle(self, x, y, color, ang):
        self.particles.spark(x, y, color, 3, 160, 0.12, 2)
        self.flashes.append([x, y, 55, color, 0.07, 0.07])

    def separation(self, e) -> tuple[float, float]:
        cs = 48
        cx, cy = int(e.x // cs), int(e.y // cs)
        sx = sy = 0.0
        for gx in (cx - 1, cx, cx + 1):
            for gy in (cy - 1, cy, cy + 1):
                for o in self._grid.get((gx, gy), ()):
                    if o is e:
                        continue
                    dx, dy = e.x - o.x, e.y - o.y
                    d = math.hypot(dx, dy)
                    lim = e.r + o.r + 6
                    if 0 < d < lim:
                        k = (lim - d) / lim
                        sx += dx / d * k
                        sy += dy / d * k
        return sx, sy

    def spawn_enemy_bullet(self, x, y, ang, speed, dmg, color, r=5, life=4.0):
        self.ebullets.append(Bullet(x, y, ang, speed, dmg, r, life, color, False))

    def spawn_player_bullet(self, x, y, ang, speed, dmg, r, life, color, pierce=0, crit=False, aoe=0.0, bounce=0, big=False):
        self.bullets.append(Bullet(x, y, ang, speed, dmg, r, life, color, True, pierce, crit, aoe, bounce, big))

    def spawn_enemy(self, kind, x, y, mini=False, instant=False, kx=0.0, ky=0.0):
        cls = ENEMY_TYPES[kind]
        if instant:
            e = cls(x, y, self.hp_scale, self.dmg_scale, mini)
            e.kx, e.ky = kx, ky
            self.enemies.append(e)
            return e
        self.spawners.append(Spawner(0.8 if not cls.boss else 1.2, kind, x, y, mini))
        return None

    def add_hazard(self, x, y, r, delay, dmg, color):
        self.hazards.append([x, y, r, delay, dmg, color, 0.0, False])

    def add_beam(self, x, y, ang, delay, dur, width, dmg, color, rot=0.0, follow=None, telegraph_only=False):
        self.beams.append([x, y, ang, delay, dur, width, dmg, color, rot, 0.0, follow, telegraph_only])

    def add_mine(self, x, y, dmg):
        self.mines.append([x, y, dmg, 0.0])

    def push_player(self, vx, vy, dt):
        self.player.x += vx * dt
        self.player.y += vy * dt

    def hurt_player(self, dmg, sx=None, sy=None):
        p = self.player
        if p.hurt(dmg):
            self.hurt_flash = 0.3
            self.shake(7)
            self.audio_play("hurt")
            self.particles.spark(p.x, p.y, config.RED, 10, 240, 0.4, 3)
            self.combo = 0
            if not p.alive:
                self.over = True
                self.particles.explosion(p.x, p.y, config.CYAN, 1.6)
                self.audio_play("bigboom")
                self.shake(16)
            return True
        return False

    # ------------------------------------------------------------ damage and death
    def damage_enemy(self, e, dmg, crit=False, kx=0.0, ky=0.0, silent=False):
        if not e.alive:
            return
        dead = e.hurt(dmg, kx, ky)
        if not silent:
            if crit:
                self.particles.number(e.x, e.y - e.r, str(int(dmg)), config.AMBER, 22)
                self.audio_play("crit", 0.7)
            else:
                self.audio_play("hit", 0.5)
                if dmg >= 25:
                    self.particles.number(e.x, e.y - e.r, str(int(dmg)), config.WHITE, 16)
            self.particles.spark(e.x, e.y, e.COLOR, 3, 150, 0.25, 2)
        if dead:
            self.kill_enemy(e)

    def kill_enemy(self, e):
        if not e.alive:
            return
        e.alive = False
        e.on_death(self)
        self.kills += 1
        self.player.kills += 1
        self.combo += 1
        self.combo_t = 3.2
        self.best_combo = max(self.best_combo, self.combo)
        mult = 1 + min(self.combo, 40) * 0.05
        self.score += int(e.SCORE * mult)
        st = self.player.stats
        n = e.SCRAP if not e.mini else 0
        if not e.mini and self.rng.random() < 0.35:
            n += 1
        for _ in range(int(n * (2 if e.boss else 1))):
            a = self.rng.uniform(0, TAU)
            s = self.rng.uniform(60, 200)
            self.pickups.append(Pickup(e.x, e.y, "scrap", 1, math.cos(a) * s, math.sin(a) * s))
        if e.boss or (self.rng.random() < (0.05 if e.mini else 0.08)):
            self.pickups.append(Pickup(e.x, e.y, "heal", 22 if not e.boss else 45, self.rng.uniform(-60, 60), self.rng.uniform(-60, 60)))
        if st.lifesteal:
            self.player.heal(st.lifesteal)
        big = e.boss
        self.particles.explosion(e.x, e.y, e.COLOR, 3.0 if big else (1.0 if e.r < 16 else 1.4))
        self.flashes.append([e.x, e.y, 150 if big else 90, e.COLOR, 0.25, 0.25])
        self.audio_play("bigboom" if big else ("explode" if e.r >= 16 else "kill"), 1.0 if big else 0.7)
        self.shake(14 if big else 3)
        if big:
            self.boss_dead = True
            self.slow_t = 1.4
            self.banner(f"{e.NAME} DESTROYED", 3.0)
            self.events.append("boss_dead")
            for o in self.enemies:
                if o is not e and o.alive:
                    o.alive = False
                    self.particles.explosion(o.x, o.y, o.COLOR, 0.8)
            self.spawners.clear()
            self.ebullets.clear()
            self.hazards.clear()
            self.beams.clear()

    def explode(self, x, y, radius, dmg, color=config.AMBER, friendly=True):
        self.particles.explosion(x, y, color, radius / 70)
        self.flashes.append([x, y, radius * 1.8, color, 0.2, 0.2])
        self.audio_play("explode", 0.8)
        self.shake(4 + radius / 40)
        if friendly:
            for e in list(self.enemies):
                if not e.alive:
                    continue
                d = math.hypot(e.x - x, e.y - y)
                if d < radius + e.r:
                    k = 1.0 - 0.5 * min(1.0, d / (radius + e.r))
                    a = math.atan2(e.y - y, e.x - x)
                    self.damage_enemy(e, dmg * k, False, math.cos(a) * 260, math.sin(a) * 260, silent=True)
        else:
            p = self.player
            if p.alive and math.hypot(p.x - x, p.y - y) < radius + p.R:
                self.hurt_player(dmg, x, y)

    # ------------------------------------------------------------ player weapons that are not projectiles
    def _first_wall(self, ox, oy, dx, dy, max_t) -> float:
        best = max_t
        for rc in self.obstacles:
            t = ray_rect(ox, oy, dx, dy, rc, best)
            if t is not None and t < best:
                best = t
        for t in ((0 - ox) / dx if dx < -1e-9 else None, (self.width - ox) / dx if dx > 1e-9 else None,
                  (0 - oy) / dy if dy < -1e-9 else None, (self.height - oy) / dy if dy > 1e-9 else None):
            if t is not None and 0 < t < best:
                best = t
        return best

    def fire_rail(self, x, y, ang, dmg, crit, color):
        dx, dy = math.cos(ang), math.sin(ang)
        length = self._first_wall(x, y, dx, dy, 1500)
        ex, ey = x + dx * length, y + dy * length
        for e in list(self.enemies):
            if e.alive and seg_point_dist(x, y, ex, ey, e.x, e.y) < e.r + 5:
                self.damage_enemy(e, dmg, crit, dx * 220, dy * 220)
        for m in list(self.mines):
            if seg_point_dist(x, y, ex, ey, m[0], m[1]) < 14:
                self.mines.remove(m)
                self.explode(m[0], m[1], 70, 0, config.AMBER, True)
        self.fx.append([[(x, y), (ex, ey)], color, 0.22, 0.22, 5])
        self.fx.append([[(x, y), (ex, ey)], config.WHITE, 0.1, 0.1, 2])
        self.particles.spark(ex, ey, color, 8, 260, 0.3, 3)
        self.shake(2.5)
        self.flashes.append([ex, ey, 60, color, 0.12, 0.12])

    def fire_arc(self, x, y, ang, dmg, crit, color, jumps=3):
        best, bd = None, 1e9
        for e in self.enemies:
            if not e.alive:
                continue
            d = math.hypot(e.x - x, e.y - y)
            if d > 380:
                continue
            da = abs(((math.atan2(e.y - y, e.x - x) - ang + math.pi) % TAU) - math.pi)
            if da < 0.5 and d < bd:
                best, bd = e, d
        pts = [(x, y)]
        if best is None:
            pts.append((x + math.cos(ang) * 190, y + math.sin(ang) * 190))
        else:
            hit = {best.id}
            cur = best
            self.damage_enemy(cur, dmg, crit, math.cos(ang) * 120, math.sin(ang) * 120)
            pts.append((cur.x, cur.y))
            for j in range(jumps):
                nxt, nd = None, 1e9
                for e in self.enemies:
                    if e.alive and e.id not in hit:
                        d = math.hypot(e.x - cur.x, e.y - cur.y)
                        if d < 190 and d < nd:
                            nxt, nd = e, d
                if nxt is None:
                    break
                hit.add(nxt.id)
                self.damage_enemy(nxt, dmg * 0.85 ** (j + 1), crit, 0, 0)
                pts.append((nxt.x, nxt.y))
                cur = nxt
        self.fx.append([pts, color, 0.12, 0.12, 3])

    # ------------------------------------------------------------ simulation
    def start_wave(self):
        wave = self.waves[self.wave_i]
        self.wave_i += 1
        self.wave_t = 0.0
        self.audio_play("roar" if self.boss_kind and self.wave_i == 1 else "spawn", 0.6)
        for i, kind in enumerate(wave):
            cls = ENEMY_TYPES[kind]
            if cls.boss:
                x, y = self.width / 2, self.height / 2 - 220
                if math.hypot(x - self.player.x, y - self.player.y) < 260:
                    x, y = self.width / 2, self.height / 2 + 220
                s = Spawner(1.4, kind, x, y)
                self.spawners.append(s)
                continue
            x, y = self.free_spot(radius=cls.R + 8)
            self.spawners.append(Spawner(0.8 + 0.07 * i, kind, x, y))

    def alive_count(self) -> int:
        return sum(1 for e in self.enemies if e.alive) + len(self.spawners)

    def update(self, dt: float, intent) -> None:
        p = self.player
        if self.slow_t > 0:
            self.slow_t -= dt
            dt *= 0.4
        self.time += dt
        self.banner_t = max(0.0, self.banner_t - dt)
        self.hurt_flash = max(0.0, self.hurt_flash - dt)
        self.shake_amt = max(0.0, self.shake_amt - 30 * dt)
        self.combo_t -= dt
        if self.combo_t <= 0:
            self.combo = 0

        # -- player
        if p.alive:
            if intent is not None:
                if intent.switch is not None:
                    p.switch(intent.switch)
                if intent.cycle:
                    p.cycle(intent.cycle)
                p.face = intent.aim
                if intent.dash and p.try_dash(*intent.move):
                    self.audio_play("dash")
                    self.shake(2)
                    if p.stats.dash_blast:
                        self.explode(p.x, p.y, 110, 40 * p.stats.dmg_mult, config.RED, True)
                p.update(dt, intent.move if intent else (0, 0), self)
                if intent.fire and self.intro <= 0 and p.dash_t <= 0:
                    if fire(p.weapon, p.stats, self, p.x, p.y, p.face, self.rng):
                        self.shake(0.8 if p.weapon.d.id == "pulse" else 2.0)
            else:
                p.update(dt, (0, 0), self)

        # -- waves
        self.intro -= dt
        if self.intro <= 0 and not self.cleared and not self.over:
            if self.wave_i == 0:
                self.start_wave()
            else:
                self.wave_t += dt
                if self.boss_kind:
                    if not self.boss_dead:
                        self.adds_t += dt
                        if self.adds_t > 26 and self.boss and self.boss.intro <= 0:
                            self.adds_t = 0
                            for kind in plan_boss_adds(self.sector, self.rng):
                                x, y = self.free_spot(250, radius=20)
                                self.spawners.append(Spawner(0.8, kind, x, y))
                            self.banner("REINFORCEMENTS", 1.8)
                elif self.wave_i < len(self.waves):
                    rest = self.alive_count()
                    prev = len(self.waves[self.wave_i - 1])
                    if rest <= max(2, int(prev * 0.25)) or self.wave_t > 24:
                        self.start_wave()
                        self.banner(f"WAVE {self.wave_i}/{len(self.waves)}", 1.6)

        # -- spawners
        for s in list(self.spawners):
            s.t -= dt
            if s.t <= 0:
                self.spawners.remove(s)
                e = self.spawn_enemy(s.kind, s.x, s.y, s.mini, instant=True, kx=s.kx, ky=s.ky)
                self.particles.spark(s.x, s.y, e.COLOR, 10, 200, 0.35, 2)
                self.particles.ring(s.x, s.y, e.COLOR, 40, 0.3)
                if e.boss:
                    self.boss = e
                    self.banner(e.NAME, 3.0)
                    self.audio_play("roar")
                    self.shake(8)

        # -- enemies
        self._grid = {}
        for e in self.enemies:
            if e.alive and not e.boss:
                self._grid.setdefault((int(e.x // 48), int(e.y // 48)), []).append(e)
        for e in self.enemies:
            if e.alive:
                e.update(dt, self)
        self.enemies = [e for e in self.enemies if e.alive]

        # -- player bullets
        for b in self.bullets:
            self._step_bullet(b, dt)
        self.bullets = [b for b in self.bullets if b.life > 0]
        # -- enemy bullets
        for b in self.ebullets:
            b.life -= dt
            b.x += b.vx * dt
            b.y += b.vy * dt
            if not (0 < b.x < self.width and 0 < b.y < self.height):
                b.life = 0
                continue
            if p.alive and abs(b.x - p.x) < b.r + p.R and abs(b.y - p.y) < b.r + p.R and math.hypot(b.x - p.x, b.y - p.y) < b.r + p.R:
                if self.hurt_player(b.dmg, b.x, b.y):
                    b.life = 0
                continue
            for rc in self.obstacles:
                if rc.collidepoint(b.x, b.y):
                    b.life = 0
                    self.particles.spark(b.x, b.y, b.color, 2, 90, 0.2, 2)
                    break
        self.ebullets = [b for b in self.ebullets if b.life > 0]

        # -- hazards, beams, mines
        self._update_hazards(dt)
        self._update_mines(dt)

        # -- pickups
        self._update_pickups(dt)

        # -- fx
        for f in self.fx:
            f[2] -= dt
        self.fx = [f for f in self.fx if f[2] > 0]
        for f in self.flashes:
            f[4] -= dt
        self.flashes = [f for f in self.flashes if f[4] > 0]

        # -- clear detection
        if not self.cleared and not self.over and self.intro <= 0:
            done_waves = self.wave_i >= len(self.waves)
            if done_waves and self.alive_count() == 0 and (not self.boss_kind or self.boss_dead):
                self.cleared = True
                self.clear_t = 0.0
                self.banner("SECTOR CLEAR", 2.4)
                self.audio_play("clear")
                self.ebullets.clear()
                self.events.append("clear")
        if self.cleared:
            self.clear_t += dt
            for pk in self.pickups:          # collect everything that is left
                pk.age = max(pk.age, 1.0)
                a = math.atan2(p.y - pk.y, p.x - pk.x)
                pk.vx, pk.vy = math.cos(a) * 520, math.sin(a) * 520

    def _step_bullet(self, b: Bullet, dt: float):
        b.life -= dt
        steps = max(1, int(math.hypot(b.vx, b.vy) * dt / 10))
        sdt = dt / steps
        if b.big or b.crit:
            b.trail.append((b.x, b.y))
            if len(b.trail) > 6:
                b.trail.pop(0)
        for _ in range(steps):
            b.x += b.vx * sdt
            b.y += b.vy * sdt
            # walls
            hit_wall = False
            if b.x < 0 or b.x > self.width:
                hit_wall, ax = True, "x"
            elif b.y < 0 or b.y > self.height:
                hit_wall, ax = True, "y"
            else:
                for rc in self.obstacles:
                    if rc.collidepoint(b.x, b.y):
                        hit_wall = True
                        ax = "x" if min(b.x - rc.left, rc.right - b.x) < min(b.y - rc.top, rc.bottom - b.y) else "y"
                        break
            if hit_wall:
                if b.bounce > 0:
                    b.bounce -= 1
                    if ax == "x":
                        b.vx = -b.vx
                        b.x += b.vx * sdt * 2
                    else:
                        b.vy = -b.vy
                        b.y += b.vy * sdt * 2
                    self.particles.spark(b.x, b.y, b.color, 3, 120, 0.2, 2)
                    b.hit.clear()
                else:
                    self._bullet_end(b)
                    return
            # mines
            for m in self.mines:
                if abs(m[0] - b.x) < 12 and abs(m[1] - b.y) < 12:
                    self.mines.remove(m)
                    self.explode(m[0], m[1], 80, 30 * self.player.stats.dmg_mult, config.AMBER, True)
                    self._bullet_end(b)
                    return
            # enemies
            for e in self.enemies:
                if not e.alive or e.id in b.hit:
                    continue
                rr = e.r + b.r
                if abs(e.x - b.x) < rr and abs(e.y - b.y) < rr and math.hypot(e.x - b.x, e.y - b.y) < rr:
                    mag = math.hypot(b.vx, b.vy) or 1
                    self.damage_enemy(e, b.dmg, b.crit, b.vx / mag * 120, b.vy / mag * 120)
                    b.hit.add(e.id)
                    if b.aoe:
                        self.explode(b.x, b.y, b.aoe, b.dmg * (0.6 if b.big else 0.35), b.color, True)
                        self._bullet_end(b, exploded=True)
                        return
                    if b.pierce > 0:
                        b.pierce -= 1
                        b.dmg *= 0.85
                    else:
                        self._bullet_end(b)
                        return
            if b.life <= 0:
                break

    def _bullet_end(self, b: Bullet, exploded=False):
        b.life = 0
        if b.aoe and not exploded:
            self.explode(b.x, b.y, b.aoe, b.dmg * (0.6 if b.big else 0.35), b.color, True)
        else:
            self.particles.spark(b.x, b.y, b.color, 3, 120, 0.2, 2)

    def _update_hazards(self, dt):
        p = self.player
        for h in self.hazards:
            h[6] += dt
            if not h[7] and h[6] >= h[3]:
                h[7] = True
                self.particles.explosion(h[0], h[1], h[5], 0.8)
                self.audio_play("explode", 0.5)
                self.shake(4)
                if p.alive and math.hypot(p.x - h[0], p.y - h[1]) < h[2] + p.R:
                    self.hurt_player(h[4], h[0], h[1])
        self.hazards = [h for h in self.hazards if h[6] < h[3] + 0.25]
        for bm in self.beams:
            bm[9] += dt
            if bm[10] is not None:
                bm[0], bm[1] = bm[10].x, bm[10].y
            if bm[9] > bm[3]:
                bm[2] += bm[8] * dt
                if not bm[11] and p.alive:
                    ex, ey = bm[0] + math.cos(bm[2]) * 1800, bm[1] + math.sin(bm[2]) * 1800
                    if seg_point_dist(bm[0], bm[1], ex, ey, p.x, p.y) < bm[5] / 2 + p.R:
                        self.hurt_player(bm[6], p.x, p.y)
        self.beams = [bm for bm in self.beams if bm[9] < bm[3] + bm[4]]

    def _update_mines(self, dt):
        p = self.player
        for m in list(self.mines):
            m[3] += dt
            if m[3] > 0.8 and (p.alive and math.hypot(p.x - m[0], p.y - m[1]) < 52 or m[3] > 9):
                self.mines.remove(m)
                self.explode(m[0], m[1], 85, m[2], config.AMBER, False)

    def _update_pickups(self, dt):
        p = self.player
        mag = p.stats.magnet
        for pk in self.pickups:
            pk.age += dt
            d = math.hypot(p.x - pk.x, p.y - pk.y)
            if p.alive and pk.age > 0.35 and d < mag:
                a = math.atan2(p.y - pk.y, p.x - pk.x)
                s = 380 + (mag - d) * 3
                pk.vx += (math.cos(a) * s - pk.vx) * min(1.0, 8 * dt)
                pk.vy += (math.sin(a) * s - pk.vy) * min(1.0, 8 * dt)
            else:
                k = max(0.0, 1 - 4 * dt)
                pk.vx *= k
                pk.vy *= k
            pk.x += pk.vx * dt
            pk.y += pk.vy * dt
            if p.alive and d < 20:
                pk.age = -1
                if pk.kind == "scrap":
                    n = max(1, round(pk.value * p.stats.scrap_mult))
                    self.scrap += n
                    self.score += 2
                    self.audio_play("pickup", 0.5)
                else:
                    p.heal(pk.value)
                    self.audio_play("heal", 0.7)
                    self.particles.number(p.x, p.y - 16, f"+{int(pk.value)}", config.GREEN, 18)
        self.pickups = [pk for pk in self.pickups if pk.age >= 0 and pk.age < 40]

    # ------------------------------------------------------------ drawing
    def camera(self, aim_world: tuple[float, float] | None = None, prev=None) -> tuple[float, float]:
        p = self.player
        tx = p.x - W / 2
        ty = p.y - H / 2
        if aim_world is not None:
            tx += (aim_world[0] - p.x) * 0.16
            ty += (aim_world[1] - p.y) * 0.16
        tx = min(max(tx, 0), self.width - W)
        ty = min(max(ty, 0), self.height - H)
        if prev is not None:
            tx = prev[0] + (tx - prev[0]) * 0.18
            ty = prev[1] + (ty - prev[1]) * 0.18
        return tx, ty

    def draw(self, dst: pygame.Surface, cam: tuple[float, float], lighting: gfx.Lighting, t: float) -> None:
        sx = sy = 0.0
        if self.shake_amt > 0:
            sx, sy = self.rng.uniform(-1, 1) * self.shake_amt, self.rng.uniform(-1, 1) * self.shake_amt
        cam = (cam[0] + sx, cam[1] + sy)
        self._cam = cam
        self._lighting = lighting
        dst.blit(self.floor, (0, 0), pygame.Rect(int(cam[0]), int(cam[1]), W, H))
        lighting.begin(self.biome.ambient)
        a = self.biome.accent
        # ground telegraphs
        for h in self.hazards:
            f = min(1.0, h[6] / h[3])
            col = h[5]
            if not h[7]:
                pygame.draw.circle(dst, (col[0] // 3, col[1] // 3, col[2] // 3), (int(h[0] - cam[0]), int(h[1] - cam[1])), int(h[2]), 0)
                pygame.draw.circle(dst, col, (int(h[0] - cam[0]), int(h[1] - cam[1])), int(h[2] * f), 2)
                pygame.draw.circle(dst, col, (int(h[0] - cam[0]), int(h[1] - cam[1])), int(h[2]), 2)
        for m in self.mines:
            armed = m[3] > 0.8
            c = (255, 80, 60) if armed and int(t * 8) % 2 else (200, 150, 40)
            pygame.draw.circle(dst, (30, 24, 16), (int(m[0] - cam[0]), int(m[1] - cam[1])), 9)
            pygame.draw.circle(dst, c, (int(m[0] - cam[0]), int(m[1] - cam[1])), 9, 3)
            self.light(m[0], m[1], 36, c)
        # obstacles
        for rc in self.obstacles:
            r = rc.move(-int(cam[0]), -int(cam[1]))
            if r.right < 0 or r.left > W or r.bottom < 0 or r.top > H:
                continue
            pygame.draw.rect(dst, (0, 0, 0), r.move(6, 8))
            pygame.draw.rect(dst, self.biome.wall, r)
            pygame.draw.rect(dst, tuple(min(255, v + 36) for v in self.biome.wall), (r.x, r.y, r.w, 6))
            pygame.draw.rect(dst, a, r, 2)
            for i in range(r.x + 12, r.right - 6, 28):
                pygame.draw.line(dst, tuple(v // 2 for v in a), (i, r.y + 12), (i, r.bottom - 8), 1)
            lc = tuple(v // 3 for v in a)
            self.light(rc.centerx, rc.centery, max(rc.w, rc.h) * 0.8, lc)
        for pk in self.pickups:
            x, y = pk.x - cam[0], pk.y - cam[1]
            bob = math.sin(pk.age * 6) * 2
            if pk.kind == "scrap":
                pygame.draw.polygon(dst, config.AMBER, [(x, y - 5 + bob), (x + 5, y + bob), (x, y + 5 + bob), (x - 5, y + bob)])
                self.light(pk.x, pk.y, 26, config.AMBER, 2)
            else:
                pygame.draw.circle(dst, (20, 60, 30), (int(x), int(y + bob)), 8)
                pygame.draw.rect(dst, config.GREEN, (x - 5, y - 1.5 + bob, 10, 3))
                pygame.draw.rect(dst, config.GREEN, (x - 1.5, y - 5 + bob, 3, 10))
                self.light(pk.x, pk.y, 36, config.GREEN, 2)
        for e in self.enemies:
            if -80 < e.x - cam[0] < W + 80 and -80 < e.y - cam[1] < H + 80:
                e.draw(dst, cam, self)
                e.light(self)
        p = self.player
        if p.alive:
            p.draw(dst, cam, t)
            self.light(p.x, p.y, 230, (210, 225, 255), 1.3)
            self.light(p.x + math.cos(p.face) * 60, p.y + math.sin(p.face) * 60, 150, p.weapon.d.color, 1.8)
        for f in self.flashes:
            self.light(f[0], f[1], f[2], f[3], 1.5)
        for b in self.bullets:
            self.light(b.x, b.y, 40 if b.big else 26, b.color, 2)
        for b in self.ebullets:
            self.light(b.x, b.y, 26, b.color, 2)
        lighting.apply(dst)

        # -- emissive layer, drawn after lighting so it stays bright
        for s in self.spawners:
            f = 1 - s.t / s.total
            col = ENEMY_TYPES[s.kind].COLOR
            r = int(10 + 26 * (1 - f))
            pygame.draw.circle(dst, col, (int(s.x - cam[0]), int(s.y - cam[1])), r, 2)
            gfx.draw_glow(dst, (s.x - cam[0], s.y - cam[1]), 40, tuple(int(c * f * 0.6) for c in col))
        for h in self.hazards:
            if h[7]:
                gfx.draw_glow(dst, (h[0] - cam[0], h[1] - cam[1]), h[2] * 1.5, tuple(int(c * 0.7) for c in h[5]))
        for bm in self.beams:
            x, y, ang = bm[0] - cam[0], bm[1] - cam[1], bm[2]
            ex, ey = x + math.cos(ang) * 1800, y + math.sin(ang) * 1800
            if bm[9] < bm[3]:
                pygame.draw.line(dst, bm[7], (x, y), (ex, ey), 1 if int(t * 16) % 2 else 2)
            elif not bm[11]:
                pygame.draw.line(dst, bm[7], (x, y), (ex, ey), int(bm[5]))
                pygame.draw.line(dst, config.WHITE, (x, y), (ex, ey), max(2, int(bm[5] / 3)))
        for m in self.mines:
            if m[3] > 0.8 and int(t * 8) % 2:
                gfx.draw_glow(dst, (m[0] - cam[0], m[1] - cam[1]), 34, (140, 30, 20))
        for b in self.bullets:
            x, y = b.x - cam[0], b.y - cam[1]
            if not (-30 < x < W + 30 and -30 < y < H + 30):
                continue
            for i, (tx, ty) in enumerate(b.trail):
                pygame.draw.circle(dst, b.color, (int(tx - cam[0]), int(ty - cam[1])), max(1, int(b.r * (i + 1) / (len(b.trail) + 1))))
            gfx.draw_glow(dst, (x, y), b.r * 4, b.color)
            pygame.draw.circle(dst, config.WHITE if b.crit else (255, 255, 255), (int(x), int(y)), max(2, int(b.r * 0.7)))
        for b in self.ebullets:
            x, y = b.x - cam[0], b.y - cam[1]
            if not (-30 < x < W + 30 and -30 < y < H + 30):
                continue
            gfx.draw_glow(dst, (x, y), b.r * 4, b.color)
            pygame.draw.circle(dst, (255, 255, 255), (int(x), int(y)), max(2, int(b.r * 0.55)))
        for pts, col, life, maxlife, width in self.fx:
            f = life / maxlife
            shifted = [(px - cam[0], py - cam[1]) for px, py in pts]
            if len(shifted) > 2 or width <= 3:     # lightning: jitter the middle
                jag = [shifted[0]]
                for (x1, y1), (x2, y2) in zip(shifted, shifted[1:]):
                    for k in range(1, 5):
                        u = k / 5
                        jag.append((x1 + (x2 - x1) * u + self.rng.uniform(-6, 6), y1 + (y2 - y1) * u + self.rng.uniform(-6, 6)))
                    jag.append((x2, y2))
                shifted = jag
            pygame.draw.lines(dst, col, False, shifted, max(1, int(width * f)))
            pygame.draw.lines(dst, config.WHITE, False, shifted, 1)
        self.particles.draw(dst, cam, None)
        if self.hurt_flash > 0:
            vign = pygame.Surface((W, H), pygame.SRCALPHA)
            vign.fill((255, 0, 0, int(110 * self.hurt_flash / 0.3)))
            dst.blit(vign, (0, 0))
