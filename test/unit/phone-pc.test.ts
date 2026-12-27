// The owner's PC on their iPhone (ADR-0457): the meeting point on the server with its real HTTP, the PC's own line to it and its proof of who
// asks. The phone is played here with a real P-256 key that signs as iOS does; Electron and FaceTime are tried in scripts/check-phone.ts.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { createPcRelay } from "../../src/phone/relay.ts";

const require_ = createRequire(import.meta.url), DIR = "../../src/desktop/electron/dive/phone/";
const { createKept, createProof, isFaceTime } = require_(`${DIR}proof.cjs`), { createRelay } = require_(`${DIR}relay.cjs`), { next } = require_(`${DIR}facetime.cjs`);
const ORIGIN = "https://pc.example.test", LINK = `https://facetime.apple.com/join#v=1&p=AbCdEfGhIjKlMnOp&k=${"a_-9".repeat(11)}`;
const file = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-phone-")), "dive-phone.json");
const sha = (d: crypto.BinaryLike) => crypto.createHash("sha256").update(d).digest();

/** An iPhone with one passkey. */
function iphone(id = crypto.randomBytes(20).toString("base64url")) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" }), key = publicKey.export({ format: "der", type: "spki" }).toString("base64url");
  return {
    id, key,
    pair: (secret: string) => ({ id, key, mac: crypto.createHmac("sha256", Buffer.from(secret, "base64url")).update(`${id}\n${key}`).digest("base64url") }),
    wish(c: string, what: object, o: { origin?: string; host?: string; flags?: number; type?: string; body?: string } = {}) {
      const body = JSON.stringify(what), challenge = sha(Buffer.concat([Buffer.from("impex-pc-1\n"), Buffer.from(c, "base64url"), sha(body)])).toString("base64url");
      const client = Buffer.from(JSON.stringify({ type: o.type ?? "webauthn.get", challenge, origin: o.origin ?? ORIGIN, crossOrigin: false }));
      const auth = Buffer.concat([sha(o.host ?? new URL(ORIGIN).hostname), Buffer.from([o.flags ?? 0x1d, 0, 0, 0, 0])]);
      return { t: "wish", body: o.body ?? body, id, client: client.toString("base64url"), auth: auth.toString("base64url"), sig: crypto.sign("sha256", Buffer.concat([auth, sha(client)]), privateKey).toString("base64url") };
    },
  };
}

test("only the phone that scanned the code gets in, each time with its face, for exactly what it asked, once", () => {
  let now = 1e12;
  const f = file(), proof = createProof({ kept: createKept(f), origin: ORIGIN, now: () => now }), phone = iphone(), other = iphone();
  assert.match(proof.pair(phone.pair("x".repeat(22))), /too old/, "no code is on the screen");
  const secret = proof.startPairing();
  assert.match(proof.pair(other.pair(crypto.randomBytes(16).toString("base64url"))), /did not come from the phone/);
  assert.match(proof.pair({ ...phone.pair(secret), key: other.key }), /did not come from the phone/, "a server in between cannot put its own key in");
  assert.equal(proof.pair(phone.pair(secret)), undefined);
  assert.match(proof.pair(other.pair(secret)), /too old/, "the code is good for one phone");
  const want = { how: "facetime", link: LINK };
  assert.deepEqual(proof.check("p", phone.wish(proof.ask("p"), want)), { wish: want });
  const refused = (w: object, ask = true, why = /Face ID was not confirmed/) => { if (ask) assert.match(String(proof.check("p", w).why), why); };
  const c = () => proof.ask("p") as string;
  const signed = phone.wish(c(), want);
  assert.ok(proof.check("p", signed).wish);
  assert.match(proof.check("p", signed).why, /too long/, "the same again counts for nothing");
  proof.ask("p"); refused(signed); // nor against a new question
  refused(phone.wish(c(), want, { body: JSON.stringify({ how: "facetime", link: LINK.replace("AbCd", "EvIl") }) })); // a changed word
  refused(phone.wish(c(), want, { origin: "https://evil.example" }));
  refused(phone.wish(c(), want, { host: "evil.example" }));
  refused(phone.wish(c(), want, { flags: 0x01 })); // a tap without Face ID
  refused(phone.wish(c(), want, { type: "webauthn.create" }));
  refused({ ...other.wish(c(), want), id: phone.id });
  refused(other.wish(c(), want), true, /not connected to this PC/);
  const page2 = phone.wish(proof.ask("other page"), want);
  proof.ask("p"); refused(page2);
  const late = phone.wish(c(), want);
  now += 4 * 60_000;
  assert.match(proof.check("p", late).why, /too long/);
  // After a restart it is still known; a damaged file lets nobody in.
  const again = createProof({ kept: createKept(f), origin: ORIGIN, now: () => now });
  assert.ok(again.check("p", phone.wish(again.ask("p"), want)).wish);
  fs.writeFileSync(f, "{");
  const broken = createProof({ kept: createKept(f), origin: ORIGIN, now: () => now });
  assert.match(broken.check("p", phone.wish(broken.ask("p"), want)).why, /not connected/);
  if (process.platform !== "win32") assert.equal(fs.statSync(f).mode & 0o077, 0);
});

test("only a whole FaceTime link is ever opened", () => {
  assert.equal(isFaceTime(LINK), true);
  for (const l of [`${LINK} `, LINK.replace("https", "http"), LINK.replace("apple.com", "apple.com.evil.example"), LINK.replace("facetime.apple.com", "facetime.apple.com@evil.example"), "javascript:alert(1)", undefined, { toString: () => LINK }]) assert.equal(isFaceTime(l), false);
});

test("what to do next on Apple's page", () => {
  const at = { x: 1, y: 2 };
  assert.deepEqual(next({ all: "", name: { ...at, value: "" } }), { at: "opening", type: { ...at, value: "" } });
  assert.deepEqual(next({ all: "", name: { ...at, value: "IMPEX" }, proceed: at }), { at: "opening", click: at });
  assert.deepEqual(next({ all: "Join", join: at }), { at: "ready", click: at });
  assert.equal(next({ all: "Waiting to be let in…", leave: at }).at, "waiting");
  assert.deepEqual(next({ all: "", leave: at, unmute: at }), { at: "joined", click: at });
  assert.equal(next({ all: "", leave: at }).at, "joined");
  assert.deepEqual([next({ all: "This call is not available." }).at, next({ all: "This call is not available." }).bad], ["failed", true]);
  assert.equal(next({ all: "Something went wrong" }).bad, false);
});

function world(t: TestContext, o: { now?: () => number; pollMs?: number } = {}) {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON; CREATE TABLE accounts (id TEXT PRIMARY KEY); INSERT INTO accounts VALUES ('mike'), ('eve')");
  const logs: unknown[] = [], said: string[] = [];
  const relay = createPcRelay({ db, origin: ORIGIN, pollMs: o.pollMs ?? 300, log: (...a) => logs.push(a), say: (who, text) => void said.push(`${who}: ${text}`), ...(o.now ? { now: o.now } : {}) });
  const server = http.createServer((req, res) => void relay.http(req, res, new URL(req.url!, ORIGIN), "1.2.3.4").then((done) => { if (!done) res.writeHead(404).end(); }));
  const ready = new Promise<string>((r) => server.listen(0, "127.0.0.1", () => r(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)));
  t.after(() => { relay.close(); server.closeAllConnections(); server.close(); });
  const page = crypto.randomBytes(16).toString("base64url");
  return {
    db, relay, logs, said, ready, page,
    /** The PC of the person, with its real line. */
    async pc() {
      const kept = createKept(file()), items: Array<Record<string, any>> = [], base = await ready;
      const line = createRelay({ origin: base, kept, on: (i: never) => items.push(i), rest: () => sleep(5) });
      t.after(() => line.stop());
      line.start();
      assert.equal(await line.ready(3000), true);
      while (!line_up(kept)) await sleep(2);
      await sleep(20);
      return { kept, items, line, id: kept.get().pc.id as string, next: async (n: number) => { for (let i = 0; i < 400 && items.length < n; i++) await sleep(5); return items[n - 1]; } };
    },
    knock: async (pc: string, data: unknown, h: Record<string, string> = { origin: ORIGIN }, id = page) => fetch(`${await ready}/call/pc/knock`, { method: "POST", headers: h, body: JSON.stringify({ pc, page: id, data }) }),
    hear: async (id = page) => (await fetch(`${await ready}/call/pc/hear?page=${id}`)).json() as Promise<{ items: unknown[]; there: boolean }>,
  };
}
const line_up = (kept: { get(): { pc?: unknown } }) => Boolean(kept.get().pc);

test("the page and the PC speak through the server, and only to each other", async (t) => {
  const w = world(t), pc = await w.pc(), other = await w.pc();
  assert.equal((await w.knock(pc.id, { t: "hello" })).status, 200);
  assert.deepEqual(await pc.next(1), { t: "page", page: w.page, data: { t: "hello" } });
  assert.equal(await pc.line.send(w.page, { t: "ask", c: "1" }), true);
  assert.deepEqual((await w.hear()).items, [{ t: "ask", c: "1" }]);
  assert.equal(await other.line.send(w.page, { t: "ask", c: "evil" }), false, "another PC does not reach this page");
  assert.deepEqual((await w.hear()).items, []);
  assert.equal((await w.knock(other.id, { t: "hello" })).status, 403, "a page stays with its PC");
  assert.equal((await w.knock(pc.id, {}, { origin: "https://evil.example" })).status, 403);
  assert.equal((await w.knock(pc.id, {}, {})).status, 403);
  assert.equal((await w.knock("x".repeat(22), {})).status, 404);
  const base = await w.ready;
  assert.equal((await fetch(`${base}/call/pc/wait`)).status, 401);
  assert.equal((await fetch(`${base}/call/pc/wait`, { headers: { authorization: `Bearer ${pc.id}.${"a".repeat(43)}` } })).status, 401);
  assert.equal((await fetch(`${base}/call/pc/knock`, { method: "POST", headers: { origin: ORIGIN }, body: JSON.stringify({ pc: pc.id, page: w.page, data: "x".repeat(70_000) }) }).catch(() => ({ status: 413 }))).status, 413);
  for (const p of ["", "/pc.css", "/pc.js"]) { const a = await fetch(`${base}/call/pc${p}`); assert.equal(a.status, 200); assert.match(a.headers.get("content-security-policy")!, /default-src 'none'/); await a.text(); }
  assert.equal(JSON.stringify(w.db.prepare("SELECT * FROM phone_pcs").all()).includes(pc.kept.get().pc.secret), false, "the server keeps no key");
});

test("the chat belongs to the PC whose code it texts; during a call its texts go there, and nobody else's", async (t) => {
  const w = world(t), pc = await w.pc();
  const say = (text: string, who = "mike") => w.relay.text(who, text);
  assert.match(say("FaceTime me").reply!, /Connect it once/);
  assert.deepEqual(say("what's the weather"), { handled: false });
  assert.match(say("my pc 0000 0000").reply!, /wrong or too old/);
  const code = await pc.line.code();
  assert.match(say(`my pc ${code}`).reply!, /connected/);
  assert.equal((await pc.next(1))!.t, "tied");
  assert.match(say(`my pc ${code}`, "eve").reply!, /wrong or too old/, "the code is good for one chat");
  const reply = say(`FaceTime me ${LINK}`).reply!;
  assert.ok(reply.endsWith(`${ORIGIN}/call/pc#${pc.id}`), "no FaceTime link stands in the address: it could be anybody's");
  assert.deepEqual(await pc.next(2), { t: "link", link: LINK });
  assert.match(say("FaceTime me", "eve").reply!, /Connect it once/);
  assert.deepEqual(say("open Spotify"), { handled: false }, "without a call it is a normal text");
  assert.equal(w.relay.stop("mike"), false);
  assert.equal(await pc.line.live(true), true);
  assert.match(w.said.at(-1)!, /^mike: Your PC is on your phone now.*Disconnect my pc/);
  assert.deepEqual(say("open Spotify"), { handled: true });
  assert.deepEqual(await pc.next(3), { t: "text", text: "open Spotify" });
  assert.equal(w.relay.stop("mike"), true);
  assert.deepEqual(await pc.next(4), { t: "text", text: "stop" });
  assert.deepEqual(say("open Spotify", "eve"), { handled: false });
  assert.match(say("facetime me").reply!, /Tap this/, "asking again gives the link again");
  assert.equal(await pc.line.live(false), false);
  assert.match(w.said.at(-1)!, /^mike: The call with your PC is over/);
  assert.equal(w.said.length, 2);
  assert.deepEqual(say("open Spotify"), { handled: false });
  assert.match(say("disconnect my pc").reply!, /Disconnected/);
  assert.equal((await pc.next(5))!.t, "untied");
  assert.match(say("FaceTime me").reply!, /Connect it once/);
  assert.equal(JSON.stringify(w.logs).includes("Spotify"), false);
});

test("wrong codes run out; a PC that is off is said to be off; a deleted account leaves no tie", async (t) => {
  let now = 1e12;
  const w = world(t, { now: () => now }), pc = await w.pc();
  for (let i = 0; i < 5; i++) w.relay.text("eve", "my pc 0000 0001");
  const code = await pc.line.code();
  assert.match(w.relay.text("eve", `my pc ${code}`).reply!, /Too many wrong codes/);
  assert.match(w.relay.text("mike", `my pc ${code}`).reply!, /connected/);
  pc.line.stop();
  await sleep(20);
  now += 10 * 60_000;
  assert.match(w.relay.text("mike", "facetime me").reply!, /does not answer/);
  w.db.exec("DELETE FROM accounts WHERE id = 'mike'");
  assert.equal(w.relay.tied("mike"), false);
});

test("a call outlives a restart of the server, and a PC the server forgot gets a new name", async (t) => {
  const w = world(t), pc = await w.pc();
  w.relay.text("mike", `my pc ${await pc.line.code()}`);
  w.relay.text("mike", "facetime me");
  await pc.line.live(true);
  const second = createPcRelay({ db: w.db, origin: ORIGIN, pollMs: 50 });
  assert.deepEqual(second.text("mike", "open Spotify"), { handled: false });
  const server = http.createServer((req, res) => void second.http(req, res, new URL(req.url!, ORIGIN), "1"));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => { second.close(); server.closeAllConnections(); server.close(); });
  const moved = createRelay({ origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, kept: pc.kept, on() {}, rest: () => sleep(5) });
  t.after(() => moved.stop());
  void moved.live(true);
  moved.start();
  for (let i = 0; i < 200 && !second.text("mike", "open Spotify").handled; i++) await sleep(5);
  assert.deepEqual(second.text("mike", "open Spotify"), { handled: true });
  const before = pc.kept.get().pc.id;
  w.db.exec("DELETE FROM phone_pcs");
  for (let i = 0; i < 400 && pc.kept.get().pc?.id === before; i++) await sleep(5);
  assert.notEqual(pc.kept.get().pc?.id, before);
});

test("a PC gets the texts of a chat only for a call that this chat asked for, and not for ever", async (t) => {
  let now = 1e12;
  const w = world(t, { now: () => now }), eve = await w.pc();
  assert.match(w.relay.text("mike", `my pc ${await eve.line.code()}`).reply!, /goes to that PC.*somebody else give you this code/);
  assert.equal(await eve.line.live(true), false, "its own word is not enough");
  assert.deepEqual(w.relay.text("mike", "my doctor's appointment is on Friday"), { handled: false });
  w.relay.text("mike", "facetime me");
  now += 11 * 60_000;
  await sleep(350); // it has asked again: it is on
  assert.equal(await eve.line.live(true), false, "that was too long ago");
  w.relay.text("mike", "facetime me");
  assert.equal(await eve.line.live(true), true);
  assert.deepEqual(w.relay.text("mike", "open Spotify"), { handled: true });
  await eve.next(3);
  now += 4 * 60 * 60_000 + 1000;
  await sleep(350);
  assert.deepEqual(w.relay.text("mike", "open Spotify"), { handled: false });
  assert.equal(eve.items.filter((i) => i.t === "text").length, 1);
});

test("strangers cannot fill the server: small letters, one share of memory for all of them, and a new PC always finds a place", async (t) => {
  let now = 1e12;
  const w = world(t, { now: () => now, pollMs: 20 }), base = await w.ready, mine = await w.pc();
  w.relay.text("mike", `my pc ${await mine.line.code()}`);
  const post = (route: string, body: unknown, h: Record<string, string> = {}) => fetch(`${base}/call/pc/${route}`, { method: "POST", headers: { origin: ORIGIN, ...h }, body: JSON.stringify(body) });
  const big = "x".repeat(8000), counts: Record<number, number> = {};
  let kept = 0;
  for (let m = 0; m < 5; m++) {
    now += 61_000;
    for (let i = 0; i < 5; i++) {
      const pc = await (await post("register", {})).json() as { id: string; secret: string }, h = { authorization: `Bearer ${pc.id}.${pc.secret}` };
      await (await fetch(`${base}/call/pc/wait`, { headers: h })).text();
      for (let p = 0; p < 4; p++) {
        const page = crypto.randomBytes(16).toString("base64url");
        await post("knock", { pc: pc.id, page, data: 1 });
        if (!p && !i) assert.equal((await post("send", { page, data: "x".repeat(9000) }, h)).status, 413);
        for (let k = 0; k < 40; k++) { const a = await post("send", { page, data: big }, h); counts[a.status] = (counts[a.status] ?? 0) + 1; if (a.status === 200) kept++; await a.text(); }
      }
    }
  }
  assert.ok(counts[429]! > 0 && counts[503]! > 0, JSON.stringify(counts));
  assert.ok(kept * big.length * 2 < 5 * 2.1 * 1024 * 1024, "never more than the share, however long it goes on");
  await sleep(50);
  assert.equal((await w.knock(mine.id, { t: "hello", offer: "y".repeat(20_000) })).status, 200, "the PC of somebody with a chat is not kept out by them");
  now += 61_000;
  const add = w.db.prepare("INSERT INTO phone_pcs (id, secret, created, seen) VALUES (?, 'x', ?, ?)");
  for (let i = 0; i < 700; i++) add.run(`stranger-${i}`, now - 1000, now - 1000 + i);
  assert.equal((await post("register", {})).status, 200);
  assert.equal((w.db.prepare("SELECT COUNT(*) AS n FROM phone_pcs WHERE account IS NULL").get() as { n: number }).n, 500);
  assert.equal(w.relay.tied("mike"), true);
});

test("what comes for a PC before it first asks waits for it", async (t) => {
  const w = world(t), base = await w.ready, pc = await (await fetch(`${base}/call/pc/register`, { method: "POST" })).json() as { id: string; secret: string }, headers = { authorization: `Bearer ${pc.id}.${pc.secret}` };
  const { code } = await (await fetch(`${base}/call/pc/code`, { method: "POST", headers })).json() as { code: string };
  w.relay.text("mike", `my pc ${code}`);
  assert.deepEqual(await (await fetch(`${base}/call/pc/wait`, { headers })).json(), { items: [{ t: "tied" }], tied: true });
});

test("a PC cannot flood its chat: three calls for one ask, however often it says that one begins", async (t) => {
  const w = world(t), pc = await w.pc();
  w.relay.text("mike", `my pc ${await pc.line.code()}`);
  w.relay.text("mike", "facetime me");
  for (let i = 0; i < 12; i++) await pc.line.live(i % 2 === 0);
  assert.equal(w.said.length, 6, "three beginnings and their ends");
  assert.equal(await pc.line.live(true), false);
  w.relay.text("mike", "facetime me");
  assert.equal(await pc.line.live(true), true, "asked again");
});
