// The hands of IMPEX Dive (ADR-0393; on a Mac ADR-0463, mac/Hands.swift, and on Linux ADR-0501, linux/hands.py, with the same lines). On Windows: one small helper that stays open while Dive is, because starting PowerShell for
// every click (as the PC tools do) takes about a second. Hands.cs moves the mouse, types, reads the controls and notices at once when
// the user takes over or presses Esc twice; this file starts it and speaks JSON lines with it. It holds no key and sees no words of the user.
import type { Line } from "./aim.ts";
import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { childEnv } from "../tools/builtin/pc.ts";
import type { Rect } from "./actions.ts";
import { linuxApp } from "./linux/apps.ts";
import { macApp } from "./mac/apps.ts";
import type { Grey, Stroke } from "./sketch.ts";
import { SECRET_WINDOWS, type Box, type Control, type FileThere, type Front } from "./policy.ts";

const SOURCE = path.join(import.meta.dirname, "windows", "Hands.cs");
const REFERENCES = ["System", "System.Core", "System.Web.Extensions", "System.Drawing", "WindowsBase", "UIAutomationClient", "UIAutomationTypes"];

/** Why a step did not run: `taken` the user moved the mouse or typed, `stopped` they pressed Esc twice or Stop, `own` it would hit IMPEX's own window,
 *  `typing` they are writing to IMPEX, `changed` something else is there than what was looked at (nothing was done yet), `moved` the same in the middle. */
export type HandsCode = "taken" | "stopped" | "own" | "elevated" | "failed" | "gone" | "typing" | "changed" | "moved";
export class HandsError extends Error {
  readonly code: HandsCode;
  constructor(message: string, code: HandsCode) {
    super(message);
    this.name = "HandsError";
    this.code = code;
  }
}

export interface Found extends Control { x: number; y: number; front: Front }
/** What was looked at and judged. Right before a button or key goes down the helper compares it with what is there. */
export interface Was { win?: number; name?: string; type?: string; loose?: true }
/** `loose`: a number in the name may have changed since, as on a button that counts seconds. */
export const was = (seen: { control?: Control | undefined; front: Front }, loose = false): Was => ({ ...(seen.front.win !== undefined ? { win: seen.front.win } : {}), ...(seen.control ? { name: seen.control.name, type: seen.control.type, ...(loose && /\d/.test(seen.control.name) ? { loose: true as const } : {}) } : {}) });
/** `set`: a button that is chosen, a box that is ticked, a field with something in it (never what); left out where that means nothing. */
export interface Listed { name: string; type: string; /** Its middle. */ x: number; y: number; /** How large it is. */ w?: number; h?: number; on: boolean; set?: boolean; /** The computer's own name for this field, the same while its page is open. */ id?: string; /** Of a radio button: the how manieth of how many that belong together, when the program says so. */ pos?: number; size?: number }

/** What the helper noticed on the screen (ADR-0472): programs by their name, never a title, a word, which key or how many. */
export type Noticed = { k: "click"; x: number; y: number; right?: true } | { k: "wheel"; n: number } | { k: "keys" } | { k: "mouse"; x: number; y: number }
  | { k: "scrolled"; dir: "up" | "down" } | { k: "opened" | "closed" | "moved" | "sized" | "minimized" | "back" | "front" | "page"; app: string };
const APPS = ["opened", "closed", "moved", "sized", "minimized", "back", "front", "page"];
/** "elsewhere": while a question stood there the user clicked or typed in another window. */
export type HandsEvent = { ev: "saw"; what: Noticed[] } | { ev: "taken" | "idle" | "stop" | "elsewhere" } | { ev: "gone"; why: string }
  /** On a Mac: what the user has allowed IMPEX in macOS' settings by now. */
  | { ev: "access"; control: boolean; screen: boolean };

/** Whether passwords can be seen on the screen. The only part that also runs with computer control off. */
export interface Eyes {
  /** From now on: look for windows with passwords. `own`: IMPEX's window, whose glass pane hides nothing. */
  guard(own: number[]): void;
  /** The app whose passwords could be seen anywhere on any screen at some time from `since` (as Date.now() counts) until now; "": none.
   *  Rejects when nobody can say, because it was not looking all that time. */
  secret(since: number): Promise<string>;
  close(): void;
}

export interface Hands extends Eyes {
  /** A Mac: Command is the key for shortcuts (mac/keys.ts). */
  mac?: boolean;
  /** Linux (ADR-0501): keys as on Windows. */
  linux?: boolean;
  /** From now on: whose windows are never touched, how fast, and which screen. Ends an earlier stop. */
  arm(o: { own: number[]; speed: "deliberate" | "balanced" | "fast"; /** "person": each letter takes as long as a person's finger does. */ typing?: "slow" | "person" | "quick" }): Promise<void>;
  /** Nothing moves any more until the next arm. Returns at once. */
  stop(): void;
  /** Whether the user's own mouse and keys count as taking over (not while they answer a question of IMPEX). */
  watch(on: boolean): void;
  click(at: { x: number; y: number }, button: "left" | "right", count: number, was?: Was): Promise<void>;
  move(at: { x: number; y: number }): Promise<void>;
  drag(from: { x: number; y: number }, to: { x: number; y: number }, was?: Was): Promise<void>;
  /** Freehand lines with the button down, from the corner `at`. They end at once when another window than `win` is there. */
  strokes(at: { x: number; y: number }, win: number | undefined, lines: readonly Stroke[]): Promise<void>;
  /** How light each spot of the screen is there. For comparing in here; it goes to no model. */
  grey(part: Rect, cols: number, rows: number): Promise<Grey>;
  /** The same of a picture file, cut to this shape. */
  picture(file: Buffer, cols: number, rows: number): Promise<Grey>;
  scroll(at: { x: number; y: number } | undefined, notches: number): Promise<void>;
  type(text: string, newline: "enter" | "shift", was?: Was): Promise<number>;
  keys(chords: string[][], was?: Was): Promise<void>;
  /** These keys together, down for so long. */
  hold(chord: string[], ms: number, was?: Was): Promise<void>;
  /** The mouse from where it is, as a hand pushes it: a game that has caught the pointer turns by it. */
  turn(dx: number, dy: number): Promise<void>;
  /** Where the mouse is. */
  cursor(): Promise<{ x: number; y: number }>;
  /** What is under a point; `near`: what the model aims at, looked for a little around the point. */
  at(at: { x: number; y: number }, near?: string): Promise<Found>;
  focus(): Promise<{ control?: Control; front: Front }>;
  front(): Promise<Front>;
  /** The words and buttons around a point, or around what has the keyboard. `close`: only words right at the point. Rejects when Windows cannot
   *  say: an empty answer means that there is nothing. */
  box(at?: { x: number; y: number }, close?: boolean): Promise<Box>;
  /** The entries of the closed list that has the keyboard; it opens for a moment. Undefined: nobody can say. */
  options(): Promise<string[] | undefined>;
  /** The files that go by this name in the folder window `win`. */
  files(win: number, name: string): Promise<FileThere[]>;
  /** `words`: also the plain words of the page, as type "Text": what is asked stands there. */
  controls(screen: Rect, find?: string, words?: boolean): Promise<{ front: Front; items: Listed[] }>;
  /** The words on this part of the screen, read by the computer itself: nothing leaves it. Rejects where it cannot read. */
  read?(part: Rect): Promise<Line[]>;
  open(what: string): Promise<string>;
}

export interface HandsOptions {
  /** No hooks and no input: `guard` and `secret` only. */
  eyesOnly?: boolean;
  onEvent(e: HandsEvent): void;
  spawn?: () => ChildProcess;
  /** Which computer this is, for tests. */
  platform?: NodeJS.Platform;
}

const quote = (s: string) => `'${s.replace(/'/g, "''")}'`;
/** Windows' own PowerShell compiles the helper from its source each time: nothing to install, no program file to trust. */
export function handsCommand(source = SOURCE, eyesOnly = false): [string, string[]] {
  const script = `$ErrorActionPreference='Stop'; Add-Type -TypeDefinition ([IO.File]::ReadAllText(${quote(source)})) -ReferencedAssemblies ${REFERENCES.map(quote).join(",")}; [ImpexHands]::${eyesOnly ? "RunEyes" : "Run"}()`;
  return ["powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script]];
}

function noticed(all: unknown): Noticed[] {
  if (!Array.isArray(all)) return [];
  return all.slice(0, 20).flatMap((o: Record<string, unknown>): Noticed[] => {
    const k = String(o?.k), n = Number(o?.n), x = Number(o?.x), y = Number(o?.y);
    if (APPS.includes(k)) return [{ k: k as "opened", app: String(o.app ?? "") }];
    if (k === "keys") return [{ k }];
    if (k === "wheel") return n ? [{ k, n }] : [];
    if (k === "mouse" || k === "click") return Number.isFinite(x) && Number.isFinite(y) ? [k === "click" ? { k, x, y, ...(o.right ? { right: true as const } : {}) } : { k, x, y }] : [];
    return [];
  });
}

/** The Mac's helper, compiled with the app (scripts/build-mac-hands.ts). In a checkout without it Apple's own compiler makes it once per version of the source. */
export const MAC_SOURCE = path.join(import.meta.dirname, "mac", "Hands.swift"), MAC_HELPER = path.join(import.meta.dirname, "mac", "impex-hands");
export function macHandsCommand(eyesOnly = false, helper = MAC_HELPER, source = MAC_SOURCE): [string, string[]] {
  const more = eyesOnly ? ["--eyes"] : [];
  if (fs.existsSync(helper)) return [helper, more];
  const made = path.join(os.homedir(), "Library", "Caches", "impex-hands", createHash("sha256").update(fs.readFileSync(source)).digest("hex").slice(0, 16));
  if (fs.existsSync(made)) return [made, more];
  return ["/bin/sh", ["-c", 'mkdir -p "$(dirname "$1")" && /usr/bin/xcrun swiftc -O -swift-version 5 "$2" -o "$1.$$" >&2 && mv "$1.$$" "$1" && helper="$1" && shift 2 && exec "$helper" "$@"', "sh", made, source, ...more]];
}

/** Linux' helper (ADR-0501) is a script for the Python every desktop has: nothing is compiled. `-I`: it takes nothing from the folder it is started in or from the user's own settings. */
export const LINUX_HELPER = path.join(import.meta.dirname, "linux", "hands.py");
export function linuxHandsCommand(eyesOnly = false, helper = LINUX_HELPER): [string, string[]] {
  return [fs.existsSync("/usr/bin/python3") ? "/usr/bin/python3" : "python3", ["-I", helper, ...(eyesOnly ? ["--eyes"] : [])]];
}

/** What the Linux helper needs to reach the screen and the programs' descriptions of their windows: names the wall of `childEnv` takes for
 *  secrets by their letters (a file's path, a socket's address, the word "x11"). */
export function linuxHandsEnv(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const out = childEnv(env);
  for (const k of ["XAUTHORITY", "DBUS_SESSION_BUS_ADDRESS", "XDG_SESSION_TYPE", "WAYLAND_DISPLAY"]) { const v = env[k]; if (v && v.length < 600 && !/\s/.test(v)) out[k] = v; }
  return out;
}
export function startHands(o: HandsOptions): Hands {
  const platform = o.platform ?? process.platform, mac = platform === "darwin", linux = platform === "linux";
  const system = mac ? "macOS" : linux ? "The desktop" : "Windows", helper = mac ? "Mac" : linux ? "Linux" : "Windows";
  const [program, args] = o.spawn ? ["", []] : mac ? macHandsCommand(o.eyesOnly) : linux ? linuxHandsCommand(o.eyesOnly) : handsCommand(SOURCE, o.eyesOnly);
  const child = (o.spawn ?? (() => spawn(program, args, { windowsHide: true, stdio: ["pipe", "pipe", "pipe"], env: linux ? linuxHandsEnv() : childEnv() })))();
  const waiting = new Map<number, { resolve(v: Record<string, unknown>): void; reject(e: Error): void; timer: NodeJS.Timeout }>();
  let id = 0;
  let rest = "";
  let gone: string | undefined;
  let errors = "";

  const end = (why: string) => {
    if (gone !== undefined) return;
    gone = why;
    for (const w of waiting.values()) { clearTimeout(w.timer); w.reject(new HandsError(why, "gone")); }
    waiting.clear();
    o.onEvent({ ev: "gone", why });
  };
  child.on("error", (e) => end(`The ${helper} helper did not start: ${e.message}`));
  child.on("exit", (code) => end(`The ${helper} helper ended (${code ?? "stopped"}).${errors ? ` ${errors.trim().slice(-300)}` : ""}`));
  child.stdin!.on("error", () => {}); // it ended: "exit" says so
  child.stderr!.setEncoding("utf8").on("data", (d: string) => { errors = (errors + d).slice(-2000); });
  child.stdout!.setEncoding("utf8").on("data", (d: string) => {
    rest += d;
    for (let nl = rest.indexOf("\n"); nl >= 0; nl = rest.indexOf("\n")) {
      const line = rest.slice(0, nl).trim();
      rest = rest.slice(nl + 1);
      if (!line.startsWith("{")) continue;
      let m: Record<string, unknown>;
      try { m = JSON.parse(line) as Record<string, unknown>; } catch { continue; }
      if (m.ev === "taken" || m.ev === "idle" || m.ev === "stop" || m.ev === "elsewhere") { o.onEvent({ ev: m.ev }); continue; }
      if (m.ev === "saw") { const what = noticed(m.what); if (what.length) o.onEvent({ ev: "saw", what }); continue; }
      if (m.ev === "access") { o.onEvent({ ev: "access", control: m.control === true, screen: m.screen === true }); continue; }
      // Then the user could not take over, and Esc would do nothing.
      if (m.ev === "nohook") { end(`${system} does not let it notice when you take the mouse or press Esc.`); child.kill(); continue; }
      const w = waiting.get(Number(m.id));
      if (!w) continue;
      waiting.delete(Number(m.id));
      clearTimeout(w.timer);
      if (m.ok) w.resolve(m); else w.reject(new HandsError(String(m.error ?? "It did not work."), (m.code as HandsCode) ?? "failed"));
    }
  });

  /** The first request also waits for the helper to be compiled. */
  const ask = (op: string, more: object = {}, ms = id === 0 ? 45_000 : 20_000): Promise<Record<string, unknown>> => new Promise((resolve, reject) => {
    if (gone !== undefined) return reject(new HandsError(gone, "gone"));
    const n = ++id;
    const timer = setTimeout(() => { waiting.delete(n); reject(new HandsError(`${system} did not answer in time.`, "failed")); }, ms);
    waiting.set(n, { resolve, reject, timer });
    child.stdin!.write(`${JSON.stringify({ id: n, op, ...more })}\n`);
  });
  const later = (op: string, more: object = {}) => { if (gone === undefined) child.stdin!.write(`${JSON.stringify({ id: 0, op, ...more })}\n`); };

  const grey = (m: Record<string, unknown>, w: number, h: number): Grey => {
    const d = new Uint8Array(Buffer.from(String(m.grey ?? ""), "base64"));
    if (d.length !== w * h) throw new HandsError(`${system} did not show the picture.`, "failed");
    return { w, h, d };
  };
  const strings = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
  const front = (m: Record<string, unknown>): Front => ({ app: mac ? macApp(String(m.app ?? ""), String(m.bundle ?? "")) : linux ? linuxApp(String(m.app ?? ""), String(m.bundle ?? "")) : String(m.app ?? "").toLowerCase(), ...(mac ? { mac: true } : {}), title: String(m.title ?? ""), ...(m.win ? { win: Number(m.win) } : {}), ...(typeof m.mid_x === "number" && typeof m.mid_y === "number" ? { mid: { x: m.mid_x, y: m.mid_y } } : {}), ...(m.clip ? { clip: Number(m.clip) } : {}), ...(m.own ? { own: true } : {}), ...(m.elevated ? { elevated: true } : {}) });
  const control = (m: Record<string, unknown>): Control => ({ name: String(m.name ?? ""), type: String(m.type ?? ""), ...(m.password ? { password: true } : {}), around: strings(m.around), ...(typeof m.high === "number" ? { h: m.high } : {}), ...(typeof m.value === "string" ? { value: m.value } : {}), ...(typeof m.press === "string" && m.press ? { press: m.press } : {}),
    ...(m.tip ? { tip: String(m.tip) } : {}), ...(typeof m.lines === "boolean" ? { lines: m.lines } : {}), ...(Array.isArray(m.options) ? { options: strings(m.options) } : {}), ...(m.choice ? { choice: true } : {}),
    ...(m.fixed ? { fixed: true } : {}), ...(m.copied === "files" ? { copied: "files" as const } : {}) });

  return {
    ...(mac ? { mac } : {}), ...(linux ? { linux } : {}),
    guard: (own) => later("guard", { own, ...SECRET_WINDOWS }),
    secret: async (since) => String((await ask("see", { since: Math.round(since) })).secret || ""),
    arm: async (a) => void (await ask("arm", a)),
    stop: () => later("stop"),
    watch: (on) => later("watch", { on }),
    click: async (at, button, count, w) => void (await ask("click", { ...at, button, count, was: w })),
    move: async (at) => void (await ask("move", at)),
    drag: async (from, to, w) => void (await ask("drag", { ...from, to_x: to.x, to_y: to.y, was: w })),
    strokes: async (at, win, lines) => void (await ask("strokes", { ...at, win: win ?? 0, strokes: lines }, 60_000 + lines.reduce((n, l) => n + l.length, 0) * 20)), // on a Mac each corner takes a picture of the screen (Hands.swift)
    grey: async (part, cols, rows) => grey(await ask("grey", { ...part, cols, rows }), cols, rows),
    picture: async (file, cols, rows) => grey(await ask("picture", { data: file.toString("base64"), cols, rows }), cols, rows),
    scroll: async (at, notches) => void (await ask("scroll", { ...(at ?? { here: true }), notches })),
    type: async (text, newline, w) => Number((await ask("type", { text, newline, was: w }, 30_000 + text.length * 1300)).typed ?? 0),
    keys: async (chords, w) => void (await ask("keys", { chords, was: w })),
    hold: async (chord, ms, w) => void (await ask("hold", { chord, ms, was: w }, ms + 20_000)),
    turn: async (dx, dy) => void (await ask("turn", { dx, dy })),
    async cursor() { const m = await ask("cursor"); return { x: Number(m.x), y: Number(m.y) }; },
    async at(at, near) {
      const m = await ask("at", { ...at, ...(near ? { near } : {}) });
      return { ...control(m), x: Number(m.x), y: Number(m.y), front: front(m) };
    },
    async focus() {
      const m = await ask("focus");
      return { ...(m.type ? { control: control(m) } : {}), front: front(m) };
    },
    front: async () => front(await ask("front")),
    async box(at, close) {
      const m = await ask("box", at ? { ...at, ...(close ? { close } : {}) } : { focus: true });
      if (!Array.isArray(m.texts) || !Array.isArray(m.buttons)) throw new HandsError(`${system} does not say what stands around it.`, "failed");
      return { texts: strings(m.texts), buttons: strings(m.buttons), ...(Array.isArray(m.fields) ? { fields: strings(m.fields) } : {}) };
    },
    async options() {
      const m = await ask("options");
      return Array.isArray(m.options) ? strings(m.options) : undefined;
    },
    async files(win, name) {
      const m = await ask("files", { win, name });
      return (Array.isArray(m.files) ? (m.files as Array<Record<string, unknown>>) : []).map((f) => ({ path: String(f.path ?? ""), ...(typeof f.target === "string" ? { target: f.target } : {}), ...(typeof f.args === "string" ? { args: f.args } : {}) }));
    },
    async controls(screen, find, words) {
      const m = await ask("controls", { ...screen, ...(find ? { find } : {}), ...(words ? { words } : {}) }, 15_000);
      return { front: front(m), items: (m.items as Listed[] | undefined) ?? [] };
    },
    ...(mac || linux ? {} : { read: async (part: Rect) => ((await ask("read", { ...part }, 8000)).lines as Line[] | undefined) ?? [] }),
    open: async (what) => String((await ask("open", { what }, 30_000)).opened ?? what),
    close() {
      child.stdin!.end(); // the helper ends with its input
      setTimeout(() => { if (child.exitCode === null) child.kill(); }, 2000).unref();
    },
  };
}
