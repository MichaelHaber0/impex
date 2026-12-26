// What costs money asks for more than the sign-in code, also where no window is known (ADR-0401, ADR-0408). Real local server, made-up key, a
// stand-in for the Claude API (claude-wire.ts): nothing leaves this computer, nothing is spent.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { FREE_ONLY } from "../../src/brain/paid-words.ts";
import { startHttpServer } from "../../src/http/server.ts";
import { createWho, PROOF, PROOF_NOTE } from "../../src/http/who.ts";
import { setFence } from "../../src/shell/fence.ts";
import { KEY, ORG, claudeWire, onlyClaude } from "./claude-wire.ts";
import { testApp } from "./helpers.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";

const TOKEN = "t".repeat(32), OWN = "w".repeat(43), LINK = "s".repeat(43);
const WINDOW = { [PROOF]: `window ${OWN}` }, PHONE = { [PROOF]: `server ${LINK}` }, CODE = {};
const ENTER = { action: "enter", key: KEY, organization: ORG };
type Ends = { after(fn: () => unknown): void };

/** `known`: IMPEX knows its window. `check` false: as with IMPEX_WINDOW_CHECK=off, where the code is enough for everything else. */
async function impex(t: Ends, o: { known?: boolean; check?: boolean; free?: FakeStep[] } = {}) {
  const wire = claudeWire({ text: "Sonnet's answer." });
  process.env.IMPEX_LOCK_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "impex-locks-"));
  const ta = testApp({ gemini: o.free ?? [] }, {}, { fetch: onlyClaude(wire) });
  const srv = await startHttpServer(ta.app, { token: TOKEN, port: 0, who: createWho({ windowKey: OWN, given: o.known === true, linkKey: LINK, check: o.check !== false }) });
  t.after(() => srv.close());
  const post = async (route: string, body: unknown, proof: Record<string, string> = CODE) => {
    const res = await fetch(`http://127.0.0.1:${srv.port}${route}`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json", ...proof }, body: JSON.stringify(body) });
    const text = await res.text();
    return { status: res.status, note: res.headers.get(PROOF_NOTE), data: (() => { try { return JSON.parse(text) as Record<string, unknown>; } catch { return { text }; } })() };
  };
  return { ...ta, wire, post, state: () => ta.app.claude.status().state };
}

for (const known of [false, true]) test(`paid Claude: his window and his phone switch it on, anybody may switch it off (${known ? "the window is known" : "no window yet"})`, async (t) => {
  const { post, state, wire } = await impex(t, { known });
  const act = async (body: object, proof?: Record<string, string>) => [(await post("/v1/models/claude", body, proof)).status, state()];
  assert.deepEqual(await act(ENTER), [403, "none"]);
  assert.equal(wire.sent.length, 0, "nobody is asked about a key that a stranger enters");
  assert.deepEqual(await act(ENTER, WINDOW), [200, "on"]);
  assert.deepEqual(await act({ action: "off" }), [200, "off"]);
  assert.deepEqual(await act({ action: "on" }), [403, "off"]);
  const old = await post("/v1/models/claude", { action: "on" }, { [PROOF]: `window ${"o".repeat(43)}` });
  assert.deepEqual([old.status, old.note, state()], [409, "unknown", "off"], "his window with an old key gets the new one and asks again");
  assert.deepEqual(await act({ action: "on" }, PHONE), [200, "on"]);
  assert.deepEqual(await act({ action: "remove" }), [200, "none"]);
});

test("paid Claude: a message that shows only the code is answered by the free models, whatever it says", async (t) => {
  const { post, wire } = await impex(t, { check: false, free: Array.from({ length: 9 }, () => ({ reply: "A free answer." })) });
  assert.equal((await post("/v1/models/claude", ENTER, WINDOW)).status, 200);
  const text = "Use Sonnet 5.6: what is a monad?";
  for (const [route, body, proof, calls] of [
    ["/v1/messages", { text }, CODE, 0], ["/v1/messages", { text, via: "phone", helper: "opus" }, CODE, 0], ["/v1/ask", { text }, CODE, 0],
    ["/v1/messages", { text }, WINDOW, 1], ["/v1/ask", { text }, PHONE, 2],
  ] as Array<[string, object, Record<string, string>, number]>) {
    const r = await post(route, body, proof);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(wire.paid.length, calls, `${route} ${JSON.stringify(body)} ${JSON.stringify(proof)}`);
  }
});

test("paid Claude: words sent into a running task by somebody with only the code are not taken for his", async (t) => {
  let go = () => {};
  const waits = new Promise<void>((r) => { go = r; });
  const { app, post } = await impex(t, { check: false, free: Array.from({ length: 9 }, () => ({ reply: "Done." })) });
  const handle = app.orchestrator.handle.bind(app.orchestrator);
  app.orchestrator.handle = async (session, text, h) => { await waits; return handle(session, text, h); };
  const { id: session } = app.orchestrator.createSession();
  app.sessions.save({ id: session, messages: [{ role: "user", text: "hello" }, { role: "assistant", text: "Hello." }] });
  const run = post("/v1/messages", { text: "tidy up my notes", session }, WINDOW);
  const steer = async (proof: Record<string, string>) => { for (let i = 0; i < 100; i++) { const r = await post("/v1/steer", { session, text: "Use Opus 5.6 for this" }, proof); if (r.data.steered || i === 20) return r.data.steered; await new Promise((r2) => setTimeout(r2, 10)); } return undefined; };
  assert.equal(await steer(WINDOW), true, "without the paid help everything is as it was");
  assert.equal(await steer(CODE), true);
  assert.equal((await post("/v1/models/claude", ENTER, WINDOW)).status, 200);
  assert.equal(await steer(CODE), false);
  assert.equal(await steer(WINDOW), true);
  go();
  assert.equal((await run).status, 200);
});

test("paid Claude: a goal set by somebody with only the code runs on free models; behind the server's fence only his own computer gets there", async (t) => {
  const { app, post } = await impex(t, { check: false });
  const brief = async (title: string, proof?: Record<string, string>) => {
    assert.equal((await post("/v1/manage", { kind: "goal", action: "add", title, prompt: `Build ${title} and test it.` }, proof)).status, 200);
    return app.goals.list().find((g) => g.title === title)!.objective;
  };
  assert.equal(await brief("a shop"), `Build a shop and test it.\n${FREE_ONLY}`);
  assert.equal(await brief("a diary", WINDOW), "Build a diary and test it.");
  setFence({ wrap: (file, args) => ({ file, args }) });
  t.after(() => setFence(undefined));
  assert.equal(await brief("the weather report"), "Build the weather report and test it.");
});

test("the log never shows the code his server uses for his computer, though it differs from the server's own", () => {
  const before = process.env.IMPEX_PC_TOKEN, code = "tidy-harbour-lantern-0042";
  process.env.IMPEX_PC_TOKEN = code;
  try {
    const { app, dataDir } = testApp({});
    app.logger.warn("made_up", { detail: `answered with ${code} in it` });
    const log = fs.readFileSync(path.join(dataDir, "log.jsonl"), "utf8");
    assert.match(log, /made_up/);
    assert.ok(!log.includes(code));
  } finally { if (before === undefined) delete process.env.IMPEX_PC_TOKEN; else process.env.IMPEX_PC_TOKEN = before; }
});
