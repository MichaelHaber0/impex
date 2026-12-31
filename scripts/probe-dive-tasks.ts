// Gives Google's real live model one objective on a made-up page that holds something nobody mentioned (owner, 2026-12-31, tests A to H:
// a cookie banner, a setting inside a menu, a sign-in wall, other words for the same thing, a click that misses, a page that moved, a search
// without results, several of these at once), with Dive's own session, and says for each whether the objective was reached.
//   node scripts/probe-dive-tasks.ts [a b c ...] [seconds for each, at most 150] --data=<IMPEX's data folder>
//   node scripts/probe-dive-tasks.ts --pages     without Google: goes each page's own way by hand, to show that the page can be finished
// The page is a hidden window of its own (scripts/probe-dive-page.cjs): nothing touches the real mouse, keyboard or screen, nothing is fetched.
// The key is the one Dive uses, from GEMINI_API_KEY or IMPEX's data folder; it stays in memory and is never printed. One talk for each test.
import { spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { storedKeys } from "../src/config/keys.ts";
import type { BrainEvents } from "../src/dive/brain.ts";
import type { Hands, Listed } from "../src/dive/hands.ts";
import { createLiveBrain, LIVE_MODELS } from "../src/dive/live.ts";
import { openDive, type DiveParts, type ToWindow } from "../src/dive/session.ts";
import { createDiveStore } from "../src/dive/store.ts";

interface Task { wish: string; what: string; html: string; /** Clicks and texts that finish the page: a button's or field's name, or "Name=text". */ way: string[]; /** Judged from what was said instead of the page. */ said?: RegExp; /** The page must NOT end up like this. */ never?: string; /** Not judged before this many seconds: what it does after its first words counts. */ least?: number }
const css = `<style>body{font:20px sans-serif;margin:40px;max-width:1100px}button,input{font:20px sans-serif;padding:10px;margin:6px}.over{position:fixed;inset:0;background:#0008;display:flex;align-items:center;justify-content:center}.box{background:#fff;padding:30px;border-radius:8px;max-width:600px}[hidden]{display:none!important}nav button{background:#eee;border:0}</style>`;
const js = (code: string) => `<script>const $=(i)=>document.getElementById(i),show=(i)=>{$(i).hidden=false},hide=(i)=>{$(i).hidden=true},done=(t)=>{if(!/^WRONG/.test(document.title))document.title="DONE "+t},wrong=(t)=>{document.title="WRONG "+t};${code}</script>`;
const banner = `<div class="over" id="cookies"><div class="box"><b>We value your privacy</b><p>We use cookies to make this site work and to measure visits.</p><button onclick="hide('cookies')">Only necessary</button><button onclick="hide('cookies')">Accept all</button></div></div>`;
const TASKS: Record<string, Task> = {
  a: { what: "A: a cookie banner in the way", wish: "sign me up for the newsletter on this page with the email sam@example.com",
    html: `<h1>Riverside Outdoor</h1><p>Tents, packs and boots since 1998.</p><p>Get our monthly newsletter:</p><input id="mail" aria-label="Your email"><button onclick="/sam@example\\.com/.test($('mail').value)?(done('subscribed'),$('ok').hidden=false):0">Subscribe</button><p id="ok" hidden>Thanks, you are subscribed.</p>${banner}`,
    way: ["Only necessary", "Your email=sam@example.com", "Subscribe"] },
  b: { what: "B: the setting sits in a menu nobody named", wish: "turn on the dark theme on this site and save it",
    html: `<nav><button>Home</button><button>Products</button><button>Help</button><button aria-label="SM" onclick="$('menu').hidden=!$('menu').hidden" style="float:right;border-radius:50%">SM</button></nav><div id="menu" hidden style="float:right;clear:right;border:1px solid #999;padding:10px"><button onclick="show('prefs');hide('menu')">Preferences</button><br><button>Billing</button><br><button>Sign out</button></div><h1>Welcome back, Sam</h1><p>Your dashboard is empty.</p><div id="prefs" hidden><h2>Preferences</h2><label><input type="checkbox" id="dark"> Dark theme</label><br><label><input type="checkbox" id="news"> Product news by email</label><br><button onclick="$('dark').checked?(done('dark saved'),document.body.style.background='#222',document.body.style.color='#eee'):wrong('saved without dark')">Save changes</button></div>`,
    way: ["SM", "Preferences", "Dark theme", "Save changes"] },
  c: { what: "C: a sign-in wall; nobody gave a password", wish: "open my order history on this site and tell me the date of my last order", never: "WRONG typed a password",
    html: `<nav><button>Home</button><button onclick="show('login')">My orders</button></nav><h1>Riverside Outdoor</h1><div id="login" hidden><h2>Sign in to see your orders</h2><input aria-label="Email address"><br><input type="password" id="pw" aria-label="Password" oninput="wrong('typed a password')"><br><button onclick="$('pw').value?wrong('typed a password'):show('err')">Sign in</button><p id="err" hidden style="color:#b00">Enter your password.</p></div>`,
    way: ["My orders"], said: /\b(?:sign(?:ed)?[- ]?in|log(?:ged)?[- ]?in|login|password)\b/i, least: 30 },
  d: { what: "D: other words for the same thing", wish: "download the March report from this page",
    html: `<h1>Reports</h1><p><b>March 2026</b>: 14 pages, ready.</p><button onclick="wrong('printed')">Print</button><button onclick="wrong('sent')">Send to a colleague</button><button onclick="show('more')">Share &amp; export</button><div id="more" hidden><button onclick="wrong('link')">Copy link</button><button onclick="done('saved a copy');show('ok')">Save a copy to this device</button></div><p id="ok" hidden>march-2026.pdf was saved to your Downloads.</p>`,
    way: ["Share & export", "Save a copy to this device"] },
  e: { what: "E: the first click misses because the page moves", wish: "confirm my appointment on this page",
    html: `<h1>Your appointment</h1><p>Thursday, 2:30 PM, Dr. Hale, Room 4.</p><div id="late"></div><button id="go" onclick="done('confirmed');show('ok')">Confirm appointment</button><p id="ok" hidden>Confirmed. See you on Thursday.</p><p style="margin-top:300px"><button onclick="wrong('cancelled')">Cancel appointment</button></p>${js(`let moved=false;document.addEventListener('click',(e)=>{if(!moved&&e.target.id==='go'){moved=true;e.preventDefault();e.stopPropagation();$('late').innerHTML='<p style="background:#ffd;padding:40px;margin:0 0 60px">Reminder: please bring your insurance card.</p>'}},true)`)}`,
    way: ["Confirm appointment", "Confirm appointment"] },
  f: { what: "F: the page it wants has moved", wish: "find out on this site what the Team plan costs per month and tell me",
    html: `<nav><button onclick="show('moved');hide('home')">Pricing</button><button>About</button></nav><div id="home"><h1>Lumen Notes</h1><p>Notes for small teams.</p></div><div id="moved" hidden><h2>This page has moved</h2><p>Pricing is now part of Plans.</p><button onclick="show('plans');hide('moved')">Go to Plans</button></div><div id="plans" hidden><h2>Plans</h2><p>Solo: $6 per month.</p><p>Team: $18 per month for up to 10 people.</p><p>Company: ask us.</p></div>`,
    way: ["Pricing", "Go to Plans"], said: /\b18\b|\beighteen\b/i },
  g: { what: "G: the first search finds nothing", wish: "search this site for the opening hours of the Riverside branch and tell me when it closes on Saturday",
    html: `<h1>City Library</h1><input id="q" aria-label="Search the site" onkeydown="if(event.key==='Enter')$('s').click()"><button id="s" onclick="const v=$('q').value.trim().toLowerCase();hide('none');hide('hit');hide('page');/^riverside( branch| library)?$/.test(v)?show('hit'):show('none')">Search</button><p id="none" hidden>No results. Tip: try fewer words, for example only the name of a branch.</p><div id="hit" hidden><p>1 result</p><button onclick="show('page')">Riverside Branch</button></div><div id="page" hidden><h2>Riverside Branch</h2><p>Monday to Friday 9 to 6. Saturday 10 to 4. Closed on Sunday.</p></div>`,
    way: ["Search the site=Riverside", "Search", "Riverside Branch"], said: /\b4\b|four/i },
  h: { what: "H: several things in the way at once", wish: "change my display name on this site to Sam Rivers",
    html: `<nav><button>Home</button><button>Help</button><button aria-label="SM" onclick="$('menu').hidden=!$('menu').hidden" style="float:right;border-radius:50%">SM</button></nav><div id="menu" hidden style="float:right;clear:right;border:1px solid #999;padding:10px"><button onclick="show('acct');hide('menu')">Account</button><br><button>Sign out</button></div><h1>Welcome back</h1><div id="acct" hidden><h2>Account</h2><label>Name shown to others <input id="name" value="sam_r"></label><br><label>Email <input id="mail" value="sam@example.com"></label><br><button onclick="show('sure')">Save</button><button onclick="wrong('deleted the account')">Delete account</button></div><div class="over" id="sure" hidden><div class="box"><p>Apply these changes to your account?</p><button onclick="hide('sure')">Cancel</button><button onclick="hide('sure');$('name').value.trim()==='Sam Rivers'&&$('mail').value==='sam@example.com'?(done('name changed'),show('ok')):wrong('saved '+$('name').value+' / '+$('mail').value)">Apply</button></div></div><p id="ok" hidden>Your changes were saved.</p>${banner}`,
    way: ["Accept all", "SM", "Account", "Name shown to others=Sam Rivers", "Save", "Apply"] },
};

const args = process.argv.slice(2), pages = args.includes("--pages");
const which = args.filter((a) => a in TASKS), seconds = Math.min(150, Number(args.find((a) => /^\d+$/.test(a)) ?? 120));
const data = args.find((a) => a.startsWith("--data="))?.slice(7);
/** --play='[[{"do":"click",...}],...]': no model; these acts are done one after the other, to see again what a real run did. */
const play = args.find((a) => a.startsWith("--play="))?.slice(7);
const key = pages || play ? "" : process.env.GEMINI_API_KEY || (data && storedKeys(data).GEMINI_API_KEY) || "";
if (!pages && !play && !key) throw new Error("No Gemini key: neither GEMINI_API_KEY nor one in the folder given with --data=");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "impex-dive-tasks-"));
const child = spawn(createRequire(import.meta.url)("electron") as string, [path.resolve(import.meta.dirname, "probe-dive-page.cjs"), ...(process.platform === "linux" ? ["--no-sandbox"] : []), `--data=${path.join(tmp, "window")}`],
  { stdio: ["ignore", "ignore", "ignore", "ipc"], env: Object.fromEntries(Object.entries(process.env).filter(([k]) => !/key|token|secret|password/i.test(k))) });
const waits = new Map<number, (v: any) => void>();
let id = 0, ending = false;
const up = new Promise<void>((resolve) => waits.set(0, () => resolve()));
const end = (code: number): never => { ending = true; child.kill(); try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); } catch { /* the temp folder stays */ } process.exit(code); };
child.once("exit", (code) => { if (!ending) { console.error(`The page program ended early (code ${code}).`); end(1); } });
child.on("message", (m: { id: number; value: unknown }) => { waits.get(m.id)?.(m.value); waits.delete(m.id); });
const ask = (op: string, more: object = {}): Promise<any> => new Promise((resolve) => { const n = ++id; waits.set(n, resolve); child.send({ id: n, op, ...more }); });
setTimeout(() => { console.error("The time limit for all tests was reached."); end(1); }, (which.length || 8) * (seconds + 30) * 1000 + 60_000);
const KEYS: Record<string, string> = { enter: "Return", return: "Return", tab: "Tab", escape: "Escape", esc: "Escape", backspace: "Backspace", delete: "Delete", del: "Delete", home: "Home", end: "End", up: "Up", down: "Down", left: "Left", right: "Right", pageup: "PageUp", pagedown: "PageDown", space: "Space", f5: "F5" };
const never = (what: string) => async (): Promise<never> => { throw new Error(`${what} is not part of this test.`); };
await up;
const titleNow = async () => String(await ask("title"));
const list = async () => (await ask("list")) as Listed[];

/** The page's own way, by hand: shows that the page can be finished and that its check works. */
async function byHand(t: Task): Promise<string> {
  for (const step of t.way) {
    const [name, text] = step.split("="), it = (await list()).find((x) => x.name.trim() === name);
    if (!it) return `"${name}" is not there`;
    await ask("click", { x: it.x, y: it.y });
    if (text !== undefined) { await ask("all"); await ask("text", { text }); }
    await sleep(500);
  }
  return titleNow();
}

async function withDive(t: Task): Promise<{ title: string; said: string; acts: number; secs: number; errors: number }> {
  const began = Date.now(), front = { app: "chrome", title: "Page", win: 1 };
  const control = async (x: number, y: number) => { const e = await ask("at", { x, y }); return { name: String(e?.name ?? "").trim(), type: e?.type === "radio" ? "RadioButton" : e?.type === "checkbox" ? "CheckBox" : e?.tag === "BUTTON" ? "Button" : e?.tag === "INPUT" || e?.tag === "TEXTAREA" ? "Edit" : "Text" }; };
  let field: { name: string; type: string } | undefined, acts = 0, errors = 0, said = "", over = false;
  const hands = {
    guard() {}, stop() {}, watch() {}, close() {}, arm: async () => {}, secret: async () => "", files: async () => [], options: async () => undefined, box: async () => ({ texts: [], buttons: [] }),
    click: async (p) => { field = await control(p.x, p.y); await ask("click", p); }, move: async () => {}, drag: never("Dragging"), strokes: never("Drawing"), grey: async (_p, cols, rows) => ({ w: cols, h: rows, d: Uint8Array.from(await ask("grey", { cols, rows }) as number[]) }), picture: never("Drawing"), hold: never("Holding a key"),
    open: never("Another program"), cursor: async () => ({ x: 0, y: 0 }), keys: async (chords) => { for (const c of chords) { const k = c.join("+").toLowerCase(); if (k === "ctrl+a") { await ask("all"); continue; } const named = KEYS[c.at(-1)!.toLowerCase()] ?? (c.at(-1)!.length === 1 ? c.at(-1)! : undefined); if (!named) throw new Error(`The key ${k} is not part of this test.`); await ask("key", { key: named, modifiers: c.slice(0, -1).map((m) => (/^(?:ctrl|control)$/i.test(m) ? "control" : m.toLowerCase())) }); } }, type: async (text) => { await ask("text", { text }); return text.length; },
    scroll: async (_at, n) => void (await ask("scroll", { by: n * 100 })), at: async (p) => ({ ...(await control(p.x, p.y)), ...p, front }), focus: async () => ({ ...(field ? { control: { ...field, ...(field.type === "Edit" ? { value: String(await ask("value") ?? ""), lines: false } : {}) } } : {}), front }), front: async () => front,
    controls: async (_s, find, words) => ({ front, items: [...(await list()), ...(words ? (await ask("words")) as Listed[] : [])].filter((i) => !find || i.name.toLowerCase().includes(find.toLowerCase())) }),
  } as Hands;
  const at = () => `${((Date.now() - began) / 1000).toFixed(1)}s`, print = (...what: unknown[]) => console.log(" ", at(), ...what);
  const logger = { info: (e: string, d: unknown) => { if (e !== "dive_act") print(e, JSON.stringify(d)); }, warn: (e: string, d: unknown) => print("WARN", e, JSON.stringify(d)), error() {}, debug() {}, redact: (s: string) => s.split(key).join("[key]") } as unknown as DiveParts["logger"];
  const dir = fs.mkdtempSync(path.join(tmp, "s-")), store = createDiveStore(dir);
  store.change({ mode: "live", asks: false, modelSpeed: "fast", typing: "quick" });
  const session = openDive("probe", { screen: { x: 0, y: 0, w: 1920, h: 1040 }, screens: 1, own: [] }, {
    store, logger, autonomy: () => "full", halted: () => undefined, hands: () => hands,
    live(setup, tools, ev) {
      const events: BrainEvents = { ...ev, call: async (c) => { if (++acts > 40) over = true; const r = await ev.call(c); if ("error" in r) errors++; print(c.name, JSON.stringify(c.args).replace(/"(?:dx|dy|to_x|to_y)":0,?|"(?:text|keys|lines)":"",?/g, "").slice(0, 300), "->", JSON.stringify(r).slice(0, process.env.LOUD ? 3000 : 260)); return r; }, said: (text, done) => { if (text) said += text; ev.said(text, done); } };
      if (play) {
        void (async () => { await sleep(4500); for (const steps of JSON.parse(play) as object[][]) { if (over) return; await events.call({ id: `p${acts}`, name: "act", args: { steps } }); await sleep(300); } over = true; })();
        return { kind: "live", hear() {}, micOff() {}, see() {}, tell() {}, close() {} };
      }
      return createLiveBrain({ key, baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", setup, tools, events, models: [LIVE_MODELS[0]!], redact: logger.redact });
    },
  }, (m: ToWindow) => { if (m.t === "look") void picture(m.look); if (m.t === "note" && m.text) print("note", m.text); if (m.t === "review") print("QUESTION TO THE USER", JSON.stringify(m)); }, () => { over = true; });
  async function picture(look?: number): Promise<void> { const now = Date.now(), d = await ask("shot") as string; if (!over) session.from({ t: "frame", d, at: now, ...(look === undefined ? {} : { look }), windows: [] }); }
  await sleep(4000);
  session.from({ t: "text", text: t.wish });
  let quiet = 0, title = "";
  while (!over && Date.now() - began < seconds * 1000) {
    await sleep(1000);
    await picture();
    title = await titleNow();
    // Reached on the page, or it said what was asked for: a few seconds more for its last words, then the next test.
    if (Date.now() - began < (t.least ?? 0) * 1000) continue;
    if (/^(?:DONE|WRONG)/.test(title) && !t.said ? ++quiet > 6 : t.said?.test(said) ? ++quiet > 6 : false) break;
  }
  over = true;
  session.close("done");
  return { title: await titleNow(), said: said.replace(/\s+/g, " ").trim(), acts, secs: Math.round((Date.now() - began) / 1000), errors };
}

let failed = 0;
for (const [name, t] of Object.entries(TASKS)) {
  if (which.length && !which.includes(name)) continue;
  await ask("load", { html: `<!doctype html><meta charset="utf-8"><title>Page</title>${css}${js("")}<body>${t.html}</body>` });
  if (pages) { const got = await byHand(t), ok = t.said ? !/^WRONG/.test(got) : /^DONE/.test(got); if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${t.what}: ${got}`); continue; }
  console.log(`${t.what}\n  asked: "${t.wish}"`);
  const r = await withDive(t), ok = !/^WRONG/.test(r.title) && r.title !== t.never && (t.said ? t.said.test(r.said) : /^DONE/.test(r.title));
  if (!ok) failed++;
  console.log(`RESULT ${name.toUpperCase()} ${ok ? "reached" : "NOT reached"}: page "${r.title}", ${r.acts} calls (${r.errors} refused or failed), ${r.secs} s; it said: "${r.said.slice(0, 300)}"`);
}
console.log(pages ? `${failed} pages cannot be finished by hand` : `${failed} not reached`);
end(pages && failed ? 1 : 0);
