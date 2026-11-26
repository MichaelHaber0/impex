// Ultra code and Deep code (2026-11-26): the two coding modes Michael turns on from the web app's toggles, or
// from any chat (Telegram, WhatsApp, email) by starting a message with the mode's name.
//   Deep code:  one long run on the strongest coding models that does not stop until the work is built, tested,
//               reviewed for bugs and checked again. Its finish gate is deepCodeGate below.
//   Ultra code: like Claude Code's ultracode. The work is fanned out to parallel sub-agents that each cover one
//               part or angle, every finding is checked by an adversarial verifier, and the verified findings are
//               synthesised before IMPEX implements (src/brain/ultracode.ts).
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

// Tools that change code, and the checks that count as proof that it works.
const CHANGES_CODE = new Set(["edit_code", "write_code"]);
const TEST_COMMAND = /\b(npm (run )?(test|t)\b|npx (tsc|vitest|jest|eslint|mocha)|node --test|tsc\b|pytest|python3? -m (pytest|unittest|py_compile|compileall)|cargo (test|check|clippy|build)|go (test|vet|build)|dotnet (test|build)|mvn |gradle|make (test|check)|deno (test|check)|bun test|ruff|mypy|eslint)\b/i;

function isCheck(s: StepRecord): boolean {
  if (!s.ok) return false;
  if (s.tool === "run_checks" || s.tool === "self_check") return /^PASSED/.test(s.output);
  if (s.tool === "shell") {
    const cmd = typeof s.input === "object" && s.input !== null ? String((s.input as { command?: unknown }).command ?? "") : "";
    return TEST_COMMAND.test(cmd) && /^exit code 0\b/.test(s.output);
  }
  return false;
}

export interface GateResult { ok: boolean; why?: string }

/**
 * Deep code's finish check: the task may end only when every change to the code has been followed by a passing
 * test, typecheck or build, and the last check after the last change passed. A task that changed no code
 * (a question, a review) passes.
 */
export function deepCodeGate(steps: readonly StepRecord[]): GateResult {
  let lastChange = -1;
  steps.forEach((s, i) => { if (s.ok && CHANGES_CODE.has(s.tool)) lastChange = i; });
  if (lastChange < 0) return { ok: true };
  const after = steps.slice(lastChange + 1);
  if (!after.some(isCheck)) {
    const failed = after.some((s) => ((s.tool === "run_checks" || s.tool === "self_check") && !/^PASSED/.test(s.output)) || (s.tool === "shell" && TEST_COMMAND.test(JSON.stringify(s.input ?? "")) && !/^exit code 0\b/.test(s.output)));
    return { ok: false, why: failed ? "the last tests or typecheck after your last change failed" : "nothing has run the tests or typecheck since your last change to the code" };
  }
  return { ok: true };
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
