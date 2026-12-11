"""Roguelike perks (per run) and the Armory (permanent, bought with scrap)."""
from __future__ import annotations

import random
from dataclasses import dataclass, field
from typing import Callable

from . import config


@dataclass
class Stats:
    """Everything a perk or an Armory level can change. Recomputed from scratch, so stacking can never drift."""
    max_hp: float = 100.0
    speed: float = 255.0
    dmg_mult: float = 1.0
    rate_mult: float = 1.0
    dash_cooldown: float = 1.5
    crit_chance: float = 0.05
    crit_mult: float = 2.0
    pierce: int = 0
    extra_pellets: int = 0
    proj_speed: float = 1.0
    magnet: float = 90.0
    lifesteal: float = 0.0          # hp per kill
    explosive: float = 0.0          # splash radius added to normal bullets
    ricochet: int = 0
    regen: float = 0.0              # hp per second
    armor: float = 0.0              # fraction of damage ignored
    chain: int = 0                  # extra arc jumps
    scrap_mult: float = 1.0
    dash_blast: bool = False


@dataclass(frozen=True)
class Perk:
    id: str
    name: str
    desc: str
    color: tuple
    max_stacks: int
    apply: Callable[[Stats], None] = field(compare=False)
    rarity: int = 1   # relative weight


def _p(id, name, desc, color, max_stacks, fn, rarity=3):
    return Perk(id, name, desc, color, max_stacks, fn, rarity)


PERKS: dict[str, Perk] = {p.id: p for p in [
    _p("dmg", "Overcharged Cells", "+18% weapon damage", config.RED, 6, lambda s: setattr(s, "dmg_mult", s.dmg_mult + 0.18)),
    _p("rate", "Cyclic Feed", "+14% fire rate", config.AMBER, 6, lambda s: setattr(s, "rate_mult", s.rate_mult + 0.14)),
    _p("hp", "Reinforced Hull", "+25 max hull, heal 25", config.GREEN, 6, lambda s: setattr(s, "max_hp", s.max_hp + 25)),
    _p("speed", "Ion Thrusters", "+8% move speed", config.CYAN, 5, lambda s: setattr(s, "speed", s.speed * 1.08)),
    _p("dash", "Flux Capacitor", "Dash recharges 18% faster", config.VIOLET, 4, lambda s: setattr(s, "dash_cooldown", s.dash_cooldown * 0.82)),
    _p("crit", "Targeting Matrix", "+9% crit chance, crits hit harder", config.AMBER, 5, lambda s: (setattr(s, "crit_chance", s.crit_chance + 0.09), setattr(s, "crit_mult", s.crit_mult + 0.15))),
    _p("pierce", "Phase Rounds", "Shots pierce +1 enemy", config.VIOLET, 3, lambda s: setattr(s, "pierce", s.pierce + 1), 2),
    _p("multi", "Split Chamber", "+1 projectile per shot", config.CYAN, 3, lambda s: setattr(s, "extra_pellets", s.extra_pellets + 1), 2),
    _p("velocity", "Mass Driver", "+18% projectile speed", config.WHITE, 3, lambda s: setattr(s, "proj_speed", s.proj_speed + 0.18)),
    _p("magnet", "Tractor Field", "Pickups fly to you from further away", config.GREEN, 3, lambda s: setattr(s, "magnet", s.magnet + 80)),
    _p("vamp", "Siphon Core", "Heal 2 hull per kill", config.RED, 4, lambda s: setattr(s, "lifesteal", s.lifesteal + 2), 2),
    _p("boom", "Volatile Rounds", "Shots explode on impact", config.AMBER, 3, lambda s: setattr(s, "explosive", s.explosive + 34), 2),
    _p("bounce", "Mirror Shell", "Shots ricochet off walls once more", config.CYAN, 3, lambda s: setattr(s, "ricochet", s.ricochet + 1), 2),
    _p("regen", "Nanite Swarm", "Regenerate 1.5 hull per second", config.GREEN, 4, lambda s: setattr(s, "regen", s.regen + 1.5), 2),
    _p("armor", "Ablative Plating", "Take 10% less damage", config.GREY, 4, lambda s: setattr(s, "armor", min(0.6, s.armor + 0.10))),
    _p("chain", "Arc Amplifier", "Arc weapons chain +2 targets", config.VIOLET, 3, lambda s: setattr(s, "chain", s.chain + 2), 1),
    _p("scrap", "Salvage Drones", "+30% scrap from everything", config.AMBER, 3, lambda s: setattr(s, "scrap_mult", s.scrap_mult + 0.3), 1),
    _p("blast", "Shockwave Dash", "Dashing releases a damaging shockwave", config.RED, 1, lambda s: setattr(s, "dash_blast", True), 1),
]}


@dataclass(frozen=True)
class ArmoryItem:
    id: str
    name: str
    desc: str
    base_cost: int
    growth: float
    max_level: int
    apply: Callable[[Stats, int], None] = field(compare=False)

    def cost(self, level: int) -> int:
        return int(self.base_cost * self.growth ** level)


ARMORY: list[ArmoryItem] = [
    ArmoryItem("a_hp", "Hull Plating", "+10 starting hull per level", 60, 1.5, 5, lambda s, n: setattr(s, "max_hp", s.max_hp + 10 * n)),
    ArmoryItem("a_dmg", "Weapon Tuning", "+6% damage per level", 80, 1.55, 5, lambda s, n: setattr(s, "dmg_mult", s.dmg_mult + 0.06 * n)),
    ArmoryItem("a_speed", "Servo Upgrade", "+3% move speed per level", 70, 1.5, 4, lambda s, n: setattr(s, "speed", s.speed * (1 + 0.03 * n))),
    ArmoryItem("a_scrap", "Salvage Contract", "+10% scrap per level", 90, 1.6, 4, lambda s, n: setattr(s, "scrap_mult", s.scrap_mult + 0.10 * n)),
    ArmoryItem("a_dash", "Dash Coil", "-6% dash cooldown per level", 100, 1.6, 3, lambda s, n: setattr(s, "dash_cooldown", s.dash_cooldown * (1 - 0.06 * n))),
]

WEAPON_UNLOCKS = {            # weapon id -> scrap cost
    "plasma": 220,
    "rail": 380,
}


def build_stats(perks: dict[str, int], armory: dict[str, int]) -> Stats:
    s = Stats()
    for item in ARMORY:
        lv = armory.get(item.id, 0)
        if lv:
            item.apply(s, lv)
    for pid, n in perks.items():
        perk = PERKS.get(pid)
        if perk:
            for _ in range(n):
                perk.apply(s)
    return s


def offer(perks: dict[str, int], rng: random.Random, n: int = 3, weapons_available: list[str] | None = None, owned: list[str] | None = None) -> list[tuple[str, str]]:
    """Cards for the between-sector screen: [('perk'|'weapon', id)]. Never offers a maxed perk or an owned weapon."""
    pool: list[tuple[str, str, int]] = []
    for p in PERKS.values():
        if perks.get(p.id, 0) < p.max_stacks:
            pool.append(("perk", p.id, p.rarity))
    for w in (weapons_available or []):
        if w not in (owned or []):
            pool.append(("weapon", w, 2))
    out: list[tuple[str, str]] = []
    pool = list(pool)
    while pool and len(out) < n:
        total = sum(x[2] for x in pool)
        r = rng.uniform(0, total)
        acc = 0.0
        for i, (kind, ident, wt) in enumerate(pool):
            acc += wt
            if r <= acc:
                out.append((kind, ident))
                pool.pop(i)
                break
    return out
