"""The application: window, scenes (menu, run with its pause / upgrade / game-over / victory modes), main loop."""
from __future__ import annotations

import json
import math
import random
import time
from pathlib import Path

import pygame

from . import config, gfx, ui
from . import log as vlog
from .audio import Audio
from .config import FPS, H, W, WORLD_H, WORLD_W
from .controls import Bot, HumanInput, Intent
from .entities import Player
from .save import SaveFile
from .upgrades import PERKS, build_stats, offer
from .weapons import WEAPONS
from .world import World, biome_for

_log = vlog.get("game")


# ================================================================ run state and scene
class RunScene:
    """One run: a chain of sectors. Modes: play, pause, upgrade, over, victory."""

    def __init__(self, app: "App", seed: int | None = None, autopilot: bool = False, god: bool = False, start_sector: int = 1):
        self.app = app
        self.rng = random.Random(seed)
        self.autopilot = autopilot
        self.god = god
        self.bot = Bot() if autopilot else None
        self.human = HumanInput()
        self.perks: dict[str, int] = {}
        self.sector = max(1, start_sector)
        self._death_t = 0.0
        self.total_score = 0
        self.scrap = 0
        self.run_time = 0.0
        self.endless = False
        self.mode = "play"
        self.mode_t = 0.0
        self.panel: ui.Panel | None = None
        self.cards: list[tuple[str, str]] = []
        self.card_sel = 0
        self.card_rects: list[pygame.Rect] = []
        self.summary: dict | None = None
        self.lighting = gfx.Lighting()
        self.particles = gfx.Particles(self.rng)
        stats = build_stats(self.perks, app.save.meta["upgrades"])
        self.player = Player(WORLD_W / 2, WORLD_H / 2, stats, ["pulse"])
        self.world = self._new_world()
        self.cam = self.world.camera()
        self.t = 0.0
        self.pause_list = ui.MenuList([
            ui.Item("Resume", action=self._resume),
            ui.Item("Settings", action=lambda: self._open_panel(ui.SettingsPanel(self.app))),
            ui.Item("How to play", action=lambda: self._open_panel(ui.ControlsPanel())),
            ui.Item("Abandon run", action=self._abandon),
        ], top=200, spacing=52, audio=app.audio)
        self.end_list = ui.MenuList([], top=400, spacing=48, audio=app.audio)
        self._music_for_world()
        pygame.mouse.set_visible(self.autopilot)

    # -------------------------------------------------- setup helpers
    def _new_world(self) -> World:
        w = World(self.sector, self.player, self.rng, self.app.audio, self.particles, self.app.save.settings["shake"])
        w.banner(f"SECTOR {self.sector}  ·  {w.biome.name}", 2.2)
        self.particles.clear()
        return w

    def _music_for_world(self):
        w = self.world
        self.app.audio.music("boss" if w.boss_kind else w.biome.music)

    def _resume(self):
        self.mode = "play"
        pygame.mouse.set_visible(self.autopilot)

    def _open_panel(self, p: ui.Panel):
        self.panel = p

    def _abandon(self):
        self.finish(victory=False, abandoned=True)

    # -------------------------------------------------- flow
    def finish(self, victory: bool, abandoned: bool = False):
        """Bank the run: scrap, stats, high score. Called once."""
        if self.summary is not None:
            return
        w = self.world
        award = self.scrap + w.scrap + 5 * self.sector + (150 if victory else 0)
        if abandoned:
            award = self.scrap + w.scrap
        score = self.total_score + w.score
        sv = self.app.save
        sv.meta["scrap"] += award
        st = sv.stats
        st["runs"] += 1
        st["wins"] += 1 if victory else 0
        st["kills"] += self.player.kills
        st["play_seconds"] = float(st["play_seconds"]) + self.run_time
        new_best = score > st["best_score"]
        st["best_score"] = max(st["best_score"], score)
        st["best_sector"] = max(st["best_sector"], self.sector)
        if victory and (st["best_time_win"] <= 0 or self.run_time < st["best_time_win"]):
            st["best_time_win"] = self.run_time
        sv.save()
        self.summary = {"score": score, "sector": self.sector, "kills": self.player.kills, "time": self.run_time, "scrap": award,
                        "combo": w.best_combo, "victory": victory, "new_best": new_best}
        _log.info("run finished %s", self.summary)
        self.mode = "victory" if victory else "over"
        self.mode_t = 0.0
        if abandoned:
            self.app.goto_menu()
            return
        self.app.audio.music(None)
        self.app.audio.play("victory" if victory else "gameover")
        pygame.mouse.set_visible(True)
        if victory:
            items = [ui.Item("Continue: endless descent", action=self._go_endless), ui.Item("Main menu", action=self.app.goto_menu)]
        else:
            items = [ui.Item("Try again", action=self.app.new_run), ui.Item("Main menu", action=self.app.goto_menu)]
        self.end_list = ui.MenuList(items, top=372, spacing=48, audio=self.app.audio)

    def _go_endless(self):
        self.endless = True
        self.summary = None
        self.total_score += self.world.score
        self.scrap += self.world.scrap
        self.sector += 1
        self.player.heal(self.player.stats.max_hp * 0.5)
        self._start_sector()

    def _begin_upgrade(self):
        self.mode = "upgrade"
        self.mode_t = 0.0
        unlocked = self.app.save.meta["unlocked_weapons"]
        owned = [wp.d.id for wp in self.player.weapons]
        self.cards = offer(self.perks, self.rng, 3, unlocked, owned)
        if not self.cards:                      # everything maxed: a free heal instead
            self.player.heal(self.player.stats.max_hp)
            self._next_sector()
            return
        self.card_sel = 0
        self.player.heal(self.player.stats.max_hp * 0.25)
        pygame.mouse.set_visible(True)
        self.app.audio.play("upgrade", 0.6)

    def _pick(self, i: int):
        kind, ident = self.cards[i]
        if kind == "perk":
            self.perks[ident] = self.perks.get(ident, 0) + 1
            self.player.apply_stats(build_stats(self.perks, self.app.save.meta["upgrades"]))
        else:
            self.player.add_weapon(ident)
        self.app.audio.play("upgrade")
        self._next_sector()

    def _next_sector(self):
        self.total_score += self.world.score
        self.scrap += self.world.scrap
        self.sector += 1
        self._start_sector()

    def _start_sector(self):
        p = self.player
        p.x, p.y, p.vx, p.vy = WORLD_W / 2, WORLD_H / 2, 0.0, 0.0
        p.invuln = 1.2
        self.world = self._new_world()
        self.cam = self.world.camera()
        self.mode = "play"
        self._music_for_world()
        pygame.mouse.set_visible(self.autopilot)

    # -------------------------------------------------- events
    def handle(self, ev: pygame.event.Event):
        app = self.app
        if self.panel is not None:
            if self.panel.handle(ev) == "close":
                self.panel = None
            return
        if self.mode == "play":
            if ev.type == pygame.KEYDOWN and ev.key in (pygame.K_ESCAPE, pygame.K_p):
                self.mode = "pause"
                pygame.mouse.set_visible(True)
                app.audio.play("ui_back")
            elif ev.type == pygame.WINDOWFOCUSLOST and not self.autopilot:
                self.mode = "pause"
                pygame.mouse.set_visible(True)
            else:
                self.human.event(ev)
        elif self.mode == "pause":
            if ev.type == pygame.KEYDOWN and ev.key in (pygame.K_ESCAPE, pygame.K_p):
                self._resume()
            else:
                self.pause_list.handle(ev)
        elif self.mode == "upgrade":
            self._upgrade_event(ev)
        elif self.mode in ("over", "victory"):
            if ev.type == pygame.KEYDOWN and ev.key == pygame.K_r and self.mode == "over":
                app.new_run()
            elif ev.type == pygame.KEYDOWN and ev.key == pygame.K_ESCAPE:
                app.goto_menu()
            else:
                self.end_list.handle(ev)

    def _upgrade_event(self, ev):
        n = len(self.cards)
        if self.mode_t < 0.25:
            return
        if ev.type == pygame.KEYDOWN:
            if ev.key in (pygame.K_LEFT, pygame.K_a):
                self.card_sel = (self.card_sel - 1) % n
                self.app.audio.play("ui_move")
            elif ev.key in (pygame.K_RIGHT, pygame.K_d):
                self.card_sel = (self.card_sel + 1) % n
                self.app.audio.play("ui_move")
            elif ev.key in (pygame.K_RETURN, pygame.K_SPACE, pygame.K_KP_ENTER):
                self._pick(self.card_sel)
            elif pygame.K_1 <= ev.key <= pygame.K_3 and ev.key - pygame.K_1 < n:
                self._pick(ev.key - pygame.K_1)
        elif ev.type == pygame.MOUSEMOTION:
            for i, r in enumerate(self.card_rects):
                if r.collidepoint(ev.pos) and i != self.card_sel:
                    self.card_sel = i
                    self.app.audio.play("ui_move")
        elif ev.type == pygame.MOUSEBUTTONDOWN and ev.button == 1:
            for i, r in enumerate(self.card_rects):
                if r.collidepoint(ev.pos):
                    self._pick(i)
                    return

    # -------------------------------------------------- update
    def update(self, dt: float):
        self.t += dt
        self.mode_t += dt
        if self.mode != "play":
            if self.mode in ("over", "victory"):
                self.particles.update(dt)
            return
        w = self.world
        self.run_time += dt
        if self.autopilot:
            intent = self.bot.intent(w, dt)
        else:
            mx, my = pygame.mouse.get_pos()
            intent = self.human.read(self.player, self.cam)
        if self.god:
            self.player.hp = self.player.stats.max_hp
            self.player.alive = True
        w.update(dt, intent)
        self.particles.update(dt)
        aim_world = (self.player.x + math.cos(self.player.face) * 160, self.player.y + math.sin(self.player.face) * 160)
        self.cam = w.camera(aim_world, self.cam)
        w.events.clear()
        if w.over and not self.god:
            self._death_t += dt
            if self._death_t > 1.8:
                self.finish(victory=False)
        elif w.cleared:
            final = self.sector == config.FINAL_SECTOR and not self.endless
            if final and w.clear_t > 3.2:
                self.finish(victory=True)
            elif not final and w.clear_t > 2.4:
                self._begin_upgrade()

    # -------------------------------------------------- draw
    def draw(self, dst: pygame.Surface):
        t = self.t
        self.world.draw(dst, self.cam, self.lighting, t)
        if self.mode == "play" or self.mode == "pause":
            ui.draw_hud(dst, self, t, self.app.fps_text())
        elif self.mode == "upgrade":
            ui.draw_hud(dst, self, t, None)
        if self.mode == "play" and not self.autopilot:
            mx, my = pygame.mouse.get_pos()
            col = self.player.weapon.d.color
            pygame.draw.circle(dst, col, (mx, my), 11, 1)
            pygame.draw.line(dst, col, (mx - 17, my), (mx - 6, my), 2)
            pygame.draw.line(dst, col, (mx + 6, my), (mx + 17, my), 2)
            pygame.draw.line(dst, col, (mx, my - 17), (mx, my - 6), 2)
            pygame.draw.line(dst, col, (mx, my + 6), (mx, my + 17), 2)
        if self.mode in ("pause", "upgrade", "over", "victory"):
            veil = pygame.Surface((W, H), pygame.SRCALPHA)
            veil.fill((4, 8, 18, 170))
            dst.blit(veil, (0, 0))
        if self.mode == "pause":
            gfx.blit_text(dst, "PAUSED", 64, (W // 2, 130), config.WHITE, True, anchor="center")
            if self.panel is None:
                self.pause_list.draw(dst, t)
        elif self.mode == "upgrade":
            self._draw_cards(dst, t)
        elif self.mode in ("over", "victory"):
            self._draw_end(dst, t)
        if self.panel is not None:
            veil = pygame.Surface((W, H), pygame.SRCALPHA)
            veil.fill((4, 8, 18, 235))
            dst.blit(veil, (0, 0))
            self.panel.draw(dst, t, None)

    def _draw_cards(self, dst, t):
        gfx.blit_text(dst, "SECTOR CLEAR", 44, (W // 2, 56), config.WHITE, True, anchor="center")
        gfx.blit_text(dst, "Choose an upgrade", 22, (W // 2, 98), (160, 190, 225), anchor="center")
        n = len(self.cards)
        cw, ch, gap = 250, 310, 24
        x0 = (W - (n * cw + (n - 1) * gap)) // 2
        self.card_rects = []
        for i, (kind, ident) in enumerate(self.cards):
            r = pygame.Rect(x0 + i * (cw + gap), 140 + (0 if i == self.card_sel else 10), cw, ch)
            self.card_rects.append(r)
            sel = i == self.card_sel
            if kind == "perk":
                perk = PERKS[ident]
                col, name, desc = perk.color, perk.name, perk.desc
                have = self.perks.get(ident, 0)
                tag = f"LEVEL {have} → {have + 1}" if have else "NEW"
            else:
                wd = WEAPONS[ident]
                col, name, desc = wd.color, wd.name, wd.desc
                tag = "NEW WEAPON"
            pygame.draw.rect(dst, (12, 20, 36), r, border_radius=8)
            if sel:
                gfx.draw_glow(dst, r.center, 220, tuple(int(c * 0.35) for c in col))
            pygame.draw.rect(dst, col if sel else tuple(int(c * 0.55) for c in col), r, 4 if sel else 2, border_radius=8)
            pygame.draw.circle(dst, col, (r.centerx, r.y + 78), 34, 3)
            pygame.draw.circle(dst, tuple(int(c * 0.5) for c in col), (r.centerx, r.y + 78), 22)
            if kind == "weapon":
                pygame.draw.polygon(dst, col, [(r.centerx - 14, r.y + 88), (r.centerx - 14, r.y + 68), (r.centerx + 18, r.y + 78)])
            gfx.blit_text(dst, tag, 15, (r.centerx, r.y + 128), col, True, anchor="center")
            gfx.blit_text(dst, name, 26, (r.centerx, r.y + 160), config.WHITE, True, anchor="center")
            self._wrap(dst, desc, 19, r.centerx, r.y + 198, cw - 36, (170, 195, 225))
            gfx.blit_text(dst, str(i + 1), 16, (r.x + 12, r.y + 8), (130, 150, 180))
        gfx.blit_text(dst, "Click a card, or press 1 2 3 / arrows + Enter", 18, (W // 2, H - 40), (140, 160, 190), anchor="center")

    @staticmethod
    def _wrap(dst, text, size, cx, y, width, color):
        words, line, lines = text.split(), "", []
        for wd in words:
            test = (line + " " + wd).strip()
            if gfx.font(size).size(test)[0] > width and line:
                lines.append(line)
                line = wd
            else:
                line = test
        if line:
            lines.append(line)
        for i, ln in enumerate(lines):
            gfx.blit_text(dst, ln, size, (cx, y + i * (size + 5)), color, anchor="midtop")

    def _draw_end(self, dst, t):
        s = self.summary or {}
        vic = self.mode == "victory"
        gfx.blit_text(dst, "VOIDLINE SEALED" if vic else "HULL BREACH", 64, (W // 2, 92), config.GREEN if vic else config.RED, True, anchor="center")
        lines = [
            f"Score  {s.get('score', 0):,}" + ("   NEW BEST" if s.get("new_best") else ""),
            f"Reached sector {s.get('sector', 1)}   ·   {s.get('kills', 0)} kills   ·   best combo {s.get('combo', 0)}",
            f"Time  {int(s.get('time', 0) // 60)}:{int(s.get('time', 0) % 60):02d}",
            f"Scrap banked  +{s.get('scrap', 0)}  (total {self.app.save.meta['scrap']})",
        ]
        for i, ln in enumerate(lines):
            gfx.blit_text(dst, ln, 26 if i == 0 else 21, (W // 2, 170 + i * 38), config.WHITE if i == 0 else (180, 205, 235), i == 0, anchor="center")
        self.end_list.draw(dst, t)
        if not vic:
            gfx.blit_text(dst, "R to retry   Esc for menu", 16, (W // 2, H - 30), (140, 160, 190), anchor="center")


# ================================================================ menu
class MenuScene:
    def __init__(self, app: "App"):
        self.app = app
        self.t = 0.0
        self.stars = gfx.Starfield(random.Random(5), 170)
        self.panel: ui.Panel | None = None
        self.list = ui.MenuList([
            ui.Item("Start run", action=app.new_run),
            ui.Item("Armory", action=lambda: self._open(ui.ArmoryPanel(app))),
            ui.Item("Settings", action=lambda: self._open(ui.SettingsPanel(app))),
            ui.Item("How to play", action=lambda: self._open(ui.ControlsPanel())),
            ui.Item("Quit", action=app.quit),
        ], top=218, spacing=46, width=340, audio=app.audio)
        app.audio.music("menu")
        pygame.mouse.set_visible(True)

    def _open(self, panel):
        self.panel = panel

    def handle(self, ev):
        if self.panel is not None:
            if self.panel.handle(ev) == "close":
                self.panel = None
            return
        if ev.type == pygame.KEYDOWN and ev.key == pygame.K_ESCAPE:
            return
        self.list.handle(ev)

    def update(self, dt):
        self.t += dt

    def draw(self, dst):
        ui.draw_menu_bg(dst, self.t, self.stars)
        if self.panel is not None:
            veil = pygame.Surface((W, H), pygame.SRCALPHA)
            veil.fill((4, 8, 18, 200))
            dst.blit(veil, (0, 0))
            self.panel.draw(dst, self.t, self.stars)
            return
        ui.draw_title(dst, self.t)
        self.list.draw(dst, self.t)
        st = self.app.save.stats
        gfx.blit_text(dst, f"Best score {st['best_score']:,}   ·   Best sector {st['best_sector']}   ·   Scrap {self.app.save.meta['scrap']}", 17, (W // 2, H - 34), (140, 175, 210), anchor="center")
        gfx.blit_text(dst, f"v{config.VERSION}", 13, (W - 8, H - 8), (90, 110, 140), anchor="bottomright")


# ================================================================ application
class App:
    def __init__(self, headless: bool = False, seed: int | None = None, save_path: Path | None = None, sound: bool = True):
        vlog.setup()
        pygame.init()
        pygame.font.init()
        self.headless = headless
        self.seed = seed
        self.save = SaveFile(save_path)
        self.save.load()
        if self.save.recovered:
            _log.warning("started from a fresh save: the old one was damaged")
        self.audio = Audio(enabled=sound)
        self.profiler = vlog.Profiler()
        self.clock = pygame.time.Clock()
        self.running = True
        self.show_fps = self.save.settings["show_fps"]
        self.screen = self._make_window(self.save.settings["fullscreen"])
        self.apply_settings()
        self.scene = None
        self.next_scene = None
        self.goto_menu()
        self.scene, self.next_scene = self.next_scene, None

    # -- window
    def _make_window(self, fullscreen: bool) -> pygame.Surface:
        flags = 0 if self.headless else (pygame.SCALED | pygame.RESIZABLE)   # tests: a plain surface, no GPU renderer
        if fullscreen and not self.headless:
            flags |= pygame.FULLSCREEN
        try:
            scr = pygame.display.set_mode((W, H), flags, vsync=1)
        except pygame.error:
            scr = pygame.display.set_mode((W, H), flags)
        pygame.display.set_caption(f"{config.TITLE} — {config.SUBTITLE}")
        try:
            pygame.display.set_icon(gfx.make_icon(64))
        except pygame.error:
            pass
        return scr

    def is_fullscreen(self) -> bool:
        try:
            return bool(pygame.display.get_surface().get_flags() & pygame.FULLSCREEN)
        except pygame.error:
            return False

    def apply_settings(self):
        s = self.save.settings
        self.audio.set_volumes(s["master"], s["sfx"], s["music"])
        self.show_fps = s["show_fps"]
        if not self.headless and s["fullscreen"] != self.is_fullscreen():
            try:
                pygame.display.toggle_fullscreen()
            except pygame.error as e:
                _log.warning("fullscreen toggle failed: %s", e)

    def toggle_fullscreen(self):
        self.save.settings["fullscreen"] = not self.save.settings["fullscreen"]
        self.apply_settings()
        self.save.save()

    def fps_text(self) -> str | None:
        if not self.show_fps:
            return None
        p = self.profiler.summary()
        return f"{p['fps_avg']:.0f} FPS  frame {p['frame_ms_avg']:.1f} ms (p99 {p['frame_ms_p99']:.1f})  upd {p['update_ms_avg']:.1f}  draw {p['draw_ms_avg']:.1f}"

    # -- scenes
    def goto_menu(self):
        self.next_scene = MenuScene(self)

    def new_run(self, autopilot: bool = False, god: bool = False, seed: int | None = None, start_sector: int = 1):
        self.next_scene = RunScene(self, seed if seed is not None else self.seed, autopilot, god, start_sector)

    def quit(self):
        self.running = False

    # -- frame
    def step(self, dt: float, events: list | None = None) -> None:
        t0 = time.perf_counter()
        if self.next_scene is not None:
            self.scene, self.next_scene = self.next_scene, None
        for ev in (pygame.event.get() if events is None else events):
            if ev.type == pygame.QUIT:
                self.quit()
            elif ev.type == pygame.KEYDOWN and ev.key == pygame.K_F11:
                self.toggle_fullscreen()
            elif ev.type == pygame.KEYDOWN and ev.key == pygame.K_F3:
                self.save.settings["show_fps"] = not self.save.settings["show_fps"]
                self.show_fps = self.save.settings["show_fps"]
            elif ev.type == pygame.KEYDOWN and ev.key == pygame.K_F12:
                self.screenshot()
            else:
                self.scene.handle(ev)
        self.scene.update(dt)
        t1 = time.perf_counter()
        self.scene.draw(self.screen)
        t2 = time.perf_counter()
        self.last_update_s, self.last_draw_s = t1 - t0, t2 - t1

    def screenshot(self) -> Path | None:
        try:
            d = config.data_dir() / "screenshots"
            d.mkdir(exist_ok=True)
            path = d / time.strftime("voidline-%Y%m%d-%H%M%S.png")
            pygame.image.save(self.screen, str(path))
            _log.info("screenshot %s", path)
            return path
        except (OSError, pygame.error) as e:
            _log.warning("screenshot failed: %s", e)
            return None

    def run(self, max_seconds: float | None = None) -> None:
        start = time.perf_counter()
        last = start
        while self.running:
            now = time.perf_counter()
            dt = min(now - last, 1 / 20)
            last = now
            self.step(dt)
            pygame.display.flip()
            frame = self.clock.tick(FPS) / 1000.0
            self.profiler.record(frame if frame > 0 else dt, self.last_update_s, self.last_draw_s)
            if max_seconds is not None and now - start > max_seconds:
                break
        self.shutdown()

    def shutdown(self):
        try:
            self.save.save()
        finally:
            pygame.quit()
