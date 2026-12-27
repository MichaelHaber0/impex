// The simple commands of a command line, as the shell takes it apart (E-1644), and what its variables stand for. trust.ts judges
// each of them by an allow-list, so a value must not be taken for a program (`a=(x y)`, the patterns of a `case`), and a program
// must not be taken for a value (`"docker" ps`, `c=docker; $c ps`). Nothing here runs anything.
import { handedOn } from "./command-text.ts";

/** One simple command: its words, quotes kept on them. */
export interface Part {
  words: string[];
  /** Its input is what the part before prints, or what a whole group before prints. */
  fed?: "pipe" | "group";
  /** It runs only when the part before it did not fail. */
  and?: true;
  /** No command: the values of an array, or the pattern of a `case`. */
  value?: true;
  /** A bracket follows it in PowerShell: `if (...)`, `$x.Add(...)`. */
  opens?: true;
}
/** `(` and `)`: in bash what is between them runs in a shell of its own. */
export type Step = Part | "(" | ")";

/** `${name}`, `src/{a,b}` and `{1..3}` are a part of their word (E-1581). */
export const WORD_BRACES = /^(?:\$\{[^\s{}]*\}|\{(?:[^\s{}'"`$();|&<>]|\{[^\s{}'"`$();|&<>]*\})*(?:,|\.\.)(?:[^\s{}'"`$();|&<>]|\{[^\s{}'"`$();|&<>]*\})*\})/;
/** What an argument holds in brackets in PowerShell: `(Get-Date)`, `{ $_.Name }`, `@{ a = 1 }`. */
const GIVEN = /^@?[({]\u0002\d+\u0003[)}]?/;
const BEFORE_TEST = /^(?:if|elif|while|until|then|else|do|time|!)$/;
const ASSIGNS = /^([A-Za-z_]\w*)(\[[^\]]*\])?(\+?)=([\s\S]*)$/;

/** `line`: a command line as `splitCommand` gives it, with marks for its texts and for what runs within it. `tests`: it may hold `[[ ... ]]`. */
export function commandParts(line: string, powershell = false, tests = !powershell): Step[] {
  const out: Step[] = [];
  const open: Array<"(" | "values" | "case"> = [];
  let words: string[] = [];
  let word = "";
  let quote: string | undefined;
  let fed: Part["fed"];
  let and = false;
  let closed = false; // a group ended here
  let from = 0; // where the patterns of a `case` may start
  let pattern = false; // the next pattern of a `case` may start here
  let test = false; // in `[[ ... ]]`
  const endWord = () => { if (word) words.push(word); word = ""; };
  const endPart = (opens = false) => {
    endWord();
    test = false;
    if (!words.length) return;
    out.push({ words, ...(fed && { fed }), ...(and && { and: true }), ...(open.at(-1) === "values" && { value: true }), ...(opens && { opens: true }) });
    const first = words.find((w) => !BEFORE_TEST.test(w));
    if (!powershell && first === "case") { open.push("case"); from = out.length - 1; }
    if (!powershell && first === "esac" && open.at(-1) === "case") open.pop();
    words = [];
    fed = undefined;
    and = false;
    closed = false;
  };
  const separate = () => { endPart(); fed = undefined; and = false; closed = false; from = out.length; };
  for (let k = 0; k < line.length; k++) {
    const c = line[k]!;
    const next = line[k + 1];
    if (test && word === "]]" && /[\s;|&()<>]/.test(c)) { endWord(); test = false; }
    const braces = quote ? undefined : c === "{" || (c === "$" && next === "{") ? WORD_BRACES.exec(line.slice(k, k + 500))?.[0] : undefined;
    const given = powershell && !quote && /[@({]/.test(c) ? GIVEN.exec(line.slice(k, k + 20))?.[0] : undefined;
    if (quote) {
      word += c;
      if (c === quote) quote = undefined;
    } else if (c === "'" || c === '"') {
      quote = c;
      word += c;
    } else if (c === "{" && next === "}") {
      word += "{}";
      k++;
    } else if (given ?? braces) {
      word += given ?? braces;
      k += (given ?? braces)!.length - 1;
    } else if (c === "\\" && next === ";") {
      word += "\\;";
      k++;
    } else if (test) {
      if (/\s/.test(c)) endWord();
      else word += c;
    } else if (tests && !word && /^\[\[\s/.test(line.slice(k, k + 3)) && words.every((w) => BEFORE_TEST.test(w))) {
      word = "[[";
      test = true;
      k++;
    } else if (c === "&" && (powershell ? /^[1-6*]?>$/.test(word) && /[12]/.test(next ?? "") : next === ">" || /[<>]$/.test(word))) {
      if (next === ">") endWord(); // `&> file`
      word += c; // `2>&1`
    } else if (/[<>]/.test(c) && !powershell) {
      if (!/^(?:\d*|&>?|\d*[<>][<>&]?)$/.test(word)) endWord(); // `cat<file`
      word += c;
    } else if (c === "|" && !powershell && /^\d*>$/.test(word)) {
      word += c; // `>| file`
    } else if (c === "|" && next !== "|") {
      endPart();
      fed = closed ? "group" : "pipe";
      closed = false;
      if (next === "&") k++;
    } else if (c === "&" && powershell && next !== "&") {
      if (word || words.length) separate(); // `$x = & "program"`, `throw & "program"`
      words.push("&"); // calls what follows
    } else if (c === "(" && !word && (words.length ? !powershell && words.at(-1) === "in" && words.includes("case") : pattern)) {
      continue; // `case $x in (a) ...`
    } else if (c === "(") {
      if (!powershell && ASSIGNS.exec(word)?.[4] === "") { word += "("; endPart(); open.push("values"); continue; }
      endPart(powershell);
      open.push("(");
      out.push("(");
    } else if (c === ")") {
      endPart();
      const was = open.at(-1);
      if (was === "case") { // what stands before it is a pattern
        for (const s of out.slice(from)) if (typeof s === "object") s.value = true;
        separate();
        pattern = false;
      } else if (open.pop() === "(") {
        out.push(")");
        closed = true;
      }
    } else if (c === "{" || c === "}") {
      if (powershell && c === "{" && words.at(-1) === "=" && !word) words.push("{"); // `$block = { ... }`
      endPart(powershell && c === "{");
      closed = c === "}";
    } else if (/[;|&\n\r`]/.test(c)) {
      if (/[\n\r]/.test(c) && (((fed || and) && !words.length && !word) || (powershell && (word || words.at(-1))?.endsWith(",")))) { endWord(); continue; } // it goes on in the next line
      separate();
      and = c === "&" && next === "&";
      pattern ||= c === ";" && next === ";" && open.at(-1) === "case";
      if (next === c && c !== "\n") k++;
    } else if (/\s/.test(c)) endWord();
    else word += c;
  }
  if (test && word !== "]]") return commandParts(line, powershell, false); // it never ends: what follows is looked at
  endPart();
  return out;
}

// ------------------------------------------------------------------ redirects

const REDIRECT = /^(?:\d*|&|\*)[<>]/;
/** One that stands alone: its file is the next word. */
const TO_NEXT = /^(?:\d*|&|\*)(?:<<<|>>?|<|<>|>\||>&)$/;
/** Without `2>file`, `> file`, `< file`, `<<< "text"`. */
export const withoutRedirects = (words: readonly string[]): string[] => words.filter((w, i) => !REDIRECT.test(w) && !TO_NEXT.test(words[i - 1] ?? ""));

/** What stands behind a redirect of this kind: the files a part writes (`>`), the one it reads (`<`), the text it is given (`<<<`). */
export function redirected(words: readonly string[], kind: ">" | "<" | "<<<"): Array<{ word: string; append: boolean }> {
  const is = kind === ">" ? /^(?:1?|&|\*)>([>|]?)(?!&)(.*)$/s : kind === "<" ? /^0?<()(?![<&>])(.*)$/s : /^0?<<<()(.*)$/s;
  return words.flatMap((w, i) => {
    const m = is.exec(w);
    const word = m && (m[2] || words[i + 1]);
    return word ? [{ word, append: m[1] === ">" }] : [];
  });
}

// ------------------------------------------------------------------ variables

/** Every value that a name gets in a line; undefined for one that cannot be told. */
export type Values = Map<string, Array<string | undefined>>;
/** Script text that is given to a name in PowerShell: it is judged where it stands. */
export const BLOCK = "{";
const MANY = 16;

/** What a word of bash may say once the shell has filled it in; undefined when that cannot be told. */
export function sayings(word: string, values: Values): string[] | undefined {
  let out = [""];
  let quoted = false;
  for (let k = 0; k < word.length;) {
    const c = word[k]!;
    let add: Array<string | undefined> = [c];
    let length = 1;
    if (c === '"') { quoted = !quoted; add = [""]; } else if (c === "'" && !quoted) {
      const end = word.indexOf("'", k + 1);
      add = [word.slice(k + 1, end < 0 ? undefined : end)];
      length = end < 0 ? word.length - k : end + 1 - k;
    } else if (c === "\u0002" || (c === "`" && !quoted)) return undefined;
    else if (c === "$" && /[^\s"/.,:;=]/.test(word[k + 1] ?? " ")) {
      if (word[k + 1] === "'" && !quoted) { // $'text'
        const end = word.indexOf("'", k + 2);
        const text = fromC(word.slice(k + 2, end < 0 ? undefined : end));
        out = out.map((o) => o + text);
        k = end < 0 ? word.length : end + 1;
        continue;
      }
      const name = /^\$(?:([A-Za-z_]\w*)|\{([A-Za-z_]\w*)\})/.exec(word.slice(k));
      add = (name && values.get((name[1] ?? name[2])!)) ?? [undefined]; // `$1`, `$@`, `${x%y}` are not known
      length = name?.[0].length ?? 1;
    }
    if (add.includes(undefined)) return undefined;
    out = out.flatMap((o) => add.map((a) => o + a!));
    if (out.length > MANY) return undefined;
    k += length;
  }
  return [...new Set(out.map(handedOn))];
}

const C_LETTERS: Record<string, string> = { n: "\n", t: "\t", r: "\r", a: "\x07", b: "\b", e: "\x1b", E: "\x1b", f: "\f", v: "\v" };
/** What `$'a\tb'` says. */
const fromC = (text: string): string => text.replace(/\\(?:x([\da-fA-F]{1,2})|u([\da-fA-F]{1,4})|U([\da-fA-F]{1,8})|([0-7]{1,3})|([\s\S]))/g, (_, x?: string, u?: string, U?: string, o?: string, c?: string) =>
  c !== undefined ? C_LETTERS[c] ?? (/[\\"?]/.test(c) ? c : `\\${c}`) : String.fromCodePoint(Math.min(o ? parseInt(o, 8) : parseInt((x ?? u ?? U)!, 16), 0x10ffff)));

const ASSIGNING = /^(?:export|declare|local|readonly|typeset)$/;
const FILLING = /^(?:read|mapfile|readarray|getopts|select|let|coproc)$/;

/** Notes what the names in these parts stand for: before any part is judged, as a loop comes back to one. */
export function noteValues(steps: readonly Step[], values: Values, powershell = false): void {
  const give = (name: string, value: Array<string | undefined> | undefined) => {
    const known = values.get(name) ?? [];
    for (const v of value ?? [undefined]) if (!known.includes(v) && known.length <= MANY) known.push(v);
    values.set(name, known);
  };
  for (const s of steps) {
    if (typeof s === "string" || s.value) continue;
    if (powershell) {
      const m = /^\$(?:script:|global:|local:)?([A-Za-z_]\w*)\s*(\S?)=(?!=)\s*([\s\S]*)$/i.exec(s.words.join(" "));
      const literal = m && !m[2] ? /^(["'])([^"'$`]*)\1$|^(\{)$/.exec(m[3]!) : undefined;
      if (m) give(m[1]!.toLowerCase(), [literal?.[2] ?? literal?.[3]]);
      continue;
    }
    for (const [, name] of s.words.join(" ").matchAll(/\$\{([A-Za-z_]\w*):?=/g)) give(name!, undefined);
    const words = withoutRedirects(s.words);
    while (words.length && BEFORE_TEST.test(words[0]!)) words.shift();
    const first = words.find((w) => !ASSIGNS.test(w));
    const assigned = first === undefined ? words : ASSIGNING.test(first) ? words.slice(1) : [];
    const another = first !== undefined && assigned.some((w) => /^-\w*n/.test(w)); // `declare -n a=b`: a is another name for b
    for (const w of assigned) {
      const m = ASSIGNS.exec(w);
      if (m) give(m[1]!, another || m[2] || m[3] || m[4] === "(" ? undefined : sayings(m[4]!, values));
    }
    if (words[0] === "for" && words[1]) {
      const list = words[2] === "in" ? words.slice(3) : ["$@"];
      give(words[1], list.flatMap((w) => (/[*?[{]/.test(w) ? [undefined] : sayings(w, values) ?? [undefined])));
    } else if (words[0] === "unset") for (const n of words.slice(1)) give(n, [""]);
    else if (first !== undefined && FILLING.test(first)) for (const w of words.slice(1)) { const n = /^["']?([A-Za-z_]\w*)/.exec(w)?.[1]; if (n) give(n, undefined); }
    else if (first === "printf" && words[1] === "-v" && words[2]) give(words[2], undefined);
  }
}
