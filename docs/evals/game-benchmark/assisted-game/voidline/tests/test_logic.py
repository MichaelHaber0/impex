from . import _env  # noqa: F401
import math
import random
import unittest

import pygame

from voidline import config, gfx
from voidline.audio import Audio
from voidline.config import H, W, WORLD_H, WORLD_W
from voidline.controls import Intent
from voidline.enemies import ENEMY_TYPES, REGULAR, UNLOCK_SECTOR, boss_kind
from voidline.entities import Player, push_out, ray_rect, seg_point_dist
from voidline.upgrades import ARMORY, PERKS, build_stats, offer
from voidline.weapons import WEAPONS, Weapon, fire
from voidline.world import World, biome_for, plan_waves, scaling


def setUpModule():
    pygame.init()
    pygame.display.set_mode((W, H))


def make_world(sector=1, seed=1, perks=None, weapons=("pulse",)):
    rng = random.Random(seed)
    stats = build_stats(perks or {}, {})
    player = Player(WORLD_W / 2, WORLD_H / 2, stats, list(weapons))
    w = World(sector, player, rng, Audio(enabled=False), gfx.Particles(rng))
    w.intro = 1e9          # no automatic waves: each test places what it needs
    w.obstacles.clear()
    return w


def add_enemy(w, kind, x, y, **kw):
    e = ENEMY_TYPES[kind](x, y, w.hp_scale, w.dmg_scale, **kw)
    w.enemies.append(e)
    return e


def run(w, seconds, intent=None, dt=1 / 60):
    for _ in range(int(seconds / dt)):
        w.update(dt, intent)


class GeometryTests(unittest.TestCase):
    def test_push_out_moves_circle_out_of_rect(self):
        rc = pygame.Rect(100, 100, 100, 100)
        x, y, hit = push_out(95, 150, 10, [rc])
        self.assertTrue(hit)
        self.assertLessEqual(x, 90.001)
        x, y, hit = push_out(150, 150, 10, [rc])    # centre inside: leaves by the nearest side
        self.assertTrue(hit)
        self.assertFalse(rc.inflate(-1, -1).collidepoint(x, y))

    def test_ray_and_segment_distance(self):
        rc = pygame.Rect(200, -10, 20, 20)
        self.assertAlmostEqual(ray_rect(0, 0, 1, 0, rc, 1000), 200)
        self.assertIsNone(ray_rect(0, 100, 1, 0, rc, 1000))
        self.assertAlmostEqual(seg_point_dist(0, 0, 10, 0, 5, 3), 3)
        self.assertAlmostEqual(seg_point_dist(0, 0, 10, 0, 20, 0), 10)


class WeaponTests(unittest.TestCase):
    def test_pulse_respects_cooldown_and_fire_rate_perk(self):
        w = make_world()
        s = w.player.stats
        wp = Weapon("pulse")
        self.assertTrue(fire(wp, s, w, 100, 100, 0, w.rng))
        self.assertFalse(fire(wp, s, w, 100, 100, 0, w.rng))     # cooling down
        base = wp.cd
        fast = build_stats({"rate": 3}, {})
        wp2 = Weapon("pulse")
        fire(wp2, fast, w, 100, 100, 0, w.rng)
        self.assertLess(wp2.cd, base)

    def test_scatter_fires_pellets_and_multishot_adds_one(self):
        w = make_world()
        fire(Weapon("scatter"), w.player.stats, w, 400, 400, 0, w.rng)
        self.assertEqual(len(w.bullets), 7)
        w.bullets.clear()
        fire(Weapon("scatter"), build_stats({"multi": 2}, {}), w, 400, 400, 0, w.rng)
        self.assertEqual(len(w.bullets), 9)

    def test_bullet_kills_enemy_and_drops_scrap(self):
        w = make_world()
        e = add_enemy(w, "turret", 500, 500)      # immobile: the shot cannot miss by geometry
        fire(Weapon("pulse"), w.player.stats, w, 300, 500, 0, random.Random(1))
        for _ in range(60):
            w.update(1 / 60, None)
        self.assertLess(e.hp, e.max_hp)
        e.hp = 1
        fire(Weapon("pulse"), w.player.stats, w, 300, 500, 0, random.Random(1))
        run(w, 1.0)
        self.assertFalse(e.alive)
        self.assertEqual(w.kills, 1)

    def test_rail_pierces_everything_on_the_line_but_not_behind(self):
        w = make_world()
        a, b, c = add_enemy(w, "gunner", 600, 500), add_enemy(w, "gunner", 800, 500), add_enemy(w, "gunner", 200, 500)
        w.player.x, w.player.y = 400, 500
        before = (a.hp, b.hp, c.hp)
        fire(Weapon("rail"), w.player.stats, w, 400, 500, 0.0, w.rng)
        self.assertLess(a.hp, before[0])
        self.assertLess(b.hp, before[1])
        self.assertEqual(c.hp, before[2])

    def test_rail_is_stopped_by_walls(self):
        w = make_world()
        w.obstacles.append(pygame.Rect(650, 400, 40, 200))
        b = add_enemy(w, "gunner", 900, 500)
        fire(Weapon("rail"), w.player.stats, w, 400, 500, 0.0, w.rng)
        self.assertEqual(b.hp, b.max_hp)

    def test_arc_chains_between_nearby_enemies(self):
        w = make_world()
        es = [add_enemy(w, "gunner", 500 + i * 90, 500) for i in range(3)]
        fire(Weapon("arc"), w.player.stats, w, 400, 500, 0.0, w.rng)
        self.assertTrue(all(e.hp < e.max_hp for e in es))

    def test_plasma_explodes_and_hurts_neighbours(self):
        w = make_world()
        a, b = add_enemy(w, "turret", 600, 500), add_enemy(w, "turret", 650, 540)
        fire(Weapon("plasma"), w.player.stats, w, 400, 500, 0.0, w.rng)
        run(w, 1.2)
        self.assertLess(b.hp, b.max_hp)

    def test_every_weapon_defined_consistently(self):
        for wid, d in WEAPONS.items():
            self.assertEqual(wid, d.id)
            self.assertGreater(d.cooldown, 0)
            self.assertGreater(d.damage, 0)


class EnemyTests(unittest.TestCase):
    def test_drone_chases_the_player(self):
        w = make_world()
        e = add_enemy(w, "drone", w.player.x + 400, w.player.y)
        d0 = math.hypot(e.x - w.player.x, e.y - w.player.y)
        run(w, 1.0)
        self.assertLess(math.hypot(e.x - w.player.x, e.y - w.player.y), d0 - 60)

    def test_gunner_keeps_distance_and_fires_bursts(self):
        w = make_world()
        e = add_enemy(w, "gunner", w.player.x + 300, w.player.y)
        e.cd = 0
        run(w, 1.0)
        self.assertGreater(len(w.ebullets) + w.player.damage_taken, 0)

    def test_charger_telegraphs_then_dashes_then_recovers(self):
        w = make_world()
        e = add_enemy(w, "charger", w.player.x + 300, w.player.y)
        seen = []
        for _ in range(60 * 6):
            w.update(1 / 60, None)
            if not seen or seen[-1] != e.state:
                seen.append(e.state)
        order = [s for s in seen if s in ("windup", "dash", "recover")]
        self.assertEqual(order[:3], ["windup", "dash", "recover"])

    def test_sniper_locks_on_then_shoots(self):
        w = make_world()
        e = add_enemy(w, "sniper", w.player.x + 420, w.player.y)
        e.cd = 0
        locked = False
        shot = False
        for _ in range(60 * 3):
            w.update(1 / 60, None)
            locked |= e.aim_t > 0
            shot |= len(w.ebullets) > 0 or w.player.damage_taken > 0
        self.assertTrue(locked)
        self.assertTrue(shot)

    def test_splitter_splits_into_three_minis(self):
        w = make_world()
        e = add_enemy(w, "splitter", 800, 400)
        w.damage_enemy(e, 9999)
        minis = [x for x in w.enemies if x.mini]
        self.assertEqual(len(minis), 3)

    def test_layer_drops_mines_that_hurt_when_stepped_on(self):
        w = make_world()
        e = add_enemy(w, "layer", w.player.x + 250, w.player.y)
        e.cd = 0
        run(w, 0.2)
        self.assertGreaterEqual(len(w.mines), 1)
        w.mines[0][0], w.mines[0][1], w.mines[0][3] = w.player.x, w.player.y, 1.0
        w.enemies.clear()
        hp = w.player.hp
        run(w, 0.2)
        self.assertLess(w.player.hp, hp)

    def test_turret_is_immobile_and_shoots(self):
        w = make_world()
        e = add_enemy(w, "turret", w.player.x + 300, w.player.y + 50)
        x0, y0 = e.x, e.y
        e.cd = 0
        run(w, 0.5)
        self.assertEqual((e.x, e.y), (x0, y0))
        self.assertTrue(w.ebullets)

    def test_enemies_stay_inside_the_arena_and_out_of_walls(self):
        w = make_world()
        w.obstacles.append(pygame.Rect(w.player.x + 100, w.player.y - 100, 80, 200))
        es = [add_enemy(w, "drone", w.player.x + 300, w.player.y + dy) for dy in (-80, 0, 80)]
        run(w, 4.0)
        for e in es:
            self.assertTrue(8 < e.x < w.width - 8 and 8 < e.y < w.height - 8)
            for rc in w.obstacles:
                self.assertFalse(rc.inflate(-4, -4).collidepoint(e.x, e.y))

    def test_each_boss_attacks_and_changes_phase(self):
        for sector, name in ((4, "warden"), (8, "queen"), (12, "singularity")):
            w = make_world(sector=sector)
            self.assertEqual(boss_kind(sector), name)
            b = add_enemy(w, name, w.width / 2, w.height / 2 - 250)
            w.boss = b
            b.intro = 0
            w.player.stats.max_hp = w.player.hp = 99999
            run(w, 8.0)
            self.assertTrue(len(w.ebullets) + len(w.hazards) + len(w.beams) + len(w.enemies) > 1 or w.player.damage_taken > 0, name)
            b.hp = b.max_hp * 0.5
            run(w, 0.1)
            self.assertEqual(b.phase, 2, name)
            b.hp = b.max_hp * 0.2
            run(w, 0.1)
            self.assertEqual(b.phase, 3, name)

    def test_boss_is_not_damageable_during_its_intro(self):
        w = make_world(sector=4)
        b = add_enemy(w, "warden", 500, 300)
        b.intro = 1.0
        hp = b.hp
        w.damage_enemy(b, 100)
        self.assertEqual(b.hp, hp)


class WorldTests(unittest.TestCase):
    def test_boss_every_fourth_sector_only(self):
        self.assertEqual([s for s in range(1, 13) if boss_kind(s)], [4, 8, 12])

    def test_difficulty_scales_up(self):
        hp = [scaling(s)[0] for s in range(1, 20)]
        self.assertEqual(hp, sorted(hp))
        self.assertGreater(scaling(13)[0], scaling(12)[0])

    def test_waves_only_use_unlocked_enemies(self):
        for sector in range(1, 13):
            for wave in plan_waves(sector, random.Random(sector)):
                for k in wave:
                    self.assertLessEqual(UNLOCK_SECTOR[k], sector, f"{k} in sector {sector}")
        kinds = {k for s in range(1, 13) for wv in plan_waves(s, random.Random(s * 3)) for k in wv}
        self.assertTrue(set(REGULAR) <= kinds)

    def test_later_sectors_have_more_enemies(self):
        n = lambda s: sum(len(w) for w in plan_waves(s, random.Random(1)))  # noqa: E731
        self.assertGreater(n(11), n(1) * 1.5)

    def test_three_biomes_exist(self):
        self.assertEqual(len({biome_for(s).name for s in (1, 5, 9)}), 3)

    def test_free_spot_is_far_from_player_and_outside_walls(self):
        w = make_world(sector=6)
        w.obstacles[:] = []
        w._make_arena()
        for _ in range(40):
            x, y = w.free_spot()
            self.assertGreaterEqual(math.hypot(x - w.player.x, y - w.player.y), 329)
            self.assertFalse(any(o.collidepoint(x, y) for o in w.obstacles))

    def test_player_spawn_area_is_clear_of_walls(self):
        for s in range(1, 13):
            w = make_world(sector=s, seed=s)
            w._make_arena()
            self.assertFalse(any(o.collidepoint(w.player.x, w.player.y) for o in w.obstacles))

    def test_sector_clears_and_reports_it(self):
        w = make_world()
        w.intro = 0.0
        w.waves = [["drone"]]
        w.wave_total = 1
        bot = Intent((0, 0), 0.0, False)
        run(w, 1.2, bot)
        for e in w.enemies:
            w.kill_enemy(e)
        run(w, 0.5, bot)
        self.assertTrue(w.cleared)
        self.assertIn("clear", w.events)

    def test_player_death_ends_the_sector(self):
        w = make_world()
        w.hurt_player(1000)
        self.assertTrue(w.over)
        self.assertFalse(w.player.alive)

    def test_invulnerability_after_a_hit(self):
        w = make_world()
        w.hurt_player(10)
        hp = w.player.hp
        w.hurt_player(10)
        self.assertEqual(w.player.hp, hp)

    def test_dash_gives_invulnerability_and_has_a_cooldown(self):
        w = make_world()
        p = w.player
        self.assertTrue(p.try_dash(1, 0))
        self.assertFalse(p.try_dash(1, 0))
        w.hurt_player(50)
        self.assertEqual(p.hp, p.stats.max_hp)
        run(w, 0.3)
        run(w, p.stats.dash_cooldown)
        self.assertTrue(p.try_dash(0, 1))

    def test_pickups_are_collected_and_heal(self):
        w = make_world()
        from voidline.entities import Pickup
        w.player.hp = 50
        w.pickups.append(Pickup(w.player.x + 5, w.player.y, "heal", 20))
        w.pickups.append(Pickup(w.player.x - 5, w.player.y, "scrap", 1))
        run(w, 0.8)
        self.assertEqual(w.player.hp, 70)
        self.assertEqual(w.scrap, 1)
        self.assertFalse(w.pickups)

    def test_combo_builds_and_expires(self):
        w = make_world()
        for i in range(5):
            w.kill_enemy(add_enemy(w, "drone", 100 + i, 100))
        self.assertEqual(w.combo, 5)
        run(w, 4.0)
        self.assertEqual(w.combo, 0)
        self.assertEqual(w.best_combo, 5)


class UpgradeTests(unittest.TestCase):
    def test_perks_stack_and_never_drift(self):
        a = build_stats({"dmg": 2, "hp": 1}, {})
        b = build_stats({"hp": 1, "dmg": 2}, {})
        self.assertEqual(a, b)
        self.assertAlmostEqual(a.dmg_mult, 1.36)
        self.assertEqual(a.max_hp, 125)

    def test_armory_levels_apply_and_cost_rises(self):
        s = build_stats({}, {"a_hp": 3, "a_dmg": 2})
        self.assertEqual(s.max_hp, 130)
        self.assertAlmostEqual(s.dmg_mult, 1.12)
        for it in ARMORY:
            self.assertLess(it.cost(0), it.cost(1))

    def test_offer_skips_maxed_perks_and_owned_weapons_and_has_no_duplicates(self):
        rng = random.Random(3)
        maxed = {p.id: p.max_stacks for p in PERKS.values() if p.id != "dmg"}
        for _ in range(20):
            cards = offer(maxed, rng, 3, ["pulse", "scatter"], ["pulse"])
            ids = [c[1] for c in cards]
            self.assertEqual(len(set(ids)), len(ids))
            for kind, ident in cards:
                self.assertTrue((kind, ident) in (("perk", "dmg"), ("weapon", "scatter")))

    def test_every_perk_applies_without_error(self):
        for pid in PERKS:
            build_stats({pid: PERKS[pid].max_stacks}, {})

    def test_max_hull_perk_heals_by_the_gain(self):
        w = make_world()
        p = w.player
        p.hp = 60
        p.apply_stats(build_stats({"hp": 1}, {}))
        self.assertEqual(p.hp, 85)

    def test_weapon_slots_are_capped_and_replace_current(self):
        w = make_world()
        p = w.player
        for wid in ("scatter", "arc", "rail"):
            p.add_weapon(wid)
        self.assertEqual(len(p.weapons), 3)
        self.assertEqual(p.weapon.d.id, "rail")
        p.add_weapon("rail")
        self.assertEqual(len(p.weapons), 3)


class AutopilotPathingTests(unittest.TestCase):
    def test_bot_goes_round_a_wall_to_kill_a_hidden_turret(self):
        # Regression: the calibration soak sat 7 minutes in sector 7 because the bot aimed straight at a turret behind a wall.
        from voidline.controls import Bot
        w = make_world(sector=3, seed=9)
        w.obstacles.append(pygame.Rect(560, 300, 60, 400))
        w.player.x, w.player.y = 300, 500
        t = add_enemy(w, "turret", 900, 500)
        w.intro = 0
        w.waves = [["turret"]]
        w.wave_i = 1                       # the only wave is already out: nothing else spawns
        bot = Bot()
        for _ in range(60 * 40):
            it = bot.intent(w, 1 / 60)
            w.player.hp = w.player.stats.max_hp
            w.update(1 / 60, it)
            if not t.alive:
                break
        self.assertFalse(t.alive, "bot never got a shot at the turret behind the wall")

    def test_bot_switches_to_a_weapon_that_reaches_a_far_turret(self):
        # Regression: the full-run soak sat 5 minutes in sector 11 shooting a turret 400 px away with the Scatter Cannon, whose pellets
        # die after about 230 px. The bot never changed weapon.
        from voidline.controls import Bot
        w = make_world(sector=3, seed=4, weapons=("scatter", "pulse"))
        w.player.x, w.player.y = 300, 500
        t = add_enemy(w, "turret", 700, 500)
        w.intro = 0
        w.waves = [["turret"]]
        w.wave_i = 1
        bot = Bot()
        self.assertEqual(w.player.cur, 0)
        for _ in range(60 * 25):
            it = bot.intent(w, 1 / 60)
            w.player.hp = w.player.stats.max_hp
            w.update(1 / 60, it)
            if it.switch is not None:
                w.player.cur = it.switch
            if not t.alive:
                break
        self.assertFalse(t.alive)

    def test_hunt_arrows_only_appear_for_the_last_few_offscreen_enemies(self):
        from voidline import ui
        w = make_world()
        w._cam = (0.0, 0.0)
        far = add_enemy(w, "turret", 1500, 900)
        surf = pygame.Surface((960, 540), pygame.SRCALPHA)
        ui.draw_hunt_arrows(surf, w, 0.0)
        self.assertTrue(surf.get_bounding_rect().width > 0)
        blank = pygame.Surface((960, 540), pygame.SRCALPHA)
        near = pygame.Surface((960, 540), pygame.SRCALPHA)
        far.x, far.y = 400, 300
        ui.draw_hunt_arrows(near, w, 0.0)
        self.assertEqual(near.get_bounding_rect().width, 0)
        for i in range(6):
            add_enemy(w, "turret", 1500 + i, 900)
        crowd = pygame.Surface((960, 540), pygame.SRCALPHA)
        ui.draw_hunt_arrows(crowd, w, 0.0)
        self.assertEqual(crowd.get_bounding_rect().width, 0)


if __name__ == "__main__":
    unittest.main()
