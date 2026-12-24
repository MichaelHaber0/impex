// What IMPEX says it did when all it did was write (E-1531): "I've fixed it: ...", "I added a second verse", "I created this haiku".
// Such a sentence is about the words in the reply itself, so no tool has to back it. Every other claim (sent, saved, a file, a
// list, a setting) still needs the tool that did it (ADR-0094). Pure code, and narrow on purpose: the request has to ask for
// words, the thing it changes has to be in this talk ("my LinkedIn post" is on LinkedIn), the verb has to be something writing does,
// the sentence may name nothing outside the reply, and the words themselves have to be there to read. And the text he asked for is
// no claim at all: "Hi Sam, I sent the report this morning" is his message to Sam.
import { CERTAIN, editsHere, elsewhere, SERVICE, type Exchange } from "./kept-elsewhere.ts";
import { content, one, outside, TELLS, textGiven, withoutItsText, WORDS, wordsIn, wordsWork } from "./word-work.ts";

/** What writing does. The same words are claims about the world when the thing is not in this talk (CLAIMS_ACTION in agent.ts has them all). */
export const WROTE_VERBS = "created|updated|added|fixed|changed|removed|rewritten|rewrote|shortened|corrected|improved|edited|revised|polished|rephrased|reworded|simplified|replaced|swapped|adjusted|extended|expanded|inserted";
const WROTE = new RegExp(`\\b(?:I|we)(?:['’]ve| have)?(?:\\s+(?:just|now|already|also|successfully))*\\s+(?:${WROTE_VERBS})\\b`, "i");
const ACTED = /\b(?:saved|sent|e-?mailed|scheduled|deleted|remembered|booked|reserved|restarted|deployed|disabled|enabled|turned|installed|set|posted|published|paid|ordered|bought|called|texted|messaged|uploaded|downloaded|shared|moved|renamed|cancell?ed|registered|signed|logged|synced|imported|exported|submitted|ran|executed|notified|invited|forwarded|replied|attached|printed)\b/i;

// ---- are the words there? -----------------------------------------------------------------------------------------------

const QUOTES = /["“«]([^"“”«»]+)["”»]|\*\*([^*]+)\*\*|`([^`]+)`|(?<![\p{L}\d])['‘]([^'’\n]{3,})['’](?![\p{L}\d])/gu;
const POLITE = /^\W*(?:(?:all )?(?:done|set)|sure(?: thing)?|ok(?:ay)?|great|perfect|of course|no problem|absolutely|got it|you(?:['’]re| are) (?:welcome|all set)|here (?:it is|you (?:go|are))|there you go|enjoy|have (?:a|an|fun)\b|good luck|safe travels|happy [\w-]+|hope\b|let me know|feel free|if you(?:['’]d)?\b|just (?:say|tell|let|ask)|say\b|want me to|would you|do you|shall i|should i|is there|anything|that(?:['’]s| is) (?:it|all))\b/i;
const ABOUT_IT = /^\W*(?:it|its|it['’]s|this|that|these|those|they|there|the|your|you|i|i['’](?:ve|m|ll|d)|we|now|also|everything)\b/i;
/** "Added it to your post", when he named no place to put it; and any place on the web. */
const PUT_IT = /\badded (?:it|this|that|them|these|those) to (?:your|the|his|her|their)\b|\b(?:it|this|that|them|these|those) (?:on|in|into|from) (?:your|the|his|her|their)\b/i;
const ON_THE_WEB = new RegExp(`\\b(?:to|on|in|into|from) (?:your |the )?(?:${SERVICE})\\b`, "i");
/** A sentence, what stands between, a sentence, ... What stands in one pair of quotes stays together: "Builder. Dreamer." */
function pieces(answer: string): string[] {
  const raw = answer.split(/((?<=[.!?:])\s+|\n+)/), quotes = (s: string) => (s.match(/["“”]/g) ?? []).length;
  if (quotes(answer) % 2) return raw;
  const out: string[] = [];
  for (let i = 0; i < raw.length; i += 2) {
    let part = raw[i]!;
    while (quotes(part) % 2 && i + 2 < raw.length) { part += raw[i + 1]! + raw[i + 2]!; i += 2; }
    out.push(part, ...(i + 1 < raw.length ? [raw[i + 1]!] : []));
  }
  return out;
}
const saysItWrote = (sentence: string, said: string): boolean => {
  const s = sentence.split(/["“]/)[0]!;
  return WROTE.test(sentence) && !ACTED.test(sentence) && !outside(s) && !ON_THE_WEB.test(s) && !(PUT_IT.test(s) && !said.match(CERTAIN));
};

/** The reply holds the words it speaks of: behind a colon or a dash, in quotes, on lines of their own, or as a sentence that is not about the work. */
function shown(parts: readonly string[], said: string): boolean {
  const his = wordsIn(said), given = textGiven(said), told = given || TELLS.test(said);
  const fresh = (s: string) => [...wordsIn(s)].some((w) => !his.has(w));
  let lines = 0;
  for (const [i, part] of parts.entries()) {
    if (i % 2 || !/[\p{L}\d]/u.test(part)) continue;
    if ([...part.matchAll(QUOTES)].some((m) => { const q = m[1] ?? m[2] ?? m[3] ?? m[4]!; return /[\p{L}\d]/u.test(q) && (given || fresh(q)); })) return true;
    if (saysItWrote(part, said)) {
      if ((part.match(/\s[–—-]\s+(\S.*)$/)?.[1] ?? "").split(/\s+/).some((w) => w && fresh(w)) || (part.match(/(?<=[^\s.!?:]\s)\p{Lu}[\p{L}'’-]+/gu) ?? []).some((w) => !/^I\b/.test(w) && fresh(w))) return true;
      continue;
    }
    if (POLITE.test(part) || /\?\W*$/.test(part)) continue;
    if (i > 1 && /:\W*$/.test(parts[i - 2]!)) return true;
    lines += 1;
    const its = [...wordsIn(part)];
    if (!ABOUT_IT.test(part) || (told && its.filter((w) => his.has(w)).length * 2 >= its.length)) return true;
  }
  return lines >= 3;
}

/** What he asked to have written or changed in the reply. `here`: a reply can do it, because the words are in this talk or in his message. */
interface Asked { said: string; here: boolean }
function askedWords(said: readonly string[], talk: readonly Exchange[], answer: string): Asked | undefined {
  const asks = said.filter(wordsWork);
  if (asks.length) return { said: asks[0]!, here: !asks.some((s) => elsewhere(s, talk)) };
  const edit = said.find((s) => editsHere(s, talk, answer));
  return edit === undefined ? undefined : { said: edit, here: true };
}

/** The answer without what it says about its own words, when he asked for words and they are there to read: what is left has to be backed by a tool. */
export function withoutWordClaims(answer: string, said: readonly string[], talk: readonly Exchange[] = []): string {
  const ask = WROTE.test(answer) ? askedWords(said, talk, answer) : undefined, parts = pieces(answer), claims = (s: string) => saysItWrote(s, ask!.said);
  if (!ask?.here || !parts.some(claims) || !shown(parts, ask.said)) return answer;
  return parts.filter((s, i) => !claims(i % 2 ? parts[i - 1]! : s)).join("");
}

/** Words were asked for and the answer only says that it wrote them: "I've fixed it.", "I've created a packing list. It has 15 items." */
export function onlySaysWritten(answer: string, said: readonly string[], talk: readonly Exchange[] = []): boolean {
  const ask = WROTE.test(answer) ? askedWords(said, talk, answer) : undefined, parts = pieces(answer);
  return Boolean(ask?.here) && parts.some((s) => saysItWrote(s, ask!.said)) && !shown(parts, ask!.said);
}

// ---- the text he asked for, and what IMPEX says as itself ----------------------------------------------------------------

/** "Hi Sam,", "Dear Ms. Levi", "Subject: Rent": a letter or a message begins. "Hey there!" is IMPEX. */
const BEGINS = /^\W*(?:subject\s*:|to whom it may concern|(?:hi|hey|hello|hola|dear|good (?:morning|afternoon|evening)|happy \w+)(?!,? there\b)(?:,? (?:(?:mr|mrs|ms|mx|dr|prof)\.? )?[\p{L}'’\[\]-]+){1,4}?\s*[,!:.–—-])/iu;
const SIGNS_OFF = /^\W*(?:thanks|thank you|many thanks|best|kind regards|warm regards|regards|sincerely|love|cheers|yours|warmly|take care|see you|talk soon|xo+|with love)\b[\p{L} ]{0,24}[,.!]*\s*$/iu;
const INTRO = /^[^\n]{0,160}?:\s*(?=\S|$)/, QUOTED = /["“][^"“”]{12,}["”]/;
/** What a claim says was done, from the verb on: "I've sent |it to Dan|". */
const AFTER = /\b(?:I|we)(?:['’]ve| have)?\s+(?:(?:just|now|already|also|then|finally|successfully|permanently)\s+)*([\p{L}-]+)(?:\s+(?:up|off|on|out))?\s*([^\n]*)/iu;
const PERFECT = /\b(?:I|we)(?:['’]ve| have)\b/i, ONLY_DONE = /^\W*(?:all |it['’]s |that['’]s )?(?:done|sent|set|finished|booked|posted|saved|scheduled)\W*$/i;
const IT = /^\W*(?:it|this|that|these|those|them|everything)\b/i;
/** He wants more than words: "write it and send it to Dan", "can you text her". */
const ALSO_ACTS = /(?:^|[.,;:!?]\s*|\b(?:and|then|also|please|pls|(?:can|could|will|would|want|need|like) you(?: to)?)\s+)(?:send|e-?mail|mail|text|message|dm|forward|post|publish|share|tweet|save|store|schedule|remind|book|reserve|upload|submit|set|remember|order|pay|buy|call|print|deliver|(?:reply|respond|add (?:it|this|them)) to|put (?:it|this|them) (?:in|on))\b/i;
const MESSAGE = /^(?:text|message|e-?mail|letter|draft|reply|response|answer|note|excuse)$/;
const bare = (part: string): string => part.replace(/["“][^"“”]*["”]/g, " ");

/** His own words say he did it ("a text to my boss that i sent the report"): "I sent the report" and "I've sent it this morning" are his sentences. */
function heSaidSo(sentence: string, ask: string): boolean {
  const [, verb = "", what = ""] = AFTER.exec(sentence) ?? [], its = content(what);
  return [...ask.matchAll(/(?<![\p{L}\d'’])(?:i|we|he|she|they)(?:['’]?ve| have| has| just| already| finally)*\s+([\p{L}-]+)([^.!?\n]*)/giu)].some((m) => (one(m[1]!) === one(verb) || m[1]!.toLowerCase().slice(0, 4) === verb.toLowerCase().slice(0, 4))
    && ((IT.test(what) && !/\bto\b/i.test(what)) || [...content(m[2]!)].some((w) => its.has(w))));
}
/** The sentence speaks of the text he asked for ("I've sent the email", "I've saved it") or of something of his, not of what is told in a story. */
function aboutItsWork(sentence: string, ask: string, o: { last: boolean; letter: boolean }): boolean {
  const what = AFTER.exec(sentence)?.[2] ?? "";
  if (/^\W*(?:my|our|myself|ourselves)\b/i.test(what)) return false;
  if (IT.test(what)) return o.last || PERFECT.test(sentence);
  // "Your inbox" in a letter is the reader's.
  if (/\b(?:reminder|alarm|timer|calendar)s?\b/i.test(what) || (!o.letter && /\b(?:your|yours|(?:for|to) you)\b/i.test(what))) return true;
  const noun = one(new RegExp(`\\b(${WORDS})\\b`, "i").exec(withoutItsText(ask))?.[1] ?? "text"), its = wordsIn(what.replace(/-/g, " "));
  if ([noun, "text", "draft", "version", "translation", ...(MESSAGE.test(noun) ? ["message", "email", "letter", "reply"] : [])].some((w) => its.has(w))) return true;
  const his = content(withoutItsText(ask)); // "I've emailed Dan"
  return /\b(?:e-?mailed|mailed|texted|messaged|notified|told|called)\b/i.test(sentence) && [...content(what)].some((w) => his.has(w));
}

/** The text of a letter or a message in the answer, [from, to): from the greeting, or from the line after "Here's the text:", to the name under it. */
interface Letter { from: number; to: number; signed: boolean }
function letter(answer: string, ask: string): Letter | undefined {
  const lines = answer.split("\n"), his = [...content(ask)];
  let at = 0, found: Letter | undefined, body = 0, last = 0; // body: lines of text so far, the greeting alone not counted
  for (const [i, line] of lines.entries()) {
    if (!found) {
      const intro = INTRO.exec(line)?.[0] ?? "", start = BEGINS.test(line) ? 0 : intro.length, hello = BEGINS.exec(line.slice(start))?.[0];
      // "Hey Michael! I've sent the email to Dan.": he asked for a mail to Dan, so this greets him.
      const greetsHim = hello && lines.length === 1 && !his.some((w) => wordsIn(hello).has(w)) && his.some((w) => new RegExp(`\\bto ${w}\\b`, "iu").test(line.slice(start + hello.length)));
      if (hello && !greetsHim) { found = { from: at + start, to: answer.length, signed: false }; body = /[\p{L}\d]/u.test(line.slice(start + hello.length)) ? 1 : 0; }
      else if (intro.trim() && intro.trim().length === line.trim().length && lines.slice(i + 1).some((l) => l.trim())) found = { from: at + line.length + 1, to: answer.length, signed: false };
    } else if (SIGNS_OFF.test(line)) {
      const name = lines[i + 1]?.trim() ?? "";
      found.to = at + line.length + (name && name.split(/\s+/).length <= 4 ? 1 + lines[i + 1]!.length : 0);
      found.signed = true;
    } else if (line.trim()) { body += 1; last = at; }
    at += line.length + 1;
  }
  // Nobody signed it: the last line may be IMPEX again ("I've sent it to Dan."), when text stands before it.
  if (found && !found.signed && body > 1 && !BEGINS.test(answer.slice(last))) found.to = last;
  return found;
}

/** The sentences of the answer that IMPEX says as itself, as places in `parts`: not the letter, the poem or the translation he asked for. */
function saysItself(answer: string, parts: readonly string[], asked: Asked, claims: (sentence: string) => boolean): Set<number> {
  const ask = asked.said, mine = new Set<number>(), text = letter(answer, ask), beside = !asked.here || Boolean(text?.signed) || QUOTED.test(answer) || ALSO_ACTS.test(withoutItsText(ask));
  const lines: number[][] = [[]], at: number[] = []; // the sentences of each line, and where each piece begins
  let place = 0;
  for (const [i, part] of parts.entries()) {
    at.push(place); place += part.length;
    if (i % 2 === 0 && /[\p{L}\d]/u.test(part)) lines.at(-1)!.push(i);
    else if (/\n/.test(part) && lines.at(-1)!.length) lines.push([]);
  }
  const rows = lines.filter((l) => l.length), given = textGiven(ask) && !/\b(?:summar|short|tl;?dr|main points|explain)/i.test(ask) ? ask.trim().split(/\n+/).length : 1;
  for (const [n, line] of rows.entries()) {
    const last = n === rows.length - 1, short = line.length <= 12 && line.filter((i) => !POLITE.test(parts[i]!)).length <= 3;
    const may = text ? true : textGiven(ask) ? last && n >= given : (n === 0 || last) && short;
    for (const i of line) {
      const said = bare(parts[i]!);
      if (text && at[i]! >= text.from && at[i]! < text.to) continue;
      // Beside a letter that is signed or words in quotes, IMPEX speaks; so it does when he wants more than words, or a change to something kept
      // elsewhere. Else only a claim about its work, in the first or the last line, is IMPEX: a story in the first person says "I sent the dog away" anywhere.
      if (beside || (may && (ONLY_DONE.test(said) || (claims(said) && !heSaidSo(said, ask) && aboutItsWork(said, ask, { last: last && n > 0, letter: text !== undefined }))))) mine.add(i);
    }
  }
  return mine;
}

/**
 * What the answer says as IMPEX, without the text he asked for: "Hi Sam, I sent the report this morning" is the message to Sam, and "I turned off the
 * lamp" is the thief in the story. Nothing in such a text is a claim about what IMPEX did. "I've sent it to Sam" is one.
 */
export function withoutAskedText(answer: string, said: readonly string[], talk: readonly Exchange[], claims: (sentence: string) => boolean): string {
  const ask = askedWords(said, talk, answer);
  if (!ask) return answer;
  const parts = pieces(answer), mine = saysItself(answer, parts, ask, claims);
  return parts.map((p, i) => (mine.has(i % 2 ? i - 1 : i) ? (i % 2 ? p : bare(p)) : i % 2 ? "\n" : "")).join("").trim();
}

/** The answer without a letter or quoted words he asked for: "Please confirm." at the end of the mail to his landlord asks him nothing. */
export function besideTheText(answer: string, said: readonly string[]): string {
  const ask = said.find(wordsWork), text = ask === undefined ? undefined : letter(answer, ask);
  return ask === undefined ? answer : (text ? `${answer.slice(0, text.from)}\n${answer.slice(text.to)}` : answer).replace(new RegExp(QUOTED, "g"), " ");
}

/** The words of an answer that claims more than it did ("I've fixed the typo in your LinkedIn post: ..."), without the claims; "" when it holds none. */
export function wordsAlone(answer: string, said: readonly string[], talk: readonly Exchange[] = [], claims: (sentence: string) => boolean = (s) => WROTE.test(s)): string {
  const ask = askedWords(said, talk, answer), parts = pieces(answer);
  if (!ask || !shown(parts, ask.said)) return "";
  const mine = saysItself(answer, parts, ask, claims), drop = (i: number) => mine.has(i) && claims(bare(parts[i]!));
  const left = parts.filter((_, i) => !drop(i % 2 ? i - 1 : i)).join("").trim();
  return /[\p{L}\d]/u.test(left) ? left : parts.flatMap((p, i) => (drop(i) ? p.match(/["“][^"“”]+["”]/g) ?? [] : [])).join("\n");
}
