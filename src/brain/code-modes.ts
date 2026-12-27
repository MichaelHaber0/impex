// Ultra code and Deep code (2026-11-26): the two coding modes Michael turns on from the web app's toggles, or
// from any chat (Telegram, WhatsApp, email) by starting a message with the mode's name.
//   Deep code:  one long run on the strongest coding models that does not stop until the work is built, tested,
//               reviewed for bugs and checked again. Its finish gate is deepCodeGate below.
//   Ultra code: like Claude Code's ultracode. The work is fanned out to parallel sub-agents that each cover one
//               part or angle, every finding is checked by an adversarial verifier, and the verified findings are
//               synthesised before IMPEX implements (src/brain/ultracode.ts).
import path from "node:path";
import { commandsOnly, splitCommand } from "../shared/command-text.ts";
import { TEST_COMMAND } from "../shared/exit-codes.ts";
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
export { TEST_COMMAND };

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
const WRAPPER = /^(?:[({]\s*|(?:time(?:\s+-p)?|exec|nohup|command|nice(?:\s+-n\s*-?\d+)?|sudo(?:\s+-[A-Za-z]+)*|env(?:\s+-[A-Za-z]+)*|timeout(?:\s+--?[A-Za-z][A-Za-z-]*(?:=\S+)?)*\s+\d+(?:\.\d+)?[smhd]?)\s+|[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|(?!\S*(?:\$\(|`))\S*)\s+)/;
// Where a command line splits into commands: "&&", "||", pipes, ";", new lines and a lone "&" (background), not "2>&1" or "&>".
const SEPARATOR = /(&&|\|\||\|&|\||;|\n|(?<![<>&])&(?![>&]))/;

export interface Part { words: string; /** The same words with the text in quotes. */ raw: string; /** The settings made for it alone ("CI=1 "). */ env: string; /** All that was taken from its front ("(", "exec "). */ lead: string; then: string; /** Unclosed "(" around it: inside a subshell, "exit" ends only that. */ depth: number }

/** The line with quoted text blanked out, same length: a separator or a test word inside quotes is an argument
 *  (`git commit -m "fix; npm test green"`, `npm test -- --grep "a;b"`), not a command (review of PR 93). */
const hideQuoted = (line: string) => line.replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, (q) => q[0] + "_".repeat(q.length - 2) + q[q.length - 1]);

/** Each command of a command line, without what runs it unchanged, and the separator after it ("" after the last). */
export function commandsOf(line: string): Part[] {
  // The text of a file it writes and its comments are not commands (E-1546). A backslash at the end of a line continues
  // the command on the next one, and so does a pipe, "&&" or "||" there.
  const plain = commandsOnly(line, process.platform === "win32").replace(/\\\r?\n/g, " ").replace(/(\|[|&]?|&&)[ \t]*\r?\n\s*/g, "$1 ");
  const bits = hideQuoted(plain).split(SEPARATOR);
  const out: Part[] = [];
  let depth = 0, at = 0;
  for (let k = 0; k < bits.length; k += 2) {
    const bit = bits[k]!, end = at + bit.trimEnd().length;
    let words = bit.trim(), env = "";
    for (let before = ""; before !== words; ) {
      before = words;
      const from = end - words.length;
      words = words.replace(WRAPPER, "").trimStart();
      if (/^\w+=/.test(before) && words !== before) env += `${plain.slice(from, end - words.length).trim()} `;
    }
    out.push({ words, raw: plain.slice(end - words.length, end), env, lead: plain.slice(at, end - words.length), then: bits[k + 1] ?? "", depth: depth + (/^\s*\(/.test(bit) ? 1 : 0) });
    depth = Math.max(0, depth + (bit.match(/\(/g)?.length ?? 0) - (bit.match(/\)/g)?.length ?? 0));
    at += bit.length + (bits[k + 1]?.length ?? 0);
  }
  return out;
}

/** The commands of a line, each without what runs it unchanged; text in quotes is blanked out. */
export const commandParts = (line: string): string[] => commandsOf(line).map((p) => p.words);

/**
 * What a "set" command turns on or off: "set -e", "set -euo pipefail", "set +o pipefail", "set -o errexit". One behind "&&",
 * "||" or `then` may not have run: it can only turn off.
 */
function setOptions(words: string, on: Set<string>, ran: boolean): void {
  const m = /^(.*?[\s({])?set\s+(.*)$/s.exec(words);
  if (!m) return;
  const t = m[2]!.split(/\s+/), sure = ran && !m[1];
  for (let i = 0; i < t.length; i++) {
    const flags = /^([-+])([A-Za-z]+)$/.exec(t[i]!);
    if (!flags) continue;
    const change = (name: string) => { if (flags[1] === "+") on.delete(name); else if (sure) on.add(name); };
    for (const flag of flags[2]!) {
      if (flag === "e") change("errexit");
      if (flag === "o" && t[i + 1]) change(t[++i]!);
    }
  }
}

const PIPED = /^\|&?$/;
/** No command: what is left behind the last one, or the bracket that closes a group. */
const isEnd = ({ lead, words }: Part): boolean => !lead.trim() && /^[)}\s]*$/.test(words);
/** Where the pipeline of the command at `k` starts. */
const startOf = (cmds: readonly Part[], k: number): number => { while (k > 0 && PIPED.test(cmds[k - 1]!.then)) k--; return k; };
/** A `{ }`, `( )` or function body, from the command that opens it to the one that closes it. */
interface Group { from: number; to: number; /** The brackets open before it. */ under: number; outer: Group | undefined }
/** Where a command stands: the innermost group around it, its own ("( npm test )") included, the outermost that it opens, and whether in an `if`, a loop or a `case`. */
interface Place { group: Group | undefined; opens: Group | undefined; branch: boolean }
/** What may stand in front of a command's own first word. */
const BEFORE_FIRST = /^(?:(?:then|else|elif|do|!)\s+|[({]\s*)+/;
const PLACES = new WeakMap<readonly Part[], Place[]>();
function placesOf(cmds: readonly Part[]): Place[] {
  let places = PLACES.get(cmds);
  if (places) return places;
  PLACES.set(cmds, (places = []));
  const many = (text: string, what: RegExp) => text.match(what)?.length ?? 0;
  let group: Group | undefined, open = 0, branches = 0, cases = 0;
  for (const [i, { lead, words }] of cmds.entries()) {
    let first = words.replace(BEFORE_FIRST, "");
    if (/^(?:fi|done|esac)(?![\w-])/.test(first)) branches = Math.max(0, branches - 1);
    if (/^esac(?![\w-])/.test(first)) cases = Math.max(0, cases - 1);
    for (let m; (m = /^(?:(if|while|until)|for|(case)|select)(?=\s)/.exec(first)); branches++) {
      if (m[2]) cases++;
      first = m[1] ? first.slice(m[0].length).trimStart().replace(BEFORE_FIRST, "") : "";
    }
    // The ")" behind the pattern of a `case` closes nothing.
    const before = many(lead, /[({]/g), more = many(lead + words, /[({]/g) - many(cases ? words.replace(/^(?:.*?\sin\s+)?[^\s()]*\)/, "") : words, /[)}]/g);
    let opens: Group | undefined;
    for (let n = 0; n < Math.max(more, before); n++) {
      group = { from: i, to: cmds.length - 1, under: open + n, outer: group };
      opens ??= group;
    }
    places.push({ group, opens, branch: branches > 0 });
    open += more;
    for (; group && group.under >= open; group = group.outer) group.to = i;
  }
  return places;
}
/** The groups around the command at `k`, from the inside out. */
function groupsOf(cmds: readonly Part[], k: number): Group[] {
  const out: Group[] = [];
  for (let g = placesOf(cmds)[k]!.group; g; g = g.outer) out.push(g);
  return out;
}

/**
 * Whether the command at `k` may be left out though the line goes on, or its result does not count: in an `if`, a loop, a `case` or
 * the body of a function, or where a "!" turns it round. (In PowerShell all of these have a "{", which hides the result anyway.)
 */
function isLoose(cmds: readonly Part[], k: number): boolean {
  const groups = groupsOf(cmds, k).map((g) => g.from);
  return (!POWERSHELL && placesOf(cmds)[k]!.branch) || [k, ...groups].some((i) => [i, startOf(cmds, i)].some((j) => /^!\s/.test(cmds[j]!.words))) ||
    groups.some((i) => /^(?:function\s|[\w.:-]+\s*\(\s*\))/.test(cmds[i]!.words) || /\(\s*\)$/.test(cmds[i - 1]?.words ?? ""));
}

/** Whether an `exit` at `k` ends only a shell of its own, and the line goes on: in "( )", in a pipe or in the background, alone or with a group around it. */
function inOwnShell(cmds: readonly Part[], k: number): boolean {
  const places = placesOf(cmds);
  return cmds[k]!.depth > 0 || [{ from: k, to: k }, ...groupsOf(cmds, k)].some(({ from, to }) => {
    if (PIPED.test(cmds[from - 1]?.then ?? "") || PIPED.test(cmds[to]!.then)) return true;
    while (/^(?:&&|\|\||\|&?)$/.test(cmds[to]!.then) && cmds[to + 1]) to = places[to + 1]!.opens?.to ?? to + 1;
    return cmds[to]!.then === "&";
  });
}

/** Windows runs a command line in PowerShell: there `set -e` is only an error message, and `$?` is true or false, so that `exit $?` ends with 0 after a failure. */
const POWERSHELL = process.platform === "win32";
const HANDS_ON = POWERSHELL ? /^exit\s+"?\$LASTEXITCODE"?$/ : /^exit\s+"?\$(?:\?|LASTEXITCODE)"?$/;
/** `exit 1`, not `exit 0` or `exit 256`. */
const fails = (code: string): boolean => /^[1-9]\d{0,2}$/.test(code) && Number(code) < 256;
/**
 * Whether a failure of the command at `k` makes the whole line fail: "&&" after it, "|| exit 1", nothing after ";", a
 * pipe under pipefail, ";" under "set -e" (the shell stops there), or "; exit $?" / "; exit $LASTEXITCODE".
 * "npm test; echo done", "npm test || true" and "npm test | tail" exit 0 whatever the tests did, so their exit code
 * proves nothing (OpenCode review of PR 80).
 */
function failureShows(cmds: readonly Part[], k: number, on: ReadonlySet<string>): boolean {
  if (POWERSHELL && groupsOf(cmds, k).some(({ from }) => (cmds[from]!.lead + (from < k ? cmds[from]!.words : "")).includes("{"))) return false; // `& { npm test }` ends with 0
  let hopped = false; // passed an "&&": "set -e" no longer stops at the failure
  for (let j = k; ; ) {
    let then = cmds[j]!.then;
    // Nothing but a closing bracket after ";" or a new line: the group or the line ends there ("npm test;", "{ npm test; } && x").
    while ((then === ";" || then === "\n") && j + 1 < cmds.length && isEnd(cmds[j + 1]!)) then = cmds[++j]!.then;
    // PowerShell makes a value of a program in brackets, and that ends well whatever the program did: `(npm test 2>&1)[-5..-1]`, `(npm test) -match "fail"`.
    if (POWERSHELL && j === k && then !== ";" && then !== "\n" && cmds[k]!.lead.includes("(")) return false;
    if (then === "") return true;
    const next = cmds[j + 1]!;
    if (then === "&&") { hopped = true; j++; continue; }
    if ((then === "|" || then === "|&") && on.has("pipefail")) { j++; continue; }
    // In a group "set -e" may end only the group, or nothing.
    if (then === ";" || then === "\n") return (on.has("errexit") && !hopped && !groupsOf(cmds, k).length) || (HANDS_ON.test(next.raw) && !inOwnShell(cmds, j + 1));
    const leavesWith = then === "||" && /^exit\s/.test(next.words) && fails(next.words.slice(5).trim()) && !inOwnShell(cmds, j + 1);
    // PowerShell 7 knows no `exit` behind "||" ("the term 'exit' is not recognized"): the line goes on with that error.
    if (!POWERSHELL || !leavesWith || !next.then) return leavesWith;
    j++;
  }
}

/** A folder as one key: resolved, and case-folded on Windows. */
function folderKey(p: unknown): string {
  const dir = path.resolve(typeof p === "string" && p ? p : ".");
  return process.platform === "win32" ? dir.toLowerCase() : dir;
}

/** Only how a test run is shown, not what it tests: left out of the words that make two runs the same check. */
const SHOWN_ONLY = /\s(?:--silent|--verbose|--(?:no-)?colou?rs?|--test-reporter=\w+|--tb=\w+|-[qv]+)(?=\s|$)/g;
const REDIRECT = /\s*(?:\d|&)?>>?\s*(?:&\d|"[^"]*"|'[^']*'|[^\s"']+)/g;
const MOVES = /^(?:cd|chdir|sl|pushd|popd|Set-Location|Push-Location|Pop-Location)(?=\s|$)/i;
const INTO = /^(?:cd(?:\s+\/d)?|chdir|sl|pushd|Set-Location|Push-Location)\s+(?:--\s+)?("[^"]*"|'[^']*'|[^\s"'-][^\s"']*)[\s)}]*$/i;

/** What may stand in front of a command within a part of a line, besides its beginning. */
const IN_FRONT = String.raw`(?:[(){\`!]|\$[\w:.]+\s*\+?=|\b(?:if|elif|while|until|then|else|do)\s)\s*(?:\w+=\S*\s+)*`;
/** A test command that something else in the line runs: `if npm test`, `x=$(npm test)`, `$x = npm test`, `bash -c "npm test"`. Nothing shows how it ended. */
const RUNS_INSIDE = new RegExp(`${IN_FRONT}$`);
const RUNNER = String.raw`(?:bash|sh|zsh|dash|ksh|eval|trap|xargs|find|parallel|watch|cmd|pwsh|powershell|source|\.|coproc|ssh|su|script|flock|setsid|stdbuf|docker|podman|wsl|poetry|uv|pipenv|pdm|hatch|conda|iex|Invoke-(?:Expression|Command)|icm|Start-(?:Process|Job)|saps|start)(?:\.exe)?(?=\s)`;
const RUNS_WORDS = new RegExp(`(?:^|${IN_FRONT})${RUNNER}`, "i");
/** The same in a text in quotes: `echo "$(bash -c 'npm test')"`. */
const RUNS_IN_TEXT = new RegExp(`(?:\\$\\(|\`)\\s*${RUNNER}`, "i");
const runsTestInside = ({ lead, words, raw }: Part): boolean => {
  if (TEST_COMMAND.test(lead)) return true; // X="$(npm test)" node a.js
  const at = TEST_COMMAND.exec(raw)?.index ?? -1, front = raw.slice(0, Math.max(at, 0));
  return at > 0 && (RUNS_WORDS.test(words.slice(0, at)) || RUNS_IN_TEXT.test(front) || RUNS_INSIDE.test(front));
};

/** A shell without a script: it runs what it is given. */
const BARE_SHELL = /^(?:(?:(?:ba|z|da|k)?sh|pwsh|powershell|cmd)(?:\.exe)?(?:\s+-(?:s\s.*|\S*))*|iex|Invoke-Expression)\s*(?:[<>\d)}].*)?$/is;
const RUNS_A_FILE = /^(?:(?:(?:ba|z|da|k)?sh|pwsh|powershell|source|\.|&|node|python[\d.]*|perl|ruby)\s|\.{0,2}\/)/i;
/** Whether the line itself gives a program a text with a test command to run: `bash <<X`, `echo "npm test" | sh`, or a script that it writes first. */
function runsGivenTest(command: string, cmds: readonly Part[]): boolean {
  const texts = [...splitCommand(command, POWERSHELL).texts.map((t) => t.body), ...cmds.filter((c) => TEST_COMMAND.exec(c.words)?.index !== 0).map((c) => c.raw)];
  if (!texts.some((t) => TEST_COMMAND.test(t))) return false;
  const wrote = cmds.flatMap(({ raw }) => [...raw.matchAll(/(?:>\s*|\b(?:tee|Out-File|Set-Content|sc)\s+(?:-\w+\s+)?)["']?([^\s"'<>&|]+)/gi)].map((m) => path.basename(m[1]!)));
  return cmds.some(({ raw }) => BARE_SHELL.test(raw) || (RUNS_A_FILE.test(raw) && wrote.some((name) => raw.replace(REDIRECT, "").includes(name))));
}

/** How one test command ended. `hidden`: nothing shows it. `none`: it tested nothing, so it is no check. */
type End = "passed" | "failed" | "hidden" | "none";
interface TestRun {
  /** The test commands of the line, without where their output goes: what makes two runs the same check. */
  words: string;
  /** The folder they run in, after the line's own "cd". */
  dir: string;
  ends: End[];
}

/** What a PowerShell line may hold besides its one test run for the last program's code to be that run's: no other program. */
const NO_PROGRAM = /^(?:(?:Select|Sort|Group|Measure|Tee|Out|Format|Set|Add|Push|Pop|Get|Test|Write)-[A-Za-z]+|select|sls|sort|group|measure|tee|echo|write|cat|type|gc|dir|ls|gci|pwd|gl|cd|chdir|sl|pushd|popd|ft|fl)(?=\s|$)[^{(]*$|^\$[\w:]+\s*=\s*["']?[\w.]*["']?$|^$/i;
/** Where a command starts in a part of a line: at its front, behind `then` or `case a in b)`, in PowerShell's `if (...) { return }`. */
const FRONT = String.raw`(?:^|${IN_FRONT}|\b(?:builtin|command)\s+)`;
const WAY_OUT = new RegExp(`${FRONT}(?:exit|logout|return)(?=[\\s)}]|$)[ \\t]*([^\\s)}]*)`, "g");
/** What it runs may leave, or change what the names behind it mean. */
const TAKES_OVER = new RegExp(`${FRONT}(?:eval|source|\\.)(?=\\s)|\\(\\)\\s*\\{|^function\\s`);
/**
 * Whether the line can end with 0 at the command at `j`, so that the rest of it never ran. Not by an `exit 1`; behind "||"
 * bash's `exit` and `exit $?` hand on the failure (PowerShell's `exit` ends with 0, and its `$?` is true or false).
 */
function leaves(cmds: readonly Part[], j: number): boolean {
  const { words, raw, lead } = cmds[j]!, behindOr = !POWERSHELL && cmds[j - 1]?.then === "||";
  if ((/\bexec\s/.test(lead) && !behindOr) || (POWERSHELL && /::\s*(?:Exit|FailFast)\s*\(|\bSetShouldExit\b/i.test(raw))) return true;
  return [...words.matchAll(WAY_OUT)].some((m) => {
    const code = raw.slice(m.index + m[0].length - m[1]!.length, m.index + m[0].length);
    if (/exit/.test(m[0]) && fails(code)) return false;
    return !(behindOr && m.index === 0 && /^exit/.test(words) && /^(?:"?\$\?"?)?$/.test(code));
  });
}

/**
 * Whether the line can end well although the command at `k` never ran: it stands behind "||" or in a group that does, or
 * behind an "exit"; or a trap answers with an exit code of its own.
 */
function maySkip(cmds: readonly Part[], k: number): boolean {
  const first = startOf(cmds, k), inside = [first, ...groupsOf(cmds, first).map((g) => g.from)];
  return cmds.some((c, j) => (j < first && (leaves(cmds, j) || (c.then === "||" && inside.includes(j + 1)))) || (/(?:^|\s)trap\s/.test(c.words) && /\bexit\b/.test(c.raw)));
}

/**
 * The exit code of the program at `k` itself, where the shell was asked for it (`askExits`): bash tells those of the last
 * pipeline it ran, PowerShell that of the last program. Undefined unless the line leaves no doubt that this is the one.
 */
function ownExit(cmds: readonly Part[], k: number, exits: StepRecord["exits"], lineCode: number): number | undefined {
  if (exits?.program !== undefined) return cmds.every((c, j) => j === k || (NO_PROGRAM.test(c.words) && !/LASTEXITCODE\s*=/i.test(c.words))) ? exits.program : undefined;
  if (!exits?.pipe) return undefined;
  let last = cmds.length - 1;
  while (last > k && isEnd(cmds[last]!)) last--;
  const first = startOf(cmds, last), length = last - first + 1;
  if (groupsOf(cmds, last).some((g) => g.from < first)) return undefined; // of a shell within this one nothing is told
  if (k < first || exits.pipe.length !== length || !/^[;\n]?$/.test(cmds[last]!.then)) return undefined;
  // The pipeline ran if the shell came to it: not behind "||", nor behind a way out.
  if (exits.pipe.at(-1) !== lineCode || cmds[first - 1]?.then === "||" || cmds.slice(0, first).some((c, j) => leaves(cmds, j) || (TAKES_OVER.test(c.words) && cmds[j - 1]?.then !== "||"))) return undefined;
  // `npm test | grep fail` fails because it found none. That a line failed can also mean that it stopped before: at a pipeline of another length.
  if (lineCode !== 0 && (cmds.some((c) => /[({]/.test(c.lead)) || cmds.slice(0, first).some((c, j) => !/^\|&?$/.test(c.then) && !/^[;\n]$/.test(c.then) && j - startOf(cmds, j) + 1 === length) || cmds.some((c) => /^set\s/.test(c.words)))) return undefined;
  return exits.pipe[k - first];
}

/** The programs of a command step whose own exit code the shell told beyond doubt. `last`: its code is the line's. */
export function pipeExits(s: StepRecord): Array<{ words: string; raw: string; code: number; last: boolean }> {
  if (!s.exits || !COMMAND_TOOLS.has(s.tool) || s.denied) return [];
  const cmds = commandsOf(shellCommand(s)), lineCode = Number(/^exit code (-?\d+)/.exec(s.output)?.[1] ?? 1), end = cmds.findLastIndex((c) => !isEnd(c));
  return cmds.flatMap(({ words, raw }, k) => {
    const code = ownExit(cmds, k, s.exits, lineCode);
    return code === undefined || !words ? [] : [{ words, raw, code, last: k === end }];
  });
}

function endOf(words: string, code: number | undefined, piped: boolean): End {
  if (code === 0) return "passed";
  if (code === undefined) return "hidden";
  // Not there (126, 127), called with options it does not know, or no test found: it says nothing about the code.
  if (code === 126 || code === 127 || (code === 9 && /^node\b/.test(words)) || ((code === 4 || code === 5) && /^(?:pytest|python3? -m pytest)\b/.test(words))) return "none";
  // A broken pipe, as a shell, Node and Python report it: `head` had seen enough, not a test that failed.
  return piped && (code === 141 || code === 7 || code === 120) ? "hidden" : "failed";
}
/** All that a Python without the test module says, or npm in a project without such a script: no test ran. */
const NO_TESTS = /^exit code \d+[^\n]*\n(?:stderr:\n)?(?:\S*python[\d.]*(?:\.exe)?: No module named [\w.]+\s*$|npm (?:error|ERR!) Missing script: |\s*> \S+ test\n> echo \\?"Error: no test specified\\?" && exit 1\n)/i;

/**
 * The test commands of a step that ran a command line, and how each ended; undefined when it has none. Each is a command
 * of its own ("cd a && npm test"), not a word in another one ("grep -rn tsc package.json"). Where a failure of it is the
 * line's failure, the line's exit code tells; else only its own (E-1643). Only "set" options given before one, outside a
 * subshell, count (not "echo pipefail" or "set +o pipefail").
 */
function testRunOf(s: StepRecord): TestRun | undefined {
  if (!COMMAND_TOOLS.has(s.tool) || s.denied || s.approved === false || !/^exit code /.test(s.output)) return undefined;
  const cmds = commandsOf(shellCommand(s)), on = new Set<string>();
  const lineCode = Number(/^exit code (-?\d+)/.exec(s.output)?.[1] ?? 1);
  const run: TestRun = { words: "", dir: folderKey(inputOf(s).cwd), ends: [] };
  let moved = 0;
  cmds.forEach(({ words, raw, env, depth }, k) => {
    // Each part of a pipe is a shell of its own, and so may a group be.
    if (!POWERSHELL) setOptions(words, on, !/^(?:&&|\|\||\|&?)$/.test(cmds[k - 1]?.then ?? "") && !PIPED.test(cmds[k]!.then) && !groupsOf(cmds, k).length && !isLoose(cmds, k));
    if (MOVES.test(raw) && !run.words) {
      const into = INTO.exec(raw)?.[1];
      run.dir = into ? folderKey(path.resolve(run.dir, into.replace(/^(["'])(.*)\1$/, "$2"))) : `${run.dir} ${raw}`; // "cd -", "popd": a folder of its own
      moved = depth;
    }
    if (TEST_COMMAND.exec(words)?.index !== 0) return;
    if (!run.words && moved > depth) run.dir += ` ${shellCommand(s)}`; // moved in a subshell only
    const code = failureShows(cmds, k, on) ? (s.ok ? lineCode : lineCode || 1) : ownExit(cmds, k, s.exits, lineCode);
    run.ends.push(NO_TESTS.test(s.output) ? "none" : isLoose(cmds, k) || (code === 0 && maySkip(cmds, k)) ? "hidden" : endOf(words, code, !failureShows(cmds, k, on)));
    run.words += `${run.words ? " && " : ""}${env}${raw.replace(REDIRECT, "").replace(/[\s)}]+$/, "").replace(SHOWN_ONLY, "").replace(/\s+/g, " ")}`;
  });
  if (run.words && (cmds.some(runsTestInside) || runsGivenTest(shellCommand(s), cmds))) run.ends.push("hidden");
  return run.words ? run : undefined;
}

/** Whether all test commands of a step passed; undefined when nothing shows it. */
const outcomeOf = ({ ends }: TestRun): boolean | undefined => (ends.includes("failed") ? false : ends.every((e) => e === "passed") ? true : undefined);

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
    const run = testRunOf(s), passed = run && outcomeOf(run);
    return run && passed !== undefined ? { base: `shell:${run.dir}:${run.words}`, filter: "", label: `\`${run.words.slice(0, 80)}\``, passed } : undefined;
  }
  if (s.tool === "workspace_run") {
    // A run in a workspace's sandbox: ok is exit code 0. Whether it exercised what was built is judged in evidence.ts.
    const what = workspaceRunName(i);
    return { base: `workspace_run:${String(i.workspace ?? "")}:${what}`, filter: "", label: `workspace_run ${what}`.slice(0, 100), passed: s.ok };
  }
  return undefined;
}

/** A step's check passed (undefined: it ran none, or nothing shows how it ended). */
export const checkPassed = (s: StepRecord): boolean | undefined => checkRun(s)?.passed;

/** What runs all tests there are. With a file, a folder or a pattern behind it (`pytest test_b.py`, `npx jest -t sum`), or as a script of another name (`npm run test:b`), it runs some of them. */
const ALL_TESTS = /^(?:\w+=\S* )*(?:(?:npm|pnpm|yarn|bun|deno) (?:run )?(?:test|t)|node --test|(?:npx )?(?:vitest|jest|mocha)(?: run)?|(?:python3? -m )?pytest|python3? -m unittest(?: discover)?|cargo test|go test \.\/\.\.\.|dotnet test|make (?:test|check))(?: (?:--(?= |$)|--?(?!-|(?:t|k|m|run|filter|grep|only|select|test[\w-]*)\b)[\w-]+(?:=\S*)?))*$/i;
function ranAll(s: StepRecord): boolean {
  const i = inputOf(s), given = (v: unknown) => typeof v === "string" && v.trim() !== "";
  if (s.tool === "run_checks") return String(i.kind ?? "test") === "test" && !given(i.filter);
  return s.tool === "self_check" ? !given(i.tests) : ALL_TESTS.test(testRunOf(s)?.words ?? "");
}
/** All tests ran and failed, and since then only some of them passed: "npm test passes" is not what the record says. The same script typed out is all of them, too: npm prints it. */
export function onlySomeAgain(steps: readonly StepRecord[]): boolean {
  const at = steps.findLastIndex((s) => checkPassed(s) === false && ranAll(s)), failed = steps[at];
  const since = failed ? steps.slice(at + 1).filter((s) => checkPassed(s) === true) : [];
  return since.length > 0 && !since.some((s) => ranAll(s) || checkRun(s)!.base === checkRun(failed!)!.base || failed!.output.includes(`\n> ${testRunOf(s)?.words}\n`));
}

/** The test commands of a step that ran but whose result nothing shows, for the model and the note to name; else undefined. */
export function hiddenCheck(s: StepRecord): string | undefined {
  const run = testRunOf(s);
  return run && outcomeOf(run) === undefined && run.ends.includes("hidden") ? run.words.slice(0, 80) : undefined;
}

/** What a workspace run ran, named from the project's top: started in a folder (E-1573) it is the same program, and its good run settles a failed one. */
function workspaceRunName(i: Record<string, unknown>): string {
  const folder = typeof i.cwd === "string" ? i.cwd.trim().replace(/\\/g, "/").replace(/^(?:\.?\/)+|\/+$/g, "").replace(/^\.$/, "") : "";
  const named = (f: unknown): string => { const file = String(f ?? "?").replace(/^\.\//, ""); return folder && !file.startsWith(`${folder}/`) ? `${folder}/${file}` : file; };
  if (i.kind === "node") return `node ${named(i.entry)}`;
  return `tests${Array.isArray(i.files) && i.files.length ? ` ${i.files.map(named).join(", ")}` : folder ? ` of ${folder}` : ""}`;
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
  const run = testRunOf(s);
  if (run && TEST_RUNNER.test(command) && outcomeOf(run)) return true;
  // A test run that failed or hides its result is no run of the program: something else in the line must be one.
  if (run && !commandsOf(command).some((p) => TEST_COMMAND.exec(p.words)?.index !== 0 && PROGRAM.test(p.raw))) return false;
  const printed = s.output.replace(/^exit code 0\b[^\n]*\n?/, "").trim();
  return PROGRAM.test(command) && printed.length > 0 && !CRASHED.test(printed);
}
