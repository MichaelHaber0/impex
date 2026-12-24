// What IMPEX says it did when all it did was write (E-1531): "I've fixed it: ...", "I added a second verse", "I created this haiku".
// Such a sentence is about the words in the reply itself, so no tool has to back it. Every other claim (sent, saved, a file, a
// list, a setting) still needs the tool that did it (ADR-0094). Pure code, and narrow on purpose: the request has to ask for
// words, the thing it changes has to be in this talk ("my LinkedIn post" is on LinkedIn), the verb has to be something writing does,
// the sentence may name nothing outside the reply, and the words themselves have to be there to read. And the text he asked for is
// no claim at all: "Hi Sam, I sent the report this morning" is his message to Sam.
import { CERTAIN, editsHere, elsewhere, SERVICE, type Exchange } from "./kept-elsewhere.ts";
import { asksToKnow, DOES } from "../shared/asks.ts";
import { content, MESSAGES, one, outside, SHORT, TELLS, textGiven, wantsNote, withoutItsText, WORDS, wordsIn, wordsWork } from "./word-work.ts";
import { saysMessageWentOut, TELLS_THEM } from "./went-out.ts";

/** What writing does. The same words are claims about the world when the thing is not in this talk (CLAIMS_ACTION in agent.ts has them all). */
export const WROTE_VERBS = "created|updated|added|fixed|changed|removed|rewritten|rewrote|shortened|corrected|improved|edited|revised|polished|rephrased|reworded|simplified|replaced|swapped|adjusted|extended|expanded|inserted|tweaked|trimmed|tightened|modified|translated|touched up|redone|reworked|refined|refreshed|altered|reformatted";
const WROTE = new RegExp(`\\b(?:I|we)(?:['’]ve| have)?(?:\\s+(?:just|now|already|also|successfully))*\\s+(?:${WROTE_VERBS})\\b`, "i");
const ACTED = /\b(?:saved|sent|e-?mailed|scheduled|deleted|remembered|booked|reserved|restarted|deployed|disabled|enabled|turned|installed|set|posted|published|paid|ordered|bought|called|texted|messaged|uploaded|downloaded|shared|moved|renamed|cancell?ed|registered|signed|logged|synced|imported|exported|submitted|ran|executed|notified|invited|forwarded|replied|attached|printed)\b/i;

// ---- are the words there? -----------------------------------------------------------------------------------------------

const QUOTES = /["“«]([^"“”«»]+)["”»]|\*\*([^*]+)\*\*|`([^`]+)`|(?<![\p{L}\d])['‘]([^'’\n]{3,})['’](?![\p{L}\d])/gu;
const POLITE = /^\W*(?:(?:all )?(?:done|set)|sure(?: thing)?|ok(?:ay)?|great|perfect|of course|no problem|absolutely|got it|you(?:['’]re| are) (?:welcome|all set)|here (?:it is|you (?:go|are))|there you go|enjoy|have (?:a|an|fun)\b|good luck|safe travels|happy [\w-]+|hope\b|let me know|feel free|if you(?:['’]d)?\b|just (?:say|tell|let|ask)|say\b|want me to|would you|do you|shall i|should i|is there|anything|that(?:['’]s| is) (?:it|all))\b/i;
const ABOUT_IT = /^\W*(?:it|its|it['’]s|this|that|these|those|they|there|the|your|you|i|i['’](?:ve|m|ll|d)|we|now|also|everything)\b/i;
/** "Added it to your post", when he named no place to put it; and any place on the web. */
const PUT_IT = /\badded (?:it|this|that|them|these|those) to (?:your|the|his|her|their)\b|\b(?:it|this|that|them|these|those) (?:on|in|into|from) (?:your|the|his|her|their)\b/i;
const ON_THE_WEB = new RegExp(`\\b(?:to|on|in|into|from) (?:your |the )?(?:${SERVICE})\\b`, "i");
/** A sentence, what stands between, a sentence, ... What stands in one pair of quotes stays together: "Builder. Dreamer." And "Ms. Reed" is one name. */
function pieces(answer: string): string[] {
  const raw = answer.split(/((?<=[.!?:])(?<!\b(?:Mrs?|Ms|Mx|Dr|Prof|St|Jr|Sr)\.)\s+|(?<=[\p{L}\d.!?)]["”])\s+(?=[\p{Lu}(])|\n+)/u), quotes = (s: string) => (s.match(/["“”]/g) ?? []).length;
  if (quotes(answer) % 2) return raw;
  const out: string[] = [];
  for (let i = 0; i < raw.length; i += 2) {
    let part = raw[i]!;
    while (quotes(part) % 2 && i + 2 < raw.length) { part += raw[i + 1]! + raw[i + 2]!; i += 2; }
    out.push(part, ...(i + 1 < raw.length ? [raw[i + 1]!] : []));
  }
  return out;
}
const saysItWrote = (sentence: string, ask: Asked): boolean => {
  const s = sentence.split(/["“]/)[0]!;
  if (A_WORK.test(ask.said) && /\b(?:my|our)\b/i.test(s)) return false; // "I added more hours to my day" is the joke
  return WROTE.test(sentence) && !ACTED.test(sentence) && !outside(ask.own ? s.replace(ask.own, "text") : s) && !ON_THE_WEB.test(s) && !(PUT_IT.test(s) && !ask.said.match(CERTAIN));
};

/** "Hi Sam,", "Dear Ms. Levi", "Subject: Rent": a letter or a message begins. "Hey there!" is IMPEX. */
const BEGINS = /^\W*(?:subject\s*:|to whom it may concern|(?:hi|hey|hello|hola|dear|good (?:morning|afternoon|evening)|happy \w+)(?!,? there\b)(?:,? (?:(?:mr|mrs|ms|mx|dr|prof)\.? )?[\p{L}'’\[\]-]+){1,4}?\s*[,!:.–—-])/iu;
/** "Hi Michael!" greets him, not the one he writes to: no letter starts there. */
const HIM = /\bmichael\b/i, greetsHim = (part: string, ask: string): boolean => HIM.test(BEGINS.exec(part)?.[0] ?? "") && !HIM.test(ask);

/** The reply holds the words it speaks of: behind a colon or a dash, in quotes, on lines of their own, or as a sentence that is not about the work. */
function shown(parts: readonly string[], ask: Asked): boolean {
  const said = ask.said, his = wordsIn(said), given = textGiven(said), told = given || TELLS.test(said);
  const fresh = (s: string) => [...wordsIn(s)].some((w) => !his.has(w));
  let lines = 0;
  for (const [i, part] of parts.entries()) {
    if (i % 2 || !/[\p{L}\d]/u.test(part)) continue;
    if ([...part.matchAll(QUOTES)].some((m) => { const q = m[1] ?? m[2] ?? m[3] ?? m[4]!; return /[\p{L}\d]/u.test(q) && (given || fresh(q)); })) return true;
    if (saysItWrote(part, ask)) {
      if ((part.match(/\s[–—-]\s+(\S.*)$/)?.[1] ?? "").split(/\s+/).some((w) => w && fresh(w)) || (part.match(/(?<=[^\s.!?:]\s)\p{Lu}[\p{L}'’-]+/gu) ?? []).some((w) => !/^I\b/.test(w) && fresh(w))) return true;
      continue;
    }
    if (POLITE.test(part) || /\?\W*$/.test(part) || greetsHim(part, said)) continue;
    if (i > 1 && /:\W*$/.test(parts[i - 2]!)) return true;
    lines += 1;
    const its = [...wordsIn(part)];
    if (!ABOUT_IT.test(part) || (told && its.filter((w) => his.has(w)).length * 2 >= its.length)) return true;
  }
  return lines >= 3;
}

/**
 * What he asked to have written or changed in the reply. `here`: a reply can do it, because the words are in this talk or in his message.
 * `own`: a note or a list is words here ("write a goodbye note", "fix the list" right after IMPEX wrote one), not one kept somewhere.
 */
interface Asked { said: string; here: boolean; own?: RegExp }
const OWN = /\b(?:(?:a|an|the|this|that|your|short|quick|nice|little|new|goodbye|farewell|welcome|love|apology|sick|thank[- ]you) ){1,4}(?:notes?|lists?)\b/gi;
function askedWords(said: readonly string[], talk: readonly Exchange[], answer: string): Asked | undefined {
  const asks = said.filter(wordsWork);
  if (asks.length) return { said: asks[0]!, here: !asks.some((s) => elsewhere(s, talk, answer)), ...(wantsNote(asks[0]!) ? { own: OWN } : {}) };
  const edit = said.find((s) => editsHere(s, talk, answer));
  return edit === undefined ? undefined : { said: edit, here: true, own: OWN };
}

/** The answer without what it says about its own words, when he asked for words and they are there to read: what is left has to be backed by a tool. */
export function withoutWordClaims(answer: string, said: readonly string[], talk: readonly Exchange[] = []): string {
  const ask = WROTE.test(answer) ? askedWords(said, talk, answer) : undefined, parts = pieces(answer), claims = (s: string) => saysItWrote(s, ask!);
  if (!ask?.here || !parts.some(claims) || !shown(parts, ask)) return answer;
  return parts.filter((s, i) => !claims(i % 2 ? parts[i - 1]! : s)).join("");
}

/** Words were asked for and the answer only says that it wrote them: "I've fixed it.", "I've created a packing list. It has 15 items." */
export function onlySaysWritten(answer: string, said: readonly string[], talk: readonly Exchange[] = []): boolean {
  const ask = WROTE.test(answer) ? askedWords(said, talk, answer) : undefined, parts = pieces(answer);
  return Boolean(ask?.here) && parts.some((s) => saysItWrote(s, ask!)) && !shown(parts, ask!);
}

// ---- the text he asked for, and what IMPEX says as itself ----------------------------------------------------------------

const SIGNS_OFF = /^\W*(?:thanks|thank you|many thanks|best|kind regards|warm regards|regards|sincerely|love|cheers|yours|warmly|take care|see you|talk soon|xo+|with love)\b[\p{L} ]{0,24}[,.!]*\s*$/iu;
const INTRO = /^[^\n]{0,160}?:\s*(?=\S|$)/, QUOTED = /["“][^"“”]{12,}["”]/;
/** What a claim says was done, from the verb on: "I've sent |it to Dan|". */
const AFTER = /\b(?:I|we)(?:['’]ve| have)?\s+(?:(?:just|now|already|also|then|finally|successfully|permanently)\s+)*([\p{L}-]+)(?:\s+(?:up|off|on|out))?\s*([^\n]*)/iu;
const PERFECT = /\b(?:I|we)(?:['’]ve| have)\b/i, ONLY_DONE = /^\W*(?:all |it['’]s |that['’]s )?(?:done|sent|set|finished|booked|posted|saved|scheduled)\W*$/i;
const IT = /^\W*(?:it|this|that|these|those|them|everything)\b/i;
/** He wants more than words: "write it and send it to Dan", "can you text her". */
const ALSO_ACTS = new RegExp(`(?:^|[.,;:!?]\\s*|\\b(?:and|then|also|please|pls|(?:can|could|will|would|want|need|like) you(?: to)?)\\s+)(?!add|put)(?!(?:text|message|dm|e-?mail|mail|post|tweet|call) (?:for|to)\\b)(?:${DOES}|(?:reply|respond|add (?:it|this|them)) to|put (?:it|this|them) (?:in|on))\\b`, "i");
const MESSAGE = /^(?:text|message|e-?mail|letter|draft|reply|response|answer|note|excuse)$/;
const bare = (part: string): string => part.replace(/["“][^"“”]*["”]/g, " ");

/** What tells somebody something. A poem, a joke and a translation are no message to anybody. */
const FOR_SOMEBODY = new RegExp(`\\b(?:${MESSAGES})\\b`, "i"), A_WORK = /\b(?:translat\w*|stor(?:y|ies)|tales?|poems?|haikus?|songs?|lyrics|raps?|verses?|speech(?:es)?|jokes?|riddles?|puns?|one[- ]liners?|tongue[- ]twisters?|sentences?|something funny|pretend|imagine|role[- ]?play)\b/i;
/** He wants a message for somebody worded: a text, a card, "write my boss that ...". "Summarize my emails" and "what did dana write" ask about messages. */
const aMessage = (said: string): boolean => { const wants = withoutItsText(said); return (FOR_SOMEBODY.test(wants) || TELLS.test(said)) && !A_WORK.test(wants) && !asksToKnow(wants); };
/** What he tells was done: "i uploaded the slides", "she's paid the plumber". The verb, and what stands behind it. */
const TOLD_DONE = /(?<![\p{L}\d'’])(?:i|we|he|she|they)(?:['’]?ve|['’]s| have| has| had| just| already| finally| also)*\s+([\p{L}-]+)(?=([^.!?\n]{0,200}))/giu;
const ORDERED = /(?<=^\W{0,3}|[.,;:!?\n]\s{0,3}|\b(?:and|then|also|please|pls|to|you|now|first|just|kindly)\s{1,3})(?<![\p{L}'’-])([\p{L}-]+)\s+(?=([^.,;:!?\n]{1,80}))/giu;
const STEMS = new Map(("sent send,paid pay,bought buy,told tell,took take,taken take,wrote write,written write,got get,gave give,given give,went go,did do,done do,made make,left leave,found find,brought bring,sold sell,hung hang,ran run,met meet,kept keep,held hold,built build,lent lend,hid hide").split(",").map((p) => p.split(" ") as [string, string]));
/** The deeds in his message: those he tells were done, and those he orders. Read once for all sentences of an answer. */
interface Deeds { told: Array<{ verb: string; what: Set<string> }>; ordered: Array<{ verb: string; what: Set<string> }> }
function deeds(message: string): Deeds {
  const ask = message.slice(0, 4_000), it = /^\W*(?:it|this|that|them|him|her|these|those)\b/i;
  return {
    told: [...ask.matchAll(TOLD_DONE)].map((m) => ({ verb: m[1]!.toLowerCase(), what: content(m[2]!) })),
    ordered: [...ask.replace(TOLD_DONE, " ").matchAll(ORDERED)].filter((m) => !(/^(?:for|to) /i.test(m[2]!) && FOR_SOMEBODY.test(m[1]!))) // "text for kai: i texted the driver"
      .map((m) => ({ verb: m[1]!.toLowerCase(), what: it.test(m[2]!) ? new Set<string>() : content(m[2]!.split(/\b(?:and|then)\b/)[0]!) })),
  };
}
/** His own words say he did it ("a text to my boss that i sent the report"): "I sent the report" and "I've sent it this morning" are his sentences. `named`: only the first. */
function heSaidSo(sentence: string, his: Deeds, named = false): boolean {
  const [, did = "", what = ""] = AFTER.exec(sentence) ?? [], verb = did.toLowerCase(), its = content(what), it = !named && IT.test(what) && !/\bto\b/i.test(what);
  return his.told.some((t) => (one(t.verb) === one(verb) || t.verb.slice(0, 4) === verb.slice(0, 4)) && (it || [...t.what].some((w) => its.has(w))));
}
/** He orders the same deed in this message: "upload the slides and write kai that i uploaded the slides". Then it is IMPEX's to do, and only a tool shows that it was. */
function ordersIt(sentence: string, his: Deeds): boolean {
  const [, did = "", what = ""] = AFTER.exec(sentence) ?? [], verb = did.toLowerCase(), stem = STEMS.get(verb) ?? verb.replace(/ied$/, "y").replace(/ed$/, ""), its = content(what);
  return stem.length > 1 && his.ordered.some((o) => (o.verb === stem || o.verb === `${stem}e` || `${o.verb}${o.verb.at(-1)}` === stem) && (!o.what.size || [...o.what].some((w) => its.has(w))));
}
/** The sentence speaks of the text he asked for ("I've sent the email", "I've saved it") or of something of his, not of what is told in a story. */
function aboutItsWork(sentence: string, ask: string, o: { last: boolean; letter: boolean }): boolean {
  const what = AFTER.exec(sentence)?.[2] ?? "";
  if (/^\W*(?:my|our|myself|ourselves)\b/i.test(what)) return false;
  if (IT.test(what)) return o.last || PERFECT.test(sentence);
  // "Your inbox" in a letter is the reader's.
  if (/\b(?:reminder|alarm|timer|calendar)s?\b/i.test(what) || (!o.letter && /\b(?:your|yours|(?:for|to) you)\b/i.test(what))) return true;
  if (A_WORK.test(withoutItsText(ask)) && /^\W*(?:for |about |from )?(?:an?|one|some|\d+)\b/i.test(what)) return false; // "I paid for a joke once"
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
      const intro = INTRO.exec(line)?.[0] ?? "";
      const greets = (from: number): string | undefined => {
        const hello = BEGINS.exec(line.slice(from))?.[0];
        // "Hey boss! I've sent the email to Dan.": he asked for a mail to Dan, so this greets him.
        return hello && !greetsHim(hello, ask) && !(lines.length === 1 && !his.some((w) => wordsIn(hello).has(w)) && his.some((w) => new RegExp(`\\bto ${w}\\b`, "iu").test(line.slice(from + hello.length)))) ? hello : undefined;
      };
      const start = greets(0) ? 0 : intro.length, hello = greets(start);
      if (hello) {
        // A message in quotes ends with them: "Hi Ms. Reed, ..." I've messaged her already.
        const quote = /^\W*?["“]/.test(hello) ? answer.slice(at + start + hello.length).search(/["”]/) : -1, end = quote < 0 ? answer.length : at + start + hello.length + quote + 1;
        found = { from: at + start, to: end, signed: quote >= 0 };
        body = /[\p{L}\d]/u.test(line.slice(start + hello.length)) ? 1 : 0;
      }
      else if (intro.trim() && intro.trim().length === line.trim().length && lines.slice(i + 1).some((l) => l.trim())) found = { from: at + line.length + 1, to: answer.length, signed: false };
    } else if (SIGNS_OFF.test(line)) {
      const under = (lines[i + 1] ?? "").split(/(?<=[\p{L}.])["”]/u)[0]!, name = under.trim(); // 'Anna" Sent it!': the name ends with the quote
      found.to = at + line.length + (name && name.split(/\s+/).length <= 4 && !/\b(?:I|we)\b/i.test(name) ? 1 + under.length : 0);
      found.signed = true;
    } else if (line.trim()) { body += 1; last = at; }
    at += line.length + 1;
  }
  // Nobody signed it: the last line may be IMPEX again ("I've sent it to Dan."), when text stands before it.
  if (found && !found.signed && body > 1 && !BEGINS.test(answer.slice(last))) found.to = last;
  return found;
}

/** It went out, it was put away, a reminder was set. */
const WENT_OUT = /\b(?:I|we)(?:['’]ve| have)?\s+(?:(?:just|now|already|also|then|finally)\s+)*(?:(?:sent|e-?mailed|mailed|texted|messaged|forwarded|delivered|posted|shared|saved|stored|scheduled)\b(?!\s+(?:you|u)\b)|(?:set|added|created|put|made)\b[^.!?\n]{0,80}\b(?:reminder|alarm|timer|calendar|follow-?up)s?\b)/i;
/** "I've sent it to your inbox" in a message is for the one who reads it. His own drafts, notes and calendar are no reader's. */
const READERS = /\bto (?:you|u)\b|(?<=[\p{L}\d,] )your (?!(?:drafts?|calendar|notes?|reminders?|behalf)\b)/iu, KEPT_FOR_HIM = /\b(?:reminder|alarm|timer|calendar|follow-?up|draft)s?\b/i;
/** "I sent it on Monday" is told in the message; what IMPEX says it just did has no such date. */
const LONG_DONE = /\b(?:yesterday|last (?:night|week|month|year|\w+day)|this (?:morning|afternoon|week)|earlier|ago|on (?:mon|tues|wednes|thurs|fri|satur|sun)day)\b/i;
/** "It says that you booked the tickets.": the answer tells about the message, it is not the message. */
const TELLS_ABOUT = new RegExp(`(?:^|[.!?:\\n]\\s*)(?:it|this|the (?:${MESSAGES})) (?:just |also |now )?(?:says?|tells?|explains?|lets|asks|reads|mentions)\\b[^.!?\\n]{0,120}?\\b(?:you|your|you['’]re|you['’]ve)\\b`, "i");
/** Beside a message for somebody: "I've emailed Ms. Reed.", "I've saved it to your drafts.", "I also set a reminder" speak of that message, "I've sent my notes to Dana" does not. */
function wentOut(sentence: string, ask: string, reader: ReadonlySet<string>): boolean {
  const what = AFTER.exec(sentence)?.[2] ?? "", its = wordsIn(what), noun = one(new RegExp(`\\b(${MESSAGES})\\b`, "i").exec(ask)?.[1] ?? "text");
  if (!WENT_OUT.test(sentence) || READERS.test(sentence) || /^\W*(?:my|our)\b/i.test(what)) return false;
  if (KEPT_FOR_HIM.test(what)) return true;
  if (IT.test(what) || new RegExp(`\\b(?:the|this) ${noun}\\b`, "i").test(what)) return !LONG_DONE.test(sentence) && !(/\b(?:repl(?:y|ies)|responses?|answers?)\b/i.test(ask) && /^\W*(?:it|that)\W*$/i.test(what));
  return reader.size ? [...reader].some((w) => its.has(w)) : /^\W*(?:(?:Mr|Mrs|Ms|Mx|Dr|Prof)\b|(?!I\b)\p{Lu})/u.test(what);
}

/** The sentences of the answer that IMPEX says as itself, as places in `parts`: not the letter, the poem or the translation he asked for. */
function saysItself(answer: string, parts: readonly string[], asked: Asked, claims: (sentence: string) => boolean): Set<number> {
  const ask = asked.said, wants = withoutItsText(ask), did = deeds(ask), mine = new Set<number>(), text = letter(answer, ask), beside = !asked.here || Boolean(text?.signed) || QUOTED.test(answer) || ALSO_ACTS.test(wants);
  const message = aMessage(ask), reader = new Set(text ? content(BEGINS.exec(answer.slice(text.from))?.[0] ?? "") : []), account = message && !text && TELLS_ABOUT.test(answer);
  const lines: number[][] = [[]], at: number[] = []; // the sentences of each line, and where each piece begins
  let place = 0;
  for (const [i, part] of parts.entries()) {
    at.push(place); place += part.length;
    if (i % 2 === 0 && /[\p{L}\d]/u.test(part)) lines.at(-1)!.push(i);
    else if (/\n/.test(part) && lines.at(-1)!.length) lines.push([]);
  }
  const rows = lines.filter((l) => l.length), given = textGiven(ask) && !/\b(?:summar|short|tl;?dr|main points|explain)/i.test(ask) ? ask.trim().split(/\n+/).length : 1;
  const told = rows.flat().filter((i) => !POLITE.test(parts[i]!) || claims(bare(parts[i]!)));
  const separate = text !== undefined || QUOTED.test(answer), only = told.every((i) => claims(bare(parts[i]!)) || POLITE.test(parts[i]!));
  for (const [n, line] of rows.entries()) {
    const last = n === rows.length - 1, short = line.length <= 12 && line.filter((i) => !POLITE.test(parts[i]!)).length <= 3;
    const may = text ? true : textGiven(ask) ? last && n >= given : (n === 0 || last) && short;
    for (const i of line) {
      const said = bare(parts[i]!), claim = claims(said), ordered = claim && ordersIt(said, did), inside = text !== undefined && at[i]! >= text.from && at[i]! < text.to;
      // The end of a message that nobody signed: "Hey Lea! The kids are sick. I've emailed Lea."
      const open = text !== undefined && !text.signed && at[i]! > text.from && (!inside || i === told.at(-1)), his = heSaidSo(said, did, account || (message && text !== undefined && !open));
      if (ordered || (message && (!inside || open) && saysMessageWentOut(said, ask, inside ? "inside" : separate ? "beside" : only ? "alone" : "among"))) { mine.add(i); continue; }
      if (inside && !(message && open)) continue;
      // Beside a letter that is signed or words in quotes, IMPEX speaks; so it does when he wants more than words, or a change to something kept
      // elsewhere. Around a message for somebody every claim is IMPEX's, and where the message may go on, what says that it went out.
      // Else only a claim about its work, in the first or the last line, is IMPEX: a story in the first person says "I sent the dog away" anywhere.
      if (beside && !inside) mine.add(i);
      else if (message && !his && (account || (text && !open) ? claim : (text || i === told[0] || i === told.at(-1)) && wentOut(said, ask, reader))) mine.add(i);
      else if (may && !inside && ((ONLY_DONE.test(said) && !SHORT.test(ask)) || (claim && !his && !(message && open) && aboutItsWork(said, ask, { last: last && n > 0, letter: text !== undefined })))) mine.add(i);
    }
  }
  return mine;
}

/** Somebody is to be told something, by him ("a text for Kai") or by IMPEX ("text Kai that ..."): then "Ron has been notified" is a claim. */
export const forSomebody = (said: string): boolean => TELLS_THEM.test(said) || (wordsWork(said) && aMessage(said));

/** He wants something told to somebody, however he calls it: "kai has to know i uploaded the slides, how do i put it". */
const TOLD = new RegExp(`\\b(?:tell(?!\\s+(?:me|us)\\b)|say|phrase|word|write|draft|compose|put it|${MESSAGES})\\b`, "i");
/**
 * What the answer says as IMPEX, without the text he asked for: "Hi Sam, I sent the report this morning" is the message to Sam, and "I turned off the
 * lamp" is the thief in the story. Nothing in such a text is a claim about what IMPEX did. "I've sent it to Sam" is one.
 */
export function withoutAskedText(answer: string, said: readonly string[], talk: readonly Exchange[], claims: (sentence: string) => boolean): string {
  const ask = askedWords(said, talk, answer), parts = pieces(answer);
  if (!ask) {
    // However he asked: what he says he did himself stays his deed in the text. Not when IMPEX is to send that text, or to do the same thing.
    const told = said.find((s) => TOLD.test(s) && !TELLS_THEM.test(s)), did = deeds(told ?? "");
    return told === undefined ? answer : parts.map((p, i) => (i % 2 === 0 && claims(p) && heSaidSo(p, did) && !ordersIt(p, did) ? "" : p)).join("").trim();
  }
  const mine = saysItself(answer, parts, ask, claims);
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
  if (!ask || !shown(parts, ask)) return "";
  const mine = saysItself(answer, parts, ask, claims), drop = (i: number) => (mine.has(i) && claims(bare(parts[i]!))) || (greetsHim(parts[i]!, ask.said) && !parts[i]!.replace(BEGINS, "").trim());
  const left = parts.filter((_, i) => !drop(i % 2 ? i - 1 : i)).join("").trim();
  return shown(pieces(left), ask) ? left : parts.flatMap((p, i) => (drop(i) ? p.match(/["“][^"“”]+["”]/g) ?? [] : [])).join("\n");
}

/** "Text Kai that i booked the table", and nothing was sent: the message itself, so that he can send it. "" when the answer holds none, or claims more than he said. */
export function messageAlone(answer: string, said: readonly string[], claims: (sentence: string) => boolean): string {
  const order = said.find((s) => TELLS_THEM.test(s)), text = order === undefined ? undefined : letter(answer, order), its = text ? answer.slice(text.from, text.to).trim() : "", did = deeds(order ?? "");
  return pieces(its).every((p, i) => i % 2 === 1 || !claims(p) || (heSaidSo(p, did) && !ordersIt(p, did))) ? its : "";
}
