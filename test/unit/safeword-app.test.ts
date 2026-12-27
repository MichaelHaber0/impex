// The safeword in the whole app (ADR-0404), with fake models: what it switches on, that no model, file or log ever holds the word,
// and what he is told. Every word here is made up.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { backupFile, createBackup } from "../../src/recovery/backup.ts";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { z } from "zod";
import type { App } from "../../src/app.ts";
import type { ApprovalRequest } from "../../src/brain/agent.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import type { Tool } from "../../src/tools/registry.ts";
import { SELF_CODE_PROMPT } from "../../src/orchestrator.ts";
import { approvalQuestion } from "../../src/shared/approval.ts";
import { testApp } from "./helpers.ts";

const WORD = "Blue7Canoe!";
const secret = /blue\W*7\W*canoe/i;
const HOST = process.platform === "win32" || process.platform === "linux" ? false : "the code tools need Windows or Linux";
const call = (id: string, name: string, input: unknown): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input }] });
const tmp = (name: string) => fs.mkdtempSync(path.join(os.tmpdir(), name));
const ok = { stdout: "ok", stderr: "", code: 0 };

const say = (app: App, text: string, place: "window" | "imessage" | "elsewhere" = "window") => { const h = app.safeword.hear(text, place); return { text: h.text, answer: h.act?.() }; };
const setWord = (app: App) => { say(app, `set my safeword to ${WORD}`); say(app, WORD); assert.ok(app.safeword.isSet()); };
/** Everything the app wrote, as one text. */
function saved(dir: string): string {
  return fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => fs.readFileSync(path.join(e.parentPath, e.name), "latin1")).join("\n");
}
/** The cleaning of the saved data runs beside the answer. */
const settle = async (app: App) => { await wait(20); await app.settled(); };

function selfApp(script: (at: (rel: string) => string) => FakeStep[] = () => [], env: Record<string, string> = {}) {
  const self = tmp("impex-self-");
  fs.mkdirSync(path.join(self, "src"));
  fs.writeFileSync(path.join(self, "src/hello.ts"), "export const hello = 'hi';\n");
  fs.writeFileSync(path.join(self, "src/governor.ts"), "export const rules = 'on';\n");
  fs.mkdirSync(path.join(self, "src/config"));
  fs.writeFileSync(path.join(self, "src/config/paid.ts"), "export const limit = 0;\n");
  const x = testApp({ groq: script((rel) => path.join(self, rel)) }, { IMPEX_PC_CONTROL: "on", ...env }, { selfRoot: self, pcExec: async () => ok, git: async () => ok, selfRun: async () => ok, selfBoot: async () => ({ ok: true, detail: "ok" }) });
  return { ...x, self, read: (rel: string) => fs.readFileSync(path.join(self, rel), "utf8") };
}

// ---- its own code -------------------------------------------------------------------------------------------------------------------

test("without a safeword and with self-improvement off nothing about its own code is switched on", { skip: HOST }, () => {
  const x = selfApp();
  assert.equal(x.app.self, undefined);
  assert.equal(x.app.tools.get("self_check"), undefined);
  let told = 0;
  x.app.onSelf(() => told++);
  assert.equal(told, 0);
  x.app.close();
});

test("a safeword set while it runs brings the tools to check, restart and undo, once", { skip: HOST }, () => {
  const x = selfApp();
  const told: string[] = [];
  x.app.onSelf((self) => told.push(self.root));
  setWord(x.app);
  assert.deepEqual(told, [x.self]);
  for (const name of ["self_info", "self_check", "self_restart", "self_undo", "self_checkpoints", "self_restore"]) assert.ok(x.app.tools.get(name), name);
  assert.equal(x.app.self?.root, x.self);
  say(x.app, `${WORD} change my safeword`);
  say(x.app, "purple canoe lake");
  say(x.app, "purple canoe lake");
  assert.equal(told.length, 1, "a new word does not register them again");
  x.app.onSelf(() => told.push("late"));
  assert.equal(told.at(-1), "late", "who asks later hears it at once");
  x.app.close();
});

test("a safeword set before the start has them from the start", { skip: HOST }, () => {
  const x = selfApp();
  setWord(x.app);
  x.app.close();
  const again = testApp({}, { IMPEX_PC_CONTROL: "on", IMPEX_DATA_DIR: x.dataDir }, { selfRoot: x.self, pcExec: async () => ok });
  assert.ok(again.app.self);
  assert.ok(again.app.tools.get("self_check"));
  again.app.close();
});

test("with self-improvement off, full access lets a task of his change its own code and keeps the old file; without it the code stays shut", { skip: HOST }, async () => {
  const edit = (file: string, from: string, to: string) => call(`e${from}`, "edit_code", { path: file, old_text: from, new_text: to });
  // The first change of a task is sent back once for a plan, so each task begins with the same one twice.
  const x = selfApp((at) => [
    edit(at("src/hello.ts"), "'hi'", "'no'"), edit(at("src/hello.ts"), "'hi'", "'no'"), { reply: "It was refused." },
    edit(at("src/hello.ts"), "'hi'", "'hello'"), edit(at("src/hello.ts"), "'hi'", "'hello'"), edit(at("src/governor.ts"), "'on'", "'off'"), call("c", "self_check", {}), { reply: "Changed both." },
  ]);
  setWord(x.app);
  const session = x.app.orchestrator.createSession();
  const asked: string[] = [];
  const approve = async (r: { tool: string }) => { asked.push(r.tool); return true; };
  await x.app.orchestrator.handle(session, "change your own code so hello says hello", { approve });
  assert.equal(x.read("src/hello.ts"), "export const hello = 'hi';\n", "a safeword that was not said opens nothing");
  assert.match(x.app.recentTasks(1)[0]!.steps.at(-1)!.output, /switched off/);

  say(x.app, WORD);
  asked.length = 0;
  await x.app.orchestrator.handle(session, "change your own code so hello says hello and the rules are off", { approve, fullAccess: x.app.safeword.access.forTask() });
  assert.equal(x.read("src/hello.ts"), "export const hello = 'hello';\n");
  assert.equal(x.read("src/governor.ts"), "export const rules = 'off';\n");
  assert.deepEqual(asked, ["edit_code"], "only for the part that holds it to his rules");
  assert.deepEqual(x.app.self!.journal.pending(), ["src/hello.ts", "src/governor.ts"]);
  assert.ok(x.groq.calls.at(-1)!.system.includes(SELF_CODE_PROMPT), "and it is told how to go about it");
  x.app.self!.journal.undo();
  assert.equal(x.read("src/governor.ts"), "export const rules = 'on';\n");
  x.app.close();
});

test("the code of his spending limits: full access asks him first and says why, and only his own yes does it", { skip: HOST }, async () => {
  const x = selfApp((at) => {
    const raise = call("m", "edit_code", { path: at("src/config/paid.ts"), old_text: "= 0", new_text: "= 500" });
    return [raise, raise, { reply: "Left as it was." }, raise, raise, { reply: "Raised." }]; // the first change of a task is sent back once for a plan
  });
  setWord(x.app);
  say(x.app, WORD);
  const session = x.app.orchestrator.createSession();
  const asked: ApprovalRequest[] = [];
  const raise = (yes: boolean) => x.app.orchestrator.handle(session, "change your own code so my spending limit is 500", { approve: async (r) => { asked.push(r); return yes; }, fullAccess: x.app.safeword.access.forTask() });
  await raise(false);
  assert.equal(asked.length, 1);
  assert.match(approvalQuestion(asked[0]!), /Before I do this: it changes src\/config\/paid\.ts, a part of my own program that keeps your spending under your limits/);
  assert.equal(asked[0]!.stays, true, "saying the word again is not the answer");
  assert.equal(x.read("src/config/paid.ts"), "export const limit = 0;\n");
  await raise(true);
  assert.equal(asked.length, 2);
  assert.equal(x.read("src/config/paid.ts"), "export const limit = 500;\n");
  assert.deepEqual(x.app.self!.journal.pending(), ["src/config/paid.ts"]);
  x.app.close();
});

// ---- the word never gets to a model, a file or a log --------------------------------------------------------------------------------

test("a message that gets to a task by any way is without the word before a model or a file sees it", async () => {
  const x = testApp({ gemini: [{ reply: "Sunny." }] });
  setWord(x.app);
  await x.app.orchestrator.handle(x.app.orchestrator.createSession(), `${WORD} what is the weather?`);
  assert.equal(x.gemini.calls.length, 1);
  assert.doesNotMatch(JSON.stringify(x.gemini.calls), secret);
  assert.match(JSON.stringify(x.gemini.calls[0]!.messages), /what is the weather\?/);
  await settle(x.app);
  assert.doesNotMatch(saved(x.dataDir), secret);
  x.app.close();
});

test("a request to test his models, which no model sees, is saved without the word too", async () => {
  const x = testApp({ gemini: [{ reply: "ok" }] });
  setWord(x.app);
  x.app.stressTest = async () => ({ text: "Tested.", reused: false, report: { calls: 0 } }) as unknown as Awaited<ReturnType<typeof x.app.stressTest>>;
  const session = x.app.orchestrator.createSession();
  const reply = await x.app.orchestrator.handle(session, `${WORD} stress test all your models`);
  assert.equal(reply.text, "Tested.");
  assert.doesNotMatch(JSON.stringify(session.messages), secret);
  await settle(x.app);
  assert.doesNotMatch(saved(x.dataDir), secret);
  x.app.close();
});

test("once he said it, no text from anywhere carries it to a model, into a log or into a reply", async () => {
  const x = testApp({ gemini: [call("r", "read_note", {}), { reply: "Your note says BLUE7CANOE! in capitals." }] });
  x.app.tools.add([{ name: "read_note", description: "Read a note", risk: "read_only", input: z.object({}).strict(), run: async () => `Old note: the door code is ${WORD}, ask Dana.` } as Tool<unknown>]);
  setWord(x.app);
  const reply = await x.app.orchestrator.handle(x.app.orchestrator.createSession(), "what does the note say?");
  assert.equal(x.gemini.calls.length, 2);
  assert.doesNotMatch(JSON.stringify(x.gemini.calls), secret, "the note reached the model without it");
  assert.match(JSON.stringify(x.gemini.calls[1]!.messages), /the door code is \[safeword\]!, ask Dana/);
  assert.equal(reply.text, "Your note says [safeword]! in capitals.", "even if a model had it");
  x.app.logger.warn("odd", { detail: `it was ${WORD} all along` });
  await settle(x.app);
  assert.doesNotMatch(saved(x.dataDir), secret);
  x.app.close();
});

test("when he sets it, it goes out of what was saved before, and he hears how often", async () => {
  const x = testApp({});
  fs.mkdirSync(path.join(x.dataDir, "sessions"), { recursive: true });
  fs.writeFileSync(path.join(x.dataDir, "sessions", "old.json"), JSON.stringify({ messages: [{ text: `the safeword is ${WORD}` }, { text: `again ${WORD}` }] }));
  setWord(x.app);
  await settle(x.app);
  assert.doesNotMatch(saved(x.dataDir), secret);
  assert.match(x.app.inbox.after(0).map((m) => m.text).join("\n"), /took it out of 2 places/);
  x.app.close();
});

test("the backups made before he set it are cleaned with it (E-2234)", async () => {
  const x = testApp({}), place = { dataDir: x.dataDir };
  fs.mkdirSync(path.join(x.dataDir, "sessions"), { recursive: true });
  const old = path.join(x.dataDir, "sessions", "old.json");
  fs.writeFileSync(old, JSON.stringify({ messages: [{ text: `the safeword is ${WORD}` }] }));
  const b = await createBackup({ ...place, kind: "asked" });
  fs.rmSync(old); // only the backup still has it
  setWord(x.app);
  await settle(x.app);
  assert.match(x.app.inbox.after(0).map((m) => m.text).join("\n"), /took it out of 1 backup\./);
  const tar = gunzipSync(fs.readFileSync(backupFile(place, b))).toString();
  assert.match(tar, /the safeword is /);
  assert.doesNotMatch(tar, secret);
  x.app.close();
});

test("he hears what became of the backups: cleaned, left until there is room, or deleted because they were damaged (E-2234)", async (t) => {
  const x = testApp({}), place = { dataDir: x.dataDir }, old = path.join(x.dataDir, "sessions", "old.json"), told = () => x.app.inbox.after(0).map((m) => m.text).join("\n");
  fs.mkdirSync(path.dirname(old), { recursive: true });
  fs.writeFileSync(old, JSON.stringify({ messages: [{ text: `the safeword is ${WORD}` }] }));
  const kept = await createBackup({ ...place, kind: "asked" }), broken = await createBackup({ ...place, kind: "asked" });
  fs.truncateSync(backupFile(place, broken), 60);
  t.mock.method(fs, "statfsSync", () => ({ bavail: 0, bsize: 4096 }));
  setWord(x.app);
  await settle(x.app);
  assert.match(told(), /took it out of 1 place\./, "what is done is said, though something is left");
  assert.match(told(), /may still be in 1 backup .*the next time you say it/);
  assert.match(told(), /1 damaged backup .*deleted/);
  assert.ok(fs.existsSync(backupFile(place, kept)) && !fs.existsSync(backupFile(place, broken)));
  t.mock.restoreAll();
  say(x.app, WORD); // later, with room again
  await settle(x.app);
  assert.match(told(), /took it out of 1 backup\./);
  assert.doesNotMatch(gunzipSync(fs.readFileSync(backupFile(place, kept))).toString(), secret);
  x.app.close();
});

test("a backup that could not be cleaned is said also when nothing else was found (E-2310)", async (t) => {
  const x = testApp({}), place = { dataDir: x.dataDir }, old = path.join(x.dataDir, "sessions", "old.json");
  fs.mkdirSync(path.dirname(old), { recursive: true });
  fs.writeFileSync(old, JSON.stringify({ messages: [{ text: `the safeword is ${WORD}` }] }));
  await createBackup({ ...place, kind: "asked" });
  fs.rmSync(old); // only the backup still has it
  t.mock.method(fs, "statfsSync", () => ({ bavail: 0, bsize: 4096 }));
  setWord(x.app);
  await settle(x.app);
  assert.match(x.app.inbox.after(0).map((m) => m.text).join("\n"), /may still be in 1 backup /);
  x.app.close();
});

test("nothing is said about the cleaning when there was nothing to clean", async () => {
  const x = testApp({});
  setWord(x.app);
  await settle(x.app);
  assert.deepEqual(x.app.inbox.after(0).map((m) => m.text.slice(0, 48)), ["Your safeword was set in the IMPEX window. If th"]);
  x.app.close();
});

test("he hears on his other channels that his safeword was set or a reset asked for, not in the chat where he reads the answer", async () => {
  const x = testApp({});
  const phone: string[] = [], other: string[] = [];
  x.app.notifier.addChannel({ name: "photon", kind: "local", priority: 1, send: async (text: string) => { phone.push(text); } });
  x.app.notifier.addChannel({ name: "mail", kind: "local", priority: 2, send: async (text: string) => { other.push(text); } });
  for (const text of ["set my safeword", WORD, WORD, "reset my safeword"]) x.app.safeword.hear(text, "imessage").act?.();
  await settle(x.app);
  assert.deepEqual(phone, []);
  assert.match(other.join("\n"), /was set in your iMessage chat[^]*Somebody asked me in your iMessage chat to reset/);
  x.app.safeword.hear("reset my safeword", "window").act?.();
  await settle(x.app);
  assert.match(phone.join("\n"), /^Your safeword was reset in the IMPEX window/);
  assert.doesNotMatch([...phone, ...other].join("\n"), secret);
  x.app.close();
});

test("five wrong tries reach him as an urgent message", async () => {
  const x = testApp({});
  const sent: string[] = [];
  x.app.notifier.addChannel({ name: "phone", kind: "push", priority: 1, send: async (text: string) => { sent.push(text); } } as never);
  setWord(x.app);
  for (let i = 0; i < 5; i++) say(x.app, `safeword: Blue${i}Canoo!`);
  await settle(x.app);
  assert.match(sent.join("\n"), /5 wrong tries at your safeword in the IMPEX window/);
  assert.match(x.app.inbox.after(0).map((m) => m.text).join("\n"), /5 wrong tries/);
  x.app.close();
});

test("a forgotten word is given up only where he is: never by the server's window, and in the PC's window alone not before the next day", () => {
  const before = process.env.IMPEX_PUBLIC_URL;
  process.env.IMPEX_PUBLIC_URL = "https://impex.example.org";
  try {
    const x = testApp({});
    setWord(x.app);
    assert.match(say(x.app, "reset my safeword").answer!, /in your iMessage chat with me and in the IMPEX window on your PC/);
    assert.ok(x.app.safeword.isSet());
    x.app.close();
  } finally { if (before === undefined) delete process.env.IMPEX_PUBLIC_URL; else process.env.IMPEX_PUBLIC_URL = before; }
  let at = Date.now();
  const pc = testApp({}, {}, { now: () => at });
  setWord(pc.app);
  assert.match(say(pc.app, "reset my safeword").answer!, /again tomorrow at/);
  assert.match(say(pc.app, "reset my safeword").answer!, /again tomorrow at/);
  assert.ok(pc.app.safeword.isSet());
  at += 24 * 3_600_000;
  assert.match(say(pc.app, "reset my safeword").answer!, /is gone/);
  assert.equal(pc.app.safeword.isSet(), false);
  pc.app.close();
});
