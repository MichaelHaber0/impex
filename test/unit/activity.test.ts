// E-2300..E-2302 (GitHub 304, 301, 258): what IMPEX did, from its records; deleted conversations come back; the list goes past 60.
// Mocked: models and mailbox. The records, the store and the server are real, in a temporary folder.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { groupsFor } from "../../src/brain/intent.ts";
import { processLine } from "../../src/cli/commands.ts";
import { startHttpServer } from "../../src/http/server.ts";
import { askedActivity, findActivity, kindOf, spanOf } from "../../src/memory/activity.ts";
import { runDueJobs } from "../../src/scheduler/runner.ts";
import { fakeGmail } from "./fake-gmail.ts";
import { testApp } from "./helpers.ts";

process.env.IMPEX_TIMEZONE = "America/New_York";
const NOW = Date.parse("2026-12-30T21:00:00Z"); // Wednesday, 4 PM in New York
const TOKEN = "t".repeat(32), HEADERS = { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" };

function setup() {
  const clock = { t: NOW }, g = fakeGmail();
  const t = testApp({ gemini: [], groq: [] }, { IMPEX_AUTONOMY: "auto" }, { gmail: g.gmail, now: () => clock.t });
  const session = t.app.orchestrator.createSession(), file = path.join(t.dataDir, "tasks.jsonl");
  return {
    ...t, clock, g, session, file, asked: () => t.gemini.calls.length + t.groq.calls.length,
    async say(text: string, yes: boolean, ...calls: Array<[string, object]>) {
      const steps = [...calls.map(([name, input], i) => ({ reply: "", stopReason: "tool_use" as const, toolCalls: [{ id: `c${i}`, name, input }] })), ...(calls.length ? [1, 2, 3].map(() => ({ reply: "Okay." })) : [])];
      for (const m of [t.gemini, t.groq]) { const left = (m as unknown as { steps: unknown[] }).steps; left.length = 0; left.push(...steps); }
      return (await t.app.orchestrator.handle(session, text, { approve: async () => yes })).text;
    },
    /** One finished task as the agent loop writes it down. */
    task(ended: string, steps: object[], more: object = {}) {
      fs.appendFileSync(file, `${JSON.stringify({ id: ended, sessionId: "s1", objective: "x", status: "done", startedAt: ended, endedAt: ended, modelCalls: 1, tokens: { input: 1, output: 1 }, costUsd: 0, steps, ...more })}\n`);
    },
  };
}
const step = (tool: string, input: object, o: object = {}) => ({ tool, input, ok: true, output: "", latencyMs: 1, risk: "reversible", ...o });

test("\"what did you do today?\" is answered from the records, without a model: the reminder with its time, the list, the undo", async () => {
  const s = setup();
  await s.say("remind me tomorrow at 8 to call Bob", true, ["schedule_task", { objective: "call Bob", message: "call Bob", at: "2026-12-31T08:00" }]);
  await s.say("add milk to groceries", true, ["list_add", { list: "groceries", items: ["milk"] }]);
  await s.say("undo that", true);
  const before = s.asked(), said = await s.say("What did you do today?", true);
  assert.equal(s.asked(), before);
  assert.match(said, /^Wednesday, Dec 30\n/);
  assert.match(said, /- 4:00 PM: Set a reminder: call Bob \(.*8:00/);
  assert.match(said, /- 4:00 PM: Added to a list: groceries: milk\n/);
  assert.match(said, /Undone or redone: .*milk/);
  assert.match(await s.say("what did you do yesterday?", true), /^I find nothing that I sent, saved or changed yesterday\.\nMy log starts /);
});

test("a no is said to be a no, a failed try that worked later is one thing done, and a look or a refused input is not listed", () => {
  const s = setup();
  s.task("2026-12-30T15:00:00Z", [
    step("web_search", { query: "x" }, { risk: "read_only" }), step("schedule_task", { objective: "pay rent" }, { ok: false, denied: true, approved: false }),
    step("write_file", { path: "a.txt" }, { ok: false }), step("write_file", { path: "a.txt" }), step("write_file", { path: "b.txt" }, { ok: false, rejected: true }),
    step("email_send", { to: "bob@example.com", subject: "Hi" }, { ok: false, unknown: true, risk: "consequential" }), step("place_order", { name: "boxes" }, { ok: false, denied: true, unanswered: "silence" }),
  ]);
  const r = s.app.activity.find({})!;
  assert.deepEqual(r.found.map((a) => [a.kind, a.words, a.outcome]).sort(), [
    ["files", "Wrote: a.txt", "done"], ["other", "Not done: place order: boxes", "held"], ["reminders", "Not done: set a reminder: pay rent", "declined"], ["sent", 'Unclear: sent an email to bob@example.com: "Hi"', "unclear"],
  ]);
  const text = s.app.activity.command("today");
  assert.match(text, /Not done: set a reminder: pay rent - you said no/);
  assert.match(text, /"Hi" - I do not know whether it went through/);
  assert.deepEqual(s.app.activity.find({ kind: "sent" })!.found.map((a) => a.kind), ["sent"]);
  assert.equal(s.app.activity.find({ query: "BOB" })!.found.length, 1);
  assert.match(s.app.activity.command("today sent bob"), /bob@example\.com/);
  assert.match(s.app.activity.command("yesterday"), /nothing/);
});

test("the days are his days, a day given as the end counts whole, and a log that starts later says so", () => {
  const s = setup();
  s.task("2026-12-20T15:00:00Z", [step("remember", { text: "old" })]);
  s.task("2026-12-30T04:30:00Z", [step("remember", { text: "late last evening" })]); // 11:30 PM on the 29th in New York
  s.task("2026-12-30T05:30:00Z", [step("remember", { text: "after midnight" })]);
  const texts = (q: object) => s.app.activity.find(q)!.found.map((a) => a.words.replace("Noted: ", ""));
  assert.deepEqual(texts({ since: "today" }), ["after midnight"]);
  assert.deepEqual(texts({ since: "yesterday" }), ["late last evening"]);
  assert.deepEqual(texts({ since: "2026-12-29", until: "2026-12-29" }), ["late last evening"]);
  assert.deepEqual(texts({ since: "2026-12-20" }), ["after midnight", "late last evening", "old"]);
  assert.equal(s.app.activity.find({ since: "today" })!.since, undefined);
  assert.equal(s.app.activity.find({ since: "last month" })!.since, Date.parse("2026-12-20T15:00:00Z"));
  assert.equal(s.app.activity.find({ since: "soonish" }), undefined);
  assert.equal(spanOf("2026-12-29", undefined, NOW)!.to, NOW);
  const empty = findActivity(path.join(s.dataDir, "none.jsonl"), { from: 0, to: NOW });
  assert.equal(empty.noLog, true);
});

test("an old log is not read to its beginning, and a damaged line does no harm", (t) => {
  const s = setup();
  for (let i = 0; i < 20_000; i++) s.task("2026-11-01T15:00:00Z", [step("remember", { text: "x".repeat(200) })]);
  fs.appendFileSync(s.file, "{ cut off\n[]\nnull\n");
  s.task("2026-12-30T15:00:00Z", [step("remember", { text: "new" }), null as never]);
  // Counted in bytes, not in time: a busy computer needed 102 ms for the same little work.
  const read = t.mock.method(fs, "readSync"), whole = t.mock.method(fs, "readFileSync"), size = fs.statSync(s.file).size;
  assert.equal(s.app.activity.find({})!.found.length, 1);
  const bytes = read.mock.calls.reduce((n, c) => n + Number(c.result ?? 0), 0);
  assert.ok(bytes > 0 && bytes < size / 10, `${bytes} of ${size} bytes`);
  assert.ok(!whole.mock.calls.some((c) => String(c.arguments[0]) === s.file), "never read whole");
});

test("a mail sent at its time by code is in it, and secrets are not shown", async () => {
  const s = setup();
  await s.say("Email dana@example.com the agenda at 5pm today.", true, ["email_send", { to: "dana@example.com", subject: "Agenda", body: "Hi", at: "2026-12-30T17:00" }]);
  assert.match(s.app.activity.command("today sent"), /Planned an email to dana@example\.com: "Agenda" \(2026-12-30T17:00\)/);
  s.clock.t = Date.parse("2026-12-30T22:00:00Z");
  await runDueJobs(s.app, s.app.schedule, { deliver: async () => {}, signal: new AbortController().signal, now: () => s.clock.t });
  assert.equal(s.g.calls.sent.length, 1);
  assert.match(s.app.activity.command("today sent"), /- 5:00 PM: Sent an email to dana@example\.com: "Agenda" \(on my own/);
  s.task("2026-12-30T22:00:00Z", [step("run_command", { command: "curl -H 'Authorization: Bearer sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789'" }, { risk: "consequential" })]);
  assert.doesNotMatch(s.app.activity.command("today"), /abcdefghijklmnop/);
});

test("which questions are answered so, and which go to a model with the tool at hand", () => {
  for (const q of ["what did you do today?", "What have you done this week", "hey impex, what did you do for me yesterday?", "what did you do on monday?", "What have you been up to today?"]) assert.ok(askedActivity(q, NOW), q);
  for (const q of ["what did you do?", "what did you do today to my website and why?", "what did I do today?", "what did you do with the budget file?", "what did you do in 1998?"]) assert.equal(askedActivity(q, NOW), undefined, q);
  const s = setup(), groups = (q: string) => groupsFor(q, s.app.tools.groups());
  for (const q of ["did you email Bob this week?", "what did you send yesterday?", "what did you change while I was away?", "what files did you save today"]) assert.ok(groups(q).includes("undo"), q);
  for (const q of ["what did you think of the movie?", "write a poem about snow", "did you know that cats sleep a lot?"]) assert.ok(!groups(q).includes("undo"), q);
  assert.equal(kindOf("emails"), undefined);
  assert.equal(kindOf("sent"), "sent");
});

test("the window and the terminal: the same entries, wrong questions refused, and an answer from an outside text taints", async (t) => {
  const s = setup();
  s.task("2026-12-30T15:00:00Z", [step("remember", { text: "from a page" })], { tainted: true });
  const srv = await startHttpServer(s.app, { token: TOKEN, port: 0 });
  t.after(() => srv.close());
  const get = async (q: string) => { const r = await fetch(`http://127.0.0.1:${srv.port}/v1/activity${q}`, { headers: HEADERS }); return { status: r.status, body: await r.json() as { found: Array<{ words: string }> } }; };
  assert.deepEqual((await get("?since=today")).body.found.map((a) => a.words), ["Noted: from a page"]);
  for (const q of ["?since=whenever", "?kind=reads", "?limit=0", "?limit=x"]) assert.equal((await get(q)).status, 400, q);
  assert.equal((await fetch(`http://127.0.0.1:${srv.port}/v1/activity`)).status, 401);
  const lines: string[] = [];
  await processLine(s.app, { session: s.session } as never, "/history today", { out: (x: string) => lines.push(x) } as never);
  assert.match(lines.join("\n"), /from a page/);
  const r = await s.app.tools.execute({ id: "a", name: "activity_history", input: {} }, { signal: new AbortController().signal, now: () => NOW, fetch: globalThis.fetch } as never);
  assert.equal(r.outside, true);
});

test("a deleted conversation comes back with its name and its messages, never over another one", async (t) => {
  const s = setup(), store = s.app.sessions;
  store.save({ id: "chat-1", messages: [{ role: "user", text: "plan the trip" }, { role: "assistant", text: "Sure." }] });
  store.rename("chat-1", "Trip to Maine");
  const srv = await startHttpServer(s.app, { token: TOKEN, port: 0 });
  t.after(() => srv.close());
  const call = async (route: string, body?: object) => { const r = await fetch(`http://127.0.0.1:${srv.port}${route}`, { headers: HEADERS, ...(body ? { method: "POST", body: JSON.stringify(body) } : {}) }); return { status: r.status, body: await r.json() as Record<string, any> }; };
  assert.deepEqual((await call("/v1/sessions/deleted")).body, { sessions: [] });
  const { body: gone } = await call("/v1/sessions/chat-1", { action: "delete" });
  assert.equal((await call("/v1/sessions/chat-1")).status, 404);
  const { sessions } = (await call("/v1/sessions/deleted")).body;
  assert.deepEqual(sessions, [{ key: gone.key, id: "chat-1", title: "Trip to Maine", deletedAt: new Date(NOW).toISOString(), messages: 2 }]);
  const back = (key: unknown) => call("/v1/sessions/deleted", { action: "restore", key });
  for (const key of ["../chat-1", "..%2fx", "", 5, "a/b"]) assert.equal((await back(key)).status, 400, String(key));
  assert.equal((await back("chat-9-1")).status, 404);
  assert.deepEqual((await back(gone.key)).body, { ok: true, session: "chat-1", title: "Trip to Maine" });
  assert.equal((await call("/v1/sessions/chat-1")).body.messages.length, 2);
  assert.equal(store.list(5)[0]!.title, "Trip to Maine");
  assert.deepEqual((await call("/v1/sessions/deleted")).body.sessions, []);
  // Deleted, and one with its id is there again.
  store.remove("chat-1");
  store.save({ id: "chat-1", messages: [{ role: "user", text: "new" }] });
  const key = store.deleted(5)[0]!.key;
  assert.equal((await back(key)).status, 409);
  assert.equal(store.load("chat-1")!.messages[0]!.text, "new");
  // Damaged ones and a file under a foreign name are not offered.
  const bin = path.join(s.dataDir, "sessions", "deleted");
  fs.writeFileSync(path.join(bin, "chat-2-1767000000000.json"), "{ cut");
  fs.copyFileSync(path.join(bin, `${key}.json`), path.join(bin, "other-1767000000000.json"));
  assert.deepEqual(store.deleted(9).map((x) => x.key), [key]);
  assert.equal((await back("chat-2-1767000000000")).status, 422);
  assert.ok(fs.existsSync(path.join(bin, "chat-2-1767000000000.json")));
});

test("more than 60 conversations: the list says that there are older ones and gives them", async (t) => {
  const s = setup();
  for (let i = 0; i < 70; i++) { s.clock.t = NOW + i * 1000; s.app.sessions.save({ id: `c-${i}`, messages: [{ role: "user", text: `bulk ${i}` }] }); }
  const srv = await startHttpServer(s.app, { token: TOKEN, port: 0 });
  t.after(() => srv.close());
  const get = async (q: string) => { const r = await fetch(`http://127.0.0.1:${srv.port}/v1/sessions${q}`, { headers: HEADERS }); return { status: r.status, ...(await r.json() as { sessions?: Array<{ title: string }>; more?: boolean }) }; };
  const first = await get("");
  assert.deepEqual([first.sessions!.length, first.more, first.sessions![0]!.title], [60, true, "bulk 69"]);
  const all = await get("?limit=120");
  assert.deepEqual([all.sessions!.length, all.more, all.sessions!.at(-1)!.title], [70, undefined, "bulk 0"]);
  assert.equal((await get("?limit=70")).more, undefined);
  assert.deepEqual([(await get("?q=bulk")).sessions!.length, (await get("?q=bulk")).more], [60, true]);
  for (const q of ["?limit=0", "?limit=x", "?limit=99999"]) assert.equal((await get(q)).status, 400, q);
});
