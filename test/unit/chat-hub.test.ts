import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createChatHub, splitMessage } from "../../src/chat/hub.ts";
import type { ApprovalRequest } from "../../src/orchestrator.ts";
import { testApp } from "./helpers.ts";

const req = (tool: string): ApprovalRequest => ({ tool, input: {}, risk: "consequential", reason: "r" });
const tick = () => new Promise((r) => setTimeout(r, 5));

function setup(approvalTimeoutMs?: number) {
  const { app, dataDir } = testApp({});
  const sent: string[] = [];
  const hub = createChatHub<number>(app, {
    name: "test", signal: new AbortController().signal, mapFile: path.join(dataDir, "chat.json"),
    sendOne: async (_chat, text) => void sent.push(text),
    ...(approvalTimeoutMs ? { approvalTimeoutMs } : {}),
  });
  return { hub, sent };
}

test("two approvals in one chat are asked one at a time and each gets its own answer", async () => {
  const { hub, sent } = setup();
  const first = hub.askApproval(1, req("first_tool"));
  const second = hub.askApproval(1, req("second_tool"));
  await tick();
  assert.equal(sent.length, 1);
  assert.match(sent[0]!, /first_tool/);
  hub.onMessage(1, "yes");
  assert.equal(await first, true);
  await tick();
  assert.equal(sent.length, 2);
  assert.match(sent[1]!, /second_tool/);
  hub.onMessage(1, "no");
  assert.equal(await second, false);
});

test("an approval that times out does not swallow the answer to the next one", async () => {
  const { hub, sent } = setup(20);
  const first = hub.askApproval(1, req("first_tool"));
  const second = hub.askApproval(1, req("second_tool"));
  assert.equal(await first, false); // silence
  await tick();
  assert.match(sent[1]!, /second_tool/);
  hub.onMessage(1, "yes");
  assert.equal(await second, true);
});

test("approvals in different chats do not wait for each other", async () => {
  const { hub, sent } = setup();
  const a = hub.askApproval(1, req("a_tool"));
  const b = hub.askApproval(2, req("b_tool"));
  await tick();
  assert.equal(sent.length, 2);
  hub.onMessage(2, "yes");
  hub.onMessage(1, "nope");
  assert.deepEqual([await a, await b], [false, true]);
});

test("splitMessage honors a custom limit", () => {
  assert.deepEqual(splitMessage("aaaa\nbbbb", 6), ["aaaa", "bbbb"]);
  assert.deepEqual(splitMessage("", 6), ["(empty reply)"]);
});

// Bug B-10: the queue of received messages lived in memory only; a restart dropped it without a word.
test("a restart: a message that never started is handled, one that was being worked on is reported and not run again", async () => {
  const { app, gemini, dataDir } = testApp({ gemini: [{ reply: "the weather is fine" }] });
  const queueFile = path.join(dataDir, "test-queue.json");
  const at = new Date().toISOString();
  fs.writeFileSync(queueFile, JSON.stringify({ queue: [
    { id: "a-1", chat: 1, text: "email the report to Bob", state: "running", at },
    { id: "a-2", chat: 1, text: "what is the weather", state: "queued", at },
    { id: "a-3", chat: 1, text: "an old question", state: "queued", at: new Date(Date.now() - 13 * 3_600_000).toISOString() },
  ] }));
  const sent: string[] = [];
  const hub = createChatHub<number>(app, { name: "test", signal: new AbortController().signal, mapFile: path.join(dataDir, "chat.json"), queueFile, sendOne: async (_c, text) => void sent.push(text) });
  await hub.idle();
  await tick();
  assert.equal(gemini.calls.length, 1, "only the message that never started is run");
  assert.equal(gemini.calls[0]?.messages.at(-1)?.text, "what is the weather");
  assert.ok(sent.includes("the weather is fine"));
  const told = sent.find((t) => /I restarted while/.test(t)) ?? "";
  assert.match(told, /email the report to Bob/);
  assert.match(told, /an old question/, "a message that waited half a day is reported, not run");
  assert.match(told, /did not run them again/);
  assert.deepEqual(JSON.parse(fs.readFileSync(queueFile, "utf8")), { queue: [] });
});

test("a received message is on disk until it is answered; one cut off by IMPEX stopping stays there; commands are never kept", async () => {
  const { app, dataDir } = testApp({ gemini: [{ reply: "one" }] });
  const queueFile = path.join(dataDir, "test-queue.json");
  const stopping = new AbortController();
  const seen: string[] = [];
  const hub = createChatHub<number>(app, { name: "test", signal: stopping.signal, mapFile: path.join(dataDir, "chat.json"), queueFile,
    sendOne: async (_c, text) => { seen.push(fs.existsSync(queueFile) ? fs.readFileSync(queueFile, "utf8") : ""); void text; } });
  hub.onMessage(1, "/new");
  hub.onMessage(1, "first");
  await hub.idle();
  assert.ok(seen.some((q) => /"text": "first"/.test(q) && /"state": "running"/.test(q)), "it was on disk while it ran");
  assert.deepEqual(JSON.parse(fs.readFileSync(queueFile, "utf8")), { queue: [] }, "answered: gone");
  assert.doesNotMatch(seen.join(""), /\/new/);

  // IMPEX stops (a restart) while a request is running: the request stays in the file for the next start.
  const slow = testApp({ gemini: [] });
  const file2 = path.join(slow.dataDir, "test-queue.json");
  const stop2 = new AbortController();
  slow.app.orchestrator.handle = (_s, _t, o) => new Promise((_resolve, reject) => o?.signal?.addEventListener("abort", () => reject(new Error("Cancelled.")), { once: true }));
  const hub2 = createChatHub<number>(slow.app, { name: "test", signal: stop2.signal, mapFile: path.join(slow.dataDir, "chat.json"), queueFile: file2, sendOne: async () => {} });
  hub2.onMessage(1, "a long job");
  await tick();
  stop2.abort();
  await hub2.idle();
  const left = (JSON.parse(fs.readFileSync(file2, "utf8")) as { queue: Array<{ text: string; state: string }> }).queue;
  assert.deepEqual(left.map((q) => [q.text, q.state]), [["a long job", "running"]]);
});

test("sendText takes a whole reply unsplit (iMessage renders it itself); busy is true while an approval is open", async () => {
  const { app, dataDir } = testApp({});
  const whole: string[] = [];
  const parts: string[] = [];
  const hub = createChatHub<number>(app, {
    name: "test", signal: new AbortController().signal, mapFile: path.join(dataDir, "chat.json"), maxLength: 10,
    sendOne: async (_chat, text) => void parts.push(text),
    sendText: async (_chat, text) => void whole.push(text),
  });
  await hub.send(1, "a reply much longer than ten characters");
  assert.deepEqual(whole, ["a reply much longer than ten characters"]);
  assert.deepEqual(parts, []);
  assert.equal(hub.busy(1), false);
  const answer = hub.askApproval(1, req("tool"));
  await tick();
  assert.equal(hub.busy(1), true);
  hub.onMessage(1, "yes");
  assert.equal(await answer, true);
  assert.equal(hub.busy(1), false);
});
