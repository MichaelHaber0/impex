// What a program inside a longer command line really ended with (E-1549, E-1643). A shell answers with the exit code of the
// last one, so `npm test 2>&1 | tail -20` "passes" whatever the tests did, and `git push | tail -1` when nothing was pushed.
// The summary that tests print does not settle it
// either: a lint step behind the tests, a missed coverage limit and a first suite that `tail` cut off all end in "fail 0".
// So the shell itself is asked: behind the command's output it prints its own record of the exit codes, on a line marked
// with a number of this one call, and that line is taken out again. Nothing the command prints can stand in for it.
import { randomInt } from "node:crypto";

export const TEST_COMMAND = /\b(npm (run )?(test|t)\b|npx (tsc|vitest|jest|eslint|mocha)|node --test|tsc\b|pytest|python3? -m (pytest|unittest|py_compile|compileall)|cargo (test|check|clippy|build)|go (test|vet|build)|dotnet (test|build)|mvn |gradle|make (test|check)|deno (test|check)|bun test|ruff|mypy|eslint)\b/i;

/** `pipe`: the exit code of each program of the last pipeline (bash). `program`: that of the last program that ran (PowerShell). */
export interface Exits { pipe?: number[]; program?: number }

export interface Asked {
  /** The command as it is to be run. */
  script: string;
  /** Its output without the marked line, and the exit codes; without them when the command ended before it could say. */
  read(stdout: string): { stdout: string; exits?: Exits };
}

/**
 * An `exit` that may end a line well. In a login shell, which IMPEX uses, it first runs ~/.bash_logout (every user of Ubuntu
 * has one), and the last pipeline is then one of that file. An `exit 1`, or an `exit` behind "||", ran only if the line failed.
 */
const ENDS_WELL = /(?:^|[;&(){\n]|\b(?:then|else|do|builtin|command)\s)\s*(?:exit|logout)\b(?!\s+[1-9])|\|\|\s*(?:exit|logout)\s+0/;

/** A backtick at the end would take PowerShell's next line, which is the question, into the command; and these must stand first in a script. */
const NOT_ASKED = /`\s*$|^\s*(?:(?:using|param|begin|process|end|dynamicparam)\b|#requires\b)/i;

/** Only for a line whose own exit code can hide how a program of it ended: a pipe, in PowerShell also `npm test; echo done` and `(npm test 2>&1)[-5..-1]`. */
export function askExits(command: string, powershell: boolean): Asked {
  const hides = powershell && TEST_COMMAND.test(command) ? /[|;\n{(]/ : /(?<!\|)\|(?!\|)/;
  if (!hides.test(command) || (powershell ? NOT_ASKED : ENDS_WELL).test(command)) return { script: command, read: (stdout) => ({ stdout }) };
  const mark = String(randomInt(10 ** 11, 10 ** 12));
  const script = powershell
    // The question must not change the answer: a last statement that failed still ends the script with code 1. (An `exit 1` does
    // so, too, but throws away a table that PowerShell has not printed yet.)
    ? `$global:LASTEXITCODE=$null;${command}\n$__ok=$?;[Console]::Out.WriteLine();[Console]::Out.WriteLine(-join(${mark},[char]58,$LASTEXITCODE));if(-not $__ok){Write-Error x -ErrorAction Ignore}`
    // On the command's own first line, so that the shell's messages keep their line numbers. The exit code stays the command's.
    : `trap 'printf "\\n${mark}:%s\\n" "\${PIPESTATUS[*]}"' EXIT; ${command}`;
  return {
    script,
    read(stdout) {
      const m = new RegExp(`\\r?\\n?${mark}:([^\\r\\n]*)(?:\\r?\\n)?`).exec(stdout);
      if (!m) return { stdout };
      const codes = (m[1]!.match(/-?\d+/g) ?? []).map(Number);
      return { stdout: stdout.slice(0, m.index) + stdout.slice(m.index + m[0].length), ...(codes.length ? { exits: powershell ? { program: codes[0]! } : { pipe: codes } } : {}) };
    },
  };
}

/** Said behind the exit code when it does not tell how the programs ended, so that the model does not take a failed test run for a pass. (141: `head` had seen enough.) */
export function exitsNote(code: number | null, exits: Exits | undefined): string {
  if (code === 0 && exits?.pipe?.some((c) => c !== 0 && c !== 141)) return ` (the programs of the pipe ended with ${exits.pipe.join(", ")})`;
  return exits?.program !== undefined && (exits.program === 0) !== (code === 0) ? ` (its last program ended with ${exits.program})` : "";
}
