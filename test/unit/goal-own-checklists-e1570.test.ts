// E-1570: a goal may not end while a checklist it wrote has an open box. Its checklists were looked for by change time in the folder
// that every chat, scheduled task and goal of IMPEX shares, so any list written there while the goal worked was taken for its own:
// "done" was refused for the open boxes of a packing list, with the advice to tick them, and a finished goal was audited on the
// checklist another goal had just handed over (seen as a red test on a build machine, where test files share that folder). Scripted
// model, real files; each test has a folder of its own.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { runGoalRound } from "../../src/goals/worker.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import type { Tool } from "../../src/tools/registry.ts";
import { testApp } from "./helpers.ts";

const shell: Tool<{ command: string }> = {
  name: "run_command", description: "Run a command.", risk: "reversible", input: z.object({ command: z.string() }).strict(),
  // `write <file> <text>`: what a shell writes leaves no path in the call but the words of the command.
  run: async ({ command }) => { const [, file, text] = /^write (\S+) ([\s\S]*)$/.exec(command)!; fs.mkdirSync(path.dirname(path.join("workspace", file!)), { recursive: true }); fs.writeFileSync(path.join("workspace", file!), text!); return "exit code 0"; },
};
const calls = (name: string, input: Record<string, unknown>, before?: () => void): FakeStep => ({ reply: "", stopReason: "tool_use", get toolCalls() { before?.(); return [{ id: `c-${Math.random().toString(36).slice(2)}`, name, input }]; } } as FakeStep);
const look = (before?: () => void) => calls("calculate", { expression: "1+1" }, before);
const list = (done: boolean, what = "Passport") => `# Checklist\n- [${done ? "x" : " "}] ${what}\n`;

/** A goal in a folder of its own, one session at a time; `put` is somebody else writing in the shared folder. */
function goalIn(t: TestContext, script: FakeStep[]) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "impex-shared-")), from = process.cwd();
  process.chdir(home);
  t.after(() => process.chdir(from));
  const k = testApp({ gemini: script }, { IMPEX_AUTONOMY: "full" }, { extraTools: [shell], workspaceOutputs: path.join(home, "workspace", "outputs") });
  const { id } = k.app.goals.add({ title: "The report", objective: "Work out the yearly report", maxRounds: 9 });
  return { ...k, id, round: async () => { await runGoalRound(k.app, k.app.goals.get(id)!, { signal: new AbortController().signal, restMs: 0 }); return k.app.goals.get(id)!; } };
}
const put = (file: string, text: string) => () => { fs.mkdirSync(path.dirname(path.join("workspace", file)), { recursive: true }); fs.writeFileSync(path.join("workspace", file), text); };
const done: FakeStep = { reply: "The report is worked out.\nGOAL: done" };

test("E-1570: a list somebody else keeps in the shared folder neither holds a goal back nor is checked for it", async (t) => {
  const open = goalIn(t, [look(put("packing-checklist.md", list(false))), done]);
  assert.equal((await open.round()).status, "done", open.app.goals.get(open.id)!.notes);
  const ticked = goalIn(t, [look(put("outputs/other-goal/acceptance.md", list(true))), done]);
  assert.equal((await ticked.round()).status, "done", ticked.app.goals.get(ticked.id)!.notes);
  assert.equal(ticked.gemini.calls.length, 2, "nothing of this goal's to audit");
});

test("E-1570: the checklist the goal wrote with a shell command still counts, also in a later session, and only that one", async (t) => {
  const k = goalIn(t, [calls("run_command", { command: `write docs/acceptance.md ${list(false, "The totals add up")}` }), done, look(put("outputs/other-goal/acceptance.md", list(false))), done, calls("run_command", { command: `write docs/acceptance.md ${list(true, "The totals add up")}` }), done, look(), look(), look(), { reply: "AUDIT: 0 failed of 1" }]);
  let g = await k.round();
  assert.equal(g.status, "active");
  assert.match(g.notes, /1 of 1 acceptance items[\s\S]*The totals add up/);
  g = await k.round();
  assert.match(g.notes, /1 of 1 acceptance items[\s\S]*The totals add up/, "known from the session before; the copy another goal handed over is not its own");
  g = await k.round();
  assert.deepEqual([g.status, g.audits], ["done", 1], g.notes);
});
