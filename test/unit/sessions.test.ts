import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSessionStore } from "../../src/memory/sessions.ts";
import { testApp } from "./helpers.ts";
import { processLine, type CliState } from "../../src/cli/commands.ts";

const dir = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-sess-")), "sessions");

test("save and load round-trip, including native content", () => {
  let t = 1_000;
  const store = createSessionStore(dir(), () => t);
  const s = { id: "abc-123", messages: [{ role: "user" as const, text: "hello there" }, { role: "assistant" as const, text: "hi", native: { provider: "gemini" as const, content: [{ type: "text", text: "hi" }] } }] };
  store.save(s);
  t = 2_000;
  assert.deepEqual(store.load("abc-123"), s);
});

test("list is newest first with a title from the first user message; empty sessions are not saved", () => {
  let t = 1_000;
  const store = createSessionStore(dir(), () => t);
  store.save({ id: "old", messages: [{ role: "user", text: "first conversation about cats" }] });
  t = 5_000;
  store.save({ id: "new", messages: [{ role: "user", text: "x".repeat(100) }] });
  store.save({ id: "empty", messages: [] });
  const list = store.list(10);
  assert.deepEqual(list.map((s) => s.id), ["new", "old"]);
  assert.equal(list[1]?.title, "first conversation about cats");
  assert.equal(list[0]?.title.length, 60);
  // A cut title ends in a word fragment; it is marked, not passed off as the whole title (UI-5).
  assert.ok(list[0]?.title.endsWith("…"));
  assert.equal(list[0]?.messages, 1);
});

test("find by id prefix; ambiguous or missing returns undefined", () => {
  const store = createSessionStore(dir());
  store.save({ id: "aaa-1", messages: [{ role: "user", text: "a" }] });
  store.save({ id: "aab-2", messages: [{ role: "user", text: "b" }] });
  assert.equal(store.find("aaa")?.id, "aaa-1");
  assert.equal(store.find("aa"), undefined);
  assert.equal(store.find("zzz"), undefined);
});

test("a compacted session retains its original title", () => {
  const store = createSessionStore(dir());
  store.save({ id: "chat", messages: [{ role: "user", text: "Original objective" }] });
  store.save({ id: "chat", messages: [
    { role: "user", text: "Summary of previous conversation", internal: true },
    { role: "user", text: "Next question" },
  ] });
  assert.equal(store.list(10)[0]?.title, "Original objective");
});

test("a list reads only the conversations that changed since the last one (E-1676)", (t) => {
  const d = dir();
  let clock = 1_000;
  const store = createSessionStore(d, () => clock);
  for (const id of ["a", "b", "c"]) { clock += 1_000; store.save({ id, messages: [{ role: "user", text: `about ${id}` }] }); }
  assert.deepEqual(store.list(10).map((s) => s.title), ["about c", "about b", "about a"]);
  const reads = t.mock.method(fs, "readFileSync");
  const chatsRead = () => reads.mock.calls.splice(0).map((c) => path.basename(String(c.arguments[0]))).filter((n) => /^[a-z]\.json$/.test(n));
  assert.equal(store.list(10).length, 3);
  assert.equal(store.find("b")?.title, "about b");
  assert.deepEqual(chatsRead(), [], "nothing changed: no conversation is read");
  clock += 1_000;
  store.save({ id: "a", messages: [{ role: "user", text: "about a" }, { role: "assistant", text: "yes" }] });
  assert.deepEqual(store.list(10).map((s) => [s.id, s.messages]), [["a", 2], ["c", 1], ["b", 1]]);
  assert.deepEqual(chatsRead(), ["a.json"]);
  // Another program wrote one (the server's copy arriving on the PC), and one went away.
  fs.writeFileSync(path.join(d, "b.json"), JSON.stringify({ id: "b", title: "about bees", updatedAt: new Date(clock + 5_000).toISOString(), messages: [{ role: "user", text: "about bees" }] }));
  assert.equal(store.remove("c"), true);
  assert.deepEqual(store.list(10).map((s) => s.title), ["about bees", "about a"]);
  store.rename("a", "Ants");
  assert.deepEqual(store.list(10).map((s) => s.title), ["about bees", "Ants"], "a new name needs no reading");
});

test("unreadable session files are skipped in the list", () => {
  const d = dir();
  const store = createSessionStore(d);
  store.save({ id: "good", messages: [{ role: "user", text: "ok" }] });
  fs.writeFileSync(path.join(d, "bad.json"), "{nope");
  assert.deepEqual(store.list(10).map((s) => s.id), ["good"]);
});

test("conversations are saved after each reply and can be resumed after a restart", async () => {
  const first = testApp({ gemini: [{ reply: "Nice to meet you, Michael." }] });
  const state: CliState = { session: first.app.orchestrator.createSession() };
  await processLine(first.app, state, "Hi, I'm Michael.", { out: () => {}, err: () => {} });

  const { createApp } = await import("../../src/app.ts");
  const { FakeProvider } = await import("../../src/models/providers/fake.ts");
  const gemini = new FakeProvider("gemini", [{ reply: "You said you're Michael." }]);
  const second = createApp(first.app.config, { adapters: [gemini], stderr: { write: () => true } });
  const s2: CliState = { session: second.orchestrator.createSession() };
  const out: string[] = [];
  const io = { out: (s: string) => void out.push(s), err: (s: string) => void out.push(s) };

  await processLine(second, s2, "/sessions", io);
  assert.match(out.join("\n"), /Hi, I'm Michael\./);
  await processLine(second, s2, "/resume", io);
  assert.match(out.join("\n"), /Resumed .*2 messages/);
  await processLine(second, s2, "What did I say?", io);
  assert.deepEqual(gemini.calls[0]?.messages.map((m) => m.text), ["Hi, I'm Michael.", "Nice to meet you, Michael.", "What did I say?"]);
});
