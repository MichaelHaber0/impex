"""Menus: the list widget, the animated title background, settings / controls / armory panels, the HUD."""
from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Callable

import pygame

from . import config, gfx
from .config import H, W
from .upgrades import ARMORY, WEAPON_UNLOCKS
from .weapons import WEAPONS

_bg_cache: dict = {}


# ---------------------------------------------------------------- background
def _gradient() -> pygame.Surface:
    s = _bg_cache.get("grad")
    if s is None:
        s = pygame.Surface((W, H)).convert()
        for y in range(H):
            f = y / H
            pygame.draw.line(s, (int(6 + 14 * f), int(8 + 10 * f), int(20 + 36 * f)), (0, y), (W, y))
        _bg_cache["grad"] = s
    return s


def draw_menu_bg(dst: pygame.Surface, t: float, stars: gfx.Starfield, accent=config.CYAN):
    dst.blit(_gradient(), (0, 0))
    stars.draw(dst, t)
    # a huge ringed planet
    cx, cy = int(W * 0.78), int(H * 0.36)
    gfx.draw_glow(dst, (cx, cy), 230, (20, 40, 70), 1.2)
    pygame.draw.circle(dst, (14, 22, 40), (cx, cy), 120)
    pygame.draw.circle(dst, (40, 70, 120), (cx, cy), 120, 3)
    for i, w in enumerate((330, 280)):
        pygame.draw.ellipse(dst, (60 + 20 * i, 90 + 30 * i, 150), (cx - w // 2, cy - 26 - i * 8, w, 52 + i * 16), 2)
    # perspective grid floor
    horizon = int(H * 0.72)
    for i in range(-14, 15):
        x0 = W / 2 + i * 40 + math.sin(t * 0.4) * 10
        pygame.draw.line(dst, (16, 40, 70), (W / 2 + i * 8, horizon), (x0 * 1.0 + i * 60, H), 1)
    for k in range(12):
        f = ((k + t * 0.35) % 12) / 12
        y = horizon + (H - horizon) * f * f
        pygame.draw.line(dst, (int(16 + 30 * f), int(40 + 50 * f), int(70 + 60 * f)), (0, y), (W, y), 1)
    # drifting silhouettes
    for i in range(3):
        x = (t * (18 + 9 * i) + i * 410) % (W + 200) - 100
        y = 90 + i * 70 + math.sin(t * 0.5 + i) * 12
        pygame.draw.polygon(dst, (16, 26, 44), [(x + 30, y), (x - 20, y + 12), (x - 8, y), (x - 20, y - 12)])
        pygame.draw.circle(dst, (80, 200, 255), (int(x - 18), int(y)), 2)


def draw_title(dst: pygame.Surface, t: float, y: int = 92):
    pulse = 0.5 + 0.5 * math.sin(t * 2)
    gfx.draw_glow(dst, (W // 2, y + 20), 280, (int(30 + 30 * pulse), int(60 + 40 * pulse), int(120 + 60 * pulse)), 1.6)
    for off, col in (((-3, 0), (255, 50, 150)), ((3, 0), (40, 220, 255))):
        s = gfx.text(config.TITLE, 100, col, True)
        dst.blit(s, s.get_rect(center=(W // 2 + off[0], y + off[1])))
    s = gfx.text(config.TITLE, 100, (240, 248, 255), True)
    dst.blit(s, s.get_rect(center=(W // 2, y)))
    gfx.blit_text(dst, config.SUBTITLE.upper(), 20, (W // 2, y + 56), (140, 190, 230), anchor="center")


# ---------------------------------------------------------------- list widget
@dataclass
class Item:
    label: str | Callable[[], str]
    action: Callable[[], None] | None = None
    get: Callable[[], float | bool] | None = None
    set: Callable[[float | bool], None] | None = None
    kind: str = "button"          # button | slider | toggle
    step: float = 0.05
    enabled: Callable[[], bool] | None = None

    def text(self) -> str:
        return self.label() if callable(self.label) else self.label


class MenuList:
    def __init__(self, items: list[Item], top: int, spacing: int = 46, width: int = 460, size: int = 30, audio=None):
        self.items, self.top, self.spacing, self.width, self.size = items, top, spacing, width, size
        self.sel = 0
        self.audio = audio
        self._rects: list[pygame.Rect] = []

    def _play(self, name):
        if self.audio:
            self.audio.play(name)

    def _move(self, d):
        n = len(self.items)
        for _ in range(n):
            self.sel = (self.sel + d) % n
            it = self.items[self.sel]
            if it.enabled is None or it.enabled():
                break
        self._play("ui_move")

    def _adjust(self, it: Item, d: int):
        if it.kind == "slider" and it.get and it.set:
            it.set(min(1.0, max(0.0, round(float(it.get()) + d * it.step, 3))))
            self._play("ui_move")
        elif it.kind == "toggle" and it.get and it.set:
            it.set(not it.get())
            self._play("ui_select")

    def _activate(self, it: Item):
        if it.enabled is not None and not it.enabled():
            return
        if it.kind == "toggle" and it.get and it.set:
            it.set(not it.get())
            self._play("ui_select")
        elif it.action:
            self._play("ui_select")
            it.action()

    def handle(self, ev) -> None:
        if ev.type == pygame.KEYDOWN:
            if ev.key in (pygame.K_UP, pygame.K_w):
                self._move(-1)
            elif ev.key in (pygame.K_DOWN, pygame.K_s):
                self._move(1)
            elif ev.key in (pygame.K_LEFT, pygame.K_a):
                self._adjust(self.items[self.sel], -1)
            elif ev.key in (pygame.K_RIGHT, pygame.K_d):
                self._adjust(self.items[self.sel], 1)
            elif ev.key in (pygame.K_RETURN, pygame.K_KP_ENTER, pygame.K_SPACE):
                self._activate(self.items[self.sel])
        elif ev.type == pygame.MOUSEMOTION:
            for i, r in enumerate(self._rects):
                if r.collidepoint(ev.pos) and i != self.sel:
                    self.sel = i
                    self._play("ui_move")
        elif ev.type == pygame.MOUSEBUTTONDOWN and ev.button == 1:
            for i, r in enumerate(self._rects):
                if r.collidepoint(ev.pos):
                    self.sel = i
                    it = self.items[i]
                    if it.kind == "slider" and it.get and it.set:
                        bar = pygame.Rect(r.right - 190, r.y + 8, 170, r.h - 16)
                        if bar.collidepoint(ev.pos):
                            it.set(round(min(1.0, max(0.0, (ev.pos[0] - bar.x) / bar.w)), 2))
                            self._play("ui_move")
                            return
                    self._activate(it)
                    return

    def draw(self, dst: pygame.Surface, t: float, cx: int = W // 2):
        self._rects = []
        for i, it in enumerate(self.items):
            y = self.top + i * self.spacing
            r = pygame.Rect(0, 0, self.width, self.spacing - 8)
            r.center = (cx, y + self.spacing // 2 - 4)
            self._rects.append(r)
            on = i == self.sel
            ok = it.enabled is None or it.enabled()
            if on:
                bar = pygame.Surface(r.size, pygame.SRCALPHA)
                bar.fill((40, 140, 220, 60 + int(30 * math.sin(t * 6))))
                dst.blit(bar, r)
                pygame.draw.rect(dst, config.CYAN, r, 2, border_radius=4)
            col = (255, 255, 255) if on and ok else (170, 190, 215) if ok else (90, 100, 120)
            label = it.text()
            if it.kind in ("slider", "toggle"):
                gfx.blit_text(dst, label, self.size - 4, (r.x + 16, r.centery), col, anchor="midleft")
                if it.kind == "slider" and it.get:
                    v = float(it.get())
                    b = pygame.Rect(r.right - 190, r.y + 10, 170, r.h - 20)
                    pygame.draw.rect(dst, (20, 34, 56), b, border_radius=3)
                    pygame.draw.rect(dst, config.CYAN, (b.x, b.y, int(b.w * v), b.h), border_radius=3)
                    pygame.draw.rect(dst, col, b, 2, border_radius=3)
                    gfx.blit_text(dst, f"{int(v * 100)}", 16, (b.centerx, b.centery), (0, 0, 0) if v > 0.55 else (220, 230, 245), anchor="center", shadow=False)
                elif it.get:
                    on_val = bool(it.get())
                    gfx.blit_text(dst, "ON" if on_val else "OFF", self.size - 4, (r.right - 24, r.centery), config.GREEN if on_val else config.GREY, True, anchor="midright")
            else:
                gfx.blit_text(dst, label, self.size, r.center, col, on, anchor="center")
            if on:
                gfx.blit_text(dst, ">", self.size, (r.x - 22 + 4 * math.sin(t * 8), r.centery), config.CYAN, True, anchor="center")


# ---------------------------------------------------------------- panels
class Panel:
    """Base for full-screen sub-menus. handle() returns 'close' when the panel is done."""

    def handle(self, ev) -> str | None:
        return None

    def draw(self, dst, t, stars):
        pass


class SettingsPanel(Panel):
    def __init__(self, app):
        self.app = app
        s = app.save.settings
        a = app

        def setter(key):
            def f(v):
                s[key] = v
                a.apply_settings()
            return f

        self.list = MenuList([
            Item("Master volume", get=lambda: s["master"], set=setter("master"), kind="slider"),
            Item("Sound effects", get=lambda: s["sfx"], set=setter("sfx"), kind="slider"),
            Item("Music", get=lambda: s["music"], set=setter("music"), kind="slider"),
            Item("Fullscreen (F11)", get=lambda: s["fullscreen"], set=setter("fullscreen"), kind="toggle"),
            Item("Screen shake", get=lambda: s["shake"], set=setter("shake"), kind="toggle"),
            Item("Show FPS (F3)", get=lambda: s["show_fps"], set=setter("show_fps"), kind="toggle"),
            Item("Back", action=lambda: setattr(self, "done", True)),
        ], top=170, spacing=52, width=560, audio=app.audio)
        self.done = False

    def handle(self, ev):
        if ev.type == pygame.KEYDOWN and ev.key == pygame.K_ESCAPE:
            self.done = True
        else:
            self.list.handle(ev)
        if self.done:
            self.app.save.save()
            self.app.audio.play("ui_back")
            return "close"
        return None

    def draw(self, dst, t, stars):
        gfx.blit_text(dst, "SETTINGS", 54, (W // 2, 90), config.WHITE, True, anchor="center")
        self.list.draw(dst, t)
        gfx.blit_text(dst, "Arrows / mouse to change   Esc to go back", 18, (W // 2, H - 40), (140, 160, 190), anchor="center")


CONTROLS = [
    ("Move", "W A S D  /  Arrow keys  /  Left stick"),
    ("Aim", "Mouse  /  Right stick"),
    ("Fire", "Hold Left mouse button"),
    ("Dash (invulnerable)", "Space  /  Shift  /  Right mouse  /  A button"),
    ("Switch weapon", "1 2 3  /  Q E  /  Mouse wheel"),
    ("Pause", "Esc  /  P"),
    ("Fullscreen", "F11"),
    ("FPS and frame times", "F3"),
]

TIPS = [
    "Clear every wave to finish a sector, then pick one upgrade card.",
    "Dashing makes you invulnerable for a moment: use it through bullets and charges.",
    "Red lines are warnings. Chargers and snipers show where they will hit.",
    "Boss sectors come every fourth sector. Scrap you collect is kept even if you die.",
    "Spend scrap in the Armory for permanent upgrades and new weapons.",
]


class ControlsPanel(Panel):
    def handle(self, ev):
        if ev.type == pygame.KEYDOWN and ev.key in (pygame.K_ESCAPE, pygame.K_RETURN, pygame.K_SPACE, pygame.K_BACKSPACE):
            return "close"
        if ev.type == pygame.MOUSEBUTTONDOWN:
            return "close"
        return None

    def draw(self, dst, t, stars):
        gfx.blit_text(dst, "HOW TO PLAY", 54, (W // 2, 70), config.WHITE, True, anchor="center")
        y = 128
        for k, v in CONTROLS:
            gfx.blit_text(dst, k, 24, (W // 2 - 20, y), config.CYAN, True, anchor="topright")
            gfx.blit_text(dst, v, 24, (W // 2 + 4, y), config.WHITE, anchor="topleft")
            y += 34
        y += 14
        for tip in TIPS:
            gfx.blit_text(dst, "• " + tip, 19, (W // 2, y), (170, 195, 225), anchor="midtop")
            y += 26
        gfx.blit_text(dst, "Press any key to go back", 18, (W // 2, H - 36), (140, 160, 190), anchor="center")


class ArmoryPanel(Panel):
    """Permanent upgrades bought with scrap from past runs."""

    def __init__(self, app):
        self.app = app
        self.msg = ""
        self.msg_t = 0.0
        self.rows: list[tuple[str, str, Callable[[], str], Callable[[], bool], Callable[[], None]]] = []
        meta = app.save.meta
        for it in ARMORY:
            self.rows.append((it.name, it.desc, (lambda it=it: self._armory_label(it)), (lambda it=it: self._armory_can(it)), (lambda it=it: self._armory_buy(it))))
        for wid, cost in WEAPON_UNLOCKS.items():
            self.rows.append((WEAPONS[wid].name, WEAPONS[wid].desc, (lambda wid=wid, cost=cost: self._weapon_label(wid, cost)), (lambda wid=wid, cost=cost: self._weapon_can(wid, cost)), (lambda wid=wid, cost=cost: self._weapon_buy(wid, cost))))
        self.list = MenuList([Item((lambda r=r: r[2]()), action=r[4]) for r in self.rows] + [Item("Back", action=lambda: setattr(self, "done", True))], top=128, spacing=40, width=700, size=21, audio=app.audio)
        self.done = False

    # -- armory helpers
    def _armory_label(self, it) -> str:
        lv = self.app.save.meta["upgrades"].get(it.id, 0)
        if lv >= it.max_level:
            return f"{it.name}  Lv {lv}/{it.max_level}  MAX"
        return f"{it.name}  Lv {lv}/{it.max_level}   {it.cost(lv)} scrap"

    def _armory_can(self, it) -> bool:
        lv = self.app.save.meta["upgrades"].get(it.id, 0)
        return lv < it.max_level and self.app.save.meta["scrap"] >= it.cost(lv)

    def _armory_buy(self, it):
        if self._armory_can(it):
            meta = self.app.save.meta
            lv = meta["upgrades"].get(it.id, 0)
            meta["scrap"] -= it.cost(lv)
            meta["upgrades"][it.id] = lv + 1
            self.app.save.save()
            self.app.audio.play("upgrade")
            self.msg, self.msg_t = f"{it.name} upgraded", 2.0
        else:
            self.msg, self.msg_t = "Not enough scrap (or already maxed)", 2.0
            self.app.audio.play("ui_back")

    def _weapon_label(self, wid, cost) -> str:
        if wid in self.app.save.meta["unlocked_weapons"]:
            return f"{WEAPONS[wid].name}   UNLOCKED"
        return f"Unlock {WEAPONS[wid].name}   {cost} scrap"

    def _weapon_can(self, wid, cost) -> bool:
        return wid not in self.app.save.meta["unlocked_weapons"] and self.app.save.meta["scrap"] >= cost

    def _weapon_buy(self, wid, cost):
        if self._weapon_can(wid, cost):
            self.app.save.meta["scrap"] -= cost
            self.app.save.meta["unlocked_weapons"].append(wid)
            self.app.save.save()
            self.app.audio.play("upgrade")
            self.msg, self.msg_t = f"{WEAPONS[wid].name} will now appear in upgrade offers", 2.4
        else:
            self.msg, self.msg_t = "Not enough scrap (or already unlocked)", 2.0
            self.app.audio.play("ui_back")

    def handle(self, ev):
        if ev.type == pygame.KEYDOWN and ev.key == pygame.K_ESCAPE:
            self.done = True
        else:
            self.list.handle(ev)
        if self.done:
            self.app.audio.play("ui_back")
            return "close"
        return None

    def draw(self, dst, t, stars):
        gfx.blit_text(dst, "ARMORY", 54, (W // 2, 60), config.WHITE, True, anchor="center")
        gfx.blit_text(dst, f"Scrap: {self.app.save.meta['scrap']}", 26, (W // 2, 102), config.AMBER, True, anchor="center")
        self.list.draw(dst, t)
        sel = self.list.sel
        if sel < len(self.rows):
            gfx.blit_text(dst, self.rows[sel][1], 20, (W // 2, H - 70), (170, 200, 230), anchor="center")
        if self.msg_t > 0:
            self.msg_t -= 1 / 60
            gfx.blit_text(dst, self.msg, 22, (W // 2, H - 36), config.GREEN, True, anchor="center")


# ---------------------------------------------------------------- HUD
def draw_hunt_arrows(dst: pygame.Surface, w, t: float) -> None:
    """When only a few hostiles are left, point at the ones that are off-screen so the last turret is never a search."""
    live = [e for e in w.enemies if e.alive and not e.boss]
    if not live or len(live) > 4 or w.boss is not None:
        return
    cx, cy = w._cam
    for e in live:
        sx, sy = e.x - cx, e.y - cy
        if 0 <= sx <= W and 0 <= sy <= H:
            continue
        ang = math.atan2(sy - H / 2, sx - W / 2)
        ex = min(max(W / 2 + math.cos(ang) * 2000, 26), W - 26)
        ey = min(max(H / 2 + math.sin(ang) * 2000, 70), H - 26)
        # clamp along the ray so the arrow sits on the screen edge
        k = min((W / 2 - 26) / max(abs(math.cos(ang)), 1e-6), (H / 2 - 40) / max(abs(math.sin(ang)), 1e-6))
        ex, ey = W / 2 + math.cos(ang) * k, H / 2 + math.sin(ang) * k
        pulse = 0.6 + 0.4 * math.sin(t * 6)
        col = (255, int(90 + 60 * pulse), 90)
        pts = [(ex + math.cos(ang) * 14, ey + math.sin(ang) * 14), (ex + math.cos(ang + 2.5) * 12, ey + math.sin(ang + 2.5) * 12),
               (ex + math.cos(ang - 2.5) * 12, ey + math.sin(ang - 2.5) * 12)]
        pygame.draw.polygon(dst, col, pts)
        pygame.draw.polygon(dst, (255, 255, 255), pts, 1)


def draw_hud(dst: pygame.Surface, run, t: float, fps_text: str | None = None):
    w = run.world
    p = w.player
    st = p.stats
    draw_hunt_arrows(dst, w, t)
    # hull bar
    bw, bh = 250, 18
    gfx.blit_text(dst, "HULL", 14, (16, 12), (160, 200, 230))
    pygame.draw.rect(dst, (16, 24, 40), (16, 28, bw, bh), border_radius=3)
    f = max(0.0, p.hp / st.max_hp)
    col = config.GREEN if f > 0.5 else config.AMBER if f > 0.25 else config.RED
    if f <= 0.25 and int(t * 6) % 2:
        col = (255, 255, 255)
    pygame.draw.rect(dst, col, (16, 28, int(bw * f), bh), border_radius=3)
    pygame.draw.rect(dst, (190, 210, 235), (16, 28, bw, bh), 2, border_radius=3)
    gfx.blit_text(dst, f"{int(p.hp)}/{int(st.max_hp)}", 14, (16 + bw // 2, 28 + bh // 2), (0, 0, 0) if f > 0.5 else config.WHITE, anchor="center", shadow=False)
    # dash
    dcd = st.dash_cooldown
    ready = 1.0 - (p.dash_cd / dcd if dcd > 0 else 0)
    pygame.draw.rect(dst, (16, 24, 40), (16, 52, bw, 6))
    pygame.draw.rect(dst, config.VIOLET if ready >= 1 else (90, 70, 140), (16, 52, int(bw * min(1, ready)), 6))
    gfx.blit_text(dst, "DASH", 11, (bw + 22, 50), (150, 130, 200))
    # weapons
    for i, wp in enumerate(p.weapons):
        x, y = 16 + i * 104, H - 58
        sel = i == p.cur
        pygame.draw.rect(dst, (14, 22, 38), (x, y, 98, 44), border_radius=4)
        pygame.draw.rect(dst, wp.d.color if sel else (70, 84, 110), (x, y, 98, 44), 3 if sel else 1, border_radius=4)
        gfx.blit_text(dst, f"{i + 1}", 13, (x + 6, y + 3), (160, 180, 210))
        gfx.blit_text(dst, wp.d.name, 14, (x + 49, y + 18), wp.d.color if sel else (150, 165, 190), True, anchor="center", shadow=False)
        cdf = max(0.0, wp.cd) / max(0.05, wp.d.cooldown / st.rate_mult)
        pygame.draw.rect(dst, (30, 40, 60), (x + 8, y + 34, 82, 4))
        pygame.draw.rect(dst, wp.d.color, (x + 8, y + 34, int(82 * (1 - min(1, cdf))), 4))
    # top right
    gfx.blit_text(dst, f"SECTOR {w.sector}  ·  {w.biome.name}", 18, (W - 16, 12), w.biome.accent, True, anchor="topright")
    gfx.blit_text(dst, f"SCORE {run.total_score + w.score:,}", 22, (W - 16, 34), config.WHITE, True, anchor="topright")
    gfx.blit_text(dst, f"SCRAP {run.scrap + w.scrap}", 18, (W - 16, 62), config.AMBER, True, anchor="topright")
    if w.combo >= 3:
        gfx.blit_text(dst, f"x{1 + min(w.combo, 40) * 0.05:.2f}  COMBO {w.combo}", 20, (W - 16, 86), config.AMBER if w.combo < 15 else config.RED, True, anchor="topright")
    if not w.boss_kind and w.intro <= 0 and not w.cleared:
        gfx.blit_text(dst, f"WAVE {min(w.wave_i, w.wave_total)}/{w.wave_total}   HOSTILES {w.alive_count()}", 16, (W // 2, 12), (170, 195, 225), anchor="midtop")
    # boss bar
    b = w.boss
    if b is not None and b.alive:
        bw2 = 480
        x = (W - bw2) // 2 + 40
        gfx.blit_text(dst, b.NAME, 18, (W // 2 + 40, 46), b.COLOR, True, anchor="midtop")
        pygame.draw.rect(dst, (20, 14, 22), (x, 72, bw2, 14), border_radius=3)
        pygame.draw.rect(dst, b.COLOR, (x, 72, int(bw2 * max(0, b.hp / b.max_hp) * min(1.0, 1.0 - max(0.0, b.intro) / 2.0)), 14), border_radius=3)
        pygame.draw.rect(dst, (230, 220, 235), (x, 72, bw2, 14), 2, border_radius=3)
        for mk in (0.33, 0.66):
            pygame.draw.line(dst, (230, 220, 235), (x + bw2 * mk, 72), (x + bw2 * mk, 86), 2)
    # banner
    if w.banner_t > 0 and run.mode != "pause":
        a = min(1.0, w.banner_t / 0.5)
        s = gfx.text(w.banner_text, 46, config.WHITE, True)
        s.set_alpha(int(255 * a))
        dst.blit(s, s.get_rect(center=(W // 2, H // 3)))
    if fps_text:
        gfx.blit_text(dst, fps_text, 14, (W - 10, H - 20), (150, 255, 170), anchor="bottomright")
