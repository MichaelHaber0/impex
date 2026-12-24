// E-1424, seen live twice: a long goal finished, and what reached him was "Goal finished" with the name of a folder inside
// one of IMPEX's projects. No link, no file: on a phone there is nothing to open, and in the window nothing to click. A
// finished goal now hands over what it made. Scripted model, real workspace files and downloads.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { goalPrompt, runGoalRound } from "../../src/goals/worker.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { toPlainText } from "../../src/photon/render.ts";
import { readArtifact } from "../../src/tools/builtin/artifacts.ts";
import { readZip } from "../../src/workspace/artifacts.ts";
import { handOver, withoutProjectIds } from "../../src/workspace/deliver.ts";
import { WorkspaceStore } from "../../src/workspace/store.ts";
import { testApp } from "./helpers.ts";

const signal = new AbortController().signal;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-handover-"));
const calls = (name: string, input: () => Record<string, unknown>): FakeStep => ({ reply: "", stopReason: "tool_use", get toolCalls() { return [{ id: `c-${name}-${Math.random().toString(36).slice(2)}`, name, input: input() }]; } } as FakeStep);

/** One goal, one work session, and what he was told at its end. */
async function finish(objective: string, script: (ws: () => string, t: { dataDir: string }) => FakeStep[], before?: (t: ReturnType<typeof testApp>) => void) {
  const at = { dataDir: "" };
  const ws = () => fs.readdirSync(path.join(at.dataDir, "workspaces", "owner")).find((n) => n.startsWith("w-"))!;
  const outputs = tmp();
  const t = testApp({ gemini: script(ws, at) }, {}, { workspaceOutputs: outputs });
  at.dataDir = t.dataDir;
  before?.(t);
  const told: Array<{ text: string; title?: string; files?: string[] }> = [];
  t.app.notifier.addChannel({ name: "phone", kind: "push", priority: 1, async send(text, o) { told.push({ text, ...(o.title ? { title: o.title } : {}), ...(o.files ? { files: o.files } : {}) }); } });
  const goal = t.app.goals.add({ title: "Coffee course", objective, maxRounds: 3 });
  await runGoalRound(t.app, goal, { signal, restMs: 0 });
  const end = told.find((m) => m.title?.startsWith("Goal finished"));
  const links = [...(end?.text ?? "").matchAll(/\[([^\]]+)\]\(\/v1\/artifacts\/([a-f0-9-]{36})\)/g)].map((m) => ({ name: m[1]!, file: readArtifact(t.dataDir, m[2]!) }));
  t.app.close();
  return { goal: t.app.goals.get(goal.id)!, end, links, outputs };
}
const plan = calls("update_plan", () => ({ steps: [{ title: "Write the files", status: "in_progress" }] }));
const planDone = calls("update_plan", () => ({ steps: [{ title: "Write the files", status: "done", note: "all written" }] }));
const open = calls("workspace_open", () => ({ title: "Coffee course", objective: "A course" }));
const write = (ws: () => string, file: string, content = `# ${file}\n`) => calls("workspace_write", () => ({ workspace: ws(), path: file, content }));

test("E-1424: a finished goal hands over the folder it made, as one zip, with a link and as a file", async () => {
  const r = await finish("Write a coffee course of four short lessons in the folder coffee-course.", (ws) => [
    open, plan, ...[1, 2, 3, 4].map((n) => write(ws, `coffee-course/lesson-${n}.md`)), write(ws, "my-notes.txt"), write(ws, "coffee-course/.tmp/scratch.txt"),
    planDone, { reply: "The course is in the folder coffee-course, four lessons.\nGOAL: done" },
  ]);
  assert.equal(r.goal.status, "done", r.goal.notes);
  assert.deepEqual(r.links.map((l) => l.name), ["coffee-course.zip"], r.end?.text);
  assert.deepEqual([...readZip(r.links[0]!.file!.bytes).keys()].sort(), [1, 2, 3, 4].map((n) => `coffee-course/lesson-${n}.md`), "the folder the goal names, without scratch files");
  assert.match(r.end!.text, /The course is in the folder coffee-course, four lessons\.\n\nFiles: \[coffee-course\.zip\]\([^)]+\) \(4 files, \d+ bytes\)\.$/);
  assert.equal(r.end!.files?.length, 1, "a phone gets the file itself");
  assert.ok(fs.readFileSync(r.end!.files![0]!).equals(r.links[0]!.file!.bytes));
  assert.match(r.goal.notes, /coffee-course\.zip/, "the goal's own page shows it too");
});

test("E-1757: the report of a finished goal is what the session said, not the \"OK\" it gave when its plan was closed", async () => {
  // Live, after twelve hours: "Goal finished: Build the expense tracker" and then "OK Files: expense-tracker.zip". The session had
  // reported everything, was asked for its open plan ("... then reply with just: OK") and answered "OK" with the line every goal ends with.
  const written = (last: string) => finish("Write two short notes, notes-a.md and notes-b.md.", (ws) => [
    open, plan, write(ws, "notes-a.md"), write(ws, "notes-b.md"), { reply: "Both notes are written: one on storage, one on heat.\nGOAL: done" }, planDone, { reply: last },
  ]);
  for (const last of ["OK\nGOAL: done", "OK.\n\n**GOAL: done**", "OK"]) {
    const r = await written(last);
    assert.equal(r.goal.status, "done", r.goal.notes);
    assert.match(r.end!.text, /^Both notes are written: one on storage, one on heat\.\n\nFiles: /, JSON.stringify(last));
    assert.match(r.goal.notes, /^Both notes are written/);
  }
  // The newest word on the goal itself counts.
  const more = await written("OK\nGOAL: continue");
  assert.equal(more.goal.status, "active", more.goal.notes);
  assert.match(more.goal.notes, /^Both notes are written/);
});

test("E-1424: one to three documents come as they are; a page with its script and style comes together", async () => {
  const docs = await finish("Write two short notes, notes-a.md and notes-b.md.", (ws) => [open, plan, write(ws, "notes-a.md"), write(ws, "notes-b.md"), planDone, { reply: "Both notes are written.\nGOAL: done" }]);
  assert.deepEqual(docs.links.map((l) => [l.name, l.file!.bytes.toString()]), [["notes-a.md", "# notes-a.md\n"], ["notes-b.md", "# notes-b.md\n"]]);
  assert.equal(docs.end!.files?.length, 2);
  const page = await finish("Make a small page about coffee with its own style.", (ws) => [open, plan, write(ws, "index.html", "<!doctype html><title>Coffee</title><link rel=stylesheet href=style.css>"), write(ws, "style.css", "body{}"), planDone, { reply: "The page is ready.\nGOAL: done" }]);
  assert.deepEqual(page.links.map((l) => l.name), ["coffee-course.zip"]);
  assert.deepEqual([...readZip(page.links[0]!.file!.bytes).keys()].sort(), ["index.html", "style.css"]);
});

test("E-1424: what the answer already hands over is not sent a second time, and a goal without files adds nothing", async () => {
  const linkIn = (dataDir: string) => { const dir = path.join(dataDir, "chat-artifacts"); return `/v1/artifacts/${fs.readdirSync(dir).find((n) => n.endsWith(".meta.json"))!.replace(".meta.json", "")}`; };
  const given = await finish("Write one short note, note.md.", (ws, t) => [
    open, plan, write(ws, "note.md"), calls("workspace_deliver", () => ({ workspace: ws(), path: "note.md" })), planDone,
    { get reply() { return `The note: [note.md](${linkIn(t.dataDir)})\nGOAL: done`; } } as FakeStep,
  ]);
  assert.equal(given.goal.status, "done", given.goal.notes);
  assert.deepEqual(given.links.map((l) => l.name), ["note.md"]);
  assert.doesNotMatch(given.end!.text, /Files:/);
  const none = await finish("Tell me what 17 times 23 is.", () => [calls("calculate", () => ({ expression: "17*23" })), { reply: "17 times 23 is 391.\nGOAL: done" }]);
  assert.equal(none.end?.text, "17 times 23 is 391.", none.goal.notes);
});

test("E-1424: files of an older project the goal did not touch stay out", async () => {
  const r = await finish("Add a page about tea, tea.md, to the course project.", (ws) => [
    calls("workspace_open", () => ({ find: "Coffee course" })), plan, write(ws, "tea.md"), planDone, { reply: "tea.md is in the project.\nGOAL: done" },
  ], (t) => {
    const ws = t.app.workspaces.create({ title: "Coffee course" });
    ws.write("old.md", "# old\n");
    const past = new Date(Date.now() - 86_400_000);
    fs.utimesSync(path.join(ws.filesDir, "old.md"), past, past);
  });
  assert.deepEqual(r.links.map((l) => l.name), ["tea.md"], r.end?.text);
});

test("E-1763: beside a folder it names, the files the request or the answer names are the result too", async () => {
  // Tried out on the live goal before it ended: "notes/<tool>.md ..., data.csv, report.md, sources.md" would have handed him the notes alone.
  const r = await finish("Compare two tools in your workspace: notes/<tool>.md for each of them, data.csv with one row for each, and report.md.", (ws) => [
    open, plan, write(ws, "notes/wave.md"), write(ws, "notes/zoho.md"), write(ws, "data.csv", "tool\nwave\nzoho\n"), write(ws, "report.md"), write(ws, "in-short.md"), write(ws, "verify.mjs", "console.log('all there');\n"),
    calls("workspace_run", () => ({ workspace: ws(), kind: "node", entry: "verify.mjs" })), planDone, { reply: "Both tools are compared; one page to read first is in-short.md.\nGOAL: done" },
  ]);
  assert.equal(r.goal.status, "done", r.goal.notes);
  assert.deepEqual(r.links.map((l) => l.name), ["coffee-course.zip"], r.end?.text);
  assert.deepEqual([...readZip(r.links[0]!.file!.bytes).keys()].sort(), ["data.csv", "in-short.md", "notes/wave.md", "notes/zoho.md", "report.md"], "without the script it checked itself with");
});

test("E-1424: a download link means nothing on a phone, so the text there names the file", () => {
  assert.equal(toPlainText("Files: [coffee-course.zip](/v1/artifacts/0a1b2c3d-0a1b-4a1b-8a1b-0a1b2c3d4e5f) (4 files, 51 bytes)."), "Files: coffee-course.zip (4 files, 51 bytes).");
  assert.equal(toPlainText("See [the page](https://example.com/a)."), "See the page: https://example.com/a.");
});

test("E-1953: IMPEX's own number of a project is not in what he is told; every form here is from a live goal's answer", () => {
  const id = "w-s7tgiqkkrovj";
  const says: Array<[string, string]> = [
    [`**Final state (workspace \`${id}\` / \`invoicing-comparison\`):**`, "**Final state (`invoicing-comparison`):**"],
    [`**Verified state (workspace \`${id}\`, checked this session):**`, "**Verified state (checked this session):**"],
    [`**Deliverables (verified, workspace \`${id}\` / \`invoicing-comparison\`):**`, "**Deliverables (verified, `invoicing-comparison`):**"],
    [`Reopened items in \`expense-tracker/\` (workspace \`${id}\`):`, "Reopened items in `expense-tracker/`:"],
    [`those inconsistencies are still present in ${id}: Zoho`, "those inconsistencies are still present in the project: Zoho"],
    [`- Workspace: \`${id}\` / \`invoicing-comparison\`\n- 6 notes`, "- `invoicing-comparison`\n- 6 notes"],
    [`- Workspace: \`${id}\`\n- 6 notes`, "- 6 notes"],
    [`The report is \`${id}/invoicing-comparison/report.md\`.`, "The report is `invoicing-comparison/report.md`."],
    [`Workspace ${id} holds all ten files.`, "The project holds all ten files."],
    [`All ten files are in the workspace \`${id}\`.`, "All ten files are in the project."],
    // Where it is a real path on his computer it stays: that he can open. So do other words that look alike.
    [`C:\\impex\\data\\workspaces\\owner\\${id}\\files\\report.md`, `C:\\impex\\data\\workspaces\\owner\\${id}\\files\\report.md`],
    [`/home/me/impex/data/workspaces/owner/${id}/files/report.md`, `/home/me/impex/data/workspaces/owner/${id}/files/report.md`],
    ["The new-york office (a low-fat menu) and [report.md](/v1/artifacts/d9c9d07b-2a91-4314-85cc-4ca633977af1).", "The new-york office (a low-fat menu) and [report.md](/v1/artifacts/d9c9d07b-2a91-4314-85cc-4ca633977af1)."],
  ];
  for (const [said, told] of says) assert.equal(withoutProjectIds(said), told);
});

test("E-1953: the message of a finished goal names no project number, and the goal's own page neither", async () => {
  const r = await finish("Write two short notes, notes-a.md and notes-b.md.", (ws) => [
    open, plan, write(ws, "notes-a.md"), write(ws, "notes-b.md"), planDone,
    { get reply() { return `Both notes are written (workspace \`${ws()}\`, checked this session): one on storage, one on heat.\nGOAL: done`; } } as FakeStep,
  ]);
  assert.equal(r.goal.status, "done", r.goal.notes);
  assert.match(r.end!.text, /^Both notes are written \(checked this session\): one on storage, one on heat\.\n\nFiles: /);
  assert.ok(!/w-[a-z0-9]{12}/.test(r.goal.notes), r.goal.notes);
});

test("E-1955: a goal's own checklist and check scripts are not part of what he gets", async () => {
  // Live goal 3: he had asked for nine files and got an archive of thirteen, with acceptance-checklist.md, verify.mjs, verify2.mjs and dump.mjs in it.
  const boxes = "# Acceptance checklist\n- [x] four lessons\n";
  const look = () => calls("calculate", () => ({ expression: "1+1" }));
  const lessons = [1, 2, 3, 4].map((n) => `coffee-course/lesson-${n}.md`);
  const r = await finish("Write a coffee course of four short lessons in the folder coffee-course.", (ws) => [
    open, plan, ...lessons.map((f) => write(ws, f)), write(ws, "coffee-course/acceptance_checklist.md", boxes), write(ws, "coffee-course/tmp/what-is-missing.txt"),
    planDone, { reply: "Four lessons, and every line of my checklist is ticked.\nGOAL: done" }, look(), look(), look(), { reply: "HOLDS: 1. four lessons - all there\nAUDIT: 0 failed of 1" },
  ]);
  assert.equal(r.goal.status, "done", r.goal.notes);
  assert.deepEqual([...readZip(r.links[0]!.file!.bytes).keys()].sort(), lessons);
  // Kept in tmp/ as it is told, the list still rules the end: its open box holds "done" back, ticked it is what the final check gets.
  const kept = (box: string, ...check: FakeStep[]) => finish("Write a coffee course of four short lessons in the folder coffee-course.", (ws) => [
    open, plan, ...lessons.map((f) => write(ws, f)), write(ws, "coffee-course/tmp/checklist.md", `# Acceptance checklist\n- [${box}] four lessons\n`), planDone, { reply: "Four lessons.\nGOAL: done" }, ...check,
  ]);
  const ticked = await kept("x", look(), look(), look(), { reply: "HOLDS: 1. four lessons - all there\nAUDIT: 0 failed of 1" });
  assert.deepEqual([ticked.goal.status, ticked.goal.audits], ["done", 1], ticked.goal.notes);
  assert.deepEqual([...readZip(ticked.links[0]!.file!.bytes).keys()].sort(), lessons);
  assert.equal((await kept(" ")).goal.status, "active");
  assert.match(goalPrompt(r.goal), /What only you need \([^)]*\) goes in a folder tmp\/ of the project[^\n]*handed to him/, "it is told so, or the scripts land beside the result");
});

test("E-1955: a checklist he asked for is his, and so is one that is no list of the goal's own", () => {
  const store = new WorkspaceStore({ root: tmp() });
  const zipped = (objective: string, answer = "Done.") => {
    const ws = store.forTenant("owner").create({ title: "Trip", objective });
    for (const [f, text] of [["trip/route.md", "# Route"], ["trip/checklist.md", "- [ ] passport\n- [ ] tickets"], ["trip/acceptance.md", "The client accepts the work when it is painted."], ["trip/plan.js", "1"], ["trip/a.csv", "a"]] as const) ws.write(f, Buffer.from(text));
    const made = handOver({ dataDir: tmp(), tenant: "owner", outputsDir: tmp() }, [ws], { title: "Trip", objective, since: 0 }, answer);
    return [...readZip(fs.readFileSync(made.files[0]!)).keys()].map((f) => f.slice(5)).sort();
  };
  const all = ["a.csv", "acceptance.md", "checklist.md", "plan.js", "route.md"];
  assert.deepEqual(zipped("Plan my trip with a checklist of what to pack, in the folder trip"), all);
  assert.deepEqual(zipped("Plan my trip in the folder trip", "Everything is there, with checklist.md for packing."), all, "the answer hands it to him");
  assert.deepEqual(zipped("Plan my trip in the folder trip"), all.filter((f) => f !== "checklist.md"), "prose about acceptance has no boxes");
});
