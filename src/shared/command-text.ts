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

/** The command lines alone, for a check that asks only which commands run. */
export const commandsOnly = (text: string, powershell = false): string => lettersAway(splitCommand(text, powershell).command.replace(MARKED, ""));

/**
 * What the reader below is in. A carried text ("text"), `"${`, which is `${...}` within a text or double quotes, and the sum
 * `((` are read as what stands in double quotes: only `$`, backticks and backslashes mean something there.
 */
type Within = '"' | "text" | '"${' | "((" | "$(" | "(" | "${" | "case";
interface Level {
  by: Within;
  /** What closes it. */
  end: string;
  /** From where on it is in `out`, in `line` and in the text itself. */
  from: number;
  at: number;
  raw: number;
  /** A sum: the brackets open in it, and how to go back to its start. */
  open: number;
  back?: () => void;
}
/** Behind it a command starts, so that `case` is no argument. */
const BEFORE_COMMAND = /(?:^|[;&|(){}\n]|(?:^|[\s;&|(){}])(?:then|else|do|if|elif|while|until|!|time|time -p|coproc))$/;
/** Behind it `esac` and the `}` of `${ ...; }` may stand, too. */
const BEFORE_END = /(?:^|[\s;&|(){}])(?:in|fi|done|esac)$/;
/** So many times `((` may turn out to be no sum, in all that one line holds. After that each is read as two brackets. */
const MAX_BACK = 20;
/** Up to the end of `'...'`, and of `$'...'`, where a backslash takes the quote behind it. */
const PLAIN = /[^']*/y, ANSI = /(?:[^'\\]|\\[\s\S])*/y;

/** bash counts the brackets of a sum once more as mere letters. `$(( $(echo a # )⏎) ))` is none for it: it runs what `echo` prints. */
const evenBrackets = (sum: string): boolean => {
  let open = 0;
  for (const [c] of sum.replace(/\\[\s\S]|'[^']*(?:'|$)|"(?:\\[\s\S]|[^"\\])*(?:"|$)/g, "").matchAll(/[()]/g)) if ((open += c === "(" ? 1 : -1) < 0) return false;
  return open === 0;
};

/**
 * Splits a command line into its commands and the texts it carries. Quotes, comments, substitutions and arithmetic are
 * followed as the shell does, so that `echo "<<EOF"` or `# <<EOF` hides nothing that runs. An escaped quote or bracket
 * becomes a letter (`handedOn` gives it back) and a continued line one line: the checks behind this one know only plain quotes and whole lines.
 */
export const splitCommand = (given: string, powershell = false): SplitCommand => (powershell ? splitPowerShell(given) : read(given));

/** With `ran` the text is one that a command carries, and each command that the shell runs while it reads it is put there as it is written. */
function read(given: string, ran?: string[], left = { back: MAX_BACK }): SplitCommand {
  const text = unmarked(given);
  const texts: CarriedText[] = [];
  const quoted: string[] = [];
  const runs: string[] = [];
  /** What `k` is in: nothing is the command line itself. */
  const inside: Level[] = ran ? [{ by: "text", end: "", from: 0, at: 0, raw: 0, open: 0 }] : [];
  const by = () => inside.at(-1)?.by;
  const inQuotes = () => ['"', "text", '"${', "(("].includes(by() ?? "");
  /** Texts opened on this line, which start on the next one: per command line, as one within reads its own. */
  let waiting: Array<Array<{ n: number; word: string; tabs: boolean }>> = [[]];
  let out = "";
  let line = "";
  let k = 0;
  let fresh = true; // a word starts here, where `#` opens a comment
  /** Where `((` is no sum: `$((a); (b))` runs a and b. */
  const brackets = new Set<number>();
  const put = (s: string) => { out += s; line += s; };
  /** In the text itself, not in a command within it: what that one runs is told by reading it. */
  const inText = () => ran !== undefined && waiting.length === 1;
  const tell = (command: string) => { if (inText()) ran!.push(command); };
  /** Puts what opens it and goes in. */
  const enter = (b: Within, opens: string, end: string) => {
    const was = { out, line, k, wasFresh: fresh, texts: texts.length, quoted: quoted.length, runs: runs.length, ran: ran?.length, inside: inside.length, waiting: waiting.length, opened: waiting.at(-1)!.length };
    const back = () => {
      ({ out, line, k, wasFresh: fresh } = was);
      texts.length = was.texts;
      quoted.length = was.quoted;
      runs.length = was.runs;
      if (ran) ran.length = was.ran!;
      inside.length = was.inside;
      waiting.length = was.waiting;
      waiting.at(-1)!.length = was.opened;
      brackets.add(k);
      left.back--;
    };
    put(opens);
    k += opens.length;
    inside.push({ by: b, end, from: out.length, at: line.length, raw: k, open: 0, ...(b === "((" ? { back } : {}) });
    if (b === "$(") { waiting.push([]); fresh = true; }
  };
  /** A quote within a quoted text, `"${x:-"a"}"`, is a letter for the checks, which would take it for the end. */
  const quote = () => (inQuotes() ? asLetter('"') : '"');
  /** Leaves what `k` is in, with what closes it. */
  const leave = (c: string) => {
    const was = inside.pop()!;
    k += c.length;
    if (was.by === "$(") {
      const left = waiting.pop()!; // `$(cat <<EOF)`: its text is on the lines behind this one
      waiting.at(-1)!.push(...left);
      if (inQuotes()) quoted.push(out.slice(was.from));
      tell(text.slice(was.raw, k - c.length));
      out += c;
      runs.push(line.slice(was.at));
      line = `${line.slice(0, was.at - 2)}${FILL}${runs.length - 1}${FILL}`;
    } else if (was.by === "((") {
      const sum = text[was.raw - 3] === "$"; // a number, or a command that only counts
      out += c;
      line = line.slice(0, was.at - (sum ? 3 : 2)) + (sum ? "0" : ": ") + (line.slice(was.at).match(FILLED) ?? []).join("");
      fresh = !sum;
    } else {
      put(c === '"' ? quote() : c);
      fresh = was.by === "("; // after `$(...)` the word goes on: the `#` in `$(echo 1)#b` is a letter
    }
  };
  /** Takes in what runs within a word, read by itself: its marks are numbered behind the ones here. */
  const take = (command: string) => {
    tell(command);
    const s = read(command, undefined, left), run = runs.length, first = texts.length;
    const shifted = (t: string) => t.replace(FILLED, (_, n: string) => `${FILL}${Number(n) + run}${FILL}`).replace(MARKED, (_, n: string) => `<<${MARK}${Number(n) + first}`);
    texts.push(...s.texts);
    runs.push(...s.runs.map(shifted), shifted(s.line));
    if (inQuotes()) quoted.push(...s.quoted.map(shifted), shifted(s.command));
    return { command: shifted(s.command), mark: `${FILL}${runs.length - 1}${FILL}` };
  };
  const lineEnd = (from: number) => { const e = text.indexOf("\n", from); return e < 0 ? text.length : e; };
  /** A command may start here. */
  const starts = () => BEFORE_COMMAND.test(before()), ends = () => starts() || BEFORE_END.test(before());
  const before = () => {
    let e = out.length;
    while (out[e - 1] === " " || out[e - 1] === "\t") e--;
    return out.slice(Math.max(0, e - 10), e);
  };
  for (;;) {
    if (k >= text.length) {
      const sum = inside.find((l) => l.by === "((");
      if (!sum) break;
      sum.back!(); // never closed
    }
    const c = text[k]!, next = text[k + 1];
    const level = inside.at(-1);
    const wasFresh: boolean = fresh;
    fresh = false;
    if (c === "\\" && next !== undefined) {
      const goesOn = /^\r?\n/.exec(text.slice(k + 1, k + 3))?.[0];
      put(goesOn ? "" : SPECIAL.test(next) ? asLetter(next) : c + next);
      k += 1 + (goesOn?.length ?? 1);
      fresh = goesOn !== undefined && wasFresh; // it joins the lines, also within a word
    } else if (c === "`") {
      // Up to the next one without a backslash, whatever stands in it, a comment too. Then `\``, `\$` and `\\` in it are the character itself.
      let e = k + 1;
      while (e < text.length && text[e] !== "`") e += text[e] === "\\" ? 2 : 1;
      const { command, mark } = take(text.slice(k + 1, e).replace(by() === '"' ? /\\([$`"\\])/g : /\\([$`\\])/g, "$1"));
      out += `\`${command}\``;
      line += mark;
      k = e + 1;
    } else if (/^\$?\(\(/.test(text.slice(k, k + 3)) && (c === "$" || !inQuotes()) && !brackets.has(k) && left.back > 0) {
      enter("((", c === "$" ? "$((" : "((", "))");
    } else if ((next === "(" && (c === "$" || (!inQuotes() && (c === "<" || c === ">")))) || (c === "$" && /^\{[ \t\n|]/.test(text.slice(k + 1, k + 3)))) {
      enter("$(", c + next, next === "(" ? ")" : "}"); // `$(...)`, `<(...)`, and bash 5.3's `${ ...; }`
    } else if (c === "$" && next === "{") {
      enter(inQuotes() ? '"${' : "${", "${", "}"); // a `)`, a `#` or a `<<` in it is a character
    } else if (level?.by === "((" && (c === "(" || c === ")")) {
      const sum = text[level.raw - 3] === "$";
      if (c === ")" && level.open === 0 && next === ")" && (!sum || evenBrackets(text.slice(level.raw, k)))) {
        leave("))");
      } else if (c === ")" && level.open === 0 && !sum) {
        level.back!();
      } else if (c === ")" && level.open < 0) { // `$((a); (b))` is a command, and its end the one that counting brackets finds
        const from = level.raw - 1, e = k;
        level.back!();
        const { command, mark } = take(text.slice(from, e));
        out += `$(${command})`;
        line += mark;
        k = e + 1;
      } else {
        level.open += c === "(" ? 1 : -1;
        put(c);
        k++;
      }
    } else if (level?.by === "((" && c === "#" && inText() && /[ \t\n]/.test(text[k - 1]!)) {
      put(text.slice(k, lineEnd(k))); // only here a sum knows comments
      k = lineEnd(k);
    } else if (level && c === level.end && level.by !== "$(" && level.by !== "((") {
      leave(c);
    } else if (c === "'" && (level?.by === '"${' || level?.by === "((")) {
      // Its end is that of a quoted text, yet what stands in it is run.
      const to = text[k - 1] === "$" && !inText() ? ANSI : PLAIN;
      to.lastIndex = k + 1;
      const all = to.exec(text)![0], closed = text[k + 1 + all.length] === c;
      const within = closed ? all : "";
      put(closed ? `'${within.replaceAll('"', asLetter('"')).replaceAll("\\'", asLetter("'"))}'` : c);
      for (const w of ranInText(within)) line += take(w).mark;
      k += closed ? within.length + 2 : 1;
    } else if (c === '"' && level?.by !== "text") {
      enter('"', quote(), c);
    } else if (inQuotes()) {
      put(c);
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
    } else if (level?.by === "${") {
      put(c);
      k++;
    } else if (c === "#" && wasFresh) {
      k = lineEnd(k);
      fresh = true;
    } else if (c === "<" && next === "<") {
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
    } else if (level && wasFresh && /^case[ \t\n]/.test(text.slice(k, k + 5)) && starts()) {
      enter("case", "case", ""); // the `)` behind each of its patterns closes no bracket around it
    } else if (level?.by === "case" && wasFresh && /^esac(?!\w)/.test(text.slice(k, k + 5)) && ends()) {
      leave("esac");
      fresh = false;
    } else if (level?.by === "$(" && c === level.end && (c === ")" || ends())) {
      leave(c); // the `}` of `${ ...; }` closes it only where a command may start
    } else if (c === "(") {
      enter("(", c, ")");
      fresh = true;
    } else {
      put(c);
      k++;
      fresh = /[ \t\n;|&)]/.test(c); // no other blank ends a word
      if (c !== "\n") continue;
      const end = inside.findLast((l) => l.by === "$(")?.end;
      for (const w of waiting.at(-1)!) {
        const t = texts[w.n]!;
        while (k < text.length && !t.closed) {
          const e = lineEnd(k), whole = text.slice(k, e).replace(/\r$/, "");
          const line = w.tabs ? whole.replace(/^\t+/, "") : whole;
          t.closed = line === w.word;
          if (end && !t.closed && line.startsWith(w.word) && line.includes(end, w.word.length)) { // `EOF)` in `$(...)`
            t.closed = true;
            k += whole.length - line.length + w.word.length;
          } else {
            if (!t.closed) t.body += `${whole}\n`;
            k = Math.min(text.length, e + 1);
          }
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
  const ran: string[] = [];
  if (powershell) splitPowerShell(body, ran); else read(body, ran);
  return ran;
}
