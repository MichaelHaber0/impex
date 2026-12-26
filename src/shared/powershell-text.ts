// Reads a PowerShell line for IMPEX's checks (E-1645): takes its comments and here-strings out and marks what runs inside a word,
// as command-text.ts does for bash. PowerShell reads a line in two ways. After a command's name everything is an argument, where
// `a#b` and `it's#` hold no comment; in an expression a `#` opens one anywhere. Which of the two holds changes with nearly every
// character, so it is followed here for each bracket. `test/unit/powershell-reading.test.ts` compares it with PowerShell's own parser.
import { asLetter, FILL, INNER, MARK, unmarked, type CarriedText, type SplitCommand } from "./command-marks.ts";

/** "start": a statement may start here. "value": an expression. "command": the arguments of a command. "key": a name in `@{ name = value }`. */
type Mode = "start" | "value" | "command" | "key";
interface Level {
  /** "text": a here-string that is not literal, where only `$` and a backtick mean something. */
  by: '"' | "(" | "$(" | "{" | "@{" | "text";
  /** It is an argument of a command, or a part of one: what follows it is so, too. */
  given: boolean;
  /** From where on it is in `out`, in `line` and in the text itself. */
  from: number;
  at: number;
  raw: number;
  /** What holds behind its end: the mode, whether an argument may start there, and the argument so far. */
  then: Mode;
  fresh: boolean;
  word: string;
  behind: boolean;
}

/** Typographic quotes are plain ones for PowerShell: `“a”` is `"a"`, and `'a’` ends at the `’` (E-1643). */
export const plainQuotes = (text: string): string => text.replace(/[\u2018-\u201b]/g, "'").replace(/[\u201c-\u201e]/g, '"');

const KEYWORD = /^(?:if|elseif|else|while|until|do|for|foreach|switch|default|return|throw|exit|try|catch|finally|trap|begin|process|end|clean|dynamicparam|data|param|parallel|sequence|inlinescript)(?![\w.:\\/#-])/i;
/** What gets a name here is no command, and behind its block a statement may start. So behind a label. */
const NAMED = /^(?:(?:function|filter|workflow|configuration)[ \t]+[^\s(){};|&"'#]+|(?:class|enum)[ \t]+[^(){};|&"'#\n]+|:[A-Za-z_]\w*(?=\s))/i;
/** `$x.y`, `$x[0]`: the argument ends there, so a `#` behind it opens a comment. So does `-p:`. */
const MEMBER = /^\$(?:[\w:?]+|\{[^{}]*\})(?:(?:\.|::)\w+|\[[^\]\n]*\])+$/;
/** The same right behind a string or a bracket: `(a).y`. */
const MEMBER_BEHIND = /^(?:(?:\.|::)\w+|\[[^\]\n]*\])+$/;
const OPTION = /^-[A-Za-z_?][\w-]*:$/;
/** Only where an argument may start: `echo a>b` says "a>b". */
const REDIRECT = /^[1-6*]?>>?(?:&[12])?/;
const NAME_IN_BRACES = /^\$\{(?:`[\s\S]|[^`{}])*\}/;
/** What means something to PowerShell, or to the checks that read on, unless a backtick or a quote stands before it. */
const SPECIAL = /[\s"'()|&{}<>#$`;,]/;
const LETTERED = new RegExp(SPECIAL, "g");
const CONTROL: Record<string, string> = { 0: "\0", a: "\x07", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v" };
/** What a backtick and this character stand for outside of quotes. */
const escaped = (c: string): string => { const says = CONTROL[c] ?? c; return SPECIAL.test(says) || CONTROL[c] ? asLetter(says) : says; };

/** So many characters are looked at twice for the ends of here-strings. After that the first end mark counts. */
const MAX_STEPS = 1_000_000;

/** With `ran` the text is a here-string that is not literal, and each `$(...)` that PowerShell runs in it is put there as it is written. */
export function splitPowerShell(given: string, ran?: string[]): SplitCommand {
  // Each of the two alone ends a line. What a blank is for PowerShell and what for `\s` differs in two characters.
  const text = plainQuotes(unmarked(given)).replace(/\r(?!\n)/g, "\n").replaceAll("\u0085", " ").replaceAll("\ufeff", "_");
  const texts: CarriedText[] = [];
  const quoted: string[] = [];
  const runs: string[] = [];
  const levels: Level[] = ran ? [{ by: "text", given: false, from: 0, at: 0, raw: 0, then: "value", fresh: false, word: "", behind: false }] : [];
  let out = "";
  let line = "";
  let mode: Mode = ran ? "value" : "start";
  /** An argument may start here. */
  let fresh = true;
  /** The argument up to `k`, and whether it stands right behind a string or a bracket. */
  let word = "";
  let behind = false;
  /** `if`, `foreach` ...: what stands in the brackets behind it is no value, a statement follows them. */
  let keyword = false;
  let k = 0;
  const by = () => levels.at(-1)?.by;
  const inQuotes = () => by() === '"' || by() === "text";
  const is = (...modes: Mode[]): boolean => modes.includes(mode);
  const put = (s: string, inLine = s) => { out += s; line += inLine; };
  const begin = () => { mode = by() === "@{" ? "key" : "start"; fresh = true; behind = false; keyword = false; };
  /** A character of an argument, or of a value. */
  const say = (s: string, inLine = s) => {
    if (mode === "start") mode = "value";
    word = fresh ? s : word.length > 200 ? " " : word + s; // a longer one is none of those that end before a `#`
    fresh = false;
    put(s, inLine);
  };
  const enter = (b: Level["by"]) => {
    const then: Mode = b === "{" ? (mode === "command" ? "command" : "start") : mode !== "start" ? mode : b === "(" && keyword ? "start" : "value";
    levels.push({ by: b, given: b !== '"' && b !== "$(" && then === "command", from: out.length, at: line.length, raw: k + b.length, then, fresh: fresh || b === "{" || b === "(", word: `${word} `, behind });
    if (b !== '"') begin();
  };
  /** Leaves the innermost bracket or string, with the character that closes it. */
  const leave = (c: string) => {
    const was = levels.pop()!;
    if (was.by === "$(") {
      if (inQuotes()) quoted.push(out.slice(was.from));
      if (by() === "text") ran!.push(text.slice(was.raw, k));
      out += c;
      runs.push(line.slice(was.at));
      line = `${line.slice(0, was.at - 2)}${FILL}${runs.length - 1}${FILL}`;
    } else {
      if (was.given) line = `${line.slice(0, was.at)}${FILL}${runs.push(line.slice(was.at)) - 1}${INNER}`;
      put(c);
    }
    ({ then: mode, fresh, word } = was);
    behind = fresh || was.behind;
    keyword = false;
  };
  const lineEnd = (from: number) => { const e = text.indexOf("\n", from); return e < 0 ? text.length : e; };
  /** The next line that starts with `'@` or `"@`: where it is, or -1. */
  const marks: Record<string, number> = {};
  const nextMark = (quote: string, from: number): number => (marks[quote] === -1 || marks[quote]! >= from ? marks[quote]! : (marks[quote] = text.indexOf(`\n${quote}@`, from)));
  let steps = 0;
  /** Where the text ends whose first line ends at `from`. A `"@` within a `$(...)` of it ends nothing; PowerShell finds the end of that one by its brackets alone. */
  const endOf = (quote: string, from: number): number => {
    const first = nextMark(quote, from);
    let open = 0;
    for (let e = from; quote === '"' && first >= 0 && e < text.length && steps < MAX_STEPS; e++, steps++) {
      const c = text[e];
      if (c === "`") e++;
      else if (!open && c === "\n" && text.startsWith('"@', e + 1)) return e;
      else if (open ? c === "(" : c === "$" && text[e + 1] === "(") { if (!open++) e++; } else if (c === ")" && open) open--;
    }
    return first;
  };
  const commentHere = () => mode !== "command" || fresh || MEMBER.test(word) || (behind && MEMBER_BEHIND.test(word));

  while (k < text.length) {
    const c = text[k]!;
    const next = text[k + 1];
    if (c === "`" && is("command") && fresh && text.startsWith("--%", k + 1) && !inQuotes()) k++; else if (c === "`" && next !== undefined) {
      const goesOn = /^\r?\n/.exec(text.slice(k + 1, k + 3))?.[0];
      if (inQuotes()) put(goesOn ?? (/["$`]/.test(next) ? asLetter(next) : text.slice(k, k + 2)));
      else if (goesOn || (fresh && /\s/.test(next))) { put(" "); fresh = true; behind = false; } else { if (is("start")) mode = "command"; say(escaped(next)); }
      k += 1 + (goesOn?.length ?? 1);
      continue;
    }
    const name = c === "$" && next === "{" ? NAME_IN_BRACES.exec(text.slice(k, k + 300))?.[0] : undefined;
    if (inQuotes()) {
      const quote = c === '"' && by() === '"';
      if (quote && next === '"') { put(asLetter('"')); k += 2; } else if (quote) { leave(c); k++; } else if (c === "$" && next === "(") {
        put("$(");
        enter("$(");
        k += 2;
      } else { put(name ? plainName(name) : c); k += name?.length ?? 1; }
      continue;
    }
    if ((c === "#" || (c === "<" && next === "#")) && commentHere()) {
      const e = c === "#" ? lineEnd(k) : text.indexOf("#>", k + 2);
      if (c === "<") { put(" "); fresh = true; behind = false; }
      k = e < 0 ? text.length : c === "#" ? e : e + 2;
    } else if (c === "'") {
      let inner = "";
      for (k++; k < text.length && (text[k] !== "'" || text[k + 1] === "'"); k++) { if (text[k] === "'") { inner += asLetter("'"); k++; } else inner += text[k]; }
      const was: boolean = fresh;
      say(`'${inner}${k < text.length ? "'" : ""}`);
      fresh = was;
      behind ||= was;
      k++;
    } else if (c === "@" && (fresh || !is("command")) && /^@["'][ \t]*\r?\n/.test(text.slice(k, k + 80)) && nextMark(next!, lineEnd(k)) > 0) {
      const start = lineEnd(k), end = endOf(next!, start);
      say(` '<<${MARK}${texts.length}' `);
      texts.push({ body: end === start ? "" : `${text.slice(start + 1, end).replace(/\r$/, "")}\n`, literal: next === "'", closed: true });
      k = end + 3;
      fresh = behind = true;
    } else if (c === '"') {
      enter('"');
      put('"');
      k++;
    } else if (c === "$" && next === "(") {
      put("$(");
      enter("$(");
      k += 2;
    } else if (name) {
      say(plainName(name));
      k += name.length;
    } else if (c === "@" && (next === "(" || next === "{") && (fresh || !is("command"))) {
      if (is("start")) mode = "value";
      put(c + next);
      enter(next === "{" ? "@{" : next);
      k += 2;
    } else if (c === "(" || c === "{") {
      put(c);
      enter(c);
      k++;
    } else if ((c === ")" && (by() === "(" || by() === "$(")) || (c === "}" && (by() === "{" || by() === "@{"))) {
      leave(c);
      k++;
    } else if (c === "\n" || c === ";") {
      const goesOn: boolean = keyword; // `else` and its block may stand on two lines
      put(c);
      begin();
      keyword = goesOn && c === "\n";
      k++;
    } else if (c === "|" || c === "&") {
      const both = next === c;
      const calls: boolean = c === "&" && !both && is("start"); // `& "program"`
      put(both ? c + c : c);
      begin();
      mode = calls ? "command" : "start";
      k += both ? 2 : 1;
    } else if (/\s/.test(c) || (c === "," && !is("start"))) {
      put(c);
      fresh = true;
      behind = false;
      k++;
    } else if (c === "=" && is("value", "key")) {
      put(c);
      mode = "start";
      fresh = true;
      k++;
    } else if (fresh && is("start", "command") && REDIRECT.test(text.slice(k, k + 5))) {
      const sign = REDIRECT.exec(text.slice(k, k + 5))![0];
      mode = "command";
      put(sign, behind ? ` ${sign}` : sign);
      behind = false;
      k += sign.length;
    } else if (is("start")) {
      const word = (KEYWORD.exec(text.slice(k, k + 16)) ?? NAMED.exec(text.slice(k, k + 300)))?.[0];
      keyword = word !== undefined;
      if (word) put(word); else {
        mode = /[$@[\d+\-!,]/.test(c) ? "value" : "command";
        say(c);
      }
      k += word?.length ?? 1;
    } else if (is("value") && /^in(?=[\s(])/i.test(text.slice(k, k + 3)) && /\s/.test(text[k - 1] ?? "")) {
      put("in"); // `foreach ($x in Get-ChildItem)`
      mode = "start";
      k += 2;
    } else if (is("command") && fresh && text.startsWith("--%", k) && /^(?:\s|$)/.test(text.slice(k + 3, k + 4))) {
      // The rest of the line goes to the program as it stands, up to a pipe.
      const rest = /^(?:"[^"\n]*(?:"|(?=\n)|$)|[^"\n|&]|&(?!&))*/.exec(text.slice(k, lineEnd(k)))![0];
      say(rest.replace(/["'()|&{}<>#$`;,]/g, asLetter));
      k += rest.length;
    } else {
      say(c, is("command") && /[<>]/.test(c) ? asLetter(c) : c);
      if (c === ":" && is("command") && OPTION.test(word)) { fresh = true; behind = false; }
      k++;
    }
  }
  while (levels.length) leave(""); // never closed: what is there is still looked at
  return { command: out, texts, quoted, line, runs };
}

/** `${it's}`: no quote in a name opens anything. */
const plainName = (name: string): string => `\${${name.slice(2, -1).replace(/`([\s\S])/g, "$1").replace(LETTERED, asLetter)}}`;
