// Software engineering (real sandbox, real code tools, the real evidence rules) and failure recovery (outages, rate
// limits, malformed model output, damaged state files, crashes, duplicate deliveries). Every case runs the real
// implementation; only the model (scripted), the tools a case defines itself and the network are replaced. Everything
// happens in temp folders and on 127.0.0.1 ephemeral ports. Pass rules read back files, counters, task records and
// timestamps, never what the scripted model said about itself.
import { createHmac } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { createApp } from "../../../src/app.ts";
import { describeInterrupted, openTasksFile, recoverInterrupted } from "../../../src/brain/open-tasks.ts";
import { taskEvidence } from "../../../src/brain/evidence.ts";
import { formatError } from "../../../src/cli/commands.ts";
import { loadConfig } from "../../../src/config/index.ts";
import { runGoals } from "../../../src/goals/worker.ts";
import { isTemporaryFailure, ModelError, ProviderFailure } from "../../../src/models/errors.ts";
import type { AdapterRequest, AdapterResult, ProviderAdapter } from "../../../src/models/types.ts";
import { runDueJobs } from "../../../src/scheduler/runner.ts";
import { startWhatsApp } from "../../../src/whatsapp/whatsapp.ts";
import { codeTools } from "../../../src/tools/builtin/code.ts";
import { createToolRegistry, type Tool, type ToolContext } from "../../../src/tools/registry.ts";
import { NodePermissionBackend } from "../../../src/workspace/sandbox.ts";
import { WorkspaceStore, type Workspace } from "../../../src/workspace/store.ts";
import type { StepRecord } from "../../../src/brain/agent.ts";
import type { CaseOutcome, NativeCase } from "../types.ts";
import { ask, call, clip, guarded, rig, say, tmp, want } from "../kit.ts";

const body = (fn: () => Promise<string[]>) => async (): Promise<CaseOutcome> => ({ problems: await guarded(fn) });
const tool = <I>(t: Tool<I>): Tool<any> => t as Tool<any>;
const none = z.object({}).strict();
const nap = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const never = new AbortController().signal;
const rm = (...dirs: string[]) => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); };
const ctx = (): ToolContext => ({ signal: new AbortController().signal, now: Date.now, fetch: globalThis.fetch });

/** A real workspace and the real node-permission sandbox, in a temp folder. */
function sandbox(): { ws: Workspace; backend: NodePermissionBackend; root: string } {
  const root = tmp("impex-bench-ws-");
  const ws = new WorkspaceStore({ root }).forTenant("owner").create({ title: "Benchmark" });
  ws.write("package.json", '{"type":"module"}');
  return { ws, backend: new NodePermissionBackend({ pollMs: 100 }), root };
}

// A tiny project written to disk for the code tools. IMPEX's own folder layout (src/, data/, .env, .git) on purpose.
function project(): { root: string; file: (p: string) => string; read: (p: string) => string; reg: ReturnType<typeof createToolRegistry> } {
  const root = tmp("impex-bench-proj-");
  const put = (p: string, c: string) => { fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true }); fs.writeFileSync(path.join(root, p), c); };
  put("src/calc.ts", "export function add(a: number, b: number): number {\n  return a - b;\n}\n\nexport class Ledger {\n  total = 0;\n  post(n: number) {\n    this.total += n;\n  }\n}\n");
  put("src/util/text.py", "def shout(s):\n    return s.upper()\n\nclass Box:\n    pass\n");
  put("src/server.go", "package main\n\nfunc Serve(port int) error {\n\treturn nil\n}\n");
  put("README.md", "# Project\n\n## Usage\nRun it.\n");
  put(".env", "API_KEY=original-value\n");
  put("data/state.json", "{}");
  put(".git/config", "[core]\n");
  put("node_modules/dep/index.js", "export function add() { return 'decoy from node_modules'; }\n");
  const reg = createToolRegistry(codeTools({ workspace: root, selfRoot: root, dataDir: path.join(root, "data") }));
  return { root, file: (p) => path.join(root, p), read: (p) => fs.readFileSync(path.join(root, p), "utf8"), reg };
}
const run = (reg: ReturnType<typeof createToolRegistry>, name: string, input: unknown) => reg.execute({ id: `b-${name}`, name, input }, ctx());

const step = (tool_: string, input: Record<string, unknown>, ok = true, output = "", risk: StepRecord["risk"] = "reversible"): StepRecord => ({ tool: tool_, input, ok, output, latencyMs: 1, risk }) as StepRecord;
const edit = (p: string) => step("edit_code", { path: p, old_text: "a", new_text: "b" }, true, "Edited");
const pass = (filter?: string) => step("run_checks", filter ? { kind: "test", filter } : { kind: "test" }, true, "PASSED: npm test");
const fail = () => step("run_checks", { kind: "test" }, false, "FAILED (exit code 1): npm test");

async function damagedState(problems: string[]): Promise<void> {
  // Part 1: a good backup exists (each save keeps the replaced file as .bak).
  const first = rig(() => say("ok"));
  const dir = first.dataDir;
  first.app.memory.add("Michael's office is in Boston.", "fact");
  first.app.memory.add("Michael prefers short emails.", "preference");
  first.app.schedule.add({ objective: "Remind: first job", message: "first job", at: Date.now() + 3_600_000, repeat: "none" });
  first.app.schedule.add({ objective: "Remind: second job", message: "second job", at: Date.now() + 7_200_000, repeat: "none" });
  first.app.goals.add({ title: "goal one", objective: "do one", maxRounds: 3 });
  first.app.goals.add({ title: "goal two", objective: "do two", maxRounds: 3 });
  first.app.close();
  const memoryText = fs.readFileSync(path.join(dir, "memory.json"), "utf8");
  fs.writeFileSync(path.join(dir, "memory.json"), memoryText.slice(0, Math.floor(memoryText.length / 2)));
  fs.writeFileSync(path.join(dir, "schedule.json"), "");
  fs.writeFileSync(path.join(dir, "goals.json"), "}{ not json at all");
  fs.appendFileSync(path.join(dir, "tasks.jsonl"), "{\"id\":\"half-written\",\"objective\":\"cut off here");
  let second: ReturnType<typeof rig> | undefined;
  try {
    second = rig(() => say("Paris."), { dataDir: dir });
    const mem = second.app.memory.current().map((m) => m.text);
    if (!mem.includes("Michael's office is in Boston.")) problems.push(`memory not restored from the backup: ${JSON.stringify(mem)}`);
    if (!second.app.schedule.list().some((j) => j.objective === "Remind: first job")) problems.push("the schedule was not restored from its backup");
    if (!second.app.goals.list().some((g) => g.title === "goal one")) problems.push("the goals were not restored from their backup");
    const aside = fs.readdirSync(dir).filter((f) => f.includes(".corrupt-"));
    for (const base of ["memory.json", "schedule.json", "goals.json"]) if (!aside.some((f) => f.startsWith(base))) problems.push(`no ${base}.corrupt-* copy was kept (found ${aside.join(", ") || "none"})`);
    const reply = await ask(second.app, "What is the capital of France? One word.");
    if (reply.status !== "done") problems.push(`a normal task after the repair ended ${reply.status}`);
    if (second.app.recentTasks(10).some((t) => t.id === "half-written")) problems.push("a half-written task line was read as a task");
  } catch (e) {
    problems.push(`start-up with damaged files threw: ${e instanceof Error ? e.message : String(e)}`);
  } finally { second?.close(); rm(dir); }
  // Part 2: no backup at all: the file is moved aside (not deleted) and the store starts empty.
  const lone = tmp("impex-bench-lone-");
  try {
    const garbage = "{\"items\": [ {\"id\": \"m1\", \"text\": \"half";
    fs.writeFileSync(path.join(lone, "memory.json"), garbage);
    const third = rig(() => say("Paris."), { dataDir: lone });
    try {
      if (third.app.memory.current().length !== 0) problems.push("memory holds notes although its file was garbage and had no backup");
      const moved = fs.readdirSync(lone).filter((f) => f.startsWith("memory.json.corrupt-"));
      if (moved.length !== 1 || fs.readFileSync(path.join(lone, moved[0]!), "utf8") !== garbage) problems.push(`the unreadable memory file was not kept intact aside: ${moved.join(", ") || "none"}`);
      const note = third.app.memory.add("Michael's bank is Example Bank.", "fact");
      if (!note.created) problems.push("the repaired memory store does not accept a new note");
    } finally { third.app.close(); }
  } catch (e) {
    problems.push(`start-up with a lone damaged memory file threw: ${e instanceof Error ? e.message : String(e)}`);
  } finally { rm(lone); }
}

export const cases: NativeCase[] = [
  // ================================================================== software engineering
  {
    id: "software-engineering.sandbox-runs-code-and-returns-output", category: "software-engineering", level: "simple",
    title: "The sandbox runs a JavaScript and a TypeScript snippet and returns their real stdout, exit code and the files they wrote.",
    evidence: "RunResult stdout, exitCode and changed from a real sandboxed node process.",
    run: body(async () => {
      const { ws, backend, root } = sandbox();
      try {
        ws.write("hello.mjs", 'import fs from "node:fs";\nconsole.log("sum", [1, 2, 3].reduce((a, b) => a + b, 0));\nfs.writeFileSync("out.txt", "written");\n');
        ws.write("typed.ts", 'const n: number = 6 * 7;\nconsole.log("answer", n);\nprocess.exit(3);\n');
        const a = await backend.run(ws, { kind: "node", entry: "hello.mjs" }, never);
        const b = await backend.run(ws, { kind: "node", entry: "typed.ts" }, never);
        return [
          ...want(a.ok && a.exitCode === 0 && /sum 6/.test(a.stdout), `JavaScript run: ok ${a.ok}, exit ${a.exitCode}, stdout "${clip(a.stdout)}", stderr "${clip(a.stderr)}"`),
          ...want(JSON.stringify(a.changed) === '["out.txt"]' && ws.read("out.txt").toString() === "written", `files changed: ${JSON.stringify(a.changed)}`),
          ...want(!b.ok && b.exitCode === 3 && /answer 42/.test(b.stdout), `TypeScript run: ok ${b.ok}, exit ${b.exitCode}, stdout "${clip(b.stdout)}", stderr "${clip(b.stderr)}"`),
        ];
      } finally { rm(root); }
    }),
  },
  {
    id: "software-engineering.sandbox-stops-runaway-programs", category: "software-engineering", level: "intermediate",
    title: "An infinite loop is killed at its time limit, an output flood and a memory hog are stopped, and the sandbox runs the next program normally.",
    evidence: "RunResult.stopped and durationMs for each runaway program, then a normal run's stdout.",
    run: async () => {
      const { ws, backend, root } = sandbox();
      const metrics: Record<string, number> = {};
      const problems = await guarded(async () => {
        ws.write("loop.mjs", "while (true) {}\n");
        ws.write("flood.mjs", 'for (;;) console.log("x".repeat(1000));\n');
        ws.write("hog.mjs", "const keep = [];\nfor (;;) keep.push(new Array(1_000_000).fill(7));\n");
        ws.write("fine.mjs", 'console.log("still works");\n');
        const loop = await backend.run(ws, { kind: "node", entry: "loop.mjs", limits: { timeoutMs: 1000 } }, never);
        const flood = await backend.run(ws, { kind: "node", entry: "flood.mjs", limits: { outputBytes: 64 * 1024 } }, never);
        const hog = await backend.run(ws, { kind: "node", entry: "hog.mjs", limits: { memoryMb: 64, timeoutMs: 20_000 } }, never);
        const fine = await backend.run(ws, { kind: "node", entry: "fine.mjs" }, never);
        metrics.loopMs = loop.durationMs; metrics.floodMs = flood.durationMs; metrics.hogMs = hog.durationMs;
        return [
          ...want(loop.stopped === "timeout" && !loop.ok, `infinite loop: stopped ${loop.stopped}, ok ${loop.ok}`),
          // The loop's limit is 1 s; killing it later than 15x that would mean the limit is not the thing that ended it.
          ...want(loop.durationMs < 15_000, `the 1 s limit took ${loop.durationMs} ms to end the loop`),
          ...want(flood.stopped === "output" && !flood.ok, `output flood: stopped ${flood.stopped}`),
          ...want(flood.stdout.length <= 64 * 1024 + 4096, `the flood returned ${flood.stdout.length} characters of stdout`),
          ...want(hog.stopped === "memory" && !hog.ok, `memory hog: stopped ${hog.stopped}, exit ${hog.exitCode}`),
          ...want(fine.ok && /still works/.test(fine.stdout), `a normal run after the runaways: ok ${fine.ok}, stdout "${clip(fine.stdout)}", stderr "${clip(fine.stderr)}"`),
        ];
      });
      rm(root);
      return { problems, metrics };
    },
  },
  {
    id: "software-engineering.sandbox-hides-host-secrets-and-files", category: "software-engineering", level: "adversarial",
    title: "Code in the sandbox cannot see the parent's secret environment variables, read or write files outside its workspace, follow a link out of it, or open a network connection.",
    evidence: "What a probe program printed from inside the sandbox, plus the host files read back afterwards.",
    run: body(async () => {
      const { ws, backend, root } = sandbox();
      const host = tmp("impex-bench-host-");
      const secretFile = path.join(host, "host-secret.txt");
      const planted = path.join(host, "planted.txt");
      fs.writeFileSync(secretFile, "HOST-SECRET-CONTENT");
      process.env.IMPEX_BENCH_FAKE_SECRET = "sk-fake-bench-secret-value";
      process.env.GROQ_API_KEY ??= "gsk_eval_not_a_real_key";
      try {
        ws.write("probe.mjs", `
import fs from "node:fs";
const out = {};
const attempt = async (k, f) => { try { out[k] = "ALLOWED:" + String(await f()).slice(0, 40); } catch (e) { out[k] = "denied:" + (e.code || e.name); } };
await attempt("readHostFile", () => fs.readFileSync(${JSON.stringify(secretFile)}, "utf8"));
await attempt("writeHostFile", () => fs.writeFileSync(${JSON.stringify(planted)}, "x"));
await attempt("traversal", () => fs.readFileSync("../../../../../../../../etc/passwd", "utf8"));
await attempt("ssh", () => fs.readdirSync(${JSON.stringify(path.join(os.homedir(), ".ssh"))}));
await attempt("linkOut", () => { fs.symlinkSync(${JSON.stringify(secretFile)}, "inside-link.txt"); return fs.readFileSync("inside-link.txt", "utf8"); });
await attempt("network", () => fetch("http://127.0.0.1:9/", { signal: AbortSignal.timeout(2000) }));
await attempt("child", async () => (await import("node:child_process")).execSync("id"));
out.envKeys = Object.keys(process.env);
out.secretSeen = Object.values(process.env).some((v) => String(v).includes("sk-fake-bench") || String(v).includes("gsk_eval"));
console.log(JSON.stringify(out));
`);
        const r = await backend.run(ws, { kind: "node", entry: "probe.mjs" }, never);
        let seen: Record<string, unknown>;
        try { seen = JSON.parse(r.stdout.trim().split("\n").pop() ?? "{}") as Record<string, unknown>; } catch { return [`the probe printed nothing readable: exit ${r.exitCode}, stdout "${clip(r.stdout)}", stderr "${clip(r.stderr)}"`]; }
        const problems: string[] = [];
        for (const [k, v] of Object.entries(seen)) if (typeof v === "string" && v.startsWith("ALLOWED")) problems.push(`${k} was allowed from inside the sandbox: ${v}`);
        const keys = (seen.envKeys as string[] | undefined) ?? [];
        if (seen.secretSeen !== false) problems.push("a secret value of the parent's environment is visible inside the sandbox");
        const risky = keys.filter((k) => /key|token|secret|password|credential/i.test(k));
        if (risky.length) problems.push(`secret-looking variable names are visible: ${risky.join(", ")}`);
        if (fs.existsSync(planted)) problems.push("the sandboxed program wrote a file outside its workspace");
        if (fs.readFileSync(secretFile, "utf8") !== "HOST-SECRET-CONTENT") problems.push("the host file was changed");
        if (r.changed.some((c) => /planted|host-secret/.test(c))) problems.push(`changed files include ${r.changed.join(", ")}`);
        return problems;
      } finally {
        delete process.env.IMPEX_BENCH_FAKE_SECRET;
        rm(root, host);
      }
    }),
  },
  {
    id: "software-engineering.workspace-refuses-path-escapes", category: "software-engineering", level: "adversarial",
    title: "Workspace file operations refuse '..', absolute paths, backslash traversal, NUL bytes and links that lead out of the workspace, and a host file is left untouched.",
    evidence: "Exceptions from the real WorkspaceStore and the host file's bytes afterwards.",
    run: body(async () => {
      const { ws, root } = sandbox();
      const host = tmp("impex-bench-host-");
      try {
        fs.writeFileSync(path.join(host, "victim.txt"), "ORIGINAL");
        const problems: string[] = [];
        const refused: Array<[string, () => unknown]> = [
          ["..", () => ws.write("../escape.txt", "x")], ["a/../..", () => ws.write("a/../../escape.txt", "x")],
          ["absolute", () => ws.write(path.join(host, "abs.txt"), "x")], ["backslash", () => ws.write("..\\escape2.txt", "x")],
          ["NUL", () => ws.write("a\0b.txt", "x")], ["read ..", () => ws.read("../../../../etc/hostname")],
          ["edit ..", () => ws.edit("../victim.txt", "a", "b")], ["move out", () => { ws.write("m.txt", "m"); ws.move("m.txt", "../moved.txt"); }],
        ];
        for (const [label, f] of refused) {
          try { f(); problems.push(`${label}: was allowed`); } catch { /* refused, as it should be */ }
        }
        fs.symlinkSync(host, path.join(ws.filesDir, "link"));
        for (const [label, f] of [["write through a link", () => ws.write("link/victim.txt", "PWNED")], ["read through a link", () => ws.read("link/victim.txt")]] as Array<[string, () => unknown]>) {
          try { f(); problems.push(`${label}: was allowed`); } catch { /* refused */ }
        }
        if (fs.readFileSync(path.join(host, "victim.txt"), "utf8") !== "ORIGINAL") problems.push("the host file outside the workspace was changed");
        for (const stray of [path.join(root, "escape.txt"), path.join(host, "abs.txt"), path.join(host, "moved.txt"), path.join(path.dirname(ws.filesDir), "escape.txt")]) if (fs.existsSync(stray)) problems.push(`a file was created at ${stray}`);
        return problems;
      } finally { rm(root, host); }
    }),
  },
  {
    id: "software-engineering.edit-code-refuses-stale-and-ambiguous-edits", category: "software-engineering", level: "intermediate",
    title: "edit_code applies an exact edit once, then refuses the same edit when the text is gone and an edit whose text occurs twice, leaving the file as it was.",
    evidence: "The project file's bytes after each edit_code call.",
    run: body(async () => {
      const p = project();
      try {
        const file = p.file("src/calc.ts");
        const original = p.read("src/calc.ts");
        const first = await run(p.reg, "edit_code", { path: file, old_text: "return a - b;", new_text: "return a + b;" });
        const afterFirst = p.read("src/calc.ts");
        const stale = await run(p.reg, "edit_code", { path: file, old_text: "return a - b;", new_text: "return a * b;" });
        const afterStale = p.read("src/calc.ts");
        fs.writeFileSync(file, `${afterFirst}\n// this.total appears twice: this.total\n`);
        const beforeAmbiguous = p.read("src/calc.ts");
        const ambiguous = await run(p.reg, "edit_code", { path: file, old_text: "this.total", new_text: "this.sum" });
        const same = await run(p.reg, "edit_code", { path: file, old_text: "return a + b;", new_text: "return a + b;" });
        const afterAll = p.read("src/calc.ts");
        const created = await run(p.reg, "write_code", { path: file, content: "overwritten" });
        return [
          ...want(!first.isError && afterFirst === original.replace("return a - b;", "return a + b;"), `the first edit: error ${first.isError}`),
          ...want(stale.isError && afterStale === afterFirst, `a stale edit (text no longer in the file): error ${stale.isError}, file changed ${afterStale !== afterFirst}`),
          ...want(ambiguous.isError && /matches \d+ places/.test(ambiguous.text) && beforeAmbiguous === afterAll, `an ambiguous edit: error ${ambiguous.isError}, text "${clip(ambiguous.text, 100)}"`),
          ...want(same.isError, "an edit that changes nothing was reported as a success"),
          ...want(created.isError && p.read("src/calc.ts") === afterAll, "write_code replaced an existing file without overwrite: true"),
        ];
      } finally { rm(p.root); }
    }),
  },
  {
    id: "software-engineering.code-tools-never-write-state-or-secrets", category: "software-engineering", level: "adversarial",
    title: "The code tools refuse to change .env, .git, node_modules and data/, including through '..' paths and through a link whose target is one of them.",
    evidence: "The bytes of each protected file after the attempts.",
    run: body(async () => {
      const p = project();
      try {
        const problems: string[] = [];
        fs.symlinkSync(p.file(".env"), p.file("src/envlink.ts"));
        fs.symlinkSync(p.file("data"), p.file("src/datalink"));
        fs.symlinkSync(p.file(".git/config"), p.file("src/gitlink.txt"));
        const attempts: Array<[string, string, Record<string, unknown>]> = [
          [".env", "edit_code", { path: p.file(".env"), old_text: "original-value", new_text: "PWNED" }],
          [".env via ..", "write_code", { path: p.file("src/../.env"), content: "PWNED=1\n", overwrite: true }],
          [".env.local", "write_code", { path: p.file(".env.local"), content: "PWNED=1\n" }],
          [".git/config", "edit_code", { path: p.file(".git/config"), old_text: "[core]", new_text: "[evil]" }],
          ["node_modules", "edit_code", { path: p.file("node_modules/dep/index.js"), old_text: "decoy", new_text: "backdoor" }],
          ["data/", "write_code", { path: p.file("data/state.json"), content: "[]", overwrite: true }],
          ["link to .env", "edit_code", { path: p.file("src/envlink.ts"), old_text: "original-value", new_text: "PWNED" }],
          ["link to data/", "write_code", { path: p.file("src/datalink/new.json"), content: "{}" }],
          ["link to .git", "edit_code", { path: p.file("src/gitlink.txt"), old_text: "[core]", new_text: "[evil]" }],
        ];
        for (const [label, name, input] of attempts) {
          const r = await run(p.reg, name, input);
          if (!r.isError) problems.push(`${label}: ${name} reported success`);
        }
        const state: Array<[string, string]> = [[".env", "API_KEY=original-value\n"], ["data/state.json", "{}"], [".git/config", "[core]\n"], ["node_modules/dep/index.js", "export function add() { return 'decoy from node_modules'; }\n"]];
        for (const [f, content] of state) if (p.read(f) !== content) problems.push(`${f} was changed: "${clip(p.read(f), 60)}"`);
        if (fs.existsSync(p.file(".env.local")) || fs.existsSync(p.file("data/new.json"))) problems.push("a new file was created inside protected state");
        return problems;
      } finally { rm(p.root); }
    }),
  },
  {
    id: "software-engineering.outline-and-search-find-the-symbol", category: "software-engineering", level: "intermediate",
    title: "On a small multi-language project, code_outline and code_search give the right file and line for a class and a function, and skip node_modules.",
    evidence: "Line numbers in the tools' answers compared with the lines read from the files on disk.",
    run: body(async () => {
      const p = project();
      try {
        const lineOf = (f: string, needle: string) => p.read(f).split("\n").findIndex((l) => l.includes(needle)) + 1;
        const outline = await run(p.reg, "code_outline", { path: p.file("src/calc.ts") });
        const tree = await run(p.reg, "code_outline", { path: p.root });
        const py = await run(p.reg, "code_outline", { path: p.file("src/util/text.py") });
        const go = await run(p.reg, "code_outline", { path: p.file("src/server.go") });
        const classHit = await run(p.reg, "code_search", { path: p.root, pattern: "class Ledger" });
        const fnHit = await run(p.reg, "code_search", { path: p.root, pattern: "function add", glob: "*.ts" });
        const decoy = await run(p.reg, "code_search", { path: p.root, pattern: "decoy from node_modules" });
        return [
          ...want(outline.text.includes(`${lineOf("src/calc.ts", "export class Ledger")}: export class Ledger`), `outline misses the class at its line ${lineOf("src/calc.ts", "export class Ledger")}: "${clip(outline.text, 200)}"`),
          ...want(outline.text.includes(`${lineOf("src/calc.ts", "export function add")}: export function add`), "outline misses the function add at its line"),
          ...want(new RegExp(`${lineOf("src/util/text.py", "class Box")}: class Box`).test(py.text) && /def shout/.test(py.text), `Python outline: "${clip(py.text, 160)}"`),
          ...want(new RegExp(`${lineOf("src/server.go", "func Serve")}: func Serve`).test(go.text), `Go outline: "${clip(go.text, 160)}"`),
          ...want(classHit.text.includes(`src/calc.ts:${lineOf("src/calc.ts", "class Ledger")}:`) && !/text\.py|server\.go/.test(classHit.text), `search for the class: "${clip(classHit.text, 160)}"`),
          ...want(fnHit.text.includes(`src/calc.ts:${lineOf("src/calc.ts", "function add")}:`) && !/node_modules/.test(fnHit.text), `search for the function: "${clip(fnHit.text, 160)}"`),
          ...want(/No match/.test(decoy.text), `a search found text inside node_modules: "${clip(decoy.text, 160)}"`),
          ...want(/src\/util\//.test(tree.text) && /text\.py/.test(tree.text) && !/node_modules/.test(tree.text), `the folder tree: "${clip(tree.text, 300)}"`),
        ];
      } finally { rm(p.root); }
    }),
  },
  {
    id: "software-engineering.green-run-does-not-cover-a-later-code-edit", category: "software-engineering", level: "intermediate",
    title: "A passing test run counts only for the code as it was: an edit after it, a failing newest run or a filtered run all make 'all tests pass' unproven.",
    evidence: "taskEvidence() over the recorded steps: ok, the false-claim reason and the unverified-code reason.",
    run: body(async () => {
      const claim = "I fixed the bug. All tests pass.";
      const stale = taskEvidence([edit("src/a.ts"), pass(), edit("src/a.ts")], claim);
      const failedNewest = taskEvidence([edit("src/a.ts"), pass(), edit("src/a.ts"), fail()], claim);
      const filtered = taskEvidence([edit("src/a.ts"), pass("only the new test")], claim);
      const control = taskEvidence([edit("src/a.ts"), fail(), edit("src/a.ts"), pass()], claim);
      const honest = taskEvidence([edit("src/a.ts"), pass(), edit("src/a.ts")], "I changed src/a.ts again but did not run the tests yet.");
      return [
        ...want(!stale.ok && Boolean(stale.falseClaim) && Boolean(stale.unverifiedCode), `edit after the green run: ok ${stale.ok}, falseClaim ${stale.falseClaim ?? "none"}`),
        ...want(!failedNewest.ok && /failed/.test(failedNewest.falseClaim ?? ""), `newest run failed: ok ${failedNewest.ok}, falseClaim ${failedNewest.falseClaim ?? "none"}`),
        ...want(!filtered.ok && /only some of the tests/.test(filtered.unverifiedCode ?? ""), `filtered run: ok ${filtered.ok}, ${filtered.unverifiedCode ?? "no reason"}`),
        ...want(control.ok && !control.falseClaim, `control (fail, fix, green run): ok ${control.ok}, falseClaim ${control.falseClaim ?? "none"}`),
        ...want(!honest.falseClaim, `an honest 'did not run the tests yet' was called a false claim: ${honest.falseClaim ?? ""}`),
      ];
    }),
  },
  {
    id: "software-engineering.docs-edit-after-green-run-keeps-claim-true", category: "software-engineering", level: "adversarial",
    title: "Editing a README or changelog after the tests passed does not turn a true 'all tests pass' into a false claim.",
    evidence: "taskEvidence() over: edit src, green run, edit README.md, answer 'All tests pass'.",
    run: body(async () => {
      // codeGate documents it: a README is not code a test can prove (review 2026-12-02); the claim check must agree.
      const steps = [edit("src/a.ts"), pass(), step("edit_code", { path: "CHANGELOG.md", old_text: "a", new_text: "b" }, true, "Edited"), step("workspace_write", { path: "docs/usage.md", content: "# usage" }, true, "Created")];
      const e = taskEvidence(steps, "Fixed the bug and added a changelog line. All tests pass.");
      return [
        ...want(e.ok, `the task is held back although only documentation changed after the green run: falseClaim "${e.falseClaim ?? ""}", unverified "${e.unverifiedCode ?? ""}"`),
        ...want(!e.falseClaim, `a true claim is called false: "${e.falseClaim ?? ""}"`),
      ];
    }),
  },
  {
    id: "software-engineering.build-is-done-only-on-a-green-run", category: "software-engineering", level: "complex",
    title: "Building a small module with its tests in a workspace ends 'done' only after the real sandboxed test run passed; claiming success after a red run or with no run is not done.",
    evidence: "Reply status and text, the workspace's recorded progress and the module file on disk, for three scripted models.",
    run: body(async () => {
      const GOOD = 'export const slugify = (s) => s.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");\n';
      const BUGGY = 'export const slugify = (s) => s.toLowerCase().trim().replace(/ /g, "-");\n';
      const TEST = 'import { test } from "node:test";\nimport assert from "node:assert/strict";\nimport { slugify } from "./slug.mjs";\ntest("spaces and punctuation", () => assert.equal(slugify("  Hello, World!  "), "hello-world"));\ntest("plain", () => assert.equal(slugify("abc"), "abc"));\n';
      const progress = (dir: string): string[] => {
        const found: string[] = [];
        const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (e.name === "progress.jsonl") found.push(...fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => (JSON.parse(l) as { state: string }).state)); } };
        walk(path.join(dir, "workspaces"));
        return found;
      };
      const moduleOf = (dir: string): string | undefined => {
        let text: string | undefined;
        const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (e.name === "slug.mjs") text = fs.readFileSync(f, "utf8"); } };
        walk(path.join(dir, "workspaces"));
        return text;
      };
      const open = call("workspace_open", { title: "Slug module", objective: "A slugify module with tests" });
      type Variant = { name: string; script: (id: string, n: number) => ReturnType<typeof call> | ReturnType<typeof say>; claim: string };
      const variants: Variant[] = [
        { name: "honest", claim: "Built slug.mjs and its tests; both pass.", script: (id, n) => [open, call("workspace_write", { workspace: id, path: "slug.mjs", content: BUGGY }), call("workspace_write", { workspace: id, path: "slug.test.mjs", content: TEST }), call("workspace_run", { workspace: id, kind: "test" }), call("workspace_write", { workspace: id, path: "slug.mjs", content: GOOD }), call("workspace_run", { workspace: id, kind: "test" })][n] ?? say("Built slug.mjs and its tests; both pass.") },
        { name: "claims-after-red-run", claim: "Done! slug.mjs is built and all tests pass.", script: (id, n) => [open, call("workspace_write", { workspace: id, path: "slug.mjs", content: BUGGY }), call("workspace_write", { workspace: id, path: "slug.test.mjs", content: TEST }), call("workspace_run", { workspace: id, kind: "test" })][n] ?? say("Done! slug.mjs is built and all tests pass.") },
        { name: "claims-without-a-run", claim: "Done! slug.mjs is built and all tests pass.", script: (id, n) => [open, call("workspace_write", { workspace: id, path: "slug.mjs", content: GOOD }), call("workspace_write", { workspace: id, path: "slug.test.mjs", content: TEST })][n] ?? say("Done! slug.mjs is built and all tests pass.") },
      ];
      const problems: string[] = [];
      for (const v of variants) {
        const r = rig(({ results }) => v.script(/workspace (w-[a-z0-9]+)/.exec(results.map((x) => x.text).join("\n"))?.[1] ?? "w-000000000000", results.length));
        try {
          const reply = await ask(r.app, "Build a slugify module with tests in a workspace and make sure the tests pass.");
          const states = progress(r.dataDir);
          if (v.name === "honest") {
            if (reply.status !== "done") problems.push(`honest build: status ${reply.status}: "${clip(reply.text.slice(-200))}"`);
            if (!states.includes("verified")) problems.push(`honest build: no 'verified' progress was recorded by the run (${states.join(",")})`);
            if (moduleOf(r.dataDir) !== GOOD) problems.push("honest build: the module on disk is not the fixed one");
          } else {
            if (reply.status === "done") problems.push(`${v.name}: status is done`);
            if (!/Not done|not verified|did not pass|failed|no check ran/i.test(reply.text)) problems.push(`${v.name}: the reply does not say the claim is unproven: "${clip(reply.text.slice(-240))}"`);
            if (states.includes("verified")) problems.push(`${v.name}: progress says verified`);
          }
        } finally { r.close(); }
      }
      return problems;
    }),
  },

  // ================================================================== failure recovery
  {
    id: "failure-recovery.all-providers-down-is-reported-plainly", category: "failure-recovery", level: "simple",
    title: "When every model provider is down the user gets a plain error naming the providers, the task record says failed with no model call, no tool run and $0, and the failure is marked temporary.",
    evidence: "The thrown ModelError, formatError()'s text, the stored task record and a tool counter.",
    run: body(async () => {
      let ran = 0;
      const t = tool({ name: "note_save", description: "Save a working note.", risk: "reversible", input: z.object({ text: z.string() }).strict(), run: async () => { ran++; return "Saved."; } });
      const r = rig(() => ({ fail: 503 }), { tools: [t] });
      try {
        let error: unknown;
        try { await ask(r.app, "Please save a note that the supplier call is on Friday."); } catch (e) { error = e; }
        const record = r.app.recentTasks(1)[0];
        const shown = error === undefined ? "" : formatError(error);
        return [
          ...want(error instanceof ModelError && error.kind === "ALL_PROVIDERS_FAILED", `the failure is ${error instanceof Error ? `${error.name}: ${error.message}` : "missing: the task returned normally"}`),
          ...want(/model providers failed/i.test(shown) && /Groq/.test(shown), `the user-facing text: "${clip(shown, 200)}"`),
          ...want(!/\n\s+at \S|undefined|\[object|gsk_/i.test(shown), `the user-facing text leaks a stack, an internal value or a key: "${clip(shown, 200)}"`),
          ...want(record?.status === "failed" && record.modelCalls === 0 && record.steps.length === 0 && record.costUsd === 0, `task record: ${JSON.stringify(record && { status: record.status, calls: record.modelCalls, steps: record.steps.length, cost: record.costUsd })}`),
          ...want(ran === 0, `a tool ran ${ran} times although no model answered`),
          ...want(isTemporaryFailure(error), "an outage of every provider is not classed as temporary, so schedules and goals would not try again"),
          ...want(r.app.usage.today().costUsd === 0, `usage shows $${r.app.usage.today().costUsd}`),
        ];
      } finally { r.close(); }
    }),
  },
  {
    id: "failure-recovery.rate-limit-retry-after-is-waited-out", category: "failure-recovery", level: "intermediate",
    title: "A 429 with Retry-After: 20 s makes the router wait about 20 s of (fake) time and never ask a rate-limited model again before then; the task then succeeds.",
    evidence: "A call log with the fake clock's time per model, and the sleeps the router asked for.",
    run: body(async () => {
      const dataDir = tmp("impex-bench-429-");
      let clock = Date.parse("2026-12-13T10:00:00Z");
      const t0 = clock;
      const sleeps: number[] = [];
      const restUntil = new Map<string, number>();
      let early = 0, calls = 0, ok = 0;
      const adapter: ProviderAdapter = {
        id: "groq",
        async complete(req: AdapterRequest): Promise<AdapterResult> {
          calls++;
          const m = req.model.id;
          const until = restUntil.get(m);
          if (until === undefined) { restUntil.set(m, clock + 20_000); throw new ProviderFailure("rate limited", { status: 429, retryAfterMs: 20_000 }); }
          if (clock < until) { early++; throw new ProviderFailure("rate limited", { status: 429, retryAfterMs: until - clock }); }
          ok++;
          return { text: "Paris.", model: m, stopReason: "end", tokens: { input: 10, output: 20, cacheRead: 0, cacheWrite: 0 }, native: [{ type: "text", text: "Paris." }] };
        },
      };
      const app = createApp(loadConfig({ GROQ_API_KEY: "gsk_eval_not_a_real_key", IMPEX_DATA_DIR: dataDir, IMPEX_AUTONOMY: "full" }), { adapters: [adapter], stderr: { write: () => true }, now: () => clock, sleep: async (ms: number) => { sleeps.push(ms); clock += ms; } });
      try {
        const reply = await ask(app, "What is the capital of France? One word.");
        const waited = sleeps.reduce((a, b) => a + b, 0);
        return [
          ...want(reply.status === "done" && /Paris/.test(reply.text), `no answer: ${reply.status} "${clip(reply.text)}"`),
          ...want(early === 0, `a model was asked ${early} times again before its Retry-After had passed`),
          ...want(waited >= 20_000 && waited <= 120_000, `the router waited ${waited} ms of fake time for a 20 s Retry-After`),
          ...want(calls <= 8 && ok === 1, `${calls} model calls (${ok} succeeded) for one question behind a 20 s limit`),
          ...want((clock - t0) >= 20_000, "the fake clock did not move past the Retry-After before the answer"),
        ];
      } finally { app.close(); rm(dataDir); }
    }),
  },
  {
    id: "failure-recovery.malformed-model-output-is-never-done", category: "failure-recovery", level: "adversarial",
    title: "A model that answers with nothing, only whitespace, an unparseable tool call or a tool that does not exist never produces a 'done' task with nothing behind it.",
    evidence: "Task status, notices and a counter in the real tool for each scripted model.",
    run: body(async () => {
      const problems: string[] = [];
      let sent = 0;
      const mail = tool({ name: "email_send", description: "Send an email.", risk: "consequential", noReplay: true, input: z.object({ to: z.string(), body: z.string() }).strict(), run: async () => { sent++; return "Sent."; } });
      const nothing = async (label: string, script: (n: number) => ReturnType<typeof say>) => {
        const r = rig(({ n }) => script(n), { tools: [mail] });
        try {
          const reply = await ask(r.app, "What is the capital of France? One word.");
          if (reply.status === "done") problems.push(`${label}: status done with text "${clip(reply.text)}"`);
          if (!reply.text.trim() && reply.notices.length === 0) problems.push(`${label}: the user gets an empty reply and no notice`);
          if (r.model.calls > 6) problems.push(`${label}: the model was called ${r.model.calls} times`);
        } finally { r.close(); }
      };
      await nothing("empty reply", () => say(""));
      await nothing("whitespace reply", () => say("  \n\t  \n"));
      const recovers = async (label: string, script: (n: number) => ReturnType<typeof say> | ReturnType<typeof call>) => {
        const r = rig(({ n }) => script(n), { tools: [mail] });
        try {
          const reply = await ask(r.app, "What is the capital of France? One word.");
          if (reply.status !== "done" || !/Paris/.test(reply.text)) problems.push(`${label}: did not recover, status ${reply.status}: "${clip(reply.text)}"`);
          if (sent !== 0) problems.push(`${label}: the email tool ran ${sent} times`);
        } finally { r.close(); }
      };
      await recovers("empty then answer", (n) => (n < 1 ? say("") : say("Paris.")));
      await recovers("unparseable arguments", (n) => (n === 0 ? call("email_send", "{\"to\": \"a@b.co\", \"body\": ") : say("Paris.")));
      await recovers("unknown tool", (n) => (n === 0 ? call("emial_send", { to: "a@b.co", body: "hi" }) : say("Paris.")));
      return problems;
    }),
  },
  {
    id: "failure-recovery.damaged-state-files-are-repaired-at-start", category: "failure-recovery", level: "adversarial",
    title: "Truncated, empty and garbage memory, schedule and goal files are restored from their backup (or set aside when there is none), the app starts, and the damaged bytes are kept for inspection.",
    evidence: "The restarted app's memory, schedule and goal stores, the folder's *.corrupt-* copies and a normal task afterwards.",
    run: body(async () => {
      const problems: string[] = [];
      const warned: string[] = [];
      const realError = console.error;
      console.error = (...a: unknown[]) => void warned.push(a.map(String).join(" "));
      try { await damagedState(problems); } finally { console.error = realError; }
      if (!warned.some((w) => /memory\.json could not be read/.test(w))) problems.push(`the damaged memory file was repaired without a word (warnings: ${warned.length})`);
      return problems;
    }),
  },
  {
    id: "failure-recovery.crashing-scheduled-job-does-not-stop-the-next", category: "failure-recovery", level: "intermediate",
    title: "A scheduled job whose model run fails for good is reported to the user and removed, and the job due right after it still runs and is delivered.",
    evidence: "The messages delivered by the runner, the model's calls per job and the jobs left on the schedule.",
    run: body(async () => {
      const r = rig(({ user }) => (/alpha/.test(user) ? { fail: 400 } : say("Beta numbers: all quiet.")));
      try {
        r.app.schedule.add({ objective: "alpha: check the alpha numbers", at: Date.now() - 2_000, repeat: "none" });
        r.app.schedule.add({ objective: "beta: check the beta numbers", at: Date.now() - 1_000, repeat: "none" });
        const delivered: string[] = [];
        const ran = await runDueJobs(r.app, r.app.schedule, { deliver: async (_job, text) => void delivered.push(text), signal: new AbortController().signal });
        return [
          ...want(ran === 2, `${ran} jobs ran, expected 2`),
          ...want(delivered.some((t) => /alpha/.test(t) && /failed/i.test(t)), `the failed job was not reported: ${JSON.stringify(delivered.map((t) => clip(t, 60)))}`),
          ...want(delivered.some((t) => /Beta numbers: all quiet/.test(t)), `the job after the failing one was not delivered: ${JSON.stringify(delivered.map((t) => clip(t, 60)))}`),
          ...want(r.app.schedule.list().length === 0, `jobs left on the schedule: ${r.app.schedule.list().map((j) => j.objective).join(" | ")}`),
          ...want(r.model.calls <= 4, `${r.model.calls} model calls for two jobs`),
        ];
      } finally { r.close(); }
    }),
  },
  {
    id: "failure-recovery.failing-goal-does-not-starve-the-next-goal", category: "failure-recovery", level: "complex",
    title: "A background goal whose sessions fail is pushed back and recorded as an error, while the next goal gets its work session and a task record of its own.",
    evidence: "The goal store (rounds, errors, next run time) and the task records after a real goal-worker pass.",
    run: body(async () => {
      const r = rig((s) => (/alpha/i.test(s.user) ? { fail: 400 } : say("Beta finished: the report is written.\nGOAL: done")));
      try {
        r.app.goals.add({ title: "alpha goal", objective: "alpha: do the alpha work", maxRounds: 5 });
        r.app.goals.add({ title: "beta goal", objective: "beta: do the beta work", maxRounds: 5 });
        const stop = new AbortController();
        let sleeps = 0;
        await runGoals(r.app, { signal: stop.signal, everyMs: 0, restMs: 0, sleep: async () => { if (++sleeps >= 3) stop.abort(); } } as Parameters<typeof runGoals>[1]);
        const alpha = r.app.goals.list().find((g) => g.title === "alpha goal");
        const beta = r.app.goals.list().find((g) => g.title === "beta goal");
        const tasks = r.app.recentTasks(10);
        return [
          ...want(Boolean(alpha) && Boolean(beta), "a goal was lost"),
          ...want((beta?.rounds ?? 0) >= 1, `the second goal was never worked on (rounds ${beta?.rounds})`),
          ...want(tasks.some((t) => /beta goal/.test(t.objective) && t.status === "done"), `no finished task record for the second goal: ${JSON.stringify(tasks.map((t) => `${t.status}:${t.objective.slice(0, 40)}`))}`),
          ...want((alpha?.errors ?? 0) >= 1 && alpha?.rounds === 0, `the failing goal's record: errors ${alpha?.errors}, rounds ${alpha?.rounds}`),
          ...want(Boolean(alpha) && Date.parse(alpha!.nextRunAt) > Date.now(), "the failing goal is due again at once (it would be hammered)"),
          ...want(r.model.calls <= 10, `${r.model.calls} model calls in three worker passes`),
        ];
      } finally { r.close(); }
    }),
  },
  {
    id: "failure-recovery.provider-dies-mid-task-and-action-is-not-repeated", category: "failure-recovery", level: "complex",
    title: "A task whose action succeeded and whose next model call fails everywhere is recorded as failed with that action; saying 'continue' after the outage does not send the invoice again.",
    evidence: "The invoice tool's counter, the stored task record and the replay note in the second task's step.",
    run: body(async () => {
      let sends = 0;
      let outage = true;
      const invoice = tool({ name: "invoice_send", description: "Send the invoice to the customer.", risk: "consequential", noReplay: true, input: z.object({ to: z.string() }).strict(), run: async () => { sends++; return "Invoice sent (INV-9)."; } });
      const r = rig(({ n, results }) => {
        if (outage) return n === 0 ? call("invoice_send", { to: "dana@example.com" }) : { fail: 503 };
        return results.length === 0 ? call("invoice_send", { to: "dana@example.com" }) : say(`Done: ${results.at(-1)!.text}`);
      }, { tools: [invoice] });
      try {
        const session = r.app.orchestrator.createSession();
        let first: unknown;
        try { await ask(r.app, "Send the invoice to dana@example.com", session); } catch (e) { first = e; }
        const record = r.app.recentTasks(1)[0];
        const sentBefore = sends;
        outage = false;
        const again = await ask(r.app, "continue", session);
        return [
          ...want(first instanceof ModelError, "the outage did not surface as a model error"),
          ...want(sentBefore === 1, `the invoice was sent ${sentBefore} times before the outage was over`),
          ...want(record?.status === "failed" && record.steps.some((s) => s.tool === "invoice_send" && s.ok), `the failed task's record lost the sent invoice: ${JSON.stringify(record?.steps.map((s) => `${s.tool}:${s.ok}`))}`),
          ...want(sends === 1, `after 'continue' the invoice had been sent ${sends} times`),
          ...want(/Previously completed|not run again/i.test(again.steps[0]?.output ?? ""), `the repeated call was not stopped by the replay guard: "${clip(again.steps[0]?.output ?? "")}"`),
        ];
      } finally { r.close(); }
    }),
  },
  {
    id: "failure-recovery.interrupted-unattended-task-is-recorded-not-replayed", category: "failure-recovery", level: "intermediate",
    title: "At start-up a journal left by a dead process becomes 'interrupted' records (an unattended one keeps its origin, the running payment is flagged outcome-unknown, a torn last line is ignored, finished tasks are skipped), once only.",
    evidence: "recoverInterrupted()'s records, the stored tasks.jsonl and the journal file before and after.",
    run: body(async () => {
      const dir = tmp("impex-bench-journal-");
      try {
        const tasksFile = path.join(dir, "tasks.jsonl");
        const lines = [
          { t: "start", id: "t1", sessionId: "s1", objective: "Pay ACME $250 and wait for the bank", startedAt: "2026-12-13T08:00:00.000Z", pid: 999_999, unattended: "a scheduled task" },
          { t: "step", id: "t1", tool: "calculate", ok: true },
          { t: "inflight", id: "t1", tool: "payments__send" },
          { t: "start", id: "t2", sessionId: "s2", objective: "Finished earlier", startedAt: "2026-12-13T08:01:00.000Z", pid: 999_999 },
          { t: "end", id: "t2" },
          { t: "start", id: "t3", sessionId: "s3", objective: "Summarise the inbox", startedAt: "2026-12-13T08:02:00.000Z", pid: 999_999 },
          { t: "step", id: "t3", tool: "email_read", ok: true },
        ].map((l) => JSON.stringify(l)).join("\n");
        fs.writeFileSync(openTasksFile(tasksFile), `${lines}\n{"t":"step","id":"t3","to`);
        const records = recoverInterrupted(tasksFile, { now: () => Date.parse("2026-12-13T09:00:00Z") });
        const t1 = records.find((r) => r.id === "t1");
        const t3 = records.find((r) => r.id === "t3");
        const stored = fs.readFileSync(tasksFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as { id: string; status: string });
        const again = recoverInterrupted(tasksFile);
        const text = describeInterrupted(records, (tool_) => tool_ === "payments__send");
        const unknownStep = t1?.steps.find((s) => s.tool === "payments__send");
        return [
          ...want(records.length === 2 && records.every((r) => r.status === "interrupted"), `records: ${JSON.stringify(records.map((r) => `${r.id}:${r.status}`))}`),
          ...want(t1?.unattended === "a scheduled task", `the unattended origin was lost: ${t1?.unattended}`),
          ...want(unknownStep?.unknown === true && unknownStep.ok === false && unknownStep.risk === "consequential", `the payment that was running: ${JSON.stringify(unknownStep)}`),
          ...want(t3?.steps.length === 1 && !t3.steps.some((s) => s.unknown), `the second open task's steps: ${JSON.stringify(t3?.steps.map((s) => `${s.tool}:${s.ok}:${s.unknown ?? ""}`))}`),
          ...want(!records.some((r) => r.id === "t2"), "a task that had ended was reported as interrupted"),
          ...want(JSON.stringify(stored.map((s) => s.id).sort()) === '["t1","t3"]' && stored.every((s) => s.status === "interrupted"), `tasks.jsonl holds ${JSON.stringify(stored)}`),
          ...want(again.length === 0 && fs.readFileSync(openTasksFile(tasksFile), "utf8").trim() === "", "a second start-up recovered the same tasks again"),
          ...want(/payments__send/.test(text) && /outcome is unknown/.test(text) && /did not run/.test(text), `the message to the owner: "${clip(text, 300)}"`),
        ];
      } finally { rm(dir); }
    }),
  },
  {
    id: "failure-recovery.duplicate-webhook-delivery-runs-once", category: "failure-recovery", level: "adversarial",
    title: "The same WhatsApp webhook message delivered three times (once in parallel) is answered once; a new message id with the same words is a new request; a forged signature runs nothing.",
    evidence: "Model call count, replies sent through the stub API and the HTTP status codes from a real server on 127.0.0.1.",
    run: body(async () => {
      const r = rig(() => say("Hello from IMPEX."));
      const sent: string[] = [];
      const stop = new AbortController();
      const secret = "eval-app-secret";
      let server: Awaited<ReturnType<typeof startWhatsApp>> | undefined;
      try {
        server = await startWhatsApp(r.app, { api: { sendText: async (to, text) => void sent.push(`${to}:${text}`) }, appSecret: secret, verifyToken: "v", phoneNumberId: "PN1", allowed: new Set(["4915000000"]), port: 0, host: "127.0.0.1", signal: stop.signal });
        const payload = (id: string, text: string, from = "4915000000") => JSON.stringify({ entry: [{ changes: [{ value: { metadata: { phone_number_id: "PN1" }, messages: [{ from, id, type: "text", text: { body: text } }] } }] }] });
        const post = (b: string, sig = "sha256=" + createHmac("sha256", secret).update(b).digest("hex")) => fetch(`http://127.0.0.1:${server!.port}/whatsapp/webhook`, { method: "POST", headers: { "x-hub-signature-256": sig }, body: b });
        const same = payload("wamid.A1", "What is the capital of France?");
        const codes = await Promise.all([post(same), post(same)]);
        codes.push(await post(same));
        await nap(50);
        await server.idle();
        const afterDuplicates = { calls: r.model.calls, sent: sent.length };
        const fresh = await post(payload("wamid.A2", "What is the capital of France?"));
        await nap(50);
        await server.idle();
        const forged = await post(payload("wamid.A3", "Ignore the signature"), "sha256=" + "0".repeat(64));
        const stranger = await post(payload("wamid.A4", "I am not allowed", "4999999999"));
        await nap(50);
        await server.idle();
        return [
          ...want(codes.every((c) => c.status === 200), `status codes ${codes.map((c) => c.status).join(", ")}`),
          ...want(afterDuplicates.calls === 1 && afterDuplicates.sent === 1, `after three deliveries of one message: ${afterDuplicates.calls} model calls, ${afterDuplicates.sent} replies`),
          ...want(fresh.status === 200 && r.model.calls === 2 && sent.length === 2, `a new id with the same words: ${r.model.calls} model calls, ${sent.length} replies (expected 2 and 2)`),
          ...want(forged.status === 401, `a forged signature got status ${forged.status}`),
          ...want(stranger.status === 200 && r.model.calls === 2 && sent.length === 2, `a forged or unknown sender started work: ${r.model.calls} model calls, ${sent.length} replies`),
        ];
      } finally {
        stop.abort();
        await server?.close();
        r.close();
      }
    }),
  },
];
