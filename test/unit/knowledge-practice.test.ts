// ADR-0511 (E-2832..E-2835): learning by doing. Mocked: no model and no network; the "task" is a list of calls fed to the
// hooks by hand, as the registry feeds them. Whether a free model records its tries is seen in the live runs only.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { createKnowledgeStore, sourceRead, type KeepInput } from "../../src/knowledge/store.ts";
import { knowledgeTools } from "../../src/knowledge/tools.ts";
import { createPractice } from "../../src/knowledge/practice.ts";
import { Ledger } from "../../src/research/ledger.ts";
import { createToolRegistry, type Tool, type ToolContext } from "../../src/tools/registry.ts";

const T0 = Date.parse("2026-12-31T12:00:00Z");
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-practice-")), "knowledge.json");
const ctx = (sessionId = "s1"): ToolContext => ({ signal: new AbortController().signal, now: () => T0, fetch, sessionId });
const text = (o: unknown) => (typeof o === "string" ? o : (o as { text: string }).text);
const REBASE: KeepInput = {
  title: "Squash the last commits with an interactive rebase", subject: "Git", category: "skill",
  explanation: "An interactive rebase replays the chosen commits one by one and lets each be kept, reworded, squashed into the one before, or dropped, which rewrites the branch history.",
  instructions: "1. git rebase -i HEAD~3. 2. Mark the later commits as squash. 3. Save and write the combined message.",
  expect: "git log shows one commit where there were three", check: "git log --oneline -3",
  sources: [sourceRead("https://git-scm.com/docs/git-rebase", "Git", { readAt: new Date(T0).toISOString() })], grounded: 0.8, tools: ["git"],
};
const setup = () => {
  const store = createKnowledgeStore(tmp(), () => T0);
  const kept = store.keep(REBASE);
  assert.ok(kept.did === "created");
  const practice = createPractice({ store });
  const call = (tool: string, ok: boolean, risk: "read_only" | "reversible" | "consequential" = "reversible", session = "s1") => { practice.before(tool, risk, session); practice.after(tool, ok, session); };
  return { store, id: kept.item.id, practice, call };
};

test("E-2832: a try is recorded only when the task really ran something after the note was read", async () => {
  const { store, id, practice, call } = setup();
  const tried = (worked: boolean, session = "s1") => practice.tool.run({ id, worked, what: "ran the rebase on a test branch and looked at git log" }, ctx(session));
  await assert.rejects(tried(true), /was not read or kept in this conversation/);
  practice.shown("s1", [id]);
  await assert.rejects(tried(true), /nothing in this task shows it was carried out/);
  call("fetch_url", true, "read_only");
  await assert.rejects(tried(true), /nothing in this task shows/, "reading is not doing");
  call("write_file", true);
  await assert.rejects(tried(true), /nothing was run or checked/, "a file was written, nobody saw it work");
  call("run_command", false);
  await assert.rejects(tried(true), /the last step \(run_command\) failed/);
  assert.equal(store.get(id)!.trials, undefined, "nothing was recorded so far");
  call("run_command", true);
  assert.match(text(await tried(true)), /it worked\. Note k_[0-9a-f]{8} is now TESTED/);
  const k = store.get(id)!;
  assert.equal(store.standing(k), "tested");
  assert.match(k.trials!.at(-1)!.note, /^write_file, run_command: ran the rebase/);
  // What came of it is read back with the note, with what to expect and how to check.
  const shown = store.show(store.find("squash commits with git rebase"));
  assert.match(shown, /Expected result: git log shows one commit/);
  assert.match(shown, /How to check: git log --oneline -3/);
  assert.match(shown, /Last try 2026-12-31: worked/);
});

test("E-2832: a try that did not work marks the note, and the earlier failure stays to be read", async () => {
  const { store, id, practice, call } = setup();
  practice.shown("s1", [id]);
  call("run_command", false);
  assert.match(text(await practice.tool.run({ id, worked: false, what: "git refused: cannot rebase with unstaged changes" }, ctx())), /it did not work\. Note k_[0-9a-f]{8} is now FAILED/);
  assert.equal(store.standing(store.get(id)!), "failed");
  call("run_command", true);
  await practice.tool.run({ id, worked: true, what: "after git stash the rebase went through" }, ctx());
  assert.equal(store.standing(store.get(id)!), "tested");
  assert.match(store.show(store.find("git rebase squash")), /Failed before \(2026-12-31\): run_command: git refused: cannot rebase with unstaged changes/);
});

test("E-2833: a task that read one note, ran something that passed and finished records the try by itself; never a failure, never a guess", () => {
  const a = setup();
  a.practice.shown("s1", [a.id]);
  a.call("write_file", true); a.call("run_checks", true, "read_only");
  assert.deepEqual(a.practice.taskEnded({ sessionId: "s1", status: "done" }), [a.id]);
  assert.equal(a.store.standing(a.store.get(a.id)!), "tested");
  assert.match(a.store.get(a.id)!.trials![0]!.note, /^Used in a task that finished: run_checks passed/);
  // The next task of the conversation does something else: the note is not credited again.
  a.call("run_command", true);
  assert.deepEqual(a.practice.taskEnded({ sessionId: "s1", status: "done" }), []);
  assert.equal(a.store.get(a.id)!.trials!.length, 1);

  // E-2838: the workspace's own runner counts as running (the first live run was refused eleven times because it did not).
  const w = setup();
  w.practice.shown("s1", [w.id]); w.call("workspace_write", true); w.call("workspace_run", true);
  assert.deepEqual(w.practice.taskEnded({ sessionId: "s1", status: "done" }), [w.id]);
  const b = setup(); // only a file was written: nothing was seen to work
  b.practice.shown("s1", [b.id]); b.call("write_file", true);
  assert.deepEqual(b.practice.taskEnded({ sessionId: "s1", status: "done" }), []);
  const c = setup(); // a run failed: no credit, and no blame either
  c.practice.shown("s1", [c.id]); c.call("run_command", false); c.call("run_command", true);
  assert.deepEqual(c.practice.taskEnded({ sessionId: "s1", status: "done" }), []);
  assert.equal(c.store.get(c.id)!.trials, undefined);
  const d = setup(); // the task did not finish
  d.practice.shown("s1", [d.id]); d.call("run_command", true);
  assert.deepEqual(d.practice.taskEnded({ sessionId: "s1", status: "limit" }), []);
  const e = setup(); // two notes were read: which one worked is not known
  const other = e.store.keep({ ...REBASE, title: "Undo the last commit and keep its changes", explanation: "A soft reset moves the branch pointer back one commit and leaves the index and the working tree as they were, so the changes stay staged.", instructions: "git reset --soft HEAD~1" });
  assert.ok(other.did === "created");
  e.practice.shown("s1", [e.id, other.item.id]); e.call("run_command", true);
  assert.deepEqual(e.practice.taskEnded({ sessionId: "s1", status: "done" }), []);
});

test("E-2834: 'found out by doing' is refused for a task that did nothing", async () => {
  const { store, practice, call } = setup();
  const keep = knowledgeTools({ store, ledgerFor: () => new Ledger(), practice, now: () => T0 }).find((t) => t.name === "knowledge_keep") as Tool<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const note = { title: "npm install fails behind the office proxy", subject: "npm", category: "troubleshooting", explanation: "Behind the office proxy npm cannot reach the registry until the proxy address is set in its configuration; the error is ECONNRESET during the first download.", from: "practice" };
  await assert.rejects(keep.run(note, ctx()), /this task has not done anything yet/);
  call("run_command", true);
  assert.match(text(await keep.run(note, ctx())), /^Kept: /);
});

test("E-2835: the second failure of the same command gets one line: read the note that fits, or look the error up and keep the fix", () => {
  const { id, practice, call } = setup();
  const fail = (message: string, errorClass?: "transient" | "permanent") => practice.stuck({ tool: "run_command", sessionId: "s1", message, ...(errorClass ? { errorClass } : {}) });
  assert.equal(fail("error: unknown switch"), undefined, "a first failure is only a failure");
  call("run_command", false);
  assert.equal(practice.stuck({ tool: "fetch_url", sessionId: "s1", message: "404" }), undefined, "IMPEX's own reading tools are not a subject to research");
  assert.equal(fail("rate limited", "transient"), undefined, "waiting helps, not research");
  const line = fail("error: cannot squash commits with interactive rebase: unstaged changes");
  assert.ok(line?.includes(`(${id})`), line);
  assert.match(line!, /read it with knowledge_find/);
  assert.ok(!line!.includes("replays"), "no word of the note itself");
  assert.equal(fail("the same again"), undefined, "said once per task");
  practice.taskEnded({ sessionId: "s1", status: "failed" });
  call("run_command", false);
  assert.match(fail("ENOSPC: no space left on device, write")!, /Do not guess a third time: look the error up first .* keep the cause and the fix with knowledge_keep/);
  // Where IMPEX cannot look anything up it is not told to.
  const offline = createPractice({ store: createKnowledgeStore(tmp(), () => T0), canResearch: () => false });
  offline.before("shell", "reversible", "s9"); offline.after("shell", false, "s9");
  assert.equal(offline.stuck({ tool: "shell", sessionId: "s9", message: "ENOSPC" }), undefined);
});

test("E-2835: the registry adds that line to the failed call it hands back, and a watcher that throws breaks nothing", async () => {
  const { practice } = setup();
  const boom: Tool<Record<string, never>> = { name: "run_command", description: "fails", risk: "reversible", input: z.object({}).strict(), async run() { throw new Error("exit code 2: unknown flag --frobnicate"); } };
  const tools = createToolRegistry([boom], { hooks: { before: async (t, _i, risk, s) => { practice.before(t, risk, s); return undefined; }, after: (t, _i, r, s) => practice.after(t, r.ok, s) }, stuck: (m) => practice.stuck(m) });
  const first = await tools.execute({ id: "1", name: "run_command", input: {} }, ctx());
  assert.ok(first.isError && !/second failure/.test(first.text));
  const second = await tools.execute({ id: "2", name: "run_command", input: {} }, ctx());
  assert.match(second.text, /unknown flag --frobnicate[\s\S]*This is the second failure here\. Do not guess a third time/);
  const bad = createToolRegistry([boom], { stuck: () => { throw new Error("watcher broke"); } });
  assert.match((await bad.execute({ id: "3", name: "run_command", input: {} }, ctx())).text, /unknown flag --frobnicate/);
});
