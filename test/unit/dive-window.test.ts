// The parts of the Dive window that need no Electron (ADR-0393): its line to IMPEX and where the bar stands. The window itself is
// tried in `npm run check:window` (scripts/dive-steps.ts).
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { DEFAULT_SHORTCUT, SettingsChange } from "../../src/dive/store.ts";

const require = createRequire(import.meta.url);
const folder = path.resolve(import.meta.dirname, "../../src/desktop/electron/dive");
const { createLink, waiting } = require(path.join(folder, "link.cjs")) as { createLink(o: object): { open(r: object): Promise<void>; send(e: object): void; close(): void }; waiting(ms: number): string };
const { RETRY_MS } = require(path.join(folder, "../keeper.cjs")) as { RETRY_MS: number[] };
const places = require(path.join(folder, "places.cjs")) as {
  DEFAULT_SHORTCUT: string; SHORTCUT: RegExp; shortcutIn(dir: string): string; covers(b: object, p: object): boolean; isFileIn(place: string, url?: string): boolean;
  barAt(area: object, size: object, o?: object): { x: number; y: number; width: number; height: number }; movedTo(area: object, b: object): object;
};

function start(o: { status?: number; inStatus?: () => number | Error } = {}) {
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  const posts: Array<{ id: string; events: Array<{ t: string; d?: string; look?: number; text?: string }> }> = [];
  const got: Array<{ t: string }> = [];
  const ends: unknown[][] = [];
  let release: (() => void) | undefined;
  const ask = async (route: string, init: { body: string }) => {
    if (route === "/v1/dive/open") return new Response(o.status ? JSON.stringify({ error: "not here" }) : new ReadableStream({ start(c) { stream = c; } }), { status: o.status ?? 200 });
    posts.push(JSON.parse(init.body));
    const s = o.inStatus?.() ?? 200;
    if (s instanceof Error) throw s;
    await new Promise<void>((r) => { release = r; setTimeout(r, 5); });
    return new Response("{}", { status: s });
  };
  const link = createLink({ ask, on: (m: { t: string }) => got.push(m), ended: (why: string, said: boolean) => ends.push([why, said]) });
  const say = (text: string) => stream.enqueue(new TextEncoder().encode(text));
  return { link, posts, got, ends, say, cut: () => stream.error(new Error("cut")), release: () => release?.() };
}

test("messages come line by line however they are cut; what was sent before it was open goes first", async () => {
  const s = start();
  void s.link.open({ screens: 1 });
  s.link.send({ t: "text", text: "early" });
  await sleep(2);
  assert.equal(s.posts.length, 0);
  s.say('{"t":"open","id":"a1"}\n{"t":"sa');
  s.say('id","text":"ü');
  s.say('"}\n{"t":"ping"}\n');
  await sleep(15);
  assert.deepEqual(s.got, [{ t: "open", id: "a1" }, { t: "said", text: "ü" }]);
  assert.deepEqual(s.posts, [{ id: "a1", events: [{ t: "text", text: "early" }] }]);
  s.say('{"t":"end","why":"Closed after 15 quiet minutes."}\n');
  await sleep(5);
  assert.deepEqual(s.ends, [["Closed after 15 quiet minutes.", true]]);
  s.link.send({ t: "text", text: "late" });
  await sleep(5);
  assert.equal(s.posts.length, 1);
});

test("one request at a time and in order; only the newest picture waits, but one that was asked for is never dropped", async () => {
  const s = start();
  void s.link.open({});
  await sleep(1);
  s.say('{"t":"open","id":"a1"}\n');
  await sleep(3);
  s.link.send({ t: "audio", d: "1" });
  s.link.send({ t: "frame", d: "old" });
  s.link.send({ t: "frame", d: "wanted", look: 4 });
  s.link.send({ t: "text", text: "x" });
  s.link.send({ t: "frame", d: "new" });
  await sleep(30);
  assert.deepEqual(s.posts.map((p) => p.events.map((e) => e.d ?? e.text)), [["1"], ["wanted", "x", "new"]]);
  s.link.close();
});

test("a request that got lost is tried again without its old sound; a session that is over ends the line", async () => {
  let n = 0;
  const s = start({ inStatus: () => (++n === 1 ? new Error("socket hang up") : n === 2 ? 200 : 410) });
  void s.link.open({});
  await sleep(1);
  s.link.send({ t: "audio", d: "1" });
  s.link.send({ t: "text", text: "do it" });
  s.say('{"t":"open","id":"a1"}\n');
  await sleep(320);
  assert.deepEqual(s.posts.map((p) => p.events.map((e) => e.t)), [["audio", "text"], ["text"]]);
  s.link.send({ t: "stop" });
  await sleep(20);
  assert.deepEqual(s.ends, [["The session is over.", true]]);
});

test("refused, cut off, and closed from here", async () => {
  const no = start({ status: 403 });
  await no.link.open({});
  assert.deepEqual(no.ends, [["not here", false]]);
  const cut = start();
  void cut.link.open({});
  await sleep(1);
  cut.cut();
  await sleep(5);
  assert.deepEqual(cut.ends, [["The connection to IMPEX was lost.", false]]);
  const mine = start();
  void mine.link.open({});
  await sleep(1);
  mine.link.close();
  mine.link.close();
  assert.deepEqual(mine.ends, [["closed", true]]);
});

// Found by the whole window check on Windows: after several ends in a row IMPEX was started again after 60 s, and Dive had given up after 40.
test("Dive goes on trying for longer than IMPEX's window needs to bring IMPEX back, and not for ever", () => {
  assert.match(waiting(0), /^Connecting/);
  for (const ms of [40_000, Math.max(...RETRY_MS) + 5 * 60_000]) assert.match(waiting(ms), /I keep trying/, `${ms} ms`);
  assert.equal(waiting(11 * 60_000), "", "a microphone does not come on by itself hours later");
});

test("scrolling is told from other changes, up from down, also when only a part of the screen moves", () => {
  const { MOTION: { W, H }, motion } = require(path.join(folder, "motion.js")) as { MOTION: { W: number; H: number }; motion(a: Uint8Array, b: Uint8Array): { share: number; scrolled?: string } };
  /** A page of lines of text, `by` rows further down; left of `from` something that stands still. */
  const page = (by: number, from = 0, seed = 7) => Uint8Array.from({ length: W * H }, (_, i) => { const x = i % W, y = Math.floor(i / W); if (x < from || y < 16) return 200; const r = Math.sin((y + by) * seed * 12.9898 + (x >> 2) * 78.233) * 43758.5453; return (r - Math.floor(r)) * 255; });
  assert.deepEqual(motion(page(0), page(0)), { share: 0 });
  assert.equal(motion(page(0), page(9)).scrolled, "down");
  assert.equal(motion(page(30), page(5)).scrolled, "up");
  assert.equal(motion(page(0, 24), page(12, 24)).scrolled, "down");
  assert.equal(motion(page(0), page(0, 0, 3)).scrolled, undefined, "another page is not scrolling");
});

test("lines at even distances fit both ways: they go on as before, and only a clear turn counts, seen twice", () => {
  const { MOTION: { W, H }, motion, direction } = require(path.join(folder, "motion.js")) as { MOTION: { W: number; H: number }; motion(a: Uint8Array, b: Uint8Array): { share: number; scrolled?: string; even?: boolean }; direction(way: object, m: object, at: number): string | undefined };
  const lines = (by: number) => Uint8Array.from({ length: W * H }, (_, i) => ((Math.floor(i / W) + by) % 10 < 4 ? 40 : 220));
  const wrong = motion(lines(0), lines(8)); // 8 of 10 further down looks like 2 back
  assert.deepEqual([wrong.scrolled, wrong.even], ["up", true]);
  const way = {};
  assert.equal(direction(way, { scrolled: "down" }, 0), "down");
  for (const at of [3000, 5000, 7000]) assert.equal(direction(way, wrong, at), "down", "however slow the computer looks");
  assert.equal(direction(way, { scrolled: "up" }, 9000), undefined);
  assert.equal(direction(way, { scrolled: "up" }, 9200), "up");
  assert.equal(direction(way, { scrolled: "down" }, 30_000), "down", "long after, it is a new scroll");
});

test("the shortcut is read before IMPEX is up, and both sides know the same ones", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-dive-"));
  assert.equal(places.shortcutIn(dir), DEFAULT_SHORTCUT);
  fs.writeFileSync(path.join(dir, "dive.json"), JSON.stringify({ settings: { shortcut: "Alt+F9" } }));
  assert.equal(places.shortcutIn(dir), "Alt+F9");
  fs.writeFileSync(path.join(dir, "dive.json"), JSON.stringify({ settings: { shortcut: "A" } }));
  assert.equal(places.shortcutIn(dir), DEFAULT_SHORTCUT);
  for (const s of ["Control+Shift+Space", "Alt+F9", "Super+J", "Control+Alt+Shift+PageUp", "Space", "Control", "Control+", "Control+Enter", "Control+a", "F9"]) {
    assert.equal(places.SHORTCUT.test(s), SettingsChange.safeParse({ shortcut: s }).success, s);
  }
});

test("the bar stands whole on its screen, grows away from its edge, and stays where it was put", () => {
  const area = { x: -1920, y: 40, width: 1920, height: 1040 };
  assert.deepEqual(places.barAt(area, { w: 520, h: 64 }), { x: -1220, y: 992, width: 520, height: 64 });
  assert.deepEqual(places.barAt(area, { w: 520, h: 300 }), { x: -1220, y: 756, width: 520, height: 300 }, "its lower edge stays");
  assert.equal(places.barAt(area, { w: 520, h: 64 }, { top: true }).y, 64);
  const moved = places.movedTo(area, { x: -1900, y: 100, width: 520, height: 64 });
  assert.deepEqual(places.barAt(area, { w: 520, h: 200 }, { moved }), { x: -1900, y: 100, width: 520, height: 200 });
  assert.deepEqual(places.barAt({ x: 0, y: 0, width: 400, height: 100 }, { w: 520, h: 300 }), { x: 0, y: 0, width: 400, height: 100 });
  assert.equal(places.covers({ x: 100, y: 100, width: 50, height: 50 }, { x: 155, y: 120 }), true, "a little beside it is still too close");
  assert.equal(places.covers({ x: 100, y: 100, width: 50, height: 50 }, { x: 200, y: 120 }), false);
});

test("its own pages are known however their address is written, and nothing else is", () => {
  const home = path.resolve(os.tmpdir(), "MICHAE~1", "impex core", "dive");
  const url = pathToFileURL(path.join(home, "bar.js")).href;
  for (const same of [url.replaceAll("~", "%7E"), url.replaceAll("%7E", "~"), `${url}?v=2`, `${url}#x`]) assert.equal(places.isFileIn(home, same), true, same);
  assert.equal(places.isFileIn(path.join(home, "bar.js"), url), true, "one file by itself");
  for (const other of [pathToFileURL(path.join(home, "..", "main.cjs")).href, `${pathToFileURL(home).href}-not/bar.js`, url.replace("bar.js", "..%2F..%2Fdata"), url.replace("bar.js", "../../.env"), "https://example.com/dive/bar.js", "file://server/share/bar.js", "", undefined]) assert.equal(places.isFileIn(home, other), false, String(other));
});

test("Dive's own pages load nothing from anywhere else and run no code from words", () => {
  for (const f of ["bar.html", "glass.html"]) {
    const html = fs.readFileSync(path.join(folder, f), "utf8");
    assert.match(html, /default-src 'none'/);
    assert.doesNotMatch(html, /https?:|unsafe-/);
  }
  for (const f of ["bar.js", "glass.js"]) assert.doesNotMatch(fs.readFileSync(path.join(folder, f), "utf8"), /innerHTML|insertAdjacentHTML|\beval\(|localStorage/, f);
});

// ADR-0494: nobody's key is shared; a new user makes their own free one, and the bar makes that one step.
test("Live's key step: Google's page opens, a pasted key goes to IMPEX on this computer only, and no answer names it", async () => {
  const { createKeyStep, KEY_PAGE } = require(path.join(folder, "key.cjs")) as { KEY_PAGE: string; createKeyStep(o: object): { page(): void; use(key: unknown): Promise<void> } };
  const key = "AIzaSy-pretend-key-0123456789abcdefghij";
  const run = (answer: () => Response | Promise<Response>) => {
    const asked: Array<{ route: string; init: { method: string; body: string } }> = [], said: Array<{ ok: boolean | null; text: string }> = [], opened: string[] = [];
    let known = 0;
    const step = createKeyStep({ ask: async (route: string, init: { method: string; body: string }) => { asked.push({ route, init }); return answer(); }, say: (m: { ok: boolean | null; text: string }) => said.push(m), open: (url: string) => opened.push(url), known: async () => { known++; } });
    return { step, asked, said, opened, known: () => known };
  };

  const good = run(() => new Response(JSON.stringify({ ok: true, models: ["gemini-4-live"] })));
  good.step.page();
  assert.deepEqual(good.opened, [KEY_PAGE]);
  assert.match(KEY_PAGE, /^https:\/\/aistudio\.google\.com\//);
  await good.step.use(`  ${key}\n`);
  assert.deepEqual(good.asked.map((a) => [a.route, a.init.method, JSON.parse(a.init.body)]), [["/v1/models/key", "POST", { provider: "gemini", key }]]);
  assert.deepEqual(good.said.map((s) => s.ok), [null, true]);
  assert.equal(good.known(), 1, "the bar learns at once that Live can be chosen");

  const refused = run(() => new Response(JSON.stringify({ error: `Google says the key ${key} is not valid` }), { status: 400 }));
  await refused.step.use(key);
  assert.equal(refused.said.at(-1)!.ok, false);
  assert.equal(refused.known(), 0);
  for (const all of [good, refused]) assert.doesNotMatch(JSON.stringify(all.said), /AIzaSy/, "the key is in no word for the bar");

  for (const not of ["", "short", "two words that are long enough to be one", undefined]) {
    const no = run(() => { throw new Error("must not be asked"); });
    await no.step.use(not);
    assert.equal(no.asked.length, 0, String(not));
    assert.equal(no.said.at(-1)!.ok, false);
  }

  const down = run(() => { throw new Error("connect ECONNREFUSED"); });
  await down.step.use(key);
  assert.match(down.said.at(-1)!.text, /does not answer/);

  let let_go!: (r: Response) => void;
  const slow = run(() => new Promise<Response>((r) => { let_go = r; }));
  const first = slow.step.use(key);
  await slow.step.use(key); // pressed twice
  let_go(new Response("{}"));
  await first;
  assert.equal(slow.asked.length, 1, "one try at a time");

  const html = fs.readFileSync(path.join(folder, "bar.html"), "utf8");
  assert.match(html, /id="key" type="password"/, "the key is not shown on a screen the model looks at");
});

test("the bar's and the glass's scripts can be read at all (a broken line leaves an empty bar, and no other unit test loads them)", async () => {
  const { Script } = await import("node:vm");
  for (const f of ["bar.js", "glass.js", "sight.js", "motion.js"]) assert.doesNotThrow(() => new Script(fs.readFileSync(path.join(folder, f), "utf8"), { filename: f }), f);
});
