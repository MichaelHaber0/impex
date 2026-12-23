// Ultra code and Deep code (2026-11-26): the two coding modes Michael turns on from the web app's toggles, or
// from any chat (Telegram, WhatsApp, email) by starting a message with the mode's name.
//   Deep code:  one long run on the strongest coding models that does not stop until the work is built, tested,
//               reviewed for bugs and checked again. Its finish gate is deepCodeGate below.
//   Ultra code: like Claude Code's ultracode. The work is fanned out to parallel sub-agents that each cover one
//               part or angle, every finding is checked by an adversarial verifier, and the verified findings are
//               synthesised before IMPEX implements (src/brain/ultracode.ts).
import path from "node:path";
import { commandsOnly, lettersAway, splitCommand } from "../shared/command-text.ts";
import type { StepRecord, TaskLimits } from "./agent.ts";
import { testCounts, type TestCount } from "./test-output.ts";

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

interface Part { words: string; /** The same words with the text in quotes. */ raw: string; then: string; /** Unclosed "(" around it: inside a subshell, "exit" ends only that. */ depth: number }

/** The line with quoted text blanked out, same length: a separator or a test word inside quotes is an argument
 *  (`git commit -m "fix; npm test green"`, `npm test -- --grep "a;b"`), not a command (review of PR 93). */
const hideQuoted = (line: string) => line.replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, (q) => q[0] + "_".repeat(q.length - 2) + q[q.length - 1]);

/** Each command of a command line, without what runs it unchanged, and the separator after it ("" after the last). */
function commandsOf(line: string): Part[] {
  // The text of a file it writes and its comments are not commands (E-1546). A backslash at the end of a line continues
  // the command on the next one.
  const plain = commandsOnly(line, process.platform === "win32").replace(/\\\r?\n/g, " ");
  const bits = hideQuoted(plain).split(SEPARATOR);
  const out: Part[] = [];
  let depth = 0, at = 0;
  for (let k = 0; k < bits.length; k += 2) {
    const bit = bits[k]!, end = at + bit.trimEnd().length;
    let words = bit.trim();
    for (let before = ""; before !== words; ) { before = words; words = words.replace(WRAPPER, "").trimStart(); }
    out.push({ words, raw: plain.slice(end - words.length, end), then: bits[k + 1] ?? "", depth: depth + (/^\s*\(/.test(bit) ? 1 : 0) });
    depth = Math.max(0, depth + (bit.match(/\(/g)?.length ?? 0) - (bit.match(/\)/g)?.length ?? 0));
    at += bit.length + (bits[k + 1]?.length ?? 0);
  }
  return out;
}

/** The commands of a line, each without what runs it unchanged; text in quotes is blanked out. */
export const commandParts = (line: string): string[] => commandsOf(line).map((p) => p.words);

/** The words of a command and where its output goes: `>`, `>>`, `2>`, `&>` stand alone, quotes stay on the words. */
const TOKENS = /(?:(?<!\S)\d+|&)?(?:>>|>\||>&|<<<|<<|<&|<>|>|<)|(?:"[^"]*"|'[^']*'|[^\s"'<>])+/g;
/** Its words without quotes, the files its output goes to (`into`), and those that only its errors go to. */
function wordsOf(raw: string): { words: string[]; into: string[]; errors: string[] } {
  const tokens = (raw.match(TOKENS) ?? []).map((w) => w.replace(/^(["'])(.*)\1$/s, "$2"));
  const words: string[] = [], into: string[] = [], errors: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (!/^(?:\d+|&)?[<>]/.test(t)) { words.push(t); continue; }
    const to = tokens[++i] ?? "";
    if (/^(?:1|&)?(?:>>?|>\|)$/.test(t)) into.push(to); else if (/^\d+(?:>>?|>\|)$/.test(t)) errors.push(to);
  }
  return { words, into, errors };
}
const IN_PLACE = /^(?:sed|perl)\s(?:.*\s)?(?:-[EnrsuzplawW0]*i(?:[.'"]\S*|e)?|--in-place(?:=\S*)?)\s/s;
/** Brackets, `if`s and loops: what in them ran is not plain to see. */
const GROUPED = /(?:^|[\s;&|])\{\s|(?<!\$)\(|(?:^|[;&|\n])\s*(?:if|for|foreach|while|until|case|select|switch|function)\s/i;
/** Programs that say so when they fail, so that a step's output shows whether what comes after `&&` ran. */
const SPEAKS = /^(?:cd|pushd|mkdir|cat|cp|mv|rm|touch|chmod|sed|tee|echo|printf|ls|pwd|true|:|set|export|Set-Location|New-Item)(?=\s|$)/i;

/**
 * The files that a command which ended well has written, by its own words: `> file`, `| tee file`, `sed -i ... file`,
 * `cp a file`, `Set-Content file` (E-1588). After a `cd` they are named in that folder. What may not have run (behind `||`,
 * or behind a test and `&&`) is left out, and so is what a script writes.
 */
export function filesWritten(command: string, cwd?: string): string[] {
  const cmds = commandsOf(command), out: string[] = [], on = new Set<string>();
  if (GROUPED.test(hideQuoted(commandsOnly(command, process.platform === "win32")))) return out;
  const known = (w: string | undefined): w is string => Boolean(w) && !/[$*?`]/.test(w!);
  const full = (p: string) => /^(?:[\\/~]|[A-Za-z]:)/.test(p);
  let dir = cwd, ran = true;
  cmds.forEach(({ words: plain, raw }, k) => {
    setOptions(plain, on);
    const before = cmds[k - 1]?.then ?? ";";
    ran = before === "&&" ? ran && (SPEAKS.test(cmds[k - 1]!.raw) || failureShows(cmds, k - 1, on)) : before === "||" ? false : before.startsWith("|") ? ran : true;
    const add = (file: string | undefined) => { if (ran && known(file)) out.push(dir === undefined || full(file) ? file : path.join(dir, file)); };
    const { words, into } = wordsOf(raw);
    into.forEach(add);
    const [program = "", ...rest] = words;
    const named = rest.filter((w) => !w.startsWith("-"));
    const given = (flag: RegExp) => { const at = rest.findIndex((w) => flag.test(w)); return at < 0 ? undefined : rest[at + 1]; };
    if (/^(?:cd|pushd|popd|Set-Location|Push-Location|Pop-Location)$/i.test(program)) {
      const to = /^pop/i.test(program) || !ran ? undefined : named[0];
      dir = !known(to) ? "\0" : full(to) || dir === undefined ? to : path.join(dir, to);
    } else if (program === "tee" || IN_PLACE.test(`${words.join(" ")} `)) named.forEach(add);
    else if (/^(?:cp|mv|copy|move|Copy-Item|Move-Item)$/i.test(program)) {
      const to = given(/^(?:-t|--target-directory|-Destination)$/i) ?? (named.length > 1 ? named.at(-1) : undefined);
      add(to);
      for (const from of named) if (to !== undefined && from !== to) add(`${to.replace(/[\\/]+$/, "")}/${from.split(/[\\/]/).pop()}`); // `to` may be a folder
    } else if (/^(?:Set-Content|Add-Content|Out-File|sc|ac)$/i.test(program)) add(given(/^-(?:Literal|File)?Path$/i) ?? named[0]);
  });
  return out;
}

/** Programs that only read, and what makes one of them do more (undefined: nothing). */
const LOOKS = new Map<string, ((rest: string[]) => boolean) | undefined>([
  ...("ls dir cat type head tail wc grep egrep fgrep findstr pwd cut tr nl tac rev diff cmp comm stat du df basename dirname realpath readlink which where whoami uname test [ jq "
    + "get-childitem gci get-content gc select-string sls test-path get-item gi get-location gl resolve-path measure-object select-object sort-object format-list format-table fl ft out-string").split(" ").map((n) => [n, undefined] as const),
  ["find", (r) => r.some((w) => /^-(?:exec|ok|delete|fprint|fls)/.test(w))],
  ["rg", (r) => r.some((w) => w.startsWith("--pre"))],
  ["sort", (r) => r.some((w) => /^(?:-[A-Za-z]*o|--(?:output|compress))/.test(w))],
  ["uniq", (r) => r.filter((w) => w === "-" || !w.startsWith("-")).length > 1], // the second file is written
  ["date", (r) => r.some((w) => !w.startsWith("+"))],
  ["sed", (r) => r[0] !== "-n" || !/^\d+(?:,(?:\d+|\$))?p$/.test(r[1] ?? "") || r.slice(2).some((w) => w.startsWith("-"))],
]);
const BESIDE = new Set(["cd", "pushd", "popd", "set-location", "echo", "printf", "true", "false", "write-output", "write-host"]);
const NOWHERE = /^(?:\/dev\/null|\$null|nul)$/i;

/** A command that only reads: when it fails, nothing is left undone, as with a reading tool (E-1642). */
export function onlyLooks(command: string): boolean {
  const { command: plain, texts, runs, quoted } = splitCommand(command, process.platform === "win32");
  if (texts.length || runs.length || quoted.length || GROUPED.test(hideQuoted(lettersAway(plain)))) return false;
  let looks = false;
  for (const { raw } of commandsOf(command)) {
    if (!raw) continue;
    const { words, into, errors } = wordsOf(raw), name = (words[0] ?? "").toLowerCase();
    if (![...into, ...errors].every((f) => NOWHERE.test(f))) return false;
    if (BESIDE.has(name)) continue;
    if (!LOOKS.has(name) || LOOKS.get(name)?.(words.slice(1))) return false;
    looks = true;
  }
  return looks;
}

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

/** A folder as one key: resolved, and case-folded on Windows. */
function folderKey(p: unknown): string {
  const dir = path.resolve(typeof p === "string" && p ? p : ".");
  return process.platform === "win32" ? dir.toLowerCase() : dir;
}

/** The runners that say at the end how many tests passed and failed (`testCounts` reads it). */
const COUNTS_TESTS = /^(?:npm (?:run )?(?:test|t)\b|npx (?:vitest|jest)\b|node --test\b|pytest\b|python3? -m (?:pytest|unittest)\b|cargo test\b)/i;
/** Several projects in one go, of which the last summary shows one. */
const SEVERAL = /\s(?:-ws|--workspaces?|-w|-r|--recursive|--no-fail-fast)(?=[\s=]|$)/;
/** A run of every test: the runner alone, or with options that leave none out. */
const ALL_TESTS = /^(?:npm (?:run )?(?:test|t)|node --test|npx (?:vitest(?: run)?|jest)|pytest|python3? -m (?:pytest|unittest)(?: discover)?|cargo test|go test \.\/\.\.\.)(?: (?:--silent|--verbose|--coverage|--ci|--run|--colors?|--test-reporter=\w+|--tb=\w+|-[qsvx]+))*$/;
const REDIRECT = /\s*(?:\d|&)?>>?\s*(?:&\d|"[^"]*"|'[^']*'|[^\s"']+)/g;

interface TestRun {
  /** The test commands of the line, without where their output goes: what makes two runs the same check. */
  words: string;
  /** The folder it runs in, after the line's own "cd". */
  dir: string;
  /** A failure of these is the line's failure; of the others it is not (a pipe, ";" or "||" behind them). */
  shown: number; hidden: number;
  /** Every hidden one is a runner that counts its tests. */
  counted: boolean;
}

/**
 * The test commands of a line, each a command of its own ("cd a && npm test"), not a word in another one ("grep -rn tsc
 * package.json"), and whether their failure is the line's failure. Only "set" options given before one, outside a
 * subshell, count (not "echo pipefail" or "set +o pipefail").
 */
function testRunOf(command: string, cwd?: unknown): TestRun | undefined {
  const cmds = commandsOf(command);
  const on = new Set<string>();
  const run: TestRun = { words: "", dir: folderKey(cwd), shown: 0, hidden: 0, counted: true };
  for (let k = 0; k < cmds.length; k++) {
    const { words, raw, depth } = cmds[k]!;
    if (depth === 0) setOptions(words, on);
    const into = /^(?:cd(?:\s+\/d)?|pushd|Set-Location)\s+(?:--\s+)?("[^"]*"|'[^']*'|[^\s"']+)[\s)}]*$/i.exec(raw)?.[1];
    if (into && !run.words) run.dir = folderKey(path.resolve(run.dir, into.replace(/^(["'])(.*)\1$/, "$2")));
    if (TEST_COMMAND.exec(words)?.index !== 0) continue;
    if (failureShows(cmds, k, on)) run.shown++;
    else { run.hidden++; run.counted &&= COUNTS_TESTS.test(words) && !SEVERAL.test(words); }
    run.words += `${run.words ? " && " : ""}${raw.replace(REDIRECT, "").replace(/[\s)}]+$/, "").replace(/\s+/g, " ")}`;
  }
  return run.words ? run : undefined;
}

/** What the runner of a test command counted, from its whole output: kept with the step, whose own text is cut short. */
export function testCountsOf(tool: string, input: unknown, output: string): TestCount[] | undefined {
  if (!COMMAND_TOOLS.has(tool)) return undefined;
  const command = input && typeof input === "object" ? (input as { command?: unknown }).command : undefined;
  if (typeof command !== "string" || !testRunOf(command)?.hidden) return undefined;
  const counts = testCounts(output);
  return counts.length ? counts : undefined;
}

const isExitZero = (s: StepRecord) => s.ok && /^exit code 0\b/.test(s.output);

/**
 * Whether the test commands of a step passed, or undefined when nothing shows it: "npm test; echo done", "npm test ||
 * true" and "npm test | tail" exit 0 whatever the tests did (OpenCode review of PR 80). Then only the runner's own
 * summary tells (E-1549), and only when there is one for each run and none that disagrees with the last.
 */
function outcomeOf(s: StepRecord, run: TestRun): boolean | undefined {
  if (!run.hidden) return isExitZero(s);
  const counts = run.counted ? s.tests ?? testCounts(s.output) : [];
  const bad = counts.filter((c) => c.failed > 0).length;
  if (bad && (counts.length <= run.hidden || counts.at(-1)!.failed > 0)) return false;
  if (run.shown && !isExitZero(s)) return false;
  return !bad && counts.length >= run.hidden && counts.some((c) => c.passed > 0) ? true : undefined;
}

interface CheckRun {
  base: string; filter: string; label: string; passed: boolean;
  /** E-122: why this pass proves nothing. */
  hollow?: string | undefined;
  /** A run of a folder's tests, and whether of all of them: all passing settles an earlier run of these tests that failed. */
  tests?: { dir: string; all: boolean };
}

/** A run of tests, a typecheck, a build or a workspace script that really ran: its result proves or disproves the code. */
export function isCheckStep(s: StepRecord): boolean {
  return checkRun(s) !== undefined;
}

/**
 * A step that ran a check, with which check it was, or undefined: not a check, or one that never ran (refused,
 * declined, or a run_checks/self_check that could not start, such as a project with no "lint" script). The lint and
 * audit kinds are left out: they also fail on problems that were there before the change.
 */
function checkRun(s: StepRecord): CheckRun | undefined {
  if (s.denied || s.approved === false) return undefined;
  const i = inputOf(s);
  if (s.tool === "run_checks") {
    const kind = String(i.kind ?? "test");
    if (kind === "lint" || kind === "audit" || !/^(PASSED|FAILED)/.test(s.output)) return undefined;
    const filter = kind === "test" && typeof i.filter === "string" ? i.filter.trim() : ""; // only tests take a filter
    return { base: `run_checks:${folderKey(i.path)}:${kind}`, filter, label: `run_checks ${kind}${filter ? ` (only "${filter}")` : ""}`, passed: isCheck(s), ...(kind === "test" ? { tests: { dir: folderKey(i.path), all: !filter } } : {}) };
  }
  if (s.tool === "self_check") {
    if (!/^(PASSED|FAILED)/.test(s.output)) return undefined;
    const filter = typeof i.tests === "string" ? i.tests.trim() : "";
    return { base: "self_check", filter, label: `self_check${filter ? ` (only "${filter}")` : ""}`, passed: isCheck(s) };
  }
  if (COMMAND_TOOLS.has(s.tool)) {
    const run = commandRun(s), passed = run && outcomeOf(s, run);
    if (!run || passed === undefined) return undefined;
    return { base: `shell:${run.dir}:${run.words}`, filter: "", label: `\`${run.words.slice(0, 80)}\``, passed, ...(run.shown + run.hidden === 1 && TEST_RUNNER.exec(run.words)?.index === 0 ? { tests: { dir: run.dir, all: ALL_TESTS.test(run.words) } } : {}) };
  }
  if (s.tool === "workspace_run") {
    // A run in a workspace's sandbox: ok is exit code 0. Whether it exercised what was built is judged in evidence.ts.
    const what = i.kind === "node" ? `node ${String(i.entry ?? "?")}` : `tests${Array.isArray(i.files) && i.files.length ? ` ${i.files.join(", ")}` : ""}`;
    return { base: `workspace_run:${String(i.workspace ?? "")}:${what}`, filter: "", label: `workspace_run ${what}`.slice(0, 100), passed: s.ok };
  }
  return undefined;
}

const commandRun = (s: StepRecord): TestRun | undefined =>
  COMMAND_TOOLS.has(s.tool) && !s.denied && s.approved !== false && /^exit code /.test(s.output) ? testRunOf(shellCommand(s), inputOf(s).cwd) : undefined;

/** A step's check passed (undefined: it ran none, or nothing shows how it ended). */
export const checkPassed = (s: StepRecord): boolean | undefined => checkRun(s)?.passed;

/** The test commands of a step that ran but whose result nothing shows, for the model and the note to name; else undefined. */
export function hiddenCheck(s: StepRecord): string | undefined {
  const run = commandRun(s);
  return run && outcomeOf(s, run) === undefined ? run.words.slice(0, 80) : undefined;
}

export interface GateResult { ok: boolean; why?: string }

/** The start of the gate's reason when a check ran after the last change but its result is hidden. */
export const HIDDEN = "nothing has run the tests or typecheck since your last change to the code so that the result shows";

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
    if (run.passed && run.tests?.all) for (const [key, r] of [...newest]) if (!r.passed && r.tests?.dir === run.tests.dir) newest.delete(key);
    newest.set(`${run.base}|${run.filter}`, run);
  }
  if (newest.size === 0) {
    const hidden = steps.slice(lastChange + 1).map(hiddenCheck).findLast((w) => w !== undefined);
    if (hidden) return { ok: false, why: `${HIDDEN}: \`${hidden}\` ran with a pipe, ";" or "||" behind it, which hides whether it passed (run it once by itself)` };
    return { ok: false, why: "nothing has run the tests or typecheck since your last change to the code" };
  }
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
  const run = commandRun(s);
  if (run && TEST_RUNNER.test(command) && outcomeOf(s, run)) return true;
  // A test run that failed or hides its result is no run of the program: something else in the line must be one.
  if (run && !commandsOf(command).some((p) => TEST_COMMAND.exec(p.words)?.index !== 0 && PROGRAM.test(p.raw))) return false;
  const printed = s.output.replace(/^exit code 0\b[^\n]*\n?/, "").trim();
  return PROGRAM.test(command) && printed.length > 0 && !CRASHED.test(printed);
}
