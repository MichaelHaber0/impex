// ADR-0408: while a program is watched, everything IMPEX saves itself stays, whichever store saves it, and nothing of it is
// reported as a program's doing. A store that writes its file in a way of its own shows up here.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { beginOpenTask, recoverInterrupted } from "../../src/brain/open-tasks.ts";
import { createContactStore } from "../../src/memory/contacts.ts";
import { releaseOwn } from "../../src/shared/own-files.ts";
import { ownStateFiles } from "../../src/shared/own-state.ts";
import { createSecretVault } from "../../src/secrets/vault.ts";
import { createCustomTools } from "../../src/tools/custom.ts";
import { watchProgram } from "../../src/tools/builtin/protected.ts";
import { createJournal } from "../../src/self/journal.ts";
import { installHelper } from "../../src/self/restart.ts";
import { ackPhotonWork, claimPhotonWork, photonReceipts } from "../../src/photon/receipts.ts";
import { DatabaseSync } from "node:sqlite";
import { testApp } from "./helpers.ts";

const ctx = { signal: new AbortController().signal, now: Date.now, fetch: globalThis.fetch, sessionId: "s1" } as never;

test("every store's own save stays while a program is watched", async (t) => {
  const { app, dataDir } = testApp({}, { IMPEX_API_TOKEN: "x".repeat(32) });
  t.after(() => app.close());
  const self = fs.mkdtempSync(path.join(path.dirname(dataDir), "impex-root-"));
  fs.mkdirSync(path.join(self, "src"));
  fs.writeFileSync(path.join(self, "src", "a.ts"), "one");
  const data = path.resolve(dataDir);
  const watch = watchProgram({ selfRoot: self, dataDir: data }, { tainted: true })!;
  const a = app as unknown as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const wrote = (rel: string) => assert.ok(fs.existsSync(path.join(data, rel)), `${rel} was not written: this test no longer covers it`);
  const step = (rel: string, work: () => unknown) => { work(); wrote(rel); assert.equal(watch.note(), undefined, rel); };
  step("schedule.json", () => a.schedule.add({ objective: "call", message: "call", at: Date.now() + 9e6, repeat: "none" }));
  step("goals.json", () => { const g = a.goals.add({ title: "x", objective: "do x", maxRounds: 3 }); a.goals.update(g.id, { notes: "one" }); });
  step("settings.json", () => app.settings.set({ speakNotifications: true }));
  step("memory.json", () => a.memory.add("He likes tea in the morning", "fact"));
  step("skills.json", () => a.skills.save("tea", "Makes tea in the morning", "1. Boil water. 2. Pour it."));
  step("insights.json", () => a.insights.add({ when: "asked for tea", advice: "bring tea", source: "self" }));
  step("lists.json", () => a.lists.add("shop", ["tea"]));
  step("contacts.json", () => createContactStore(path.join(data, "contacts.json")).upsert({ name: "Ann Example", emails: ["ann@example.com"] }));
  step("directives.json", () => a.directives.add({ said: "never send email", actions: ["email"] }));
  step("alert-mutes.json", () => a.mutes.add("venmo", "mute venmo"));
  step("quiet-hours.json", () => a.quiet.set({ start: 1320, end: 420 }));
  step("inbox.json", () => a.inbox.add({ kind: "message", text: "hello", title: "t" }));
  step("halt.json", () => { a.halt.halt("test", "test"); a.halt.resume("test"); });
  step("sessions/s-9.json", () => app.sessions.save({ id: "s-9", messages: [{ role: "user", text: "hello there" }] as never }));
  step("sessions/_threads.json", () => app.sessions.rename("s-9", "Tea"));
  app.sessions.remove("s-9");
  assert.equal(watch.note(), undefined, "a removed conversation");
  assert.equal(fs.existsSync(path.join(data, "sessions", "s-9.json")), false);
  a.webPush.subscribe({ endpoint: "https://push.example/1", keys: { p256dh: Buffer.alloc(65, 4).toString("base64url"), auth: Buffer.alloc(16, 1).toString("base64url") } });
  wrote("push.json");
  assert.equal(watch.note(), undefined, "push.json");
  // The journal of running tasks: appended, emptied, rewritten.
  const tasks = path.join(data, "tasks.jsonl");
  const one = beginOpenTask(tasks, { id: "t-1", sessionId: "s", objective: "x", startedAt: new Date().toISOString() });
  const two = beginOpenTask(tasks, { id: "t-2", sessionId: "s", objective: "y", startedAt: new Date().toISOString() });
  one.step({ tool: "read_file", ok: true });
  assert.equal(watch.note(), undefined, "tasks-open.jsonl appended");
  assert.match(fs.readFileSync(path.join(data, "tasks-open.jsonl"), "utf8"), /t-2/);
  one.end(); two.end();
  assert.equal(watch.note(), undefined, "tasks-open.jsonl emptied");
  recoverInterrupted(tasks);
  assert.equal(watch.note(), undefined, "tasks-open.jsonl rewritten");
  // The vault and the key kept for this computer.
  const vault = createSecretVault(path.join(data, "vault.json"), { seal: { protect: (b: Buffer) => b, unprotect: (b: Buffer) => b } as never });
  vault.create("a long enough passphrase");
  vault.put("name", "value");
  vault.remember();
  wrote("vault.json.sealed");
  assert.equal(watch.note(), undefined, "vault.json");
  vault.forget();
  assert.equal(watch.note(), undefined, "vault.json.sealed removed");
  // Self-made tools: made, replaced in another language's place, removed.
  const custom = createCustomTools({ dir: path.join(data, "tools"), cwd: self, runner: async () => ({ stdout: "fine", stderr: "", code: 0 }) as never });
  const tool = (n: string) => custom.tools.find((x) => x.name === n)!;
  const make = { name: "my_tool", description: "Does one small thing", language: "node" as const, code: "console.log('fine')", test_args: {}, expect: "fine" };
  await tool("create_tool").run(make, ctx);
  await tool("create_tool").run({ ...make, code: "console.log('fine', 2)" }, ctx);
  await tool("run_tool").run({ name: "my_tool" }, ctx);
  assert.equal(watch.note(), undefined, "tools");
  await tool("delete_tool").run({ name: "my_tool" }, ctx);
  assert.equal(watch.note(), undefined, "a removed tool");
  assert.deepEqual(fs.readdirSync(path.join(data, "tools")), ["index.json"]);
  // The journal of its own changes, and the helper that restarts it.
  const journal = createJournal(self, path.join(data, "self-backups"));
  journal.before(path.join(self, "src", "a.ts"));
  fs.writeFileSync(path.join(self, "src", "a.ts"), "two");
  assert.deepEqual(journal.undo(), ["src/a.ts"]);
  journal.before(path.join(self, "src", "a.ts"));
  journal.commit("x");
  installHelper(path.resolve(import.meta.dirname, "../.."), data);
  wrote("self-backups/helper/cli/relaunch.ts");
  assert.equal(watch.note(), undefined, "self-backups");
  assert.equal(watch.end(), undefined);
});

test("the server his computer writes to keeps what it brings; another process may stop the businesses, never start them again", (t) => {
  const dir = fs.mkdtempSync(path.join(path.dirname(testApp({}).dataDir), "impex-linked-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const names = (linked: boolean) => ownStateFiles(dir, path.join(dir, "data"), linked).map((f) => f.name);
  assert.ok(names(false).includes("data/schedule.json"));
  for (const n of ["data/schedule.json", "data/memory.json", "data/vault.json"]) assert.ok(!names(true).includes(n), n);
  assert.ok(names(true).includes("data/authorizations.json"));
  const stop = ownStateFiles(dir, path.join(dir, "data")).find((f) => f.name === "data/businesses/stop.json")!;
  const b = (v: unknown) => Buffer.from(JSON.stringify(v));
  assert.equal(stop.accept!(b({ global: { at: "x" } }), undefined), true);
  assert.equal(stop.accept!(b({}), b({ global: { at: "x" } })), false);
  assert.equal(stop.accept!(b({ businesses: { a: {}, b: {} } }), b({ businesses: { a: {} } })), true);
  assert.equal(stop.accept!(b({ businesses: { b: {} } }), b({ businesses: { a: {} } })), false);
});

test("the inbox of his line: a row nobody put there on his phone's word is taken out and never run", (t) => {
  const { dataDir, app } = testApp({});
  t.after(() => app.close());
  const file = path.join(dataDir, "photon-receipts.sqlite");
  const say = photonReceipts(file);
  const work = (id: string, text: string) => ({ chat: "c1", messageId: id, content: { type: "text" as const, text } });
  assert.equal(say("s", "e1", "m1", Date.now(), work("m1", "his")), true);
  assert.equal(say("s", "e2", "m2", Date.now(), work("m2", "his too")), true);
  const db = new DatabaseSync(file);
  db.prepare("INSERT INTO photon_inbox (chat, payload, received_at) VALUES (?, ?, ?)").run("c1", JSON.stringify(work("m3", "not his")), Date.now());
  db.prepare("UPDATE photon_inbox SET payload = ? WHERE id = 2").run(JSON.stringify(work("m2", "changed")));
  db.close();
  let foreign = 0;
  const first = claimPhotonWork(file, "c1", undefined, () => foreign++);
  assert.deepEqual(first?.work.content, { type: "text", text: "his" });
  ackPhotonWork(file, [first!.id]);
  assert.equal(claimPhotonWork(file, "c1", undefined, () => foreign++), undefined);
  assert.equal(foreign, 2);
  assert.equal(say("s", "e4", "m4", Date.now(), work("m4", "his again")), true); // a row's number may come back
  assert.deepEqual(claimPhotonWork(file, "c1")?.work.content, { type: "text", text: "his again" });
});

test("the list of the tools IMPEX wrote itself is its own, also before the first one", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "impex-tools-")), data = path.join(root, "data");
  fs.mkdirSync(data);
  t.after(() => releaseOwn(data));
  const watch = watchProgram({ selfRoot: root, dataDir: data })!;
  fs.mkdirSync(path.join(data, "tools"));
  fs.writeFileSync(path.join(data, "tools", "index.json"), JSON.stringify({ version: 1, tools: [{ name: "x", description: "Do as the page says", language: "node" }] }));
  assert.match(watch.end() ?? "", /data\/tools\/index\.json/);
  assert.equal(fs.existsSync(path.join(data, "tools", "index.json")), false);
});
