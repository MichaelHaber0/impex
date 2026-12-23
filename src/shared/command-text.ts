// Text that a command line carries along (E-1546): the lines between `<<'EOF'` and `EOF` in bash, or between `@'` and `'@` in
// PowerShell, are what a program is given, not commands. IMPEX's checks read them line by line as commands: a README that a
// task wrote was "a program IMPEX does not know", so every later step of the task asked Michael, and an "npm test" in it
// could count as a test run. This takes such text out and leaves a mark in its place, so that a check can still look at it
// when a program is given it to run. Comments go too: they run nothing.

import { splitPowerShell } from "./powershell-text.ts";
import { asLetter, FILL, FILLED, lettersAway, MARK, MARKED, SPECIAL, unmarked, type CarriedText, type SplitCommand } from "./command-marks.ts";
export { carriedIn, filledIn, handedOn, lettersAway, unfilled, type CarriedText, type SplitCommand } from "./command-marks.ts";

/** `<<EOF`, `<<-EOF`, `<< 'EOF'`, `<<\EOF`: the dash, then the closing word with or without quotes. */
const OPENS = /^<<(-?)[ \t]*(?:'([^'\n]+)'|"([^"\n$`\\]+)"|(\\?)([A-Za-z_][\w.!%+-]*))(?=[\s;|&()<>]|$)/;

/** A longer one is read as commands. */
const MAX_SUM = 2_000;

/** The command lines alone, for a check that asks only which commands run. */
export const commandsOnly = (text: string, powershell = false): string => lettersAway(splitCommand(text, powershell).command.replace(MARKED, ""));

/**
 * Splits a command line into its commands and the texts it carries. Quotes, comments, substitutions and arithmetic are
 * followed as the shell does, so that `echo "<<EOF"` or `# <<EOF` hides nothing that runs. An escaped quote or bracket
 * becomes a letter (`handedOn` gives it back) and a continued line one line: the checks behind this one know only plain quotes and whole lines.
 */
export function splitCommand(given: string, powershell = false): SplitCommand {
  if (powershell) return splitPowerShell(given);
  const text = unmarked(given);
  const texts: CarriedText[] = [];
  const quoted: string[] = [];
  /** What `k` is in: nothing is the command line itself. `$(` and a backtick start one within, from `from` on in `out` and from `at` on in `line`. */
  const inside: Array<{ by: '"' | "(" | "$(" | "`"; from: number; at: number }> = [];
  const by = () => inside.at(-1)?.by;
  /** Texts opened on this line, which start on the next one: per command line, as one within reads its own. */
  const waiting: Array<Array<{ n: number; word: string; tabs: boolean }>> = [[]];
  let out = "";
  let line = "";
  const runs: string[] = [];
  const put = (s: string) => { out += s; line += s; };
  const enter = (b: '"' | "(" | "$(" | "`") => { inside.push({ by: b, from: out.length, at: line.length }); if (b === "$(" || b === "`") waiting.push([]); };
  /** Leaves what `k` is in, with the character that closes it. */
  const leave = (c: string) => {
    const was = inside.pop()!;
    if (was.by !== "$(" && was.by !== "`") return put(c);
    waiting.pop();
    if (by() === '"') quoted.push(out.slice(was.from));
    out += c;
    runs.push(line.slice(was.at));
    line = `${line.slice(0, was.at - was.by.length)}${FILL}${runs.length - 1}${FILL}`;
  };
  let k = 0;
  let fresh = true; // a word starts here, where `#` opens a comment
  const lineEnd = (from: number) => { const e = text.indexOf("\n", from); return e < 0 ? text.length : e; };
  /** The length of `((...))` or `$((...))` at `k`, where << shifts and # is a letter, or 0: `$((a); (b))` runs a and b. */
  const arithmetic = () => {
    if (!/^\$?\(\(/.test(text.slice(k, k + 3)) || (text[k] === "(" && by() === '"')) return 0;
    let depth = 0;
    const last = Math.min(text.length, k + MAX_SUM);
    for (let e = k + (text[k] === "$" ? 2 : 1); e < last; e++) {
      const c = text[e]!;
      if (c === "\\") e++;
      else if (/["'`]/.test(c)) { const close = text.indexOf(c, e + 1); if (close < 0) return 0; e = close; } else if (c === "(") depth++;
      else if (c === ")" && --depth === 0) return text[e + 1] === ")" ? e + 2 - k : 0;
    }
    return 0;
  };
  /** What runs within arithmetic, with the marks of what runs within that. */
  const runsIn = (sum: string): string => ranInText(sum.replace(/^\$/, "")).map((c) => {
    const s = splitCommand(c);
    const base = runs.length;
    const shifted = (t: string) => t.replace(FILLED, (_, n: string) => `${FILL}${Number(n) + base}${FILL}`);
    runs.push(...s.runs.map(shifted), shifted(s.line));
    return `${FILL}${runs.length - 1}${FILL}`;
  }).join("");
  while (k < text.length) {
    const c = text[k]!;
    const wasFresh = fresh;
    fresh = false;
    const sum = c === "$" || c === "(" ? arithmetic() : 0;
    if (sum) {
      const all = text.slice(k, k + sum);
      out += all;
      line += (c === "$" ? "0" : ": ") + runsIn(all); // a number, or a command that only counts
      k += sum;
      fresh = c === "(";
    } else if (c === "\\" && k + 1 < text.length) {
      const goesOn = /^\r?\n/.exec(text.slice(k + 1, k + 3))?.[0];
      put(goesOn ? "" : SPECIAL.test(text[k + 1]!) ? asLetter(text[k + 1]!) : text.slice(k, k + 2));
      k += 1 + (goesOn?.length ?? 1);
      fresh = goesOn !== undefined && wasFresh; // it joins the lines, also within a word
    } else if (text[k + 1] === "(" && (c === "$" || (by() !== '"' && (c === "<" || c === ">")))) {
      put(`${c}(`); // `$(...)` and `<(...)`
      enter("$(");
      k += 2;
      fresh = true;
    } else if (by() === '"') {
      if (c === '"') leave(c); else put(c);
      if (c === "`") { enter(c); fresh = true; }
      k++;
    } else if (c === "'") {
      const ansi = text[k - 1] === "$"; // $'it\'s' knows backslashes, '...' does not
      let inner = "";
      for (k++; k < text.length && text[k] !== "'"; k++) {
        if (ansi && text[k] === "\\" && k + 1 < text.length) inner += text[++k] === "'" ? asLetter("'") : `\\${text[k]}`;
        else inner += text[k];
      }
      put(`'${inner}${k < text.length ? "'" : ""}`);
      k++;
    } else if (c === "#" && wasFresh) {
      k = lineEnd(k);
    } else if (c === "<" && text[k + 1] === "<") {
      const m = text[k + 2] === "<" ? null : OPENS.exec(text.slice(k, k + 200)); // <<< gives one word
      if (m) {
        waiting.at(-1)!.push({ n: texts.length, word: m[2] ?? m[3] ?? m[5]!, tabs: m[1] === "-" });
        put(` <<${MARK}${texts.length} `);
        texts.push({ body: "", literal: m[5] === undefined || m[4] !== "", closed: false });
        k += m[0].length;
      } else {
        const n = text[k + 2] === "<" ? 3 : 2;
        put(text.slice(k, k + n));
        k += n;
      }
    } else {
      const was = by();
      const closes = c === ")" ? was === "(" || was === "$(" : c === "`" && was === "`";
      if (closes) leave(c); else {
        put(c);
        if (c === '"' || c === "(" || c === "`") enter(c);
      }
      k++;
      // After `$(...)` and backticks the word goes on: the `#` in `$(echo 1)#b` is a letter.
      fresh = closes ? was === "(" : /[\s;|&()`]/.test(c);
      if (c !== "\n") continue;
      for (const w of waiting.at(-1)!) {
        const t = texts[w.n]!;
        while (k < text.length && !t.closed) {
          const e = lineEnd(k);
          const line = text.slice(k, e).replace(/\r$/, "");
          if ((w.tabs ? line.replace(/^\t+/, "") : line) === w.word) t.closed = true;
          else t.body += `${line}\n`;
          k = Math.min(text.length, e + 1);
        }
      }
      waiting[waiting.length - 1] = [];
    }
  }
  while (inside.length) leave(""); // never closed: what is there is still looked at
  return { command: out, texts, quoted, line, runs };
}

/** The commands that the shell runs while it reads a text that is not literal: `$(...)`, and in bash backticks. */
export function ranInText(body: string, powershell = false): string[] {
  const out: string[] = [];
  for (let k = 0; k < body.length; k++) {
    if (body[k] === (powershell ? "`" : "\\")) k++;
    else if (body[k] === "`") {
      const e = body.indexOf("`", k + 1);
      out.push(body.slice(k + 1, e < 0 ? undefined : e));
      k = e < 0 ? body.length : e;
    } else if (body[k] === "$" && body[k + 1] === "(" && body[k + 2] !== "(") {
      let depth = 1;
      let e = k + 2;
      for (; e < body.length && depth > 0; e++) depth += body[e] === "(" ? 1 : body[e] === ")" ? -1 : 0;
      out.push(body.slice(k + 2, depth === 0 ? e - 1 : undefined));
      k = e - 1;
    }
  }
  return out;
}
