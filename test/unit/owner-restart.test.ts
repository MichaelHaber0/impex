import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { createChatHub } from "../../src/chat/hub.ts";
import { startHttpServer } from "../../src/http/server.ts";
import { testApp } from "./helpers.ts";

test("IMPEX's model has no restart tool even with self-improvement and full autonomy enabled", async (t) => {
  const { app } = testApp({}, { IMPEX_SELF_IMPROVE: "on", IMPEX_AUTONOMY: "full", IMPEX_PC_CONTROL: "on" }, { platform: "win32" });
  t.after(() => app.close());
  assert.ok(app.tools.get("self_check"), "the self-edit tools are available");
  assert.equal(app.tools.get("self_restart"), undefined);
});

test("a fresh Telegram chat restart command bypasses the model and is not replayed from disk", async (t) => {
  const { app, dataDir, gemini, groq } = testApp({});
  t.after(() => app.close());
  const requests: string[] = [];
  const sent: string[] = [];
  const { promise: acknowledged, resolve } = Promise.withResolvers<void>();
  app.setRestarter(async (note) => { requests.push(note); return "Restart requested."; });
  const queueFile = path.join(dataDir, "telegram-queue.json");
  const hub = createChatHub<number>(app, {
    name: "telegram", mapFile: path.join(dataDir, "telegram.json"), queueFile,
    signal: new AbortController().signal,
    sendOne: async (_chat, text) => { sent.push(text); resolve(); },
  });
  hub.onMessage(1, "Please restart IMPEX.");
  await acknowledged;
  assert.equal(requests.length, 1);
  assert.deepEqual(sent, ["Restart requested."]);
  assert.equal(fs.existsSync(queueFile), false);
  assert.equal(gemini.calls.length + groq.calls.length, 0);
});

test("only a direct authenticated web restart request reaches the restarter", async (t) => {
  const { app, gemini, groq } = testApp({ gemini: [{ reply: "I can explain how to restart." }] });
  t.after(() => app.close());
  const requests: string[] = [];
  app.setRestarter(async (note) => { requests.push(note); return "Restart requested."; });
  const token = "t".repeat(32);
  const server = await startHttpServer(app, { token, port: 0 });
  t.after(() => server.close());
  const post = (route: string, body: object, authenticated = true) => fetch(`http://127.0.0.1:${server.port}${route}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(authenticated ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  assert.equal((await post("/v1/restart", {}, false)).status, 401);
  assert.equal((await post("/v1/messages", { text: 'Explain "restart IMPEX".' })).status, 200);
  assert.equal((await post("/v1/messages", { text: "restart IMPEX", relayed: "computer" })).status, 403);
  assert.equal(requests.length, 0);

  const reply = await post("/v1/messages", { text: "Please restart IMPEX now.", stream: true });
  assert.equal(reply.status, 200);
  assert.match(await reply.text(), /"type":"reply".*"text":"Restart requested\."/);
  assert.equal(requests.length, 1);
  assert.equal(gemini.calls.length + groq.calls.length, 1);

  assert.equal((await post("/v1/restart", {})).status, 200);
  assert.equal(requests.length, 2);
});
