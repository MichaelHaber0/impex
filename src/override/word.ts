// The owner's safeword (ADR-0404), the part without any state: its fingerprint, finding it in what he typed, taking it out.
// The word itself is never kept: only a salted slow fingerprint of it, with what makes looking for it cheap (its length, how many
// spaces, whether it has a digit, and four bits of a second hash). So nothing in IMPEX can show it, whoever asks.
// The fingerprint is the public half of a signing key whose private half is made from the word. So the file proves nothing: only who
// has just heard the word can sign a change of it, or a job for his other computer, and both computers can check that.
// What the phone does to typing does not matter: capitals, curly quotes, long dashes, double spaces, a full stop at the end.
import { createHash, createPrivateKey, createPublicKey, randomBytes, scryptSync, sign, timingSafeEqual, verify, type KeyObject } from "node:crypto";

export interface Print {
  salt: string;
  hash: string;
  length: number;
  spaces: number;
  digit: boolean;
  /** Four bits: 15 of 16 wrong words of the right shape are out without a slow hash. */
  tag: number;
}

/** Slow hashes for one message at most; the likeliest places (the whole message, its start, its end) come first. */
const MAX_SLOW = 16;
/** More stretches of the word's shape than an ordinary message has (a list of guesses, a long paste): then only one at the start or the end counts as said. */
const CROWD = 8;
const MIN_LENGTH = 6, MAX_LENGTH = 80;

const FOLD: Record<string, string> = { "’": "'", "‘": "'", "‛": "'", "′": "'", "`": "'", "“": '"', "”": '"', "„": '"', "″": '"', "–": "-", "—": "-", "‐": "-", "‑": "-", "−": "-" };
const INVISIBLE = /[\u00ad\u200b-\u200f\u2060-\u2064\ufe00-\ufe0f\ufeff]/;
const letter = (c: string | undefined): boolean => c !== undefined && /[\p{L}\p{N}\p{M}]/u.test(c);

/** The text as it is compared, one character per place, each with the stretch of the original it came from. */
interface Folded { chars: string[]; from: number[]; to: number[] }

function fold(text: string): Folded {
  const out: Folded = { chars: [], from: [], to: [] };
  let at = 0;
  for (const ch of text) {
    const from = at;
    at += ch.length;
    const last = out.chars.length - 1;
    if (INVISIBLE.test(ch)) { if (last >= 0) out.to[last] = at; continue; }
    let same = FOLD[ch] ?? ch.normalize("NFKC").toLowerCase();
    if (/^\s*$/.test(same)) same = " ";
    if ((same === " " || same === "-") && out.chars[last] === same) { out.to[last] = at; continue; }
    for (const c of same) { out.chars.push(c); out.from.push(from); out.to.push(at); }
  }
  return out;
}

/** The word as it is compared: folded, without spaces or signs at its ends. */
function canonical(word: string): string {
  const { chars } = fold(word.normalize("NFC"));
  let a = 0, b = chars.length;
  while (a < b && !letter(chars[a])) a++;
  while (b > a && !letter(chars[b - 1])) b--;
  return chars.slice(a, b).join("");
}

const quick = (salt: string, folded: string) => createHash("sha256").update(`${salt}\n${folded}`).digest();
const slow = (salt: string, folded: string) => scryptSync(folded, Buffer.from(salt, "base64"), 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
const count = (s: string, c: string) => s.split(c).length - 1;

// An Ed25519 key in its two standard wrappings: a fixed head, then its 32 bytes (RFC 8410).
const PRIVATE_HEAD = Buffer.from("302e020100300506032b657004220420", "hex"), PUBLIC_HEAD = Buffer.from("302a300506032b6570032100", "hex");
const keyFrom = (salt: string, folded: string) => createPrivateKey({ key: Buffer.concat([PRIVATE_HEAD, slow(salt, folded)]), format: "der", type: "pkcs8" });
const publicHalf = (key: KeyObject) => createPublicKey(key).export({ format: "der", type: "spki" }).subarray(PUBLIC_HEAD.length);

/** Signs with the key that his word makes (see keyOf). */
export const signed = (key: KeyObject, what: string): string => sign(null, Buffer.from(what), key).toString("base64url");
/** Was this signed by whoever knew the word of this fingerprint? */
export function signs(hash: string, what: string, signature: string): boolean {
  try {
    return verify(null, Buffer.from(what), createPublicKey({ key: Buffer.concat([PUBLIC_HEAD, Buffer.from(hash, "base64")]), format: "der", type: "spki" }), Buffer.from(signature, "base64url"));
  } catch { return false; } // no fingerprint, or no signature
}

export function printOf(word: string): Print {
  const w = canonical(word);
  const salt = randomBytes(16).toString("base64");
  return { salt, hash: publicHalf(keyFrom(salt, w)).toString("base64"), length: [...w].length, spaces: count(w, " "), digit: /\p{N}/u.test(w), tag: quick(salt, w)[0]! & 15 };
}

/** The key that these letters make, when they are the word. */
function keyIf(folded: string, print: Print): KeyObject | undefined {
  const key = keyFrom(print.salt, folded), is = publicHalf(key), should = Buffer.from(print.hash, "base64");
  return is.length === should.length && timingSafeEqual(is, should) ? key : undefined;
}

/** The signing key of the word, when this text, as a whole, is the word. */
export function keyOf(text: string, print: Print): KeyObject | undefined {
  const w = canonical(text);
  return [...w].length === print.length && (quick(print.salt, w)[0]! & 15) === print.tag ? keyIf(w, print) : undefined;
}
/** Has this text, as a whole, the length, the spaces and the kind of characters of the word? */
export function sameShape(text: string, print: Print): boolean {
  const w = canonical(text);
  return [...w].length === print.length && count(w, " ") === print.spaces && /\p{N}/u.test(w) === print.digit;
}
/** Is this text, as a whole, the word? */
export const isWord = (text: string, print: Print): boolean => keyOf(text, print) !== undefined;

/** How many letters two texts differ by: one too many, one missing, another one, or two that changed places. Counts no further than `most`. */
function apart(a: string[], b: string[], most: number): number {
  let before: number[] = [], last = b.map((_, j) => j + 1);
  last.unshift(0);
  for (let i = 1; i <= a.length; i++) {
    const now = [i];
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1];
      let d = Math.min(last[j]! + 1, now[j - 1]! + 1, last[j - 1]! + (same ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, before[j - 2]! + 1);
      now.push(d);
    }
    if (Math.min(...now) > most) return most + 1;
    before = last;
    last = now;
  }
  return last.at(-1)!;
}

/** Is this whole message most likely the word with a slip in it? A letter or two wrong, a space forgotten, or its first or last words left out. */
export function nearly(text: string, word: string): boolean {
  const a = canonical(text), b = canonical(word);
  const n = [...b].length, m = [...a].length;
  if (!m || a === b) return false;
  if (Math.abs(n - m) <= 2 && apart([...a], [...b], 2) <= (n < 10 ? 1 : 2)) return true;
  return m * 2 >= n && (b.startsWith(`${a} `) || b.endsWith(` ${a}`));
}

export interface Found {
  /** The text without the word. */
  text: string;
  /** The word was there in his own line, not only in a quoted one or among many like it. */
  said: boolean;
  /** The word as he typed it, when it was there. */
  word?: string;
}

// Words that only introduce the safeword go with it: "my safeword is ...", "... is my safeword".
const GAP = "\u0000";
/** What stands in its place wherever it is taken out of a text that stays. */
export const MARK = "[safeword]";
const LEAD_IN = /(?:\b(?:my|the|our)\s+)?(?:\b(?:override|secret)\s+)?\bsafe[\s-]?word(?:\s+is)?\s*[:=,-]?\s*\u0000/gi;
const LEAD_OUT = /\u0000\s*(?:is|=)\s+(?:my|the|our)\s+(?:(?:override|secret)\s+)?safe[\s-]?word\b[.!,;:]*/gi;

/** Takes the stretches out of the text, with the signs that stick to them, and closes the gaps. */
function without(text: string, ranges: Array<[number, number]>): string {
  let out = "";
  let at = 0;
  for (let [a, b] of ranges) {
    while (a > at && /[^\s\p{L}\p{N}\p{M}>]/u.test(text[a - 1]!)) a--; // the quotes around it, the "!" at its end, the ":" after it
    b += /^['’]\p{L}{1,2}(?![\p{L}\p{N}\p{M}])/u.exec(text.slice(b, b + 4))?.[0].length ?? 0; // "...'s", from a keyboard that corrects
    while (b < text.length && /[^\s\p{L}\p{N}\p{M}]/u.test(text[b]!)) b++;
    out += text.slice(at, a) + GAP;
    at = b;
  }
  return (out + text.slice(at))
    .replace(LEAD_IN, GAP).replace(LEAD_OUT, GAP)
    .replace(/^\s*\u0000[\s\u0000]*(?:(?:and|then|so)\b\s*)?/i, "") // it came first
    .replace(/[\s,;:–—-]{0,40}\u0000[\s\u0000]*$/, "") // it came last
    .replace(/\n[ \t]{0,40}\u0000[ \t]*(?=\n)/g, "") // on a line of its own
    .replace(/(^|\n)[ \t]{0,40}\u0000[ \t]*/g, "$1")
    .replace(/[ \t]{0,40}\u0000[ \t]*/g, " ");
}

export interface Finder {
  takeOut(text: string, print: Print): Found;
  /** Slow hashes made so far. */
  slowHashes(): number;
}

/** Remembers what was already checked (as quick hashes, in memory only), so the same words never cost a slow hash twice. */
export function createFinder(): Finder {
  const known = new Map<string, boolean>();
  let made = 0;
  return {
    slowHashes: () => made,
    takeOut(raw, print) {
      const miss: Found = { text: raw, said: false };
      if (raw.length < print.length) return miss;
      const text = raw.normalize("NFC").replaceAll(GAP, "");
      const f = fold(text);
      const n = f.chars.length;
      // Every stretch of the right length that begins and ends with whole words. `chars` may hold a character of two units
      // (an emoji), so stretches are counted in characters, never in units of the string.
      const spacesTo = [0], digitsTo = [0];
      for (const c of f.chars) { spacesTo.push(spacesTo.at(-1)! + (c === " " ? 1 : 0)); digitsTo.push(digitsTo.at(-1)! + (/\p{N}/u.test(c) ? 1 : 0)); }
      const at: number[] = [];
      let first = -1, last = -1;
      for (let i = 0; i < n; i++) {
        if (!letter(f.chars[i])) continue;
        if (first < 0) first = i;
        last = i;
        const end = i + print.length;
        if (letter(f.chars[i - 1]) || end > n || !letter(f.chars[end - 1]) || letter(f.chars[end])) continue;
        if (spacesTo[end]! - spacesTo[i]! !== print.spaces || (digitsTo[end]! > digitsTo[i]!) !== print.digit) continue;
        at.push(i);
      }
      const rank = (i: number) => (i === first && i + print.length === last + 1 ? 0 : i === first ? 1 : i + print.length === last + 1 ? 2 : 3);
      at.sort((a, b) => rank(a) - rank(b) || a - b);
      let word: string | undefined;
      let checks = 0;
      for (const i of at) {
        const candidate = f.chars.slice(i, i + print.length).join("");
        const q = quick(print.salt, candidate);
        if ((q[0]! & 15) !== print.tag) continue;
        const id = q.toString("base64");
        let is = known.get(id);
        if (is === undefined) {
          if (checks >= MAX_SLOW) break;
          checks++;
          made++;
          is = keyIf(candidate, print) !== undefined;
          if (known.size > 5_000) known.delete(known.keys().next().value!);
          known.set(id, is);
        }
        if (is) { word = candidate; break; }
      }
      if (word === undefined) return miss;
      const places = at.filter((i) => f.chars.slice(i, i + print.length).join("") === word).sort((a, b) => a - b);
      const ranges = places.map((i): [number, number] => [f.from[i]!, f.to[i + print.length - 1]!]);
      const quoted = (from: number) => /^\s*>/.test(text.slice(text.lastIndexOf("\n", from - 1) + 1, from + 1));
      const said = places.some((i, n) => !quoted(ranges[n]![0]) && (at.length <= CROWD || rank(i) < 3));
      return { text: without(text, ranges), said, word: text.slice(...ranges[0]!) };
    },
  };
}

/** How the word may stand in saved text (JSON too), and its longest plain piece, by which a file is found quickly ("" when it has none). */
export function spelled(word: string): { pattern: RegExp; clue: string } {
  const w = canonical(word);
  const alike = (c: string) => [c, ...Object.keys(FOLD).filter((k) => FOLD[k] === c)];
  const gone = "[\\u{ad}\\u{200b}-\\u{200f}\\u{2060}-\\u{2064}\\u{fe00}-\\u{fe0f}\\u{feff}]*"; // signs nobody sees
  /** The same letter in full width, as JSON may escape it and as an address does. */
  const other = (c: string): string[] => [...new Set([c, c.toUpperCase()])].flatMap((x) => {
    const n = x.codePointAt(0)!;
    if (n > 0xffff) return [];
    return [`\\\\u${n.toString(16).padStart(4, "0")}`, ...(n > 32 && n < 127 ? [`\\u{${(n + 0xfee0).toString(16)}}`, `%${n.toString(16).padStart(2, "0")}`] : [])];
  });
  const one = (c: string) => {
    if (c === " ") return "(?:\\s|\\\\[nrt]|%20|\\+|\\\\u00[2a]0)+";
    if (c === "-") return `[${alike(c).map((x) => `\\u{${x.codePointAt(0)!.toString(16)}}`).join("")}]+`;
    const ways = [...new Set(alike(c).flatMap((x) => [x, x.normalize("NFD")]))].map((x) => x.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&"));
    return `(?:${[...ways, ...other(c)].join("|")})`;
  };
  // A line break in JSON is written as a backslash and an "n": that "n" is no part of a word.
  const pattern = new RegExp(`(?<=^|[^\\p{L}\\p{N}\\p{M}]|\\\\[nrtbf])${[...w].map(one).join(gone)}(?![\\p{L}\\p{N}\\p{M}])`, "giu");
  const plain = [...w.matchAll(/[a-z0-9]{3,}/g)].map((m) => m[0]).sort((a, b) => b.length - a.length)[0] ?? "";
  return { pattern, clue: plain };
}

const EASY = /safe\W*word|pass\W*(?:word|phrase|code)|override|impex|full\W*access|open\W*sesame|let\W*me\W*in|qwert|1234|abcd|good\W*(?:morning|night|evening)|i\W*love\W*you|thank\W*you/i;

/** Why this can never be the safeword (it would vanish from every message he writes); undefined when it can. */
export function unusable(word: string): string | undefined {
  const { length } = [...canonical(word)];
  if (length < MIN_LENGTH) return `It needs at least ${MIN_LENGTH} characters, letters or digits first and last.`;
  return length > MAX_LENGTH ? `It may have at most ${MAX_LENGTH} characters.` : undefined;
}

/** What speaks against this word, in words for him; the choice stays his. */
export function weakness(word: string): string | undefined {
  const w = canonical(word);
  if ([...w].length < 8) return "It is shorter than 8 characters, so it is easier to guess and to say by accident.";
  if (/^[\p{N}\s().+/:,-]+$/u.test(w) || /@[\w-]+\.\w/.test(w) || /:\/\/|^www\./.test(w) || /^\S*\.[a-z][a-z0-9]{1,4}$/.test(w)) return "Numbers, dates, addresses and file names come up in ordinary messages, so it would open by accident.";
  if (EASY.test(w) || new Set(w.replace(/\s/g, "")).size < 5) return "That is too easy to guess.";
  if (/^\p{L}+$/u.test(w)) return "One plain word comes up by accident. Use two or more words, or put a number or a sign in it.";
  return undefined;
}
