// His phone by iMessage (ADR-0519), the cases of the independent review of PR 455 (E-2884..E-2889): each failed before its cure.
// Mocked: Photon is the line helper's stub fetch or a stub line, and no phone is involved.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { createCourier } from "../../src/notify/courier.ts";
import { createIMessageLink, maskPhone, normalizePhone, textState, type IMessageLinkOptions } from "../../src/notify/imessage-link.ts";
import { createInbox } from "../../src/notify/inbox.ts";
import { createNotifier } from "../../src/notify/notifier.ts";
import { linkCode, unlinksApp, usesApp, usesLine } from "../../src/public/app-link.ts";
import { createLogger } from "../../src/shared/logger.ts";
import { findChrome } from "../../src/browser/internal.ts";
import { startHttpServer } from "../../src/http/server.ts";
import { createWho } from "../../src/http/who.ts";
import { runDueJobs } from "../../src/scheduler/runner.ts";
import { testApp } from "./helpers.ts";
import { openApp } from "./open-app.ts";
import { alice, bob, setup, until, type S } from "./public-line-helper.ts";

const viaProxy = (s: S, o: { down?: () => boolean; lose?: () => boolean } = {}): typeof fetch => (async (url: string | URL | Request, init?: RequestInit) => {
  if (o.down?.()) throw new TypeError("fetch failed");
  const res = await fetch(url, { ...init, headers: { ...(init?.headers as Record<string, string>), "x-impex-client-ip": "203.0.113.9" } });
  // The line did the work, and its answer never arrived.
  if (o.lose?.() && String(url).endsWith("/send")) { await res.arrayBuffer(); throw new DOMException("timed out", "TimeoutError"); }
  return res;
}) as typeof fetch;

function app(t: TestContext, s: S, more: Partial<IMessageLinkOptions> = {}, dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-link-"))) {
  const told: string[] = [], confirmed: string[] = [], links: boolean[] = [];
  const link = createIMessageLink({ file: path.join(dir, "imessage-link.json"), origin: s.base, fetch: viaProxy(s), tell: (title, text) => told.push(`${title}: ${text}`), confirmed: (key, state) => confirmed.push(`${key} ${state}`), onLinked: (on) => links.push(on), ...more });
  t.after(() => link.close());
  return { link, told, confirmed, links, dir };
}
/** Links alice's phone: the number in the app, the code texted from the phone. */
async function linked(t: TestContext, s: S, more: Partial<IMessageLinkOptions> = {}) {
  const a = app(t, s, more);
  const { code } = await a.link.begin("(202) 555-0111");
  assert.match((await s.say(alice, `link ${code}`))[0]!, /Your IMPEX app is linked/);
  await a.link.refresh();
  assert.equal(a.link.status().state, "linked");
  return a;
}
const CODE = "iPhone plan ABC123\nmessage\nsomebody\nsend this\n-\nK7QF";
test("SHORTCUT: an answer of the app cannot start the iPhone shortcut", async (t) => { const s = await setup(t, async () => ({ text: "m" })); await s.pair(alice); const a = await linked(t, s);
  await a.link.say(CODE); assert.doesNotMatch(s.texts(alice).at(-1)!, /iPhone plan ABC123/); });
test("SHORTCUT: nor can a notice with words from a page", async (t) => { const s = await setup(t, async () => ({ text: "m" })); await s.pair(alice); const a = await linked(t, s);
  await a.link.channel.send(CODE, { title: "Watch: page changed", key: "w" }); assert.doesNotMatch(s.texts(alice).at(-1)!, /iPhone plan ABC123/); });
test("SHORTCUT: the line itself hides it from any app (raw request)", async (t) => { const s = await setup(t, async () => ({ text: "m" })); await s.pair(alice); const a = await linked(t, s);
  const f = JSON.parse(fs.readFileSync(path.join(a.dir, "imessage-link.json"), "utf8")).open; await viaProxy(s)(`${s.base}/call/link/send`, { method: "POST", headers: { authorization: `Bearer ${f.id}.${f.secret}` }, body: JSON.stringify({ key: "r", text: CODE }) });
  assert.doesNotMatch(s.texts(alice).at(-1)!, /iPhone plan ABC123/); });
test("AWAY: a text for an app that has just gone away does not vanish without a word", async (t) => { const s = await setup(t, async () => ({ text: "from the model" })); await s.pair(alice); const a = await linked(t, s);
  a.link.onInbound(() => {}); a.link.start(); await s.say(alice, "use my app"); await until(() => a.link.status().twoWay, "two way"); a.link.close(); await new Promise((r) => setTimeout(r, 200));
  const n = s.texts(alice).length; await s.text(alice, "What do I have tomorrow?"); await s.settle(); s.clock.ahead += 4 * 60_000; await s.settle(); await new Promise((r) => setTimeout(r, 1500)); await s.settle();
  assert.ok(s.texts(alice).length > n, "no answer from anybody, after four minutes"); });
test("LATE: a text that Apple refuses after it was accepted is said in the window", async (t) => { let at = Date.now(), states = ["accepted"]; const told: string[] = [];
  const stub = (async (u: any) => { const r = new URL(String(u)).pathname.split("/").at(-1)!; if (r === "register") return Response.json({ id: "a".repeat(22), secret: "b".repeat(43) }); if (r === "code") return Response.json({ code: "1234 5678", minutes: 15 }); if (r === "state") return Response.json({ linked: true, twoWay: false }); if (r === "wait") return new Promise<Response>(() => {}); return Response.json({ states }); }) as typeof fetch;
  const link = createIMessageLink({ file: path.join(fs.mkdtempSync(path.join(os.tmpdir(), "l-")), "l.json"), origin: "https://line.example", fetch: stub, now: () => at, setTimer: () => 0, clearTimer: () => {}, tell: (a, b) => told.push(a + b) }); t.after(() => link.close());
  await link.begin(alice); await link.refresh(); await link.channel.send("Stretch.", { title: "Reminder: Stretch.", key: "k" }); states = ["failed"]; at += 31_000; await link.work();
  assert.equal(link.status().recent[0]!.state, "failed"); assert.ok(told.length, "state is failed, and nobody is told"); });
test("NEVER: a text Photon never confirmed as taken is said after a day", async (t) => { let at = Date.now(); const told: string[] = [];
  const stub = (async (u: any) => { const r = new URL(String(u)).pathname.split("/").at(-1)!; if (r === "register") return Response.json({ id: "a".repeat(22), secret: "b".repeat(43) }); if (r === "code") return Response.json({ code: "1234 5678", minutes: 15 }); if (r === "state") return Response.json({ linked: true, twoWay: false }); if (r === "wait") return new Promise<Response>(() => {}); return Response.json({ states: ["unknown"] }); }) as typeof fetch;
  const link = createIMessageLink({ file: path.join(fs.mkdtempSync(path.join(os.tmpdir(), "l-")), "l.json"), origin: "https://line.example", fetch: stub, now: () => at, setTimer: () => 0, clearTimer: () => {}, tell: (a, b) => told.push(a + b) }); t.after(() => link.close());
  await link.begin(alice); await link.refresh(); await link.channel.send("Stretch.", { title: "Reminder: Stretch.", key: "k" }); for (let i = 0; i < 60; i++) { at += 30 * 60_000; await link.work(); }
  assert.ok(told.length || link.status().recent[0]!.state !== "accepted_by_line", `after 30 hours: ${link.status().recent[0]!.state}, told nobody`); });
test("FULL: the 51st waiting text does not push the first out without a word", async (t) => { const s = await setup(t, async () => ({ text: "m" })); await s.pair(alice); let down = false; const a = await linked(t, s, { fetch: viaProxy(s, { down: () => down }), setTimer: () => 0, clearTimer: () => {} }); down = true;
  for (let i = 0; i < 51; i++) await a.link.channel.send(`note ${i}`, { title: `T${i}`, key: `k${i}` }).catch(() => {}); assert.ok(a.link.status().pending === 51 || a.told.length, `waiting ${a.link.status().pending}, told ${a.told.length}`); });
test("RESTART: a text under way when the line stops goes out once after its restart", async (t) => { const s = await setup(t, async () => ({ text: "m" })); await s.pair(alice); let base = s.base, at = Date.now(), lose = true;
  const f = ((u: any, i: any) => viaProxy(s, { lose: () => lose })(String(u).replace(s.base, base), i)) as typeof fetch; const a = await linked(t, s, { fetch: f, now: () => at, setTimer: () => 0, clearTimer: () => {} });
  await a.link.channel.send("Take the bins out.", { title: "Reminder: x", key: "b" }).catch(() => {}); await s.close(true); lose = false;
  const s2 = await setup(t, async () => ({ text: "m" }), { dir: s.dir, key: s.key }); base = s2.base; at += 61_000; await a.link.work(); await s2.settle();
  assert.equal([...s.texts(alice), ...s2.texts(alice)].filter((x) => /bins/.test(x)).length, 1); assert.equal(a.link.status().pending, 0); });
test("OTHERS: another app cannot read, end or send for this one", async (t) => { const s = await setup(t, async () => ({ text: "m" })); await s.pair(alice); await s.pair(bob); const a = await linked(t, s), b = app(t, s); const { code } = await b.link.begin(bob); await s.say(bob, `link ${code}`); await b.link.refresh();
  await a.link.channel.send("Private words", { key: "same" }); const id = JSON.parse(fs.readFileSync(path.join(a.dir, "imessage-link.json"), "utf8")).open, ib = JSON.parse(fs.readFileSync(path.join(b.dir, "imessage-link.json"), "utf8")).open;
  const get = (p: string, auth: string, m = "GET") => viaProxy(s)(`${s.base}/call/link/${p}`, { method: m, headers: { authorization: auth } }).then(async (r) => [r.status, await r.text()]);
  assert.match(String(await get("status?key=same", `Bearer ${ib.id}.${ib.secret}`)), /"states":\[\]/); assert.match(String(await get(`status?key=${encodeURIComponent(`${id.id}:same`)}`, `Bearer ${ib.id}.${ib.secret}`)), /"states":\[\]|400/);
  for (const p of ["state", "wait", "status?key=same"]) assert.equal((await get(p, `Bearer ${id.id}.${ib.secret}`))[0], 401); assert.equal((await get("leave", `Bearer ${id.id}.${ib.secret}`, "POST"))[0], 401);
  await b.link.channel.send("Bob's words", { key: "same" }); assert.ok(!s.texts(alice).some((x) => /Bob's/.test(x))); assert.ok(s.texts(bob).some((x) => /Bob's/.test(x)));
  assert.ok(!s.log.join().includes("555")); });
test("SAY: an answer made while the line is away is kept and goes out once under the same key (E-2889)", async (t) => { let at = Date.now(), down = true; const keys: string[] = [];
  const stub = (async (u: any, i: any) => { const r = new URL(String(u)).pathname.split("/").at(-1)!; if (r === "register") return Response.json({ id: "a".repeat(22), secret: "b".repeat(43) }); if (r === "code") return Response.json({ code: "1234 5678", minutes: 15 }); if (r === "state") return Response.json({ linked: true, twoWay: true }); if (r === "wait") return new Promise<Response>(() => {});
    if (r === "send") { keys.push(JSON.parse(String(i.body)).key); if (down) throw new TypeError("fetch failed"); } return Response.json({ states: ["delivered"] }); }) as typeof fetch;
  const link = createIMessageLink({ file: path.join(fs.mkdtempSync(path.join(os.tmpdir(), "l-")), "l.json"), origin: "https://line.example", fetch: stub, now: () => at, setTimer: () => 0, clearTimer: () => {} }); t.after(() => link.close());
  await link.begin(alice); await link.refresh(); await link.say("Tomorrow: dentist at 9."); assert.equal(link.status().pending, 1);
  down = false; at += 61_000; await link.work(); assert.equal(link.status().pending, 0); assert.equal(keys.length, 2); assert.equal(keys[0], keys[1]); });
