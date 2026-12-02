// Stage 4b: things that happen at the same time or twice. Each must end in the same state as if it had happened
// once, in order (B-02, B-04, B-05, B-10, B-14, stage 4a connectors).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createChatHub } from "../../src/chat/hub.ts";
import { beginOpenTask, openTasksFile, recoverInterrupted } from "../../src/brain/open-tasks.ts";
import { createEmailChannel } from "../../src/email/channel.ts";
import type { Mail } from "../../src/email/gmail.ts";
import { createSchedule } from "../../src/scheduler/store.ts";
import { runDueJobs } from "../../src/scheduler/runner.ts";
import { fakeGmail } from "./fake-gmail.ts";
import { testApp } from "./helpers.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-4b-conc-"));
const T0 = Date.parse("2026-12-01T15:00:00Z");

test("two schedule objects on one file, used in turn, lose no job and never split", () => {
  const file = path.join(tmp(), "schedule.json");
  const a = createSchedule(file, () => T0);
  const b = createSchedule(file, () => T0);
  const ids: string[] = [];
  for (let i = 0; i < 60; i++) ids.push((i % 2 ? a : b).add({ objective: `job ${i}`, message: `m${i}`, at: T0 + i * 1000, repeat: "none" }).id);
  assert.equal(new Set(ids).size, 60);
  assert.equal(a.list().length, 60);
  assert.equal(b.list().length, 60);
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).jobs.length, 60);
  for (const id of ids.slice(0, 20)) (id.length % 2 ? a : b).cancel(id);
  assert.equal(createSchedule(file, () => T0).list().length, 40);
});

test("the same job id added from the PC and again by the server's retry stays one job, however many times and in whatever order", () => {
  const file = path.join(tmp(), "schedule.json");
  const s = createSchedule(file, () => T0);
  const job = { id: "j_abc12345", objective: "once", message: "once", at: T0 + 60_000, repeat: "none" as const };
  const results = Array.from({ length: 10 }, () => s.add(job));
  assert.equal(new Set(results.map((j) => j.id)).size, 1);
  assert.equal(s.list().length, 1);
  assert.equal(s.importJobs([results[0]!, results[0]!]).length, 2);
  assert.equal(s.list().length, 1);
  assert.throws(() => s.add({ ...job, id: "../etc/passwd" }), /Not a job id/);
});

test("two runner passes at once deliver a due reminder once", async () => {
  const { app } = testApp({ gemini: [] });
  const s = createSchedule(path.join(tmp(), "schedule.json"), () => T0);
  s.add({ objective: "ping", message: "ping", at: T0 - 1000, repeat: "none" });
  s.add({ objective: "daily ping", message: "daily ping", at: T0 - 1000, repeat: "daily" });
  const got: string[] = [];
  const opts = { signal: new AbortController().signal, deliver: async (_j: unknown, text: string) => { await new Promise((r) => setTimeout(r, 5)); got.push(text); } };
  await Promise.all([runDueJobs(app, s, opts as never), runDueJobs(app, s, opts as never), runDueJobs(app, s, opts as never)]);
  assert.deepEqual(got.sort(), ["daily ping", "ping"]);
  assert.equal(s.list().length, 1, "the one-off is gone, the daily one moved on");
});

test("fifty tasks starting and ending in a shuffled order leave an exact journal and no 'interrupted' ghosts", () => {
  const tasksFile = path.join(tmp(), "tasks.jsonl");
  const open = Array.from({ length: 50 }, (_, i) => beginOpenTask(tasksFile, { id: `t${i}`, sessionId: "s", objective: `task ${i}`, startedAt: new Date(T0).toISOString() }));
  for (const t of open) t.step({ tool: "web_search", ok: true });
  const order = open.map((_, i) => (i * 17) % 50); // a fixed shuffle
  order.slice(0, 30).forEach((i) => open[i]!.end());
  const journal = fs.readFileSync(openTasksFile(tasksFile), "utf8");
  assert.equal((journal.match(/"t":"start"/g) ?? []).length, 50);
  assert.equal((journal.match(/"t":"end"/g) ?? []).length, 30);
  assert.deepEqual(recoverInterrupted(tasksFile), [], "tasks of this very process are never called interrupted");
  // The same journal found by a later process (the writer is gone): exactly the 20 that never ended are interrupted.
  const other = path.join(tmp(), "tasks.jsonl");
  fs.writeFileSync(openTasksFile(other), journal.replaceAll(`"pid":${process.pid}`, '"pid":1'));
  const cut = recoverInterrupted(other);
  assert.equal(cut.length, 20);
  assert.deepEqual(new Set(cut.map((r) => r.id)), new Set(order.slice(30).map((i) => `t${i}`)));
  assert.ok(cut.every((r) => r.steps.length === 1 && r.steps[0]!.tool === "web_search"));
  order.slice(30).forEach((i) => open[i]!.end());
  assert.equal(fs.readFileSync(openTasksFile(tasksFile), "utf8"), "");
});

test("twelve messages arriving together are each answered once, none lost, and the queue file ends empty", async () => {
  const replies = Array.from({ length: 12 }, (_, i) => ({ reply: `answer ${i}` }));
  const { app, gemini, dataDir } = testApp({ gemini: replies });
  const queueFile = path.join(dataDir, "test-queue.json");
  const sent: string[] = [];
  const hub = createChatHub<number>(app, { name: "test", signal: new AbortController().signal, mapFile: path.join(dataDir, "chat.json"), queueFile, sendOne: async (_c, text) => void sent.push(text) });
  for (let i = 0; i < 12; i++) hub.onMessage(1, `question ${i}`);
  await hub.idle();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(gemini.calls.length, 12, "one model call per message");
  const asked = gemini.calls.map((c) => c.messages.at(-1)?.text ?? "").filter((t) => /question \d+/.test(t));
  assert.equal(new Set(asked.map((t) => /question (\d+)/.exec(t)![1])).size, 12, "every message was read once");
  assert.equal(sent.filter((t) => /^answer \d+$/.test(t)).length, 12);
  assert.deepEqual(JSON.parse(fs.readFileSync(queueFile, "utf8")), { queue: [] });
});

const ME = "michael@gmail.com";
const IMPEX = "michael+impex@gmail.com";
const mail = (n: number): Mail => ({ id: `e${n}`, threadId: `th${n}`, from: `Michael <${ME}>`, to: IMPEX, cc: "", subject: `Q${n}`, date: "Mon, 9 Nov 2026 08:00:00 +0000", messageId: `<e${n}@mail>`, text: `question ${n}`, attachments: [], unread: true, labels: ["INBOX", "SENT", "UNREAD"] });

test("two e-mail polls at once answer each mail once", async () => {
  const g = fakeGmail({ inbox: [mail(1), mail(2), mail(3)], address: ME });
  const t = testApp({ gemini: [{ reply: "a" }, { reply: "b" }, { reply: "c" }, { reply: "d" }, { reply: "e" }] }, {}, { gmail: g.gmail });
  const clock = { t: Date.parse("2026-11-09T09:00:00Z") };
  const channel = createEmailChannel(t.app, { gmail: g.gmail, account: ME, address: IMPEX, allow: new Set([ME]), signal: new AbortController().signal, now: () => clock.t, sleep: async (ms) => void (clock.t += ms) });
  const [x, y] = await Promise.all([channel.pollOnce(), channel.pollOnce()]);
  assert.equal(x + y, 3);
  assert.equal(g.calls.sent.length, 3);
  assert.deepEqual(g.calls.sent.map((m) => m.subject).sort(), ["Re: Q1", "Re: Q2", "Re: Q3"]);
  assert.equal(await channel.pollOnce(), 0);
});

test("a vault unlocked twice and connections reconnected three times at once leave one connector with one set of tools", async (t) => {
  const SECRET = "mock-concurrency-key";
  let initializes = 0;
  const sse = (data: unknown) => new Response(`event: message\ndata: ${JSON.stringify(data)}\n\n`, { status: 200, headers: { "content-type": "text/event-stream" } });
  const fetchFn = (async (input: string | URL, init: RequestInit = {}) => {
    if (String(input) !== "https://svc.test/mcp") return new Response("{}", { status: 404 });
    if (init.method === "DELETE") return new Response(null, { status: 204 });
    const headers = Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
    if (headers.authorization !== `Bearer ${SECRET}`) return new Response("", { status: 401 });
    const msg = JSON.parse(String(init.body)) as { id?: number; method: string };
    if (msg.method === "initialize") { initializes++; return new Response(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2025-06-18", capabilities: {} } }), { status: 200, headers: { "content-type": "application/json", "mcp-session-id": "s" } }); }
    if (msg.method === "notifications/initialized") return new Response(null, { status: 202 });
    return sse({ jsonrpc: "2.0", id: msg.id, result: { tools: [{ name: "search", description: "s", inputSchema: { type: "object", properties: {} } }] } });
  }) as typeof fetch;
  const first = testApp({}, {}, { fetch: fetchFn });
  first.app.setLocalUrl("http://127.0.0.1:7700");
  const id = new URL(first.app.connectionSetup.request({ name: "notes", url: "https://svc.test/mcp" }).signInUrl!).searchParams.get("id")!;
  await first.app.connectionSetup.submit({ id, key: `Bearer ${SECRET}`, passphrase: "my private vault phrase" });
  first.app.close();
  const { app } = testApp({}, { IMPEX_DATA_DIR: first.dataDir }, { fetch: fetchFn });
  t.after(() => app.close());
  await app.connections.connectAll();
  app.vault.unlock("my private vault phrase");
  app.vault.unlock("my private vault phrase"); // already open: no second reconnect
  await Promise.all([app.connections.reconnectLocked(), app.connections.reconnectLocked(), app.connections.reconnectLocked()]);
  for (let i = 0; i < 200 && app.connections.get("notes")?.status !== "connected"; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(app.connections.list().filter((c) => c.name === "notes").length, 1);
  assert.equal(app.connections.get("notes")!.status, "connected");
  assert.equal(app.connections.get("notes")!.tools, 1);
  assert.ok(initializes >= 1);
  assert.equal(app.tools.groups().flatMap((g) => g.tools).filter((n) => n === "notes__search").length, 1, "the tool is registered once");
});
