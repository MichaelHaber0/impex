"""Procedural audio: every effect and every music loop is synthesised with numpy at start-up. No audio files."""
from __future__ import annotations

import time

import numpy as np

from . import log as vlog

_log = vlog.get("audio")
SR = 22050
_rng = np.random.default_rng(7)


# ---------------------------------------------------------------- synthesis primitives
def _t(dur: float) -> np.ndarray:
    return np.arange(int(SR * dur), dtype=np.float32) / SR


def osc(kind: str, freq, dur: float) -> np.ndarray:
    """freq is a number or a (start, end) pair swept exponentially over the duration."""
    t = _t(dur)
    if isinstance(freq, (tuple, list)):
        f0, f1 = float(freq[0]), float(freq[1])
        f = f0 * (f1 / f0) ** (t / max(dur, 1e-6))
    else:
        f = np.full_like(t, float(freq))
    ph = np.cumsum(f) * (2 * np.pi / SR)
    if kind == "sine":
        return np.sin(ph)
    if kind == "square":
        return np.sign(np.sin(ph)) * 0.6
    if kind == "saw":
        return (2 * ((ph / (2 * np.pi)) % 1.0) - 1) * 0.7
    if kind == "tri":
        return (2 * np.abs(2 * ((ph / (2 * np.pi)) % 1.0) - 1) - 1)
    if kind == "noise":
        return _rng.uniform(-1, 1, len(t)).astype(np.float32)
    raise ValueError(kind)


def env(n: int, attack: float = 0.004, curve: float = 3.0) -> np.ndarray:
    x = np.linspace(0, 1, n, dtype=np.float32)
    a = np.minimum(1.0, x * n / max(1, attack * SR))
    return a * (1 - x) ** curve


def lowpass(x: np.ndarray, k: int) -> np.ndarray:
    if k <= 1:
        return x
    return np.convolve(x, np.ones(k, dtype=np.float32) / k, mode="same")


def voice(kind, freq, dur, vol=0.5, curve=3.0, attack=0.004, lp=1) -> np.ndarray:
    w = osc(kind, freq, dur)
    return lowpass(w * env(len(w), attack, curve), lp) * vol


def mix(*parts: np.ndarray) -> np.ndarray:
    n = max(len(p) for p in parts)
    out = np.zeros(n, dtype=np.float32)
    for p in parts:
        out[: len(p)] += p
    return out


def seq(notes, step: float, kind="square", vol=0.4, curve=2.0, lp=1) -> np.ndarray:
    """A run of notes (Hz, 0 = rest), one per step."""
    return np.concatenate([voice(kind, f, step, vol, curve, lp=lp) if f else np.zeros(int(SR * step), np.float32) for f in notes])


def to_sound_array(x: np.ndarray, gain: float = 1.0) -> np.ndarray:
    x = np.tanh(x * gain)                       # soft limiter: never clips
    fade = min(len(x) // 8, 220)
    if fade:
        x = x.copy()
        x[-fade:] *= np.linspace(1, 0, fade, dtype=np.float32)
    s = (x * 32000).astype(np.int16)
    return np.ascontiguousarray(np.stack([s, s], axis=1))


# ---------------------------------------------------------------- effects
def build_sfx() -> dict[str, np.ndarray]:
    sfx: dict[str, np.ndarray] = {}
    sfx["pulse"] = mix(voice("square", (900, 260), 0.09, 0.35, 2.5), voice("noise", 0, 0.05, 0.15, 4, lp=3))
    sfx["scatter"] = mix(voice("noise", 0, 0.22, 0.6, 2.2, lp=4), voice("saw", (200, 60), 0.2, 0.4, 2))
    sfx["rail"] = mix(voice("saw", (2400, 90), 0.38, 0.45, 1.6), voice("noise", 0, 0.12, 0.35, 3, lp=2), voice("sine", (120, 50), 0.4, 0.5, 2))
    sfx["plasma"] = mix(voice("sine", (180, 520), 0.25, 0.5, 1.5), voice("square", (90, 200), 0.18, 0.25, 2))
    sfx["arc"] = mix(voice("noise", 0, 0.1, 0.4, 2.5, lp=2), voice("saw", (1800, 500), 0.1, 0.3, 2))
    sfx["hit"] = voice("noise", 0, 0.05, 0.35, 3, lp=5)
    sfx["crit"] = mix(voice("noise", 0, 0.08, 0.35, 3, lp=3), voice("sine", (1300, 1900), 0.1, 0.3, 2))
    sfx["kill"] = mix(voice("noise", 0, 0.16, 0.5, 2.5, lp=6), voice("sine", (300, 70), 0.16, 0.5, 2.5))
    sfx["explode"] = mix(voice("noise", 0, 0.65, 0.8, 2.0, lp=14), voice("sine", (110, 30), 0.6, 0.8, 2))
    sfx["bigboom"] = mix(voice("noise", 0, 1.3, 0.9, 1.6, lp=18), voice("sine", (90, 24), 1.2, 0.9, 1.5))
    sfx["dash"] = mix(voice("noise", 0, 0.18, 0.4, 2, lp=8), voice("sine", (300, 900), 0.18, 0.25, 2))
    sfx["hurt"] = mix(voice("saw", (320, 90), 0.28, 0.5, 2), voice("noise", 0, 0.12, 0.3, 3, lp=4))
    sfx["pickup"] = seq([660, 880, 1320], 0.045, "square", 0.3, 1.5)
    sfx["heal"] = seq([520, 660, 780, 1040], 0.055, "sine", 0.45, 1.2)
    sfx["ui_move"] = voice("square", 540, 0.04, 0.22, 2)
    sfx["ui_select"] = seq([440, 660], 0.06, "square", 0.3, 1.5)
    sfx["ui_back"] = seq([440, 300], 0.06, "square", 0.25, 1.5)
    sfx["upgrade"] = seq([523, 659, 784, 1047, 1319], 0.07, "tri", 0.5, 1.4)
    sfx["warn"] = voice("square", 880, 0.09, 0.28, 1.5)
    sfx["roar"] = mix(voice("saw", (90, 46), 1.1, 0.7, 1.2, lp=3), voice("noise", 0, 1.0, 0.3, 1.5, lp=12))
    sfx["clear"] = seq([392, 494, 587, 784, 988], 0.09, "square", 0.32, 1.3)
    sfx["gameover"] = seq([330, 311, 294, 262, 196, 131], 0.17, "saw", 0.4, 1.0, lp=3)
    sfx["victory"] = seq([523, 659, 784, 1047, 784, 1047, 1319, 1568], 0.12, "tri", 0.55, 1.1)
    sfx["spawn"] = voice("sine", (200, 800), 0.25, 0.25, 1.2)
    sfx["mine"] = voice("square", 1500, 0.05, 0.25, 2)
    return {k: to_sound_array(v) for k, v in sfx.items()}


# ---------------------------------------------------------------- music
_TRACKS = {
    #            bpm, root Hz, scale (semitones), bass pattern degrees, arp pattern degrees, lead wave
    "menu":   (96, 110.00, (0, 3, 5, 7, 10), (0, 0, 3, 2), (0, 2, 4, 2, 3, 2, 4, 1), "tri"),
    "biome0": (124, 98.00, (0, 3, 5, 7, 10), (0, 0, 2, 3), (0, 2, 4, 5, 4, 2, 3, 1), "square"),
    "biome1": (132, 87.31, (0, 2, 3, 7, 8), (0, 3, 0, 4), (0, 4, 2, 5, 3, 6, 2, 4), "saw"),
    "biome2": (140, 82.41, (0, 1, 5, 7, 8), (0, 0, 1, 0), (0, 3, 1, 4, 2, 5, 1, 3), "saw"),
    "boss":   (152, 73.42, (0, 1, 3, 6, 7), (0, 0, 1, 0), (0, 4, 1, 5, 2, 6, 3, 5), "square"),
}


def _degree(root: float, scale, d: int, octave: int = 0) -> float:
    n = len(scale)
    semi = scale[d % n] + 12 * (d // n) + 12 * octave
    return root * 2 ** (semi / 12)


def build_music(name: str, bars: int = 8) -> np.ndarray:
    bpm, root, scale, bass_pat, arp_pat, lead = _TRACKS[name]
    beat = 60.0 / bpm
    step = beat / 2
    steps = bars * 8
    bass, arp, drums, pad = [], [], [], []
    kick = voice("sine", (150, 45), 0.22, 0.9, 2.2)
    hat = voice("noise", 0, 0.05, 0.22, 3, lp=2)
    snare = mix(voice("noise", 0, 0.16, 0.5, 2.2, lp=3), voice("sine", (220, 140), 0.12, 0.3, 2))
    n_step = int(SR * step)
    total = n_step * steps
    out = np.zeros(total, dtype=np.float32)
    for i in range(steps):
        bar = i // 8
        pos = i % 8
        o = i * n_step
        deg = bass_pat[bar % len(bass_pat)]
        if pos % 2 == 0 or name in ("biome2", "boss"):
            b = voice("saw", _degree(root, scale, deg), step * 0.95, 0.42, 1.6, lp=6)
            out[o:o + len(b)] += b[: total - o]
        a = voice(lead, _degree(root, scale, arp_pat[pos] + deg, 2), step * 0.9, 0.16, 2.2, lp=2)
        out[o:o + len(a)] += a[: total - o]
        if pos in (0, 4) or (name in ("biome2", "boss") and pos in (3, 6)):
            out[o:o + len(kick)] += kick[: total - o]
        if pos in (2, 6) and name != "menu":
            out[o:o + len(snare)] += snare[: total - o]
        if pos % 2 == 1 or name in ("biome2", "boss"):
            out[o:o + len(hat)] += hat[: total - o]
        if pos == 0:
            chord = mix(*[voice("sine", _degree(root, scale, deg + k, 1), step * 8 * 0.98, 0.10, 0.5, attack=0.4) for k in (0, 2, 4)])
            out[o:o + len(chord)] += chord[: total - o]
    return to_sound_array(out, 0.9)


# ---------------------------------------------------------------- player-facing mixer
class Audio:
    MUSIC_CHANNEL = 0

    def __init__(self, enabled: bool = True):
        self.ok = False
        self.sounds: dict = {}
        self.tracks: dict = {}
        self.current: str | None = None
        self.master = 0.8
        self.sfx_vol = 0.8
        self.music_vol = 0.5
        self._last: dict[str, float] = {}
        self._music_chan = None
        if not enabled:
            return
        try:
            import pygame
            self.pg = pygame
            if not pygame.mixer.get_init():
                pygame.mixer.init(SR, -16, 2, 512)
            pygame.mixer.set_num_channels(20)
            pygame.mixer.set_reserved(1)
            self._music_chan = pygame.mixer.Channel(self.MUSIC_CHANNEL)
            t0 = time.perf_counter()
            self.sounds = {k: pygame.sndarray.make_sound(v) for k, v in build_sfx().items()}
            self.ok = True
            _log.info("sfx built in %.2fs", time.perf_counter() - t0)
        except Exception as e:  # no sound device is not fatal
            _log.warning("audio disabled: %s", e)

    def set_volumes(self, master: float, sfx: float, music: float):
        self.master, self.sfx_vol, self.music_vol = master, sfx, music
        if self.ok and self._music_chan is not None:
            self._music_chan.set_volume(self.master * self.music_vol)

    def play(self, name: str, vol: float = 1.0):
        if not self.ok:
            return
        snd = self.sounds.get(name)
        if snd is None:
            return
        now = time.perf_counter()
        if now - self._last.get(name, 0.0) < 0.035:   # same sound twice inside 35 ms is just mud
            return
        self._last[name] = now
        ch = snd.play()
        if ch is not None:
            ch.set_volume(min(1.0, self.master * self.sfx_vol * vol))

    def music(self, name: str | None):
        if not self.ok or name == self.current:
            return
        self.current = name
        if name is None:
            self._music_chan.stop()
            return
        snd = self.tracks.get(name)
        if snd is None:
            t0 = time.perf_counter()
            snd = self.pg.sndarray.make_sound(build_music(name))
            self.tracks[name] = snd
            _log.info("music %s built in %.2fs", name, time.perf_counter() - t0)
        self._music_chan.play(snd, loops=-1, fade_ms=600)
        self._music_chan.set_volume(self.master * self.music_vol)
