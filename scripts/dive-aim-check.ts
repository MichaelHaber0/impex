// Where Dive's clicks really land (ADR-0484): the real session and the real Windows helper press in a real Edge page, at several sizes and
// scalings of the screen. Only the model is pretended, and its eye is off on purpose. The page itself says what was pressed and where.
// In CI only: it moves the mouse and changes the screen.
//
//   node scripts/dive-aim-check.ts
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import type { Brain, BrainEvents } from "../src/dive/brain.ts";
import { toShare, type Rect } from "../src/dive/actions.ts";
import { startHands, type Hands } from "../src/dive/hands.ts";
import { openDive, type DiveParts, type ToWindow } from "../src/dive/session.ts";
import { createDiveStore } from "../src/dive/store.ts";

if (process.platform !== "win32" || !process.env.CI) {
  console.error("This moves the real mouse of a Windows computer and changes its screen: it runs in CI only.");
  process.exit(2);
}
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "impex-aim-"));
const logger = { info() {}, warn(e: string, d: unknown) { console.log(`  ${e} ${JSON.stringify(d)}`); }, error() {}, debug() {}, redact: (s: string) => s } as unknown as DiveParts["logger"];

// ---------- the screen: its size and its scaling ----------
const displayScript = path.join(folder, "display.ps1");
fs.writeFileSync(displayScript, `\ufeffparam([int]$w, [int]$h, [int]$scale)
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class Display {
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr c);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool EnumDisplaySettingsW(string d, int n, byte[] mode);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int ChangeDisplaySettingsW(byte[] mode, int flags);
  [DllImport("user32.dll")] static extern int GetDisplayConfigBufferSizes(uint f, out uint p, out uint m);
  [DllImport("user32.dll")] static extern int QueryDisplayConfig(uint f, ref uint p, byte[] paths, ref uint m, byte[] modes, IntPtr t);
  [DllImport("user32.dll")] static extern int DisplayConfigGetDeviceInfo(byte[] b);
  [DllImport("user32.dll")] static extern int DisplayConfigSetDeviceInfo(byte[] b);
  static readonly int[] All = { 100, 125, 150, 175, 200, 225, 250, 300, 350, 400, 450, 500 };
  static byte[] Head(int type, int size, byte[] path) { var b = new byte[size]; BitConverter.GetBytes(type).CopyTo(b, 0); BitConverter.GetBytes(size).CopyTo(b, 4); Array.Copy(path, 0, b, 8, 12); return b; }
  static byte[] Path() { uint p, m; GetDisplayConfigBufferSizes(2, out p, out m); var a = new byte[72 * Math.Max(1, p)]; var b = new byte[64 * Math.Max(1, m)]; if (QueryDisplayConfig(2, ref p, a, ref m, b, IntPtr.Zero) != 0 || p == 0) return null; return a; }
  static int Scale(byte[] path, out int min, out int max) { min = max = 0; var g = Head(-3, 32, path); if (DisplayConfigGetDeviceInfo(g) != 0) return 0; min = BitConverter.ToInt32(g, 20); max = BitConverter.ToInt32(g, 28); int i = BitConverter.ToInt32(g, 24) - min; return i >= 0 && i < All.Length ? All[i] : 0; }
  public static string Set(int w, int h, int scale) {
    SetProcessDpiAwarenessContext(new IntPtr(-4));
    string said = "";
    if (w > 0) { var mode = new byte[220]; BitConverter.GetBytes((short)220).CopyTo(mode, 68); EnumDisplaySettingsW(null, -1, mode); BitConverter.GetBytes(w).CopyTo(mode, 172); BitConverter.GetBytes(h).CopyTo(mode, 176); BitConverter.GetBytes(0x180000).CopyTo(mode, 72); said += "size " + ChangeDisplaySettingsW(mode, 0) + " "; System.Threading.Thread.Sleep(1500); }
    var path = Path(); int min = 0, max = 0, now = path == null ? 0 : Scale(path, out min, out max);
    if (path != null && scale > 0 && now != scale) { int want = Array.IndexOf(All, scale) + min; if (now == 0) said += "no scaling here "; else if (want > max) said += "scaling not offered "; else { var s = Head(-4, 24, path); BitConverter.GetBytes(want).CopyTo(s, 20); said += "scaling " + DisplayConfigSetDeviceInfo(s) + " "; System.Threading.Thread.Sleep(2000); now = Scale(path, out min, out max); } }
    return "{\\"w\\":" + GetSystemMetrics(0) + ",\\"h\\":" + GetSystemMetrics(1) + ",\\"scale\\":" + now + ",\\"said\\":\\"" + said.Trim() + "\\"}";
  }
}
'@
[Display]::Set($w, $h, $scale)
`);
const display = (w: number, h: number, scale: number) => JSON.parse(execFileSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", displayScript, String(w), String(h), String(scale)], { encoding: "utf8" }).trim().split("\n").at(-1)!) as { w: number; h: number; scale: number; said: string };

// ---------- the pages ----------
interface Hit { id: string; x: number; y: number; w: number; h: number; dpr: number }
let hits: Hit[] = [], answers: Record<string, string> = {}, handedIn = false;
const TELL = `<script>addEventListener("pointerdown", (e) => { const t = e.target.closest("[id]") || document.body, r = t.getBoundingClientRect(); fetch("/hit", { method: "POST", body: JSON.stringify({ id: t.id, x: e.clientX - r.x, y: e.clientY - r.y, w: r.width, h: r.height, dpr: devicePixelRatio }) }); }, true);</script>`;
const at = (css: string, id: string, name: string) => `<button id="${id}" style="position:fixed;${css}">${name}</button>`;
const PAGE = `<!doctype html><meta charset="utf-8"><title>Aim check</title><style>body{margin:0;font:16px sans-serif}button{height:30px}</style>
${at("left:0;top:0", "tl", "Top left")}${at("right:0;top:0", "tr", "Top right")}${at("left:0;top:45%", "ml", "Middle left")}${at("right:0;top:45%", "mr", "Middle right")}${at("left:45%;top:45%", "mid", "Middle")}${at("left:0;bottom:0", "bl", "Bottom left")}${at("right:0;bottom:0", "br", "Bottom right")}
<div style="position:fixed;left:20%;top:15%"><button id="save">Save</button><button id="saveas">Save as</button><button id="saveall">Save all</button></div>
<div style="position:fixed;left:20%;top:25%"><button id="tiny" style="height:14px;width:16px;font-size:8px;padding:0" aria-label="Pin"></button><button id="tiny2" style="height:14px;width:16px;font-size:8px;padding:0" aria-label="Unpin"></button></div>
<div style="position:absolute;left:55%;top:15%"><div id="gap" style="height:0"></div><button id="notes" onclick="gap.style.height='70px'">Open notes</button><br><button id="first" style="margin-top:40px">Continue</button></div>
<canvas id="drawn" width="260" height="60" style="position:fixed;left:20%;top:65%"></canvas>
<script>const p = drawn.getContext("2d"); p.fillStyle = "#1457c2"; p.fillRect(0, 0, 260, 60); p.fillStyle = "#fff"; p.font = "bold 26px Arial"; p.fillText("Start lesson", 50, 40);</script>${TELL}`;
const QUESTIONS = 30, right = (q: number) => (q + 3) + (q % 7 + 2);
const TEST = `<!doctype html><meta charset="utf-8"><title>Math test</title><body style="font:18px sans-serif;margin:30px"><h1>Math test</h1>${Array.from({ length: QUESTIONS }, (_, q) => `<fieldset style="margin:0 0 26px;border:0"><p>${q + 1}. What is ${q + 3} + ${q % 7 + 2}?</p>${[0, 1, 2, 3].map((o) => (o + q) % 4 - 1).map((off, o) => `<label id="l${q}_${o}" style="display:block;padding:4px"><input type="radio" name="q${q}" value="${right(q) + off}" onchange="fetch('/answer',{method:'POST',body:JSON.stringify([${q},this.value])})"> ${right(q) + off}</label>`).join("")}</fieldset>`).join("")}<button onclick="fetch('/done',{method:'POST'});document.body.textContent='Thank you, your test was handed in.'">Submit test</button></body>${TELL}`;
const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d)).on("end", () => {
    if (req.url === "/hit") hits.push(JSON.parse(body) as Hit);
    if (req.url === "/answer") { const [q, v] = JSON.parse(body) as [number, string]; answers[q] = v; }
    if (req.url === "/done") handedIn = true;
    res.setHeader("content-type", "text/html"); res.end(req.url === "/test" ? TEST : PAGE);
  });
}).listen(0, "127.0.0.1");
await new Promise((r) => server.once("listening", r));
const edgeAt = ["C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe"].find((f) => fs.existsSync(f))!;
let edge: ChildProcess | undefined, profile = 0;
async function browser(url: string, title: string, hands: Hands, screen: Rect, force?: number): Promise<void> {
  if (edge?.pid) { try { execFileSync("taskkill", ["/pid", String(edge.pid), "/t", "/f"], { stdio: "ignore" }); } catch { /* closed */ } }
  edge = spawn(edgeAt, [`--user-data-dir=${path.join(folder, `edge${profile++}`)}`, "--no-first-run", "--no-default-browser-check", "--disable-sync", "--force-renderer-accessibility", ...(force ? [`--force-device-scale-factor=${force}`] : []), "--start-fullscreen", `--app=http://127.0.0.1:${(server.address() as AddressInfo).port}${url}`], { stdio: "ignore" });
  for (const t = Date.now(); ; await sleep(400)) {
    const got = await hands.controls(screen).catch(() => undefined);
    if (got?.front.title.includes(title) && got.items.length > 3) break;
    if (Date.now() - t > 45_000) throw new Error(`the page did not open: ${JSON.stringify(got?.front)}`);
  }
  await sleep(1200);
}

// ---------- Dive with a pretended model ----------
function dive(screen: Rect, job?: string) {
  const store = createDiveStore(fs.mkdtempSync(path.join(folder, "dive-")));
  store.change({ mode: "live", asks: false, mouseSpeed: "fast", preview: true });
  let ev!: BrainEvents, hands!: Hands;
  const out: ToWindow[] = [];
  const session = openDive("aim", { screen, screens: 1, own: [] }, {
    store, logger, autonomy: () => "auto", halted: () => undefined,
    live: (_s, _t, e): Brain => { ev = e; return { kind: "live", hear() {}, micOff() {}, see() {}, tell() {}, close() {} } as unknown as Brain; },
    hands: (on) => (hands = startHands({ onEvent: on })),
  }, (m) => { out.push(m); if (m.t === "look") setTimeout(() => session.from({ t: "frame", d: "AAAA", look: m.look, at: Date.now() }), 300); }, () => {});
  const act = async (...steps: object[]) => { const r = await ev.call({ id: "1", name: "act", args: { steps: steps.map((s) => ({ effect: "nothing", ...s })) } } as never) as Record<string, unknown>; return String(r.result ?? r.error); };
  const list = async () => String((await ev.call({ id: "l", name: "controls", args: {} } as never) as { result?: string }).result);
  return { session, act, list, out, hands: () => hands, ready: () => { ev.ready(); session.from({ t: "text", text: job ?? "click what I say in this window" }); } };
}

const before = display(0, 0, 0); // as it was, for whatever runs after this
let failed = 0;
const report = (ok: boolean, name: string, said = "") => { if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}${said ? `: ${said}` : ""}`); };
/** The pretended eye is off by up to so many pixels, each time another way. */
const OFF = [[0, 0], [22, -18], [-30, 24], [35, 12], [-16, -35]];
let turn = 0;
async function setup(w: number, h: number, scale: number): Promise<void> {
  let is = display(w, h, scale), force: number | undefined;
  if (is.scale !== scale) force = scale / (is.scale || 100); // Windows does not offer it here: at least the browser is drawn that large
  const screen = { x: 0, y: 0, w: is.w, h: is.h }, name = `${is.w} x ${is.h} at ${is.scale || "?"} %${force ? ` (Windows offers no ${scale} % here: Edge itself drawn at ${scale} %)` : ""}`;
  const d = dive(screen);
  try {
    d.ready();
    await sleep(3000);
    await browser("/", "Aim check", d.hands(), screen, force);
    const items = (await d.hands().controls(screen)).items, of = (n: string) => items.find((c) => c.name === n);
    const worst = { off: 0 };
    let good = 0, all = 0, asked = 0;
    const press = async (id: string, label: string, target = label) => {
      const c = of(label);
      all++;
      if (!c) return report(false, `${name}, ${label}`, "not in the window's list");
      const [ox, oy] = OFF[turn++ % OFF.length]!, eye = toShare({ x: Math.min(screen.w - 1, Math.max(0, c.x + ox!)), y: Math.min(screen.h - 1, Math.max(0, c.y + oy!)) }, screen);
      hits = [];
      let said = await d.act({ do: "click", ...eye, target });
      if (/NOT done/.test(said) && !hits.length) { // "Save" on "Save as": it asks which one, and a model takes the number
        const n = new RegExp(`(\\d+)\\. Button "${label}"`).exec(await d.list())?.[1];
        asked++;
        if (n) said += ` | ${await d.act({ do: "click", control: Number(n), target })}`;
      }
      for (let i = 0; i < 20 && !hits.length; i++) await sleep(50);
      const hit = hits[0], off = hit ? Math.max(Math.abs(hit.x - hit.w / 2), Math.abs(hit.y - hit.h / 2)) * hit.dpr : 999;
      const ok = hits.length === 1 && hit!.id === id && hit!.x > 0 && hit!.y > 0 && hit!.x < hit!.w && hit!.y < hit!.h;
      if (ok) { good++; worst.off = Math.max(worst.off, off); } else report(false, `${name}, ${label}`, `pressed ${JSON.stringify(hits)}; eye off by ${ox}, ${oy}; ${said.slice(0, 300)}`);
    };
    for (const [id, label] of [["tl", "Top left"], ["tr", "Top right"], ["ml", "Middle left"], ["mr", "Middle right"], ["mid", "Middle"], ["bl", "Bottom left"], ["br", "Bottom right"], ["save", "Save"], ["saveas", "Save as"], ["saveall", "Save all"], ["tiny", "Pin"], ["tiny2", "Unpin"]] as const) await press(id, label);
    report(good === all, `${name}: ${good} of ${all} clicks on the right control`, `furthest from its middle ${worst.off.toFixed(1)} real pixels${asked ? `, ${asked} times it asked first which one is meant` : ""}`);
    // The first press moves the second button away, in the same act.
    hits = [];
    const a = of("Open notes")!, b = of("Continue")!;
    const moved = await d.act({ do: "click", ...toShare(a, screen), target: "Open notes" }, { do: "click", ...toShare(b, screen), target: "Continue" });
    await sleep(400);
    report(hits.map((x) => x.id).join() === "notes,first", `${name}: a button that moved is found again`, `${hits.map((x) => x.id)} ${moved.slice(0, 200)}`);
    // Drawn on a canvas: the window names nothing, the words are read.
    hits = [];
    const said = await d.act({ do: "click", ...toShare({ x: Math.round(screen.w * 0.2 + 150 * scale / 100), y: Math.round(screen.h * 0.65 + 62 * scale / 100) }, screen), target: "Start lesson" });
    await sleep(400);
    const aim = d.out.filter((m) => m.t === "aim").at(-1) as Extract<ToWindow, { t: "aim" }> | undefined;
    report(hits[0]?.id === "drawn" && aim?.by === "words", `${name}: a drawn button is found by its words`, `${hits[0]?.id}, by ${aim?.by} ${said.slice(0, 200)}`);
  } catch (e) { report(false, name, e instanceof Error ? e.message : String(e)); } finally { d.session.close("done"); await sleep(500); }
}

/** A model that can add up and goes only by what Dive tells it. Its places are never used: numbers from the list. */
async function longTest(): Promise<void> {
  const is = display(1280, 720, 100), screen = { x: 0, y: 0, w: is.w, h: is.h }, d = dive(screen, "take this math test and hand it in"), began = Date.now();
  let said = "", calls = 0;
  try {
    d.ready();
    await sleep(3000);
    await browser("/test", "Math test", d.hands(), screen);
    for (; calls < 90 && !handedIn && Date.now() - began < 240_000; calls++) {
      const steps: object[] = [];
      for (const m of said.matchAll(/Asked: [^\n]*?(\d+) \+ (\d+)\?[^\n]*\n((?:\d+\. RadioButton[^\n]*\n?)+)/g)) {
        const sum = String(Number(m[1]) + Number(m[2])), line = [...m[3]!.matchAll(/(\d+)\. RadioButton "([^"]*)"/g)].find((l) => l[2]!.trim() === sum);
        if (line) steps.push({ do: "click", control: Number(line[1]), target: sum });
      }
      if (steps.length) { said = await d.act(...steps); continue; }
      if (/did not move|leads nowhere|end of the page/i.test(said)) {
        const c = (await d.hands().controls(screen)).items.find((x) => x.name === "Submit test");
        if (c) { said = await d.act({ do: "click", ...toShare(c, screen), target: "Submit test" }); continue; }
      }
      said = await d.act({ do: "scroll", amount: 9 });
    }
    await sleep(500);
    const n = Object.keys(answers).length, ok = Object.entries(answers).filter(([q, v]) => Number(v) === right(Number(q))).length;
    report(n === QUESTIONS && ok === QUESTIONS && handedIn, `a test of ${QUESTIONS} questions`, `${n} answered, ${ok} right, ${handedIn ? "handed in" : "NOT handed in"}, ${calls} calls, ${Math.round((Date.now() - began) / 1000)} s${n === QUESTIONS && handedIn ? "" : `; last: ${said.slice(0, 600)}`}`);
  } catch (e) { report(false, "the long test", e instanceof Error ? e.message : String(e)); } finally { d.session.close("done"); }
}

try {
  for (const [w, h, scale] of [[1280, 720, 100], [1920, 1080, 100], [1920, 1080, 125], [1920, 1080, 150], [1920, 1080, 200], [1366, 768, 100]] as const) await setup(w, h, scale);
  await longTest();
} finally {
  if (edge?.pid) { try { execFileSync("taskkill", ["/pid", String(edge.pid), "/t", "/f"], { stdio: "ignore" }); } catch { /* closed */ } }
  server.close();
  display(before.w, before.h, before.scale);
}
process.exit(failed ? 1 : 0);
