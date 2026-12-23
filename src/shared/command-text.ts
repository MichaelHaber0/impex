// Text that a command line carries along (E-1546): the lines between `<<'EOF'` and `EOF` in bash, or between `@'` and `'@` in
// PowerShell, are what a program is given, not commands. IMPEX's checks read them line by line as commands: a README that a
// task wrote was "a program IMPEX does not know", so every later step of the task asked Michael, and an "npm test" in it
// could count as a test run. This takes such text out and leaves a mark in its place, so that a check can still look at it
// when a program is given it to run. Comments go too: they run nothing.

export interface CarriedText {
  body: string;
  /** Its opening had quotes: the shell gives it on as it stands. Without them the shell runs the `$(...)` and backticks in it. */
  literal: boolean;
  /** Its closing line is there. Without one the shell takes everything to the end, or refuses the command. */
  closed: boolean;
}

export interface SplitCommand {
  /** The command without comments and carried texts. A mark stands where text number n was given (`carriedIn` reads it). */
  command: string;
  texts: CarriedText[];
  /** What runs inside double quotes (`"$(node a.js)"`), which a split into words takes for one word. */
  quoted: string[];
  /** The command with a mark in place of each `$(...)`, backticks and `<(...)`: its output is a part of a word there (`filledIn` reads it). */
  line: string;
  /** What each of those runs, with the marks of those within it. */
  runs: string[];
}

const MARK = "\u0001";
const MARKED = /<<\u0001(\d+)/g;
/** `<<EOF`, `<<-EOF`, `<< 'EOF'`, `<<\EOF`: the dash, then the closing word with or without quotes. */
const OPENS = /^<<(-?)[ \t]*(?:'([^'\n]+)'|"([^"\n$`\\]+)"|(\\?)([A-Za-z_][\w.!%+-]*))(?=[\s;|&()<>]|$)/;

/** What means something to the shell unless it is escaped. `\;` is left as it is: it ends find's -exec. */
const SPECIAL = /["'()|&{}<>#$`]/;
// An escaped one is only a character. A letter of its own stands for it, so that no check takes it for a quote or a bracket.
const LETTERS = /[\ue000-\ue07f]/g;
const asLetter = (c: string): string => String.fromCharCode(0xe000 + c.charCodeAt(0));
/** The text as the shell hands it on: `\"` is `"` for the program that gets it. */
export const handedOn = (text: string): string => text.replace(LETTERS, (l) => String.fromCharCode(l.charCodeAt(0) - 0xe000));
/** For a check that looks at words alone. */
export const lettersAway = (text: string): string => text.replace(LETTERS, "_");

/** A longer one is read as commands. */
const MAX_SUM = 2_000;

const FILL = "\u0002";
const FILLED = /\u0002(\d+)\u0002/g;
/** The numbers of the commands whose output fills a part of these words. */
export const filledIn = (words: readonly string[]): number[] => words.flatMap((w) => [...w.matchAll(FILLED)].map((m) => Number(m[1])));
/** Such a word as it was written. */
export const unfilled = (word: string, runs: readonly string[]): string => word.replace(FILLED, (_, n: string) => `$(${unfilled(runs[Number(n)] ?? "", runs)})`);

// PowerShell takes typographic quotes for plain ones: `“a”` is `"a"`, and `'a’` ends at the `’` (E-1643).
const plainQuotes = (text: string): string => text.replace(/[\u2018-\u201b]/g, "'").replace(/[\u201c-\u201e]/g, '"');
/** Words of PowerShell after which a new command or value starts. */
const PS_KEYWORD = /^(?:if|elseif|else|while|until|do|for|foreach|switch|return|throw|exit|try|catch|finally|trap|begin|process|end|function|filter|param)(?![\w.:\\/#-])/i;
/** `$x.y`, `$x[0]`, or `.y` right after a value: PowerShell ends the word there, so a `#` behind it opens a comment. */
const PS_MEMBER = /^(?:\$(?:[\w:?]+|\{[^{}]*\}))?(?:(?:\.|::)\w+|\[[^\]\n]*\])+$/;

/** The numbers of the texts marked in these words. */
export const carriedIn = (words: readonly string[]): number[] => words.flatMap((w) => [...w.matchAll(MARKED)].map((m) => Number(m[1])));

/** The command lines alone, for a check that asks only which commands run. */
export const commandsOnly = (text: string, powershell = false): string => lettersAway(splitCommand(text, powershell).command.replace(MARKED, ""));

/**
 * Splits a command line into its commands and the texts it carries. Quotes, comments, substitutions and arithmetic are
 * followed as the shell does, so that `echo "<<EOF"` or `# <<EOF` hides nothing that runs. An escaped quote or bracket
 * becomes a letter (`handedOn` gives it back) and a continued line one line: the checks behind this one know only plain quotes and whole lines.
 */
export function splitCommand(given: string, powershell = false): SplitCommand {
  const raw = given.replaceAll(MARK, "").replaceAll(FILL, "").replace(LETTERS, "");
  const text = powershell ? plainQuotes(raw) : raw;
  const texts: CarriedText[] = [];
  const quoted: string[] = [];
  const escape = powershell ? "`" : "\\";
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
    if (powershell || !/^\$?\(\(/.test(text.slice(k, k + 3)) || (text[k] === "(" && by() === '"')) return 0;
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
    } else if (c === escape && k + 1 < text.length) {
      const goesOn = /^\r?\n/.exec(text.slice(k + 1, k + 3))?.[0];
      put(goesOn ? (powershell ? " " : "") : SPECIAL.test(text[k + 1]!) ? asLetter(text[k + 1]!) : text.slice(k, k + 2));
      k += 1 + (goesOn?.length ?? 1);
      fresh = goesOn !== undefined && (powershell || wasFresh); // bash joins the lines, also within a word
    } else if (text[k + 1] === "(" && (c === "$" || (!powershell && by() !== '"' && (c === "<" || c === ">")))) {
      put(`${c}(`); // `$(...)`, and `<(...)` in bash
      enter("$(");
      k += 2;
      fresh = true;
    } else if (by() === '"') {
      if (c === '"') leave(c); else put(c);
      if (c === "`") { enter(c); fresh = true; }
      k++;
    } else if (c === "'") {
      const ansi = !powershell && text[k - 1] === "$"; // $'it\'s' knows backslashes, '...' does not
      let inner = "";
      for (k++; k < text.length && text[k] !== "'"; k++) {
        if (ansi && text[k] === "\\" && k + 1 < text.length) inner += text[++k] === "'" ? asLetter("'") : `\\${text[k]}`;
        else inner += text[k];
      }
      put(`'${inner}${k < text.length ? "'" : ""}`);
      k++;
    } else if (powershell && c === "@" && /^@["'][ \t]*\r?\n/.test(text.slice(k, k + 80)) && text.indexOf(`\n${text[k + 1]}@`, k) > 0) {
      const quote = text[k + 1]!;
      const start = lineEnd(k);
      const end = text.indexOf(`\n${quote}@`, start);
      put(` '<<${MARK}${texts.length}' `);
      texts.push({ body: end === start ? "" : `${text.slice(start + 1, end).replace(/\r$/, "")}\n`, literal: quote === "'", closed: true });
      k = end + 3;
    } else if (c === "#" && wasFresh) {
      k = lineEnd(k);
    } else if (powershell && c === "<" && text[k + 1] === "#") {
      const e = text.indexOf("#>", k);
      k = e < 0 ? text.length : e + 2;
    } else if (!powershell && c === "<" && text[k + 1] === "<") {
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
      fresh = closes && !powershell ? was === "(" : /[\s;|&()`]/.test(c);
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
