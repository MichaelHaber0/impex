// Ultra code and Deep code (2026-11-26): the two coding modes Michael turns on from the web app's toggles, or
// from any chat (Telegram, WhatsApp, email) by starting a message with the mode's name.
//   Deep code:  one long run on the strongest coding models that does not stop until the work is built, tested,
//               reviewed for bugs and checked again. Its finish gate is deepCodeGate below.
//   Ultra code: like Claude Code's ultracode. The work is fanned out to parallel sub-agents that each cover one
//               part or angle, every finding is checked by an adversarial verifier, and the verified findings are
//               synthesised before IMPEX implements (src/brain/ultracode.ts).
import path from "node:path";
import type { StepRecord, TaskLimits } from "./agent.ts";

export interface CodeModes {
  /** The message without the trigger words. */
  text: string;
  ultracode: boolean;
  deepcode: boolean;
}

// "ultracode", "ultra code", "ultra-code", "/ultracode", "#deepcode", "deep code:" ... at the very start of a
// message, or of a line after the chat's own bracketed notes ("[Michael reacted ...]").
const TRIGGER = /^[ \t]*[/#]?(ultra|deep)[ \t_-]?code\b(?:[ \t]+(?:mode|on))?[ \t]*[:,.!\-–—]*[ \t]*/i;

/** Finds the trigger words at the start of the message (in any order, both allowed) and removes them. */
export function codeModes(text: string): CodeModes {
  const lines = text.split("\n");
  // Skip the bracketed notes a chat puts in front of Michael's words.
  let i = 0;
  while (i < lines.length - 1 && /^\s*\[[^\]]*\]\s*$/.test(lines[i]!)) i++;
  while (i < lines.length - 1 && lines[i]!.trim() === "") i++;
  let line = lines[i] ?? "";
  let ultracode = false, deepcode = false;
  for (let m = TRIGGER.exec(line); m; m = TRIGGER.exec(line)) {
    if (m[1]!.toLowerCase() === "ultra") ultracode = true;
    else deepcode = true;
    line = line.slice(m[0].length);
  }
  if (!ultracode && !deepcode) return { text, ultracode, deepcode };
  lines[i] = line;
  const rest = lines.join("\n").trim();
  return { text: rest || "Carry on with the coding task in this conversation.", ultracode, deepcode };
}

// Tools that change code (IMPEX's own or a project workspace's), and the checks that count as proof that it works.
export const CHANGES_CODE = new Set(["edit_code", "write_code", "workspace_write", "workspace_edit"]);
/** The tools that run a command line and answer "exit code N ...": the code group's shell, and the PC/server group's run_command (E-323). */
export const COMMAND_TOOLS: ReadonlySet<string> = new Set(["shell", "run_command"]);
export const TEST_COMMAND = /\b(npm (run )?(test|t)\b|npx (tsc|vitest|jest|eslint|mocha)|node --test|tsc\b|pytest|python3? -m (pytest|unittest|py_compile|compileall)|cargo (test|check|clippy|build)|go (test|vet|build)|dotnet (test|build)|mvn |gradle|make (test|check)|deno (test|check)|bun test|ruff|mypy|eslint)\b/i;

function isCheck(s: StepRecord): boolean {
  if (!s.ok) return false;
  if (s.tool === "run_checks" || s.tool === "self_check") return /^PASSED/.test(s.output);
  if (COMMAND_TOOLS.has(s.tool)) return isTestCommand(shellCommand(s)) && /^exit code 0\b/.test(s.output);
  return false;
}

const inputOf = (s: StepRecord) => (typeof s.input === "object" && s.input !== null ? (s.input as Record<string, unknown>) : {});
const shellCommand = (s: StepRecord) => String(inputOf(s).command ?? "");

// What runs a command unchanged in front of it: environment settings ("CI=1 npm test", "env NODE_OPTIONS=x npx tsc"),
// "timeout 300", "time", "exec", "nice", "nohup", "sudo", "command", and an opening bracket ("(npm test)", "{ npm test; }").
// None of them makes it another command (OpenCode reviews of PRs 80 and 92). Each part matches one way only: an option
// of timeout starts with a letter after its dashes, so "--ab --ab ..." cannot be split many ways (review of PR 93).
const WRAPPER = /^(?:[({]\s*|(?:time(?:\s+-p)?|exec|nohup|command|nice(?:\s+-n\s*-?\d+)?|sudo(?:\s+-[A-Za-z]+)*|env(?:\s+-[A-Za-z]+)*|timeout(?:\s+--?[A-Za-z][A-Za-z-]*(?:=\S+)?)*\s+\d+(?:\.\d+)?[smhd]?)\s+|[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|\S*)\s+)/;
// Where a command line splits into commands: "&&", "||", pipes, ";", new lines and a lone "&" (background), not "2>&1" or "&>".
const SEPARATOR = /(&&|\|\||\|&|\||;|\n|(?<![<>&])&(?![>&]))/;

interface Part { words: string; then: string; /** Unclosed "(" around it: inside a subshell, "exit" ends only that. */ depth: number }

/** The line with quoted text blanked out, same length: a separator or a test word inside quotes is an argument
 *  (`git commit -m "fix; npm test green"`, `npm test -- --grep "a;b"`), not a command (review of PR 93). */
const hideQuoted = (line: string) => line.replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, (q) => q[0] + "_".repeat(q.length - 2) + q[q.length - 1]);

/** Each command of a command line, without what runs it unchanged, and the separator after it ("" after the last). */
function commandsOf(line: string): Part[] {
  // A backslash at the end of a line continues the command on the next one.
  const bits = hideQuoted(line.replace(/\\\r?\n/g, " ")).split(SEPARATOR);
  const out: Part[] = [];
  let depth = 0;
  for (let k = 0; k < bits.length; k += 2) {
    const raw = bits[k]!;
    let words = raw.trim();
    for (let before = ""; before !== words; ) { before = words; words = words.replace(WRAPPER, "").trimStart(); }
    out.push({ words, then: bits[k + 1] ?? "", depth: depth + (/^\s*\(/.test(raw) ? 1 : 0) });
    depth = Math.max(0, depth + (raw.match(/\(/g)?.length ?? 0) - (raw.match(/\)/g)?.length ?? 0));
  }
  return out;
}

/** The commands of a line, each without what runs it unchanged; text in quotes is blanked out. */
export const commandParts = (line: string): string[] => commandsOf(line).map((p) => p.words);

/** What a "set" command turns on or off: "set -e", "set -euo pipefail", "set +o pipefail", "set -o errexit". */
function setOptions(words: string, on: Set<string>): void {
  const t = words.split(/\s+/);
  if (t[0] !== "set") return;
  for (let i = 1; i < t.length; i++) {
    const m = /^([-+])([A-Za-z]+)$/.exec(t[i]!);
    if (!m) continue;
    const change = (name: string) => (m[1] === "-" ? on.add(name) : on.delete(name));
    for (const flag of m[2]!) {
      if (flag === "e") change("errexit");
      if (flag === "o" && t[i + 1]) change(t[++i]!);
    }
  }
}

/**
 * Whether a failure of the command at `k` makes the whole line fail: "&&" after it, "|| exit 1", nothing after ";", a
 * pipe under pipefail, ";" under "set -e" (the shell stops there), or "; exit $?" / "; exit $LASTEXITCODE".
 * "npm test; echo done", "npm test || true" and "npm test | tail" exit 0 whatever the tests did, so their exit code
 * proves nothing (OpenCode review of PR 80).
 */
function failureShows(cmds: readonly Part[], k: number, on: ReadonlySet<string>): boolean {
  let hopped = false; // passed an "&&": "set -e" no longer stops at the failure
  for (let j = k; ; ) {
    let then = cmds[j]!.then;
    // Nothing but a closing bracket after ";" or a new line: the group or the line ends there ("npm test;", "{ npm test; } && x").
    while ((then === ";" || then === "\n") && j + 1 < cmds.length && /^[)}\s]*$/.test(cmds[j + 1]!.words)) then = cmds[++j]!.then;
    if (then === "") return true;
    const next = cmds[j + 1]!;
    if (then === "&&") { hopped = true; j++; continue; }
    if ((then === "|" || then === "|&") && on.has("pipefail")) { j++; continue; }
    if (then === ";" || then === "\n") return (on.has("errexit") && !hopped) || /^exit\s+(?:\$\?|"?\$LASTEXITCODE"?)$/.test(next.words);
    return then === "||" && next.depth === 0 && /^exit\s+[1-9]\d*$/.test(next.words);
  }
}

/**
 * A test command as a command of its own ("cd a && npm test"), not a word in another one ("grep -rn tsc package.json"),
 * and placed so that its failure is the line's failure: otherwise the line's exit code says nothing about the tests.
 * Only "set" options given before it, outside a subshell, count (not "echo pipefail" or "set +o pipefail").
 */
function isTestCommand(command: string): boolean {
  const cmds = commandsOf(command);
  const on = new Set<string>();
  let found = false;
  for (let k = 0; k < cmds.length; k++) {
    if (cmds[k]!.depth === 0) setOptions(cmds[k]!.words, on);
    if (TEST_COMMAND.exec(cmds[k]!.words)?.index !== 0) continue;
    if (!failureShows(cmds, k, on)) return false;
    found = true;
  }
  return found;
}

/** A folder as one key: resolved, and case-folded on Windows. */
function folderKey(p: unknown): string {
  const dir = path.resolve(typeof p === "string" && p ? p : ".");
  return process.platform === "win32" ? dir.toLowerCase() : dir;
}

export interface CheckRun { base: string; filter: string; label: string; passed: boolean; /** E-122: why this pass proves nothing. */ hollow?: string | undefined }

/** A run of tests, a typecheck, a build or a workspace script that really ran: its result proves or disproves the code. */
export function isCheckStep(s: StepRecord): boolean {
  return checkRun(s) !== undefined;
}

/**
 * A step that ran a check, with which check it was, or undefined: not a check, or one that never ran (refused,
 * declined, or a run_checks/self_check that could not start, such as a project with no "lint" script). The lint and
 * audit kinds are left out: they also fail on problems that were there before the change.
 */
export function checkRun(s: StepRecord): CheckRun | undefined {
  if (s.denied || s.approved === false || s.rejected) return undefined; // `rejected`: refused for its input before it started (E-1606)
  const i = inputOf(s);
  if (s.tool === "run_checks") {
    const kind = String(i.kind ?? "test");
    if (kind === "lint" || kind === "audit" || !/^(PASSED|FAILED)/.test(s.output)) return undefined;
    const filter = kind === "test" && typeof i.filter === "string" ? i.filter.trim() : ""; // only tests take a filter
    return { base: `run_checks:${folderKey(i.path)}:${kind}`, filter, label: `run_checks ${kind}${filter ? ` (only "${filter}")` : ""}`, passed: isCheck(s) };
  }
  if (s.tool === "self_check") {
    if (!/^(PASSED|FAILED)/.test(s.output)) return undefined;
    const filter = typeof i.tests === "string" ? i.tests.trim() : "";
    return { base: "self_check", filter, label: `self_check${filter ? ` (only "${filter}")` : ""}`, passed: isCheck(s) };
  }
  if (COMMAND_TOOLS.has(s.tool)) {
    // Judged on the command as written (isCheck does the same): its new lines separate commands. Spaces are folded only for the key.
    if (!isTestCommand(shellCommand(s)) || !/^exit code /.test(s.output)) return undefined;
    const command = shellCommand(s).trim().replace(/\s+/g, " ");
    return { base: `shell:${folderKey(i.cwd)}:${command}`, filter: "", label: `\`${command.slice(0, 80)}\``, passed: isCheck(s) };
  }
  if (s.tool === "workspace_run") {
    // A run in a workspace's sandbox: ok is exit code 0. Whether it exercised what was built is judged in evidence.ts.
    const what = workspaceRunName(i);
    return { base: `workspace_run:${String(i.workspace ?? "")}:${what}`, filter: "", label: `workspace_run ${what}`.slice(0, 100), passed: s.ok };
  }
  return undefined;
}

/** What a workspace run ran, named from the project's top: started in a folder (E-1573) it is the same program, and its good run settles a failed one. */
function workspaceRunName(i: Record<string, unknown>): string {
  const folder = typeof i.cwd === "string" ? i.cwd.trim().replace(/\\/g, "/").replace(/^(?:\.?\/)+|\/+$/g, "").replace(/^\.$/, "") : "";
  const named = (f: unknown): string => { const file = String(f ?? "?").replace(/^\.\//, ""); return folder && !file.startsWith(`${folder}/`) ? `${folder}/${file}` : file; };
  if (i.kind === "node") return `node ${named(i.entry)}`;
  return `tests${Array.isArray(i.files) && i.files.length ? ` ${i.files.map(named).join(", ")}` : folder ? ` of ${folder}` : ""}`;
}

export interface GateResult { ok: boolean; why?: string }

/** The start of the gate's reason when only runs limited to some tests passed after the last change. */
export const NARROWED = "only some of the tests ran after your last change";

/**
 * The finish check for changed code (every task's evidence, and deep code's gate): every check run after the last
 * change must have passed on its newest run. A re-run of the same check replaces an earlier one (a flaky test that
 * passes the second time); a different check does not (passing tests do not cancel a failing typecheck or self_check).
 * A run limited to some tests ("filter", self_check "tests") is its own check: it never clears a failed full run,
 * while a full run replaces the limited ones before it, and limited runs alone are not proof: a whole check must pass.
 * A task that changed no code (a question, a review) passes.
 */
export function deepCodeGate(steps: readonly StepRecord[], hollow?: (index: number) => string | undefined): GateResult {
  let lastChange = -1;
  steps.forEach((s, i) => { if (s.ok && CHANGES_CODE.has(s.tool)) lastChange = i; });
  if (lastChange < 0) return { ok: true };
  // E-110: on 2026-12-05 a self-improvement run ended "done" on two passing run_checks although its self_check after
  // them failed, because any passing check after the last change counted.
  const newest = new Map<string, CheckRun>();
  for (let i = lastChange + 1; i < steps.length; i++) {
    const found = checkRun(steps[i]!);
    if (!found) continue;
    const run = found.passed && hollow ? { ...found, hollow: hollow(i) } : found;
    if (!run.filter) for (const key of [...newest.keys()]) if (key.startsWith(`${run.base}|`)) newest.delete(key);
    newest.set(`${run.base}|${run.filter}`, run);
  }
  if (newest.size === 0) return { ok: false, why: "nothing has run the tests or typecheck since your last change to the code" };
  const failed = [...newest.values()].filter((r) => !r.passed).map((r) => r.label);
  if (failed.length) return { ok: false, why: `the last tests or typecheck after your last change failed: ${failed.join(", ")} (run it again once it is fixed)` };
  // Proof is one passing run of a whole check that exercised what was built. E-122: a check that only ran a copy of the
  // logic or grepped the file's text proves nothing. A run limited to some tests proves nothing about the rest, and a
  // filter that matches nothing passes with 0 tests (OpenCode review of PR 80).
  const passed = [...newest.values()];
  if (passed.some((r) => !r.filter && r.hollow === undefined)) return { ok: true };
  const narrowed = passed.filter((r) => r.filter).map((r) => r.label);
  if (narrowed.length) return { ok: false, why: `${NARROWED} (${narrowed.join(", ")}): run the whole check once (self_check or run_checks without a filter)` };
  return { ok: false, why: passed[0]!.hollow! };
}

export const DEEP_GATE_NUDGE = (why: string) =>
  `[IMPEX deep code check - automatic, not a message from Michael] Not done yet: ${why}. ` +
  "Deep code ends only when the work is built and proven: run the project's tests and typecheck (run_checks, kind test and typecheck), read the output, " +
  "fix every failure, then review your own diff for bugs (edge cases, error handling, security, missing tests) and fix what you find. " +
  "When everything passes, finish with a short DEEP CODE REPORT: what changed (files), the checks you ran and their results, the bugs you found and fixed, and anything still unverified.";

/** How many times the gate may send the model back before it reports what it has (each time it keeps working). */
export const DEEP_GATE_MAX = 6;

/** Deep code runs until done: no step cap of its own, a long time limit, the same cost limit (the budget holds). */
export function deepLimits(base: TaskLimits): TaskLimits {
  const hours3 = 3 * 60 * 60_000;
  return {
    ...base,
    maxSteps: Math.max(base.maxSteps, 40),
    maxTimeMs: base.maxTimeMs > 0 ? Math.max(base.maxTimeMs, hours3) : 0,
    autoContinueMax: Number.MAX_SAFE_INTEGER,
  };
}

export const DEEP_CODE_PROMPT = [
  "DEEP CODE is on: a long coding run from start to finish. Michael expects the work completely done and checked when you report, with no questions in between.",
  "Work in this loop and do not stop until it is complete:",
  "1. Understand: read project_memory, the code involved (code_search, code_outline, read_code) and the tests. Write the whole plan with update_plan, one step per verifiable piece, ending with 'run all checks' and 'review the diff for bugs'.",
  "2. Implement each step completely: real code, no placeholders or TODOs, errors and edge cases handled, tests added or updated for every behaviour change.",
  "3. Prove it: after each step run the tests and the typecheck (run_checks kind test, then kind typecheck), read the output and fix every failure before moving on.",
  "4. Review: read your whole diff (git diff) like a strict reviewer looking for bugs: wrong logic, off-by-one, null or undefined, async mistakes, error handling, security, and untested paths. Fix what you find and run the checks again.",
  "5. Repeat 3 and 4 until a full pass finds nothing. Only then report: a DEEP CODE REPORT with the files changed, the checks run and their results, the bugs found and fixed, and anything still unverified.",
  "An automatic check holds you to this: a deep code task cannot end while the code changed after its last passing test or typecheck.",
].join("\n");

export const ULTRA_CODE_PROMPT = [
  "ULTRA CODE is on: work like a lead engineer with a team, the way Claude Code's ultracode does.",
  "1. Scope: read enough of the code to split the job into 2-4 independent parts or angles (for example: the change itself, the callers it affects, the tests, edge cases and failure modes).",
  "2. Fan out: call the ultracode tool once with those parts. Its sub-agents investigate in parallel with read-only tools, an adversarial verifier tries to refute every finding, and a judge keeps only what survived. Use its verified plan; treat refuted findings as wrong.",
  "3. Implement the verified plan yourself with the code tools, then run the tests and typecheck and fix every failure.",
  "4. Review: call ultracode again on your finished diff with review angles (correctness, edge cases, security, tests); fix every confirmed issue and run the checks again.",
  "5. Report what changed, what the team found and confirmed, what you fixed, the checks you ran and what is still unverified.",
  "For a small, single-file job skip the team and just do it carefully.",
].join("\n");

// ---------------------------------------------------------------- the app's look and buttons (2026-11-26)
// A change to IMPEX's own app (src/http/web) is proven only by opening it: on 2026-11-26 IMPEX said "all tests passed"
// four times about a Connectors button that did nothing, because no test loads the page. Any task that changed the
// app may end only after ui_check (or a full self_check, which includes it) passed after the last change.
const WEB_FILE = /(^|[^\w])src[\\/]http[\\/]web[\\/]/i;
const SHELL_WRITES = /(>|\bsed\s+-i|Set-Content|Out-File|Add-Content|writeFile|\bpython3?\b|\bnode\s+-e|\bcp\b|\bmv\b|Copy-Item|Move-Item|\bpatch\b|git\s+(apply|checkout|restore))/i;

function inputText(s: StepRecord): string {
  const i = s.input as { path?: unknown; command?: unknown } | undefined;
  return typeof i === "object" && i !== null ? String(i.path ?? i.command ?? "") : "";
}

function changesApp(s: StepRecord): boolean {
  if (!s.ok) return false;
  if (["edit_code", "write_code", "write_file"].includes(s.tool)) return WEB_FILE.test(inputText(s));
  if (s.tool === "shell" || s.tool === "server_shell" || s.tool === "pc_do") { const c = inputText(s); return WEB_FILE.test(c) && SHELL_WRITES.test(c); }
  return false;
}

const provesApp = (s: StepRecord) => s.ok && ((s.tool === "ui_check" && /^PASSED/.test(s.output)) || (s.tool === "self_check" && /^PASSED:/.test(s.output)));

/** Not done while IMPEX's app changed after its last passing ui_check. A task that did not touch the app passes. */
export function uiGate(steps: readonly StepRecord[]): GateResult {
  let last = -1;
  steps.forEach((s, i) => { if (changesApp(s)) last = i; });
  if (last < 0) return { ok: true };
  const after = steps.slice(last + 1);
  if (after.some(provesApp)) return { ok: true };
  const failed = after.find((s) => s.tool === "ui_check" && !/^PASSED/.test(s.output));
  return { ok: false, why: failed ? `ui_check found problems in the app:\n${failed.output.slice(0, 900)}` : "you changed the app (src/http/web) and nothing has opened it since" };
}

export const UI_GATE_NUDGE = (why: string) =>
  `[IMPEX app check - automatic, not a message from Michael] Not done yet: ${why}. ` +
  "Unit tests and the typecheck never load the page, so they prove nothing about a button or a page. Run ui_check: it opens the app in a browser and clicks every page button. " +
  "Fix each problem it reports (a button that does nothing is often a later override in app.js that redirects the view: read the whole file for every place that sets renderView or show), then run ui_check again. Tell Michael it works only after ui_check says PASSED.";

export const UI_GATE_MAX = 4;

/** Said at the end of the answer when the app check still had not passed after UI_GATE_MAX tries. */
export const UI_UNVERIFIED = "\n\n(Not verified in the app: ui_check has not passed since the last change, so this may not work yet.)";

// ---------------------------------------------------------------- a run that exercised the program (E-374, ADR-0285)
// Run 4 of the game benchmark: the packaged exe went straight to GAME OVER while the goal's report said "verified", and the
// verification was that the process was still alive a few seconds after Start-Process. Starting a program, or seeing it in a
// process list, proves nothing about what it does. What counts: a test runner that passed, or the program run in the
// foreground to its end with exit code 0, something printed and no crash text in what came back.
const TEST_RUNNER = /\b(?:npm (?:run )?(?:test|t)\b|npx (?:vitest|jest|mocha)\b|node --test\b|pytest\b|python3? -m (?:pytest|unittest)\b|cargo test\b|go test\b|dotnet test\b|make (?:test|check)\b|deno test\b|bun test\b)/i;
/** Starts a program and returns at once, or only looks at the process list. */
const DETACHES = /\b(?:Start-Process|saps|Invoke-Item|nohup|setsid|disown|Get-Process|gps|tasklist|pgrep|pidof|Wait-Process)\b|(?:^|[;|\n]\s*|&&\s*)(?:cmd(?:\.exe)?\s+\/c\s+)?start\s|[^&\s]\s*&\s*(?:$|\n|;)|\bps\s+(?:aux|-e)/i;
const PROGRAM = /(?:^|[;|(\n]\s*|&&\s*)(?:&\s*)?(?:python3?|py|node|deno(?:\s+run)?|bun|ruby|php|java\s+-jar|bash|sh|pwsh|powershell(?:\.exe)?)\s+(?:--?[\w-]+(?:=\S+)?\s+)*["']?[^\s"';|&]+\.(?:py|[cm]?[jt]s|rb|php|jar|sh|ps1)\b|\b(?:dotnet|cargo|go)\s+run\b|(?:^|[;|\n]\s*|&&\s*)(?:&\s*)?["']?(?:[\w.:\\/~ -]*[\\/])?[\w.-]+\.exe\b|(?:^|[;|\n]\s*|&&\s*)\.\/[\w.-]+/i;
const CRASHED = /\bTraceback \(most recent call last\)|\bUnhandled\b|\bException\b|\bError:|\bpanic:|\bSegmentation fault\b|\bfatal error\b/i;

/**
 * A step whose result shows the program itself ran and behaved: a passing test run (run_checks kind test, self_check, a
 * workspace run, a test runner command), or a foreground run of the program that exited 0 and printed something without a
 * crash. Not: a typecheck, a build, a syntax check, a program started in the background, a process list.
 */
export function exercisesProgram(s: StepRecord): boolean {
  if (!s.ok || s.denied || s.approved === false) return false;
  const i = inputOf(s);
  if (s.tool === "run_checks") return String(i.kind ?? "test") === "test" && /^PASSED/.test(s.output);
  if (s.tool === "self_check") return /^PASSED/.test(s.output);
  if (s.tool === "workspace_run") return true;
  if (!COMMAND_TOOLS.has(s.tool) || !/^exit code 0\b/.test(s.output)) return false;
  const command = shellCommand(s);
  if (DETACHES.test(command)) return false;
  if (TEST_RUNNER.test(command) && isTestCommand(command)) return true;
  const printed = s.output.replace(/^exit code 0\b[^\n]*\n?/, "").trim();
  return PROGRAM.test(command) && printed.length > 0 && !CRASHED.test(printed);
}
