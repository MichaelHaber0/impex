// "Only humanized text" (ADR-0487): what Dive itself is about to write goes through the humanizer first (src/humanize/), when the setting is on or the
// user's words for this job ask for it. Here is decided which text may go there; steps.ts asks right before it types, when it is known into which field,
// and types nothing if the user went to another one meanwhile. The user's own words, code, searches, short answers and anything that looks like a secret
// stay as they are, and so does a text the humanizer cannot write again in time without losing a fact.
import { HUMANIZE_WORDS, NOT_HUMANIZED } from "../shared/humanize-words.ts";
import { unbroken, type Humanized } from "../humanize/humanize.ts";
import { containsCredential } from "../shared/logger.ts";
import { isLauncher, isPasswordWindow, isTerminal, LOOKUP_FIELD, type Control, type Front } from "./policy.ts";

/** `secret`: the user chose Private, so the model must be one that does not train on what it gets. `keep`: the user's own words in it. */
export type Humanizer = (text: string, signal: AbortSignal, secret: boolean, keep: readonly string[], /** A tenth grader's grammar and rare typos (the setting "humanStyle"). */ student?: boolean) => Promise<Humanized>;
const FEWEST_WORDS = 12;
export const HUMAN_MS = 40_000;

const wordsOf = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+(?:['’]\p{L}+)?/gu) ?? [];
/** A program, a formula, a table, a command or a search is no writing: a writing has sentences. */
function prose(text: string): boolean {
  if (/^[ \t]*(?:[=<{[$]|#(?!\p{L}))|[{};][ \t]*$|=>|\t|^[ \t]*(?:import|function|const|def|class|select|npm|git|sudo)\b/imu.test(text)) return false;
  const all = text.split(/\s+/).filter(Boolean);
  return all.length >= FEWEST_WORDS && /\p{L}[)"”’']{0,2}[.,!?…:](?:\s|$)/u.test(text) && all.filter((w) => /^["'“‘(]*\p{L}[\p{L}'’-]*["'”’)]*[.,:;!?…)"”]*$/u.test(w)).length >= all.length * 0.75;
}

const SECRET = String.raw`(?:pass ?words?|pass ?phrases?|pass ?codes?|pwd|pins?|cvv|cvc|(?:seed|recovery|secret|wallet|backup) (?:phrase|words?|key|codes?)|(?:private|api|access|licen[cs]e|product) keys?|(?:access|entry|door|gate|alarm|security|verification|log-?in|sign-?in|one[- ]time|unlock) codes?|passwor[dt]|kennwort|contraseña|mot de passe|wachtwoord)`;
/** "the password for the shared drive is ...", "PIN 4821". "A password is a string of characters" names none. */
const NAMED_SECRET = new RegExp(String.raw`(?<!\b(?:an?|any|every|each|no|strong|weak|good) )(?<![\p{L}\d])${SECRET}(?![\p{L}\d])(?:[^.!?\n]{0,60}?(?:\b(?:is|are|was|ist|lautet|es|est)\b|[:=])\s*\S|[^.!?\n]{0,30}\s\S{0,20}\d)`, "iu");
/** The little words a sentence cannot do without. None of them is in the list recovery phrases are made of. */
const JOINTS = /^(?:\p{L}{1,2}|\p{L}{9,}|the|and|for|are|was|but|not|has|had|his|her|its|our|the[mnyi]\p{L}*|your|with|from|were|been|have|which|would|could|der|die|das|und|den|dem|ein\p{L}*|ist|mit|que|los|las|una|por|con|del|les|des|une|est|sur|pour)$/u;
/** Eleven and more plain words in a row without any of them: a recovery phrase, however it is separated. */
function wordList(text: string): boolean {
  let row = 0;
  for (const w of text.toLowerCase().match(/\p{L}+(?:['’]\p{L}+)?/gu) ?? []) { row = JOINTS.test(w) || /['’]/.test(w) ? 0 : row + 1; if (row >= 11) return true; }
  return false;
}
/** "30-minute", "19th-century", "1,200/month", "mid-1990s", "COVID-19": a number and plain words, nobody's password. */
const COMMON = /^(?:[$€£]?\d[\d.,]*\p{Ll}{0,2}(?:[-/]\p{Ll}+)+|(?:\p{Ll}+-)+\d[\d.,]*\p{Ll}{0,2}|\p{Lu}+-\d+(?:-\p{Ll}+)*)(?:['’]s)?$/u;
/** A date or a time: "30-Dec-2026", "2026-12-30T09:00Z", "9:30am-5:00pm". */
const WHEN = /^(?:\d{1,2}[-/.]\p{L}{3,9}[-/.]\d{2,4}|\d{4}-\d\d-\d\dT[\d:.]+Z?|\d[\d:.]*(?:[ap]\.?m\.?)?[-–]\d[\d:.]*(?:[ap]\.?m\.?)?)$/iu;
/** "Blue-Tiger-77", "Winter2026!": letters and digits with a sign, or a capital inside. No word around it has to say what it is. */
function generated(text: string): boolean {
  return text.replace(/\bhttps?:\/\/\S+|(?<!\S)[\w.+-]{1,64}@(?:[\w-]+\.)+[a-z]{2,}(?!\w)/gi, " ").split(/\s+/).some((raw) => {
    if (raw.length > 300) return false;
    const w = raw.replace(/^[#@"'“‘([]+|[.,;:?"'”’)\]…]+$/gu, "");
    return w.length >= 8 && /\p{L}/u.test(w) && /\d/.test(w) && /[^\p{L}\p{N}]|[\p{Ll}\d]\p{Lu}/u.test(w) && !COMMON.test(w) && !WHEN.test(w);
  });
}
/** A social security number (3-2-4), or the number of a card. */
const PERSONAL = /(?<!\d)(?:\d{3}[- ]\d{2}[- ]\d{4}|\d{4}(?:[- ]?\d{4}){2}[- ]?\d{1,7})(?!\d)/;
export const holdsSecret = (text: string): boolean => containsCredential(text) || NAMED_SECRET.test(text) || wordList(text) || generated(text) || PERSONAL.test(text);

/** They want it as they said it. */
const EXACT = /\b(?:exactly (?:this|that|these|what|as|like)|(?:this|that|these words|the following|it) exactly|word[- ]for[- ]word|verbatim|to the letter|(?:type|write|say|send|text|reply|answer)[^.!?\n:]{0,30}\b(?:this|these|the following):)/i;
const RUN = 5;
/** The parts of a text that the user said themselves, at least five words in a row, and what share of the text they are. */
export function dictated(text: string, words: string): { share: number; parts: string[] } {
  const said = wordsOf(words), at = [...text.matchAll(/[\p{L}\p{N}]+(?:['’]\p{L}+)?/gu)], mine = at.map((m) => m[0].toLowerCase());
  const runs = new Set<string>();
  for (let i = 0; i + RUN <= said.length; i++) runs.add(said.slice(i, i + RUN).join(" "));
  const theirs = new Array<boolean>(mine.length).fill(false);
  for (let i = 0; i + RUN <= mine.length; i++) if (runs.has(mine.slice(i, i + RUN).join(" "))) theirs.fill(true, i, i + RUN);
  const parts: string[] = [];
  for (let i = 0; i < theirs.length; i++) {
    if (!theirs[i]) continue;
    let end = i;
    while (theirs[end + 1]) end++;
    parts.push(text.slice(at[i]!.index, at[end]!.index + at[end]![0].length));
    i = end;
  }
  // What they put in quotation marks counts from two words on.
  for (const m of words.matchAll(/["“„«]([^"“”„«»\n]{3,300})["”“»]/g)) { const i = text.toLowerCase().indexOf(m[1]!.toLowerCase()); if (i >= 0 && /\s/.test(m[1]!.trim())) parts.push(text.slice(i, i + m[1]!.length)); }
  return { share: mine.length ? theirs.filter(Boolean).length / mine.length : 0, parts: [...new Set(parts)] };
}

export const wantsHuman = (setting: boolean, words: string): boolean => !NOT_HUMANIZED.test(words) && (setting || HUMANIZE_WORDS.test(words));

export interface Where { control?: Control; front: Front }
/** Why this text stays as it is, or what of it has to stay. `answers`: it is a test. */
export function mayRewrite(text: string, into: Where, o: { words: string; answers: boolean }): "no" | "secret" | { keep: string[] } {
  if (into.control?.password || isPasswordWindow(into.front)) return "no";
  if (isTerminal(into.front, into.control) || isLauncher(into.front, into.control) || LOOKUP_FIELD.test(into.control?.name ?? "")) return "no";
  if (text.split(/\s+/).filter(Boolean).length < FEWEST_WORDS) return "no";
  // The answer on one line of a test is short or exact.
  if (!prose(text) || (o.answers && !/\n/.test(text.trim()) && text.length < 200)) return "no";
  if (holdsSecret(text)) return "secret";
  if (HUMANIZE_WORDS.test(o.words)) return { keep: [] }; // "humanize this and put it into the document": theirs or not, it is to be changed
  if (EXACT.test(o.words)) return "no";
  const d = dictated(text, o.words);
  return d.share >= 0.4 ? "no" : { keep: d.parts };
}

/** The new text, or undefined when it did not work: then the first one is typed. */
export async function rewrite(text: string, o: { keep: readonly string[]; secret: boolean; signal: AbortSignal; humanize: Humanizer; student?: boolean }): Promise<string | undefined> {
  try {
    const signal = AbortSignal.any([o.signal, AbortSignal.timeout(HUMAN_MS)]);
    const r = await Promise.race([o.humanize(text.trim(), signal, o.secret, o.keep, o.student), new Promise<never>((_, no) => signal.addEventListener("abort", () => no(new Error("Too slow.")), { once: true }))]);
    if (r.lost.length || r.added.length || !r.text.trim()) return undefined;
    return `${/^\s*/.exec(text)![0]}${unbroken(text, r.text.trim())}${/\s*$/.exec(text)![0]}`;
  } catch { return undefined; }
}
