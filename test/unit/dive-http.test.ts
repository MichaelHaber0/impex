// IMPEX Dive over the local server (ADR-0393): the whole way from the window's requests to the live brain and back, with a pretend
// Google on this computer. Not on Windows, so without the mouse and keyboard.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { startHttpServer } from "../../src/http/server.ts";
import { startFakeLive } from "../../scripts/fake-live.ts";
import { FAKE_GEMINI_KEY, testApp } from "./helpers.ts";

const { writeCode } = createRequire(import.meta.url)("../../src/desktop/electron/dive/places.cjs") as { writeCode(dataDir: string, code: string): void };
const TOKEN = "test-token-that-is-long-enough-123", CODE = "c".repeat(64);
async function start(t: TestContext, env: Record<string, string> = {}, models: Parameters<typeof testApp>[0] = {}) {
  const ta = testApp(models, env, { platform: "linux" });
  const http = await startHttpServer(ta.app, { token: TOKEN, port: 0 });
  const srv = { url: `http://127.0.0.1:${http.port}` };
  t.after(async () => { ta.app.close(); await http.close(); });
  writeCode(ta.app.config.dataDir, CODE); // as the window does
  const post = (route: string, body: unknown, headers: Record<string, string> = {}) => fetch(`${srv.url}${route}`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}`, "x-impex-window": CODE, "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  return { ta, srv, post };
}

test("only the window on this computer may use it", async (t) => {
  const { srv, post, ta } = await start(t);
  assert.equal((await fetch(`${srv.url}/v1/dive`)).status, 401);
  assert.equal((await post("/v1/dive/open", {}, { "x-forwarded-for": "203.0.113.9" })).status, 403);
  assert.equal((await post("/v1/dive/open", {}, { "cf-connecting-ip": "203.0.113.9" })).status, 403);
  assert.equal((await post("/v1/dive/nothing", {})).status, 404);
  // IMPEX on the server has the access key too, and its tunnel ends here as if it were this computer (E-1805).
  for (const code of ["", "d".repeat(64)]) assert.equal((await post("/v1/dive/open", {}, { "x-impex-window": code })).status, 403);
  fs.rmSync(path.join(ta.app.config.dataDir, "dive.key"));
  assert.equal((await post("/v1/dive/nothing", {})).status, 403, "no window has started here");
  fs.writeFileSync(path.join(ta.app.config.dataDir, "dive.key"), "");
  assert.equal((await post("/v1/dive/nothing", {}, { "x-impex-window": "" })).status, 403);
});

test("status, settings and forgetting", async (t) => {
  const { srv, post, ta } = await start(t);
  const status = await (await fetch(`${srv.url}/v1/dive`, { headers: { authorization: `Bearer ${TOKEN}`, "x-impex-window": CODE } })).json() as Record<string, any>;
  assert.equal(status.settings.mode, undefined);
  assert.equal(status.live, true);
  assert.equal(status.hands, false);
  assert.equal(JSON.stringify(status).includes(FAKE_GEMINI_KEY), false);
  const bare = await start(t, { GEMINI_API_KEY: "" });
  assert.match(bare.ta.app.dive.status().liveWhy!, /free key from Google/);
  ta.app.dive.store.remember("likes blue");
  const changed = await (await post("/v1/dive/settings", { mode: "private", mouseSpeed: "fast" })).json() as Record<string, any>;
  assert.deepEqual([changed.settings.mode, changed.settings.mouseSpeed, changed.notes], ["private", "fast", ["likes blue"]]);
  const more = await (await post("/v1/dive/settings", { textColor: "white" })).json() as Record<string, any>;
  assert.deepEqual([more.settings.mode, more.settings.mouseSpeed, more.settings.textColor], ["private", "fast", "white"], "one change leaves the others alone");
  assert.equal((await post("/v1/dive/settings", { shortcut: "x" })).status, 400);
  assert.deepEqual((await (await post("/v1/dive/forget", {})).json() as Record<string, any>).notes, []);
});

test("the window says whether it got its keys; only a change is logged, and only the window may say it (E-1839)", async (t) => {
  const { post, ta } = await start(t);
  const { dive, config } = ta.app, taken = { shortcut: "Control+Shift+Space", ok: false };
  assert.equal(dive.status().keys, undefined);
  assert.equal((await post("/v1/dive/keys", taken, { "x-impex-window": "d".repeat(64) })).status, 403);
  assert.equal((await post("/v1/dive/keys", { shortcut: "my password", ok: true })).status, 400);
  for (const said of [taken, taken, { ...taken, ok: true }, { ...taken, ok: true }]) {
    assert.equal((await post("/v1/dive/keys", said)).status, 200);
    assert.deepEqual(dive.status().keys, said);
  }
  const lines = fs.readFileSync(path.join(config.dataDir, "log.jsonl"), "utf8").split("\n").filter((l) => l.includes("dive_keys"));
  assert.deepEqual(lines.map((l) => JSON.parse(l).ok), [false, true]);
});

type Post = Awaited<ReturnType<typeof start>>["post"];
async function open(post: Post) {
  const res = await post("/v1/dive/open", { screen: { x: 0, y: 0, w: 1920, h: 1080 }, screens: 1, own: [123] });
  assert.equal(res.status, 200);
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let rest = "";
  const next = async (kind: string): Promise<Record<string, any>> => {
    for (;;) {
      for (let nl = rest.indexOf("\n"); nl >= 0; nl = rest.indexOf("\n")) { const m = JSON.parse(rest.slice(0, nl)) as Record<string, any>; rest = rest.slice(nl + 1); if (m.t === kind) return m; }
      const { value, done } = await reader.read();
      if (done) throw new Error(`ended before ${kind}`);
      rest += value;
    }
  };
  const id = (await next("open")).id as string;
  return { next, id, send: (...events: object[]) => post("/v1/dive/in", { id, events }), leave: () => reader.cancel() };
}

test("a session streams line by line, takes what the window sends, and a second one ends the first", async (t) => {
  const { post } = await start(t);
  const first = await open(post);
  assert.equal((await first.next("mode")).mode, "private", "nobody chose Google's live model yet");
  assert.equal((await first.send({ t: "text", text: "stop" })).status, 200);
  assert.equal((await first.next("heard")).text, "stop");
  assert.equal((await first.send({ t: "explode" })).status, 400);
  const second = await open(post);
  assert.equal((await first.next("end")).why, "Opened again.");
  assert.equal((await first.send({ t: "stop" })).status, 410);
  assert.equal((await second.send({ t: "stop" })).status, 200);
});

test("the whole way: sound and a picture in, words and a drawing out, over a real WebSocket to a pretend Google", async (t) => {
  const live = await startFakeLive((m, talk) => {
    if (m.setup) talk.say({ setupComplete: {} });
    if (m.realtimeInput?.text === "where is save?") {
      talk.say({ serverContent: { outputTranscription: { text: "Up here." } } });
      talk.say({ toolCall: { functionCalls: [{ id: "1", name: "show", args: { marks: [{ kind: "circle", x: 100, y: 50, text: "Save" }] } }] } });
    }
    if (m.toolResponse) talk.say({ serverContent: { turnComplete: true }, usageMetadata: { totalTokenCount: 10 } });
  });
  t.after(() => live.close());
  const { post, ta } = await start(t, { IMPEX_GEMINI_BASE_URL: `${live.url}/v1beta/openai` });
  ta.app.dive.store.change({ mode: "live" });
  const s = await open(post);
  assert.equal((await s.next("mode")).mode, "live");
  const look = await s.next("look"); // it listens now and wants to see
  await s.send({ t: "frame", d: Buffer.from("a picture").toString("base64"), look: look.look, at: Date.now(), windows: ["Notes"] }, { t: "audio", d: Buffer.alloc(3200).toString("base64") });
  await s.send({ t: "text", text: "where is save?" });
  const again = await s.next("look"); // a fresh one for the question
  await s.send({ t: "frame", d: Buffer.from("picture two").toString("base64"), look: again.look, at: Date.now(), windows: ["Notes"] });
  assert.equal((await s.next("said")).text, "Up here.");
  const draw = await s.next("draw");
  assert.deepEqual([draw.marks[0].kind, draw.marks[0].x, draw.marks[0].text], ["circle", 100, "Save"]);
  const talk = live.talks[0]!;
  assert.deepEqual([talk.sounds, talk.pictures, talk.lastPicture!.toString()], [1, 2, "picture two"]);
  assert.match(talk.got[0]!.setup.systemInstruction.parts[0].text, /cannot use the mouse or keyboard here/);
  await s.leave();
  for (let i = 0; i < 100 && ta.app.dive.session(s.id); i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(ta.app.dive.session(s.id), undefined, "leaving ends it");
});

// "Private: nothing goes to Google" is what the user is told when they choose; the general switch for private routing must not undo it (E-1806).
test("Private stays private, also while private routing is switched off", async (t) => {
  for (const privateRouting of ["strict", "off"] as const) {
    const { post, ta } = await start(t, {}, { gemini: [{ reply: "hi" }], groq: [{ reply: "hi" }] });
    ta.app.settings.set({ privateRouting });
    ta.app.dive.store.change({ mode: "private" });
    const s = await open(post);
    await s.send({ t: "text", text: "my bank says I owe 4,200 dollars" });
    assert.equal((await s.next("said")).text, "hi");
    const got = (p: { calls: Array<{ messages: unknown }> }) => p.calls.filter((c) => JSON.stringify(c.messages).includes("4,200")).length;
    assert.deepEqual([got(ta.gemini), got(ta.groq)], [0, 1], privateRouting);
    await s.leave();
  }
});
