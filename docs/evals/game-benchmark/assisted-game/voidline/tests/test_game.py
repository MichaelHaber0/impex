from . import _env  # noqa: F401
import tempfile
import unittest
from pathlib import Path

import pygame

from voidline import config, ui
from voidline.audio import SR, build_music, build_sfx
from voidline.game import App, MenuScene, RunScene
from voidline.save import SaveFile


def key(k):
    return pygame.event.Event(pygame.KEYDOWN, key=k, mod=0, unicode="", scancode=0)


def click(pos):
    return pygame.event.Event(pygame.MOUSEBUTTONDOWN, pos=pos, button=1)


def make_app(seed=1):
    d = Path(tempfile.mkdtemp())
    return App(headless=True, seed=seed, save_path=d / "save.json", sound=False), d / "save.json"


def advance(app, seconds, events=None):
    first = True
    for _ in range(int(seconds * 60)):
        app.step(1 / 60, events if first else [])
        first = False


class FlowTests(unittest.TestCase):
    def test_starts_on_the_menu_and_every_menu_screen_renders(self):
        app, _ = make_app()
        self.assertIsInstance(app.scene, MenuScene)
        advance(app, 0.5)
        for opener in (lambda: ui.ArmoryPanel(app), lambda: ui.SettingsPanel(app), lambda: ui.ControlsPanel()):
            app.scene.panel = opener()
            advance(app, 0.2)
            app.step(1 / 60, [key(pygame.K_ESCAPE)])
            self.assertIsNone(app.scene.panel)

    def test_start_run_enter_plays_and_hud_draws(self):
        app, _ = make_app()
        app.step(1 / 60, [key(pygame.K_RETURN)])        # "Start run" is selected first
        advance(app, 0.1)
        self.assertIsInstance(app.scene, RunScene)
        advance(app, 2.0)
        self.assertEqual(app.scene.mode, "play")

    def test_pause_and_resume_with_escape_and_pause_menu_options(self):
        app, _ = make_app()
        app.new_run(seed=2)
        advance(app, 0.2)
        run = app.scene
        t = run.world.time
        app.step(1 / 60, [key(pygame.K_ESCAPE)])
        self.assertEqual(run.mode, "pause")
        advance(app, 0.5)
        self.assertEqual(run.world.time, t)             # the world is frozen while paused
        app.step(1 / 60, [key(pygame.K_RETURN)])        # Resume
        self.assertEqual(run.mode, "play")
        app.step(1 / 60, [key(pygame.K_ESCAPE)])
        app.step(1 / 60, [key(pygame.K_DOWN), key(pygame.K_RETURN)])   # Settings
        self.assertIsNotNone(run.panel)
        advance(app, 0.1)
        app.step(1 / 60, [key(pygame.K_ESCAPE)])
        self.assertIsNone(run.panel)
        self.assertEqual(run.mode, "pause")

    def test_settings_change_volume_and_persist(self):
        app, path = make_app()
        panel = ui.SettingsPanel(app)
        before = app.save.settings["master"]
        panel.handle(key(pygame.K_LEFT))
        self.assertLess(app.save.settings["master"], before)
        self.assertEqual(app.audio.master, app.save.settings["master"])
        panel.handle(key(pygame.K_DOWN)); panel.handle(key(pygame.K_DOWN)); panel.handle(key(pygame.K_DOWN))
        panel.handle(key(pygame.K_RETURN))               # fullscreen toggle (headless: only the setting changes)
        self.assertTrue(app.save.settings["fullscreen"])
        self.assertEqual(panel.handle(key(pygame.K_ESCAPE)), "close")
        again = SaveFile(path)
        again.load()
        self.assertEqual(again.settings["master"], app.save.settings["master"])
        self.assertTrue(again.settings["fullscreen"])

    def test_clearing_a_sector_offers_cards_and_picking_one_starts_the_next(self):
        app, _ = make_app(seed=4)
        app.new_run(seed=4, god=True)
        advance(app, 0.1)
        run = app.scene
        w = run.world
        w.intro = 0
        w.waves = [["drone", "drone"]]
        w.wave_total = 1
        advance(app, 1.5)
        for e in list(w.enemies):
            w.kill_enemy(e)
        advance(app, 3.5)
        self.assertEqual(run.mode, "upgrade")
        self.assertEqual(len(run.cards), 3)
        advance(app, 0.4)
        app.step(1 / 60, [key(pygame.K_2)])
        self.assertEqual(run.mode, "play")
        self.assertEqual(run.sector, 2)
        self.assertEqual(run.world.sector, 2)
        self.assertTrue(run.perks or len(run.player.weapons) > 1)

    def test_clicking_a_card_picks_it(self):
        app, _ = make_app(seed=4)
        app.new_run(seed=4, god=True)
        advance(app, 0.1)
        run = app.scene
        run._begin_upgrade()
        advance(app, 0.4)
        app.step(1 / 60, [])
        r = run.card_rects[1]
        app.step(1 / 60, [click(r.center)])
        self.assertEqual(run.mode, "play")
        self.assertEqual(run.sector, 2)

    def test_death_banks_scrap_stats_and_high_score_then_retry_works(self):
        app, path = make_app(seed=5)
        app.new_run(seed=5)
        advance(app, 0.1)
        run = app.scene
        run.world.scrap = 40
        run.world.score = 1234
        run.world.hurt_player(9999)
        advance(app, 3.0)
        self.assertEqual(run.mode, "over")
        self.assertGreaterEqual(app.save.meta["scrap"], 40)
        self.assertEqual(app.save.stats["best_score"], 1234)
        self.assertEqual(app.save.stats["runs"], 1)
        saved = SaveFile(path)
        saved.load()
        self.assertEqual(saved.stats["best_score"], 1234)
        self.assertEqual(saved.meta["scrap"], app.save.meta["scrap"])
        app.step(1 / 60, [key(pygame.K_r)])
        advance(app, 0.1)
        self.assertIsNot(app.scene, run)
        self.assertIsInstance(app.scene, RunScene)
        self.assertEqual(app.scene.sector, 1)

    def test_finishing_twice_banks_once(self):
        app, _ = make_app()
        app.new_run(seed=1)
        advance(app, 0.1)
        run = app.scene
        run.world.scrap = 10
        run.finish(victory=False)
        scrap = app.save.meta["scrap"]
        run.finish(victory=False)
        self.assertEqual(app.save.meta["scrap"], scrap)
        self.assertEqual(app.save.stats["runs"], 1)

    def test_abandon_returns_to_menu_keeping_collected_scrap(self):
        app, _ = make_app()
        app.new_run(seed=1)
        advance(app, 0.1)
        run = app.scene
        run.world.scrap = 7
        run._abandon()
        advance(app, 0.1)
        self.assertIsInstance(app.scene, MenuScene)
        self.assertEqual(app.save.meta["scrap"], 7)

    def test_final_boss_victory_and_endless_continue(self):
        app, _ = make_app(seed=6)
        app.new_run(seed=6, god=True, start_sector=12)
        advance(app, 0.1)
        run = app.scene
        w = run.world
        self.assertEqual(w.boss_kind, "singularity")
        w.intro = 0
        advance(app, 2.5)
        self.assertIsNotNone(w.boss)
        w.damage_enemy(w.boss, 1e9) if w.boss.intro <= 0 else None
        w.boss.intro = 0
        w.damage_enemy(w.boss, 1e9)
        advance(app, 6.0)
        self.assertEqual(run.mode, "victory")
        self.assertTrue(run.summary["victory"])
        self.assertEqual(app.save.stats["wins"], 1)
        run._go_endless()
        self.assertEqual(run.sector, 13)
        self.assertEqual(run.mode, "play")
        advance(app, 0.5)

    def test_autopilot_run_survives_a_minute_of_every_boss(self):
        for sector in (4, 8, 12):
            app, _ = make_app(seed=sector)
            app.new_run(seed=sector, god=True, autopilot=True, start_sector=sector)
            advance(app, 60)
            self.assertIn(app.scene.mode, ("play", "upgrade", "victory"), f"sector {sector}")   # a won fight is fine, a dead hull is not

    def test_window_focus_loss_pauses_a_human_run(self):
        app, _ = make_app()
        app.new_run(seed=1)
        advance(app, 0.1)
        app.step(1 / 60, [pygame.event.Event(pygame.WINDOWFOCUSLOST)])
        self.assertEqual(app.scene.mode, "pause")

    def test_screenshot_key_writes_a_png(self):
        app, _ = make_app()
        advance(app, 0.1)
        p = app.screenshot()
        self.assertTrue(p and p.exists() and p.stat().st_size > 1000)


class AudioTests(unittest.TestCase):
    def test_every_effect_is_audible_bounded_and_short(self):
        sfx = build_sfx()
        self.assertGreaterEqual(len(sfx), 20)
        for name, arr in sfx.items():
            self.assertEqual(arr.dtype.name, "int16", name)
            peak = int(abs(arr).max())
            self.assertGreater(peak, 1500, f"{name} is silent")
            self.assertLessEqual(peak, 32767, name)
            self.assertLess(len(arr) / SR, 3.5, name)

    def test_music_loops_have_the_expected_length(self):
        for track, bpm in (("menu", 96), ("boss", 152)):
            arr = build_music(track)
            secs = len(arr) / SR
            expected = 8 * 4 * 60 / bpm
            self.assertAlmostEqual(secs, expected, delta=0.5, msg=track)
            self.assertGreater(int(abs(arr).max()), 3000)


class RenderAllTests(unittest.TestCase):
    def test_every_biome_and_enemy_renders(self):
        for sector in (1, 5, 9):
            app, _ = make_app(seed=sector)
            app.new_run(seed=sector, god=True, start_sector=sector)
            advance(app, 0.1)
            w = app.scene.world
            w.intro = 0
            for kind in ("drone", "gunner", "charger", "splitter", "sniper", "turret", "layer"):
                w.spawn_enemy(kind, w.player.x + 120, w.player.y + 60, instant=True)
            advance(app, 2.0)


if __name__ == "__main__":
    unittest.main()
