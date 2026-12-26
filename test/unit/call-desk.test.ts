// Live calls (ADR-0320), mocked: the model is FakeProvider, speech is a stub, no phone and no microphone.
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { type CallEvent, createCallDesk } from "../../src/call/desk.ts";
import { createCallRoutes } from "../../src/call/routes.ts";
import { type ChatHub, createChatHub } from "../../src/chat/hub.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { testApp } from "./helpers.ts";

const until = async (ok: () => boolean, what: string) => { for (let i = 0; i < 400; i++) { if (ok()) return; await new Promise((r) => setTimeout(r, 10)); } assert.fail(`timed out: ${what}`); };

function setup(t: TestContext, steps: FakeStep[], o: { workingAfterMs?: number; goneMs?: number; linkMs?: number; sweepMs?: number } = {}) {
  const { app, groq, dataDir } = testApp({ groq: steps }, { IMPEX_MODEL_ORDER: "groq" });
  const texts: string[] = [];
  const clock = { now: Date.now() };
  let paired: string | undefined = "me";
  const desk = createCallDesk({ baseUrl: "https://impex.example/", logger: app.logger, now: () => clock.now, ...o });
  const hub: ChatHub<string> = createChatHub<string>(app, {
    name: "test", signal: new AbortController().signal, mapFile: path.join(dataDir, "chat.json"),
    sendOne: async (_c, text) => void texts.push(text), callInvite: () => desk.invite(),
  });
  desk.useLine({ chat: () => paired, attachCall: hub.attachCall, onSpoken: hub.onSpoken, sendText: async (_c, text) => void texts.push(text) });
  t.after(() => { desk.close(); app.close(); });
  const key = () => /#([a-f0-9]{64})/.exec(desk.invite())![1]!;
  const call = () => { const cookie = desk.open(key())!; const events: CallEvent[] = []; const s = desk.session(cookie)!; const leave = s.listen(0, (e) => { if (e.type !== "you") events.push(e); }); return { cookie, events, s, leave }; };
  return { app, groq, desk, hub, texts, clock, key, call, unpair: () => { paired = undefined; } };
}

test("\"can I call you?\" is answered with a link at once, without a model call", async (t) => {
  const { hub, texts, groq } = setup(t, []);
  hub.onMessage("me", "Can I call you?");
  await until(() => texts.length === 1, "the link");
  assert.match(texts[0]!, /^Tap to talk to me:\nhttps:\/\/impex\.example\/call#[a-f0-9]{64}\nIt works once, for 10 minutes\.$/);
  assert.equal(groq.calls.length, 0);
});

test("a link works once, expires, dies when a newer one is made, and is refused after unpairing", (t) => {
  const { desk, key, clock, unpair } = setup(t, []);
  const first = key();
  assert.ok(desk.open(first)); assert.equal(desk.open(first), undefined, "used twice");
  const old = key(); const fresh = key();
  assert.equal(desk.open(old), undefined, "replaced"); assert.ok(desk.open(fresh));
  const late = key(); clock.now += 10 * 60_000 + 1; assert.equal(desk.open(late), undefined, "expired");
  assert.equal(desk.open("0".repeat(64)), undefined); assert.equal(desk.open("x"), undefined);
  const { cookie } = { cookie: desk.open(key())! };
  assert.ok(desk.session(cookie)); assert.equal(desk.session("0".repeat(64)), undefined);
  unpair(); assert.equal(desk.session(cookie), undefined, "the call ends with the pairing"); assert.equal(desk.active(), false);
});

test("the call is the same conversation: it knows what was typed, and what must be read is texted", async (t) => {
  const { hub, texts, groq, call } = setup(t, [{ reply: "Your site is up." }, { reply: "It's modern now.\n[text]\nhttps://sites.example/saunders" }]);
  hub.onMessage("me", "Say hello to my website idea"); await until(() => texts.length === 1, "typed reply");
  const { events, s } = call();
  assert.equal(s.said("make it more modern", false), "task");
  await until(() => events.length === 1, "spoken reply");
  assert.deepEqual([events[0]!.type, events[0]!.text], ["say", "It's modern now."]);
  await until(() => texts.length === 2, "texted link");
  assert.equal(texts[1], "https://sites.example/saunders");
  const sent = JSON.stringify(groq.calls.at(-1));
  assert.match(sent, /website idea/); assert.match(sent, /live voice call/);
});

test("hanging up during a job: the job goes on and its answer is texted", async (t) => {
  const { texts, call } = setup(t, [{ delayMs: 300, then: { reply: "The inventory page is finished." } }], { workingAfterMs: 20 });
  const { events, s } = call();
  s.said("add an inventory page and send me the site when it's ready", false);
  await until(() => events.some((e) => e.type === "working"), "says it is on it");
  s.hangUp();
  await until(() => texts.length === 1, "texted result");
  assert.equal(texts[0], "The inventory page is finished.");
});

test("an answer that was not played before the line dropped is texted; one that was played is not repeated", async (t) => {
  const { texts, call, clock, desk } = setup(t, [{ reply: "First answer." }, { reply: "Second answer." }], { sweepMs: 20 });
  const { events, s, cookie } = call();
  s.said("what is one", false); await until(() => events.length === 1, "first"); s.heard(events[0]!.id);
  s.said("what is two", false); await until(() => events.length === 2, "second");
  clock.now += 46_000;
  await until(() => !desk.active(), "swept");
  assert.deepEqual(texts, ["From our call, in case you missed it:\nSecond answer."]);
  assert.equal(desk.session(cookie), undefined);
});

test("a reconnecting page gets what it missed", async (t) => {
  const { call } = setup(t, [{ reply: "Here it is." }]);
  const { s, leave, events } = call();
  leave(); s.said("what is it", false);
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(events.length, 0);
  const again: CallEvent[] = []; s.listen(0, (e) => { if (e.type !== "you") again.push(e); });
  await until(() => again.length === 1, "replayed"); assert.equal(again[0]!.text, "Here it is.");
});

test("a misheard sentence on a call never approves, never lifts the emergency stop and never runs a slash command", async (t) => {
  const { app, hub, texts, call } = setup(t, [{ reply: "ok" }]);
  const { events, s } = call();
  const asked = hub.askApproval("me", { tool: "email_send", input: {}, risk: "consequential", reason: "send it" });
  await until(() => texts.length === 1, "question texted");
  assert.equal(s.said("yes", false), "asking");
  hub.onMessage("me", "no"); assert.equal(await asked, false, "the spoken yes did not count");
  assert.equal(s.said("emergency stop", false), "command"); assert.ok(app.halt.get().halted);
  s.said("all clear", false); assert.ok(app.halt.get().halted, "still stopped");
  assert.match(events.at(-1)!.text, /by text/);
  app.halt.resume("test");
  assert.equal(s.said("/reset", false), "task", "heard as words, not as the command");
});

test("sentences in quick succession are one request; \"stop\" said over IMPEX only stops it talking", async (t) => {
  const { groq, call } = setup(t, [{ delayMs: 200, then: { reply: "Got it." } }, { reply: "Got both." }, { reply: "Got both." }]);
  const { events, s } = call();
  assert.equal(s.said("make me a poster", false), "task");
  assert.equal(s.said("for my real estate company", false), "added");
  assert.equal(s.said("stop", true), "command"); assert.equal(events.at(-1)!.text, "Okay.");
  await until(() => events.some((e) => /Got/.test(e.text)), "reply");
  await until(() => JSON.stringify(groq.calls).includes("real estate company"), "the second sentence reached the model");
});

test("over HTTP: preview does not use the link, other sites are refused, cookie is scoped, audio is checked, the call ends", async (t) => {
  const { app, desk, key } = setup(t, [{ reply: "Sunny today." }]);
  let heard = "what is the weather"; const spoke: string[] = [];
  const routes = createCallRoutes({ desk, logger: app.logger, voice: { transcribe: async () => heard, speechEngine: () => "groq", speak: async (x: string) => { spoke.push(x); return { audio: Buffer.from("RIFF"), mime: "audio/wav" }; } },
    readBody: async (req, max) => { const c: Buffer[] = []; let n = 0; for await (const b of req) { n += (b as Buffer).length; if (n > max) throw new Error("too large"); c.push(b as Buffer); } return Buffer.concat(c); } });
  const server = http.createServer(async (req, res) => { if (!(await routes(req, res, new URL(req.url!, "http://x")))) res.writeHead(404).end(); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r)); t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = (p: string, body: string | Uint8Array<ArrayBuffer>, headers: Record<string, string> = {}) => fetch(base + p, { method: "POST", body, headers: { origin: base, ...headers } });
  const k = key();
  const page = await fetch(`${base}/call`); assert.equal(page.status, 200); assert.match(page.headers.get("content-security-policy")!, /default-src 'none'/);
  for (const f of ["call.css", "call.js", "vad.js", "worklet.js"]) assert.equal((await fetch(`${base}/call/${f}`)).status, 200, f);
  assert.equal((await fetch(`${base}/call/..%2fdesk.ts`)).status, 404);
  assert.equal((await post("/call/open", JSON.stringify({ key: k }), { origin: "https://evil.example" })).status, 403);
  assert.equal((await post("/call/turn", "x")).status, 401);
  const opened = await post("/call/open", JSON.stringify({ key: k })); assert.equal(opened.status, 200);
  const set = opened.headers.get("set-cookie")!; assert.match(set, /Path=\/call; .*HttpOnly; SameSite=Strict/);
  const cookie = set.split(";")[0]!;
  assert.equal((await post("/call/open", JSON.stringify({ key: k }))).status, 401, "used up for anyone else");
  assert.equal((await post("/call/open", JSON.stringify({ key: k }), { cookie })).status, 200, "the phone that opened it goes on");
  assert.equal((await post("/call/turn", "not audio, just forty-four or more bytes of plain words", { cookie })).status, 400);
  const wav = Buffer.alloc(44 + 32_000); wav.write("RIFF", 0); wav.write("WAVEfmt ", 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(16000, 24); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(32_000, 40);
  const stream = await fetch(`${base}/call/events`, { headers: { cookie } }); const reader = stream.body!.pipeThrough(new TextDecoderStream()).getReader();
  assert.deepEqual((({ heard: h, outcome }) => ({ h, outcome }))(await (await post("/call/turn", new Uint8Array(wav), { cookie })).json() as { heard: string; outcome: string }), { h: "what is the weather", outcome: "task" });
  let got = ""; while (!got.includes("Sunny")) got += (await reader.read()).value ?? "";
  heard = ""; assert.deepEqual(await (await post("/call/turn", new Uint8Array(wav), { cookie })).json(), { heard: "" });
  assert.equal((await post("/call/speak", JSON.stringify({ text: "Sunny today." }), { cookie })).headers.get("content-type"), "audio/wav"); assert.equal(spoke.at(-1), "Sunny today.");
  assert.equal((await post("/call/end", "", { cookie })).status, 200);
  assert.equal((await post("/call/turn", new Uint8Array(wav), { cookie })).status, 401);
});

test("no model answers: he hears that in plain words", async (t) => {
  const { call } = setup(t, []);
  const { events, s } = call();
  s.said("what is one", false);
  await until(() => events.length === 1, "the answer");
  assert.match(events[0]!.text, /^None of my models could answer that\./);
});

test("an error inside IMPEX is not read out: he hears that it failed, and the reason is texted", async (t) => {
  const { app, texts, call } = setup(t, []);
  app.orchestrator.handle = async () => { throw new Error("ENOSPC: no space left on device"); };
  const { events, s } = call();
  s.said("what is one", false);
  await until(() => events.length === 1 && texts.length === 1, "both");
  assert.equal(events[0]!.text, "That didn't work. I texted you what went wrong.");
  assert.equal(texts[0], "Something went wrong on my side: ENOSPC: no space left on device");
});

test("a link on its own line is texted, not read as \"a link\"; IMPEX's own remark is mentioned and texted", async (t) => {
  const { texts, call } = setup(t, [{ reply: "The page is up.\nhttps://sites.example/a" }, { reply: "All good here.\n\n! The weather service was slow." }]);
  const { events, s } = call();
  s.said("is it up", false);
  await until(() => events.length === 1 && texts.length === 1, "link");
  assert.equal(events[0]!.text, "The page is up."); assert.match(texts[0]!, /https:\/\/sites\.example\/a/);
  s.said("and the rest", false);
  await until(() => events.length === 2 && texts.length === 2, "remark");
  assert.equal(events[1]!.text, "All good here. IMPEX's own check has a remark on it. I texted you that.");
  assert.equal(texts[1], "! The weather service was slow.");
});

test("his words reach the page before the answer to them, also when the answer is immediate", async (t) => {
  const { key, desk } = setup(t, []);
  const all: CallEvent[] = [];
  const s = desk.session(desk.open(key())!)!; s.listen(0, (e) => all.push(e));
  s.said("what's the status", false);
  await until(() => all.length === 2, "both");
  assert.deepEqual(all.map((e) => e.type), ["you", "say"]);
});

/** The call routes on a real port, with speech that waits until it is let go. */
async function served(t: TestContext, o: { opensAMinute?: number } = {}) {
  const s = setup(t, []);
  const waiting: (() => void)[] = [];
  const routes = createCallRoutes({ desk: s.desk, logger: s.app.logger, ...o, voice: { transcribe: () => new Promise<string>((r) => waiting.push(() => r("hello"))), speechEngine: () => undefined, speak: async () => { throw new Error("no voice"); } },
    readBody: async (req, max) => { const c: Buffer[] = []; let n = 0; for await (const b of req) { n += (b as Buffer).length; if (n > max) throw new Error("too large"); c.push(b as Buffer); } return Buffer.concat(c); } });
  const server = http.createServer(async (req, res) => { if (!(await routes(req, res, new URL(req.url!, "http://x")))) res.writeHead(404).end(); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r)); t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = (p: string, body: string | Uint8Array<ArrayBuffer>, headers: Record<string, string> = {}) => fetch(base + p, { method: "POST", body, headers: { origin: base, ...headers } });
  const open = async (key: string, cookie = "") => { const r = await post("/call/open", JSON.stringify({ key }), cookie ? { cookie } : {}); await r.arrayBuffer(); return { status: r.status, cookie: r.headers.get("set-cookie")?.split(";")[0] ?? cookie }; };
  return { ...s, post, open, waiting };
}
const sentence = () => { const wav = Buffer.alloc(44 + 32_000); wav.write("RIFF", 0); wav.write("WAVEfmt ", 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(16000, 24); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(32_000, 40); return new Uint8Array(wav); };

test("E-1514: a stranger who keeps trying keys cannot keep a person out of their own call", async (t) => {
  const { key, open } = await served(t, { opensAMinute: 5 });
  for (let i = 0; i < 5; i++) assert.equal((await open("0".repeat(64))).status, 401);
  assert.equal((await open("0".repeat(64))).status, 429, "the stranger is slowed down");
  const mine = await open(key());
  assert.equal(mine.status, 200, "a good link opens all the same");
  assert.equal((await open("", mine.cookie)).status, 200, "and a reloaded page goes on");
});

test("E-1513: one call holds at most three sentences at a time, however many are sent at once", async (t) => {
  const { key, open, post, waiting } = await served(t);
  const { cookie } = await open(key());
  const sent = Array.from({ length: 10 }, () => post("/call/turn", sentence(), { cookie }).then((r) => r.status));
  await until(() => waiting.length >= 3, "the first three");
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(waiting.length, 3, "the others are not kept in memory");
  for (const go of waiting.splice(0)) go();
  assert.deepEqual((await Promise.all(sent)).sort(), [200, 200, 200, 429, 429, 429, 429, 429, 429, 429]);
  const next = post("/call/turn", sentence(), { cookie });
  await until(() => waiting.length === 1, "there is room again"); waiting[0]!();
  assert.equal((await next).status, 200);
});
