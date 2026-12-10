"""Weapon definitions and the firing logic. Firing needs the world (bullets, enemies, walls), passed in as `w`."""
from __future__ import annotations

import math
from dataclasses import dataclass

from . import config


@dataclass(frozen=True)
class WeaponDef:
    id: str
    name: str
    color: tuple
    desc: str
    kind: str           # bullet | spread | rail | arc | plasma
    damage: float
    cooldown: float
    speed: float = 700.0
    spread: float = 2.0     # degrees
    pellets: int = 1
    life: float = 1.0
    radius: float = 4.0
    aoe: float = 0.0
    sfx: str = "pulse"
    auto: bool = True


WEAPONS: dict[str, WeaponDef] = {d.id: d for d in [
    WeaponDef("pulse", "Pulse Rifle", config.CYAN, "Reliable rapid-fire bolts", "bullet", 9, 0.11, 780, 2.5, 1, 0.95, 4, 0, "pulse"),
    WeaponDef("scatter", "Scatter Cannon", config.AMBER, "Seven pellets, brutal up close", "spread", 7.5, 0.62, 650, 25, 7, 0.36, 4, 0, "scatter"),
    WeaponDef("arc", "Arc Projector", config.VIOLET, "Lightning that chains between enemies", "arc", 11, 0.15, 0, 0, 1, 0, 0, 0, "arc"),
    WeaponDef("plasma", "Plasma Launcher", config.GREEN, "Slow orbs that burst in a blast", "plasma", 30, 0.85, 430, 1, 1, 1.6, 8, 85, "plasma"),
    WeaponDef("rail", "Rail Lance", config.RED, "Piercing beam through everything", "rail", 72, 1.05, 0, 0, 1, 0, 0, 0, "rail"),
]}


class Weapon:
    __slots__ = ("d", "cd")

    def __init__(self, wid: str):
        self.d = WEAPONS[wid]
        self.cd = 0.0

    def update(self, dt: float):
        if self.cd > 0:
            self.cd -= dt

    def ready(self) -> bool:
        return self.cd <= 0


def fire(weapon: Weapon, stats, w, x: float, y: float, ang: float, rng) -> bool:
    """Shoot `weapon` from (x, y) at angle `ang`. Returns True when a shot was released."""
    if not weapon.ready():
        return False
    d = weapon.d
    weapon.cd = d.cooldown / stats.rate_mult
    base = d.damage * stats.dmg_mult
    mx, my = x + math.cos(ang) * 20, y + math.sin(ang) * 20   # muzzle
    w.audio_play(d.sfx)
    w.muzzle(mx, my, d.color, ang)

    def crit_roll() -> tuple[float, bool]:
        if rng.random() < stats.crit_chance:
            return base * stats.crit_mult, True
        return base, False

    if d.kind in ("bullet", "spread", "plasma"):
        n = d.pellets + stats.extra_pellets
        spread = math.radians(d.spread)
        for i in range(n):
            if d.kind == "spread" or (d.kind == "bullet" and n > 1):
                spread_w = math.radians(max(d.spread, 9 if d.kind == "bullet" else 0))
                off = (i - (n - 1) / 2) * (spread_w / max(1, n - 1)) * 2 if n > 1 else 0
                off += rng.uniform(-1, 1) * (spread * 0.35 if d.kind == "spread" else math.radians(1.2))
            else:
                off = rng.uniform(-1, 1) * spread
            dmg, crit = crit_roll()
            if d.kind == "plasma" and n > 1:
                dmg *= 0.75
            speed = d.speed * stats.proj_speed * (rng.uniform(0.9, 1.1) if d.kind == "spread" else 1.0)
            a = ang + off
            w.spawn_player_bullet(mx, my, a, speed, dmg, d.radius, d.life, d.color, pierce=stats.pierce, crit=crit,
                                  aoe=max(d.aoe, stats.explosive), bounce=stats.ricochet, big=d.kind == "plasma")
        return True

    if d.kind == "rail":
        dmg, crit = crit_roll()
        w.fire_rail(mx, my, ang, dmg, crit, d.color)
        return True

    if d.kind == "arc":
        dmg, crit = crit_roll()
        w.fire_arc(mx, my, ang, dmg, crit, d.color, jumps=3 + stats.chain)
        return True
    return False
