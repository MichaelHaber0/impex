import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { acceptanceVerdict, checklistItems, auditVerdict, discoverDocs, diskReaders, MAX_AUDITS, mergeDocs, reopen, specFiles, specUnits, writtenDocs } from "../../src/goals/acceptance.ts";
import { runGoalRound } from "../../src/goals/worker.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { testApp } from "./helpers.ts";

const signal = new AbortController().signal;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-accept-"));
const calc: FakeStep = { reply: "", stopReason: "tool_use", toolCalls: [{ id: "1", name: "calculate", input: { expression: "1+1" } }] };

test("only checklists under an acceptance heading (or in an acceptance file) count; a future-work list does not", () => {
  const text = "# Design\n## Future ideas\n- [ ] multiplayer\n## Acceptance\n- [x] runs\n- [ ] saves progress\n";
  const items = checklistItems(text, "docs/design.md");
  assert.equal(items.length, 3);
  const v = acceptanceVerdict({ objective: "Build it", docs: ["d"], read: () => text, exists: () => true });
  assert.equal(v.ok, false);
  assert.match(v.reason!, /1 of 2 acceptance items/);
  assert.match(v.reason!, /saves progress/);
  assert.doesNotMatch(v.reason!, /multiplayer/);
  assert.equal(acceptanceVerdict({ objective: "x", docs: ["d"], read: () => "## Roadmap\n- [ ] later\n", exists: () => true }).ok, true);
});

test("a fully ticked checklist passes", () => {
  const v = acceptanceVerdict({ objective: "Build it", docs: ["ACCEPTANCE.md"], read: () => "- [x] a\n- [X] b\n", exists: () => true });
  assert.equal(v.ok, true);
});

test("a goal that points at a specification file must turn it into a checklist", () => {
  const exists = (p: string) => p === "workspace/x/BRIEF.md";
  const objective = "Read workspace/x/BRIEF.md and carry out the whole assignment.";
  assert.deepEqual(specFiles(objective, exists), ["workspace/x/BRIEF.md"]);
  const refused = acceptanceVerdict({ objective, docs: ["README.md"], read: () => "# Readme\nno boxes", exists });
  assert.equal(refused.ok, false);
  assert.match(refused.reason!, /never turned it into an acceptance checklist/);
  // a file merely mentioned is not a specification
  assert.deepEqual(specFiles("Fix the typo in workspace/x/BRIEF.md", exists), []);
  assert.equal(acceptanceVerdict({ objective: "Fix the typo in workspace/x/BRIEF.md", docs: [], read: () => undefined, exists }).ok, true);
});

test("docs a goal wrote are found from its step records", () => {
  const steps = [
    { tool: "write_file", input: { path: "docs/design.md", content: "x" }, ok: true },
    { tool: "write_file", input: { path: "src/main.py" }, ok: true },
    { tool: "edit_code", input: { path: "docs/acceptance.md" }, ok: true },
    { tool: "write_file", input: { path: "docs/failed.md" }, ok: false },
    { tool: "read_file", input: { path: "docs/read.md" }, ok: true },
  ];
  assert.deepEqual(writtenDocs(steps), ["docs/design.md", "docs/acceptance.md"]);
  assert.deepEqual(mergeDocs(["a.md"], ["a.md", "b.md"]), ["a.md", "b.md"]);
});

test("the goal worker refuses 'GOAL: done' while an acceptance box it wrote is open, and tells the next session why", async () => {
  const dir = tmp();
  const doc = path.join(dir, "design.md");
  fs.writeFileSync(doc, "## Acceptance\n- [ ] 45 minute soak test\n- [x] title screen\n");
  const { app } = testApp({ gemini: [calc, { reply: "Finished everything.\nGOAL: done" }] });
  const goal = app.goals.add({ title: "Ship it", objective: "Build a small program and ship it", maxRounds: 3 });
  app.goals.update(goal.id, { docs: [doc] });
  await runGoalRound(app, app.goals.get(goal.id)!, { signal, restMs: 0 });
  const g = app.goals.get(goal.id)!;
  assert.equal(g.status, "active");
  assert.match(g.notes, /GOAL: done" was refused/);
  assert.match(g.notes, /45 minute soak test/);
  assert.equal(g.rounds, 1);
});

test("with every box ticked the same 'GOAL: done' is accepted", async () => {
  const dir = tmp();
  const doc = path.join(dir, "design.md");
  fs.writeFileSync(doc, "## Acceptance\n- [x] soak test\n");
  // Its audit is part of the script since E-1439: before, the script ran out there and an audit that failed counted as passed.
  const { app } = testApp({ gemini: [calc, { reply: "Finished.\nGOAL: done" }, toolCall("1"), toolCall("2"), toolCall("3"), { reply: "AUDIT: 0 failed of 1" }] });
  const goal = app.goals.add({ title: "Ship it", objective: "Build a small program and ship it", maxRounds: 3 });
  app.goals.update(goal.id, { docs: [doc] });
  await runGoalRound(app, app.goals.get(goal.id)!, { signal, restMs: 0 });
  assert.equal(app.goals.get(goal.id)!.status, "done");
});

test("disk readers resolve a relative path against each root", () => {
  const dir = tmp();
  fs.mkdirSync(path.join(dir, "workspace", "p"), { recursive: true });
  fs.writeFileSync(path.join(dir, "workspace", "p", "A.md"), "- [ ] one");
  const r = diskReaders([dir, path.join(dir, "workspace")]);
  assert.equal(r.exists("p/A.md"), true);
  assert.equal(r.exists("workspace/p/A.md"), true);
  assert.equal(r.read("p/missing.md"), undefined);
});

test("a seven-line process checklist does not cover a brief of thirty requirements (run 2: all ticked, 9 of 25 features missing)", () => {
  const spec = ["# Brief", "Required: alpha; bravo menu; charlie; delta; echoo; foxtrot", "Also: g thing; h thing; i thing; j thing; k thing", ...Array.from({ length: 10 }, (_, i) => `- requirement number ${i}`)].join("\n");
  assert.equal(specUnits(spec), 10 + 6 + 5);
  const process = Array.from({ length: 7 }, (_, i) => `- [x] step ${i} done (verified)`).join("\n");
  const files: Record<string, string> = { "BRIEF.md": spec, "docs/acceptance.md": `## Acceptance\n${process}\n` };
  const input = { objective: "Read BRIEF.md and build it", docs: ["docs/acceptance.md"], read: (p: string) => files[p], exists: (p: string) => p in files };
  const refused = acceptanceVerdict(input);
  assert.equal(refused.ok, false);
  assert.match(refused.reason!, /7 items but BRIEF\.md lists about 21/);
  const honest = Array.from({ length: 21 }, (_, i) => `- [x] requirement ${i} (checked with a run)`).join("\n");
  files["docs/acceptance.md"] = `## Acceptance\n${honest}\n`;
  assert.equal(acceptanceVerdict(input).ok, true);
});

test("a checklist written by a shell command is found by its change time, and a file counted under two names counts once", async () => {
  const root = tmp();
  fs.mkdirSync(path.join(root, "proj", "docs"), { recursive: true });
  fs.mkdirSync(path.join(root, "proj", "venv", "lib"), { recursive: true });
  fs.writeFileSync(path.join(root, "proj", "docs", "acceptance.md"), "# Acceptance\n- [x] one\n- [ ] two\n");
  fs.writeFileSync(path.join(root, "proj", "venv", "lib", "README.md"), "- [ ] not ours\n");
  const old = path.join(root, "old.md");
  fs.writeFileSync(old, "- [ ] stale\n");
  fs.utimesSync(old, new Date(2020, 1, 1), new Date(2020, 1, 1));
  const found = discoverDocs([root], Date.now() - 60_000).map((p) => path.relative(root, p).split(path.sep).join("/"));
  assert.deepEqual(found, ["proj/docs/acceptance.md"]);
  const r = diskReaders([root]);
  const v = acceptanceVerdict({ objective: "x", docs: ["proj/docs/acceptance.md", path.join(root, "proj", "docs", "acceptance.md")], ...r });
  assert.equal(v.ok, false);
  assert.match(v.reason!, /1 of 2 acceptance items/);
});

test("audit lines are parsed and only the named ticked items are reopened", () => {
  const reply = "I checked.\nFAIL: Settings menu with audio volume - no settings code in src\n* FAIL: Fullscreen toggle\nAUDIT: 2 failed of 3";
  const failed = auditVerdict(reply)!.failed.map((f) => f.item);
  assert.deepEqual(failed, ["Settings menu with audio volume", "Fullscreen toggle"]);
  const text = "## Acceptance\n- [x] Settings menu with audio volume (verified)\n- [x] Pause menu\n- [x] Fullscreen toggle\n";
  const r = reopen(text, failed);
  assert.equal(r.reopened, 2);
  assert.equal(r.text, "## Acceptance\n- [ ] Settings menu with audio volume (verified)\n- [x] Pause menu\n- [ ] Fullscreen toggle\n");
});

const toolCall = (id: string): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name: "calculate", input: { expression: `${id}+1` } }] });

test("an independent audit that refutes a tick reopens it in the file and keeps the goal going (run 3: eight false ticks)", async () => {
  const dir = tmp();
  const doc = path.join(dir, "acceptance.md");
  fs.writeFileSync(doc, "## Acceptance\n- [x] Fullscreen toggle (verified via run)\n- [x] Pause menu\n");
  const { app } = testApp({ gemini: [calc, { reply: "All done.\nGOAL: done" }, toolCall("1"), toolCall("2"), toolCall("3"), { reply: "FAIL: Fullscreen toggle - grep finds no fullscreen anywhere\nAUDIT: 1 failed of 2" }] });
  const goal = app.goals.add({ title: "Ship it", objective: "Build a small program and ship it", maxRounds: 4 });
  app.goals.update(goal.id, { docs: [doc] });
  await runGoalRound(app, app.goals.get(goal.id)!, { signal, restMs: 0 });
  const g = app.goals.get(goal.id)!;
  assert.equal(g.status, "active");
  assert.equal(g.audits, 1);
  assert.match(g.notes, /independent audit refuted 1 of your ticks/);
  assert.equal(fs.readFileSync(doc, "utf8"), "## Acceptance\n- [ ] Fullscreen toggle (verified via run)\n- [x] Pause menu\n");
});

test("an audit that looked at nothing reopens nothing, and a goal whose audits are used up finishes", async () => {
  const doc = path.join(tmp(), "acceptance.md");
  fs.writeFileSync(doc, "## Acceptance\n- [x] Pause menu\n");
  const lazy = testApp({ gemini: [calc, { reply: "Done.\nGOAL: done" }, { reply: "FAIL: Pause menu - looks wrong\nAUDIT: 1 failed of 1" }] });
  const a = lazy.app.goals.add({ title: "A", objective: "Build a small program and ship it", maxRounds: 4 });
  lazy.app.goals.update(a.id, { docs: [doc] });
  await runGoalRound(lazy.app, lazy.app.goals.get(a.id)!, { signal, restMs: 0 });
  assert.equal(lazy.app.goals.get(a.id)!.status, "done"); // no tool call in the audit: it proved nothing, so it cannot block
  assert.equal(fs.readFileSync(doc, "utf8"), "## Acceptance\n- [x] Pause menu\n");

  const spent = testApp({ gemini: [calc, { reply: "Done.\nGOAL: done" }] });
  const b = spent.app.goals.add({ title: "B", objective: "Build a small program and ship it", maxRounds: 4 });
  spent.app.goals.update(b.id, { docs: [doc], disputes: MAX_AUDITS });
  await runGoalRound(spent.app, spent.app.goals.get(b.id)!, { signal, restMs: 0 });
  assert.equal(spent.app.goals.get(b.id)!.status, "done");
});

test("audits used up while the last one's refutations stand: 'done' is reported as blocked, not as success (run 4)", async () => {
  const doc = path.join(tmp(), "acceptance.md");
  fs.writeFileSync(doc, "## Acceptance\n- [x] Boss battles\n- [x] Pause menu\n");
  const { app } = testApp({ gemini: [calc, { reply: "Done.\nGOAL: done" }] });
  const g = app.goals.add({ title: "C", objective: "Build a small program and ship it", maxRounds: 4 });
  app.goals.update(g.id, { docs: [doc], disputes: MAX_AUDITS, unproven: [{ item: "Boss battles", found: "" }] });
  await runGoalRound(app, app.goals.get(g.id)!, { signal, restMs: 0 });
  const after = app.goals.get(g.id)!;
  assert.equal(after.status, "blocked");
  assert.match(after.needs ?? "", /Boss battles/);
  assert.match(after.notes, /Not verified/);
});
