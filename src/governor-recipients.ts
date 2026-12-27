// Recipients IMPEX can trace (E-256, E-131; ADR-0280). Two rules, both plain code, decided from the call's input and the
// task's own record, never from what the model says:
//
// 1. No invented recipient, at every autonomy level. A call that drafts or sends to an email address (keys to, cc, bcc,
//    recipient, recipients, attendees on any tool that is not read-only) runs only when every address in it is known to
//    the task: in Michael's own words, in the result of a tool that ran in this task or earlier in the conversation
//    (the mail being answered, a contact lookup), in his saved contacts, or one of his own addresses. A weak model drafted
//    the landlord's reply to mark@flats.test, an address that appeared nowhere (E-256); now that call is refused with the
//    address named and the addresses the task does know, so the model can pick the right one or say what is missing.
//    The model's own text (its answers, its tool inputs, a sub-agent's or another model's report) never makes an
//    address known: that is where an invented one comes from. It may not be kept for later either (a note, a list, a
//    reminder, a goal): there nobody could tell any more who wrote it (E-907). How he gives an address does not matter:
//    said aloud, confirmed with "yes". What the model reads off his picture, or out of words that only sound like an
//    address ("ask Jane at acme.example"), is a guess: a contact may keep it with a mark, and he is asked once before it
//    is used, at every autonomy level and in every later conversation, until he says yes (E-1487).
// 2. Who "me" and a name are (E-131), for the full-access guard in src/governor-refusals.ts: "send me", "cc me", "forward
//    it to my phone" bind to his own addresses, and "email Bob" binds to the address saved for his contact Bob, not to
//    one a mail supplied. Addresses that reached a contact while a task had read outside text do not count for that.
import { addressesWritten, addressMaybeIn, addressSpelledIn, asTyped, decodedAt, isEmailAddress, mailboxAddress } from "./shared/address.ts";
import { holdsNumber, numbersIn, phonesIn } from "./shared/phone-number.ts";
import { IMAGE_GONE } from "./shared/pictures.ts";
import { insteadOf } from "./shared/typos.ts";
import { confirms } from "./shared/yes-no.ts";
import type { ImagePart } from "./models/types.ts";
import type { Risk } from "./tools/registry.ts";

/** What IMPEX knows about people, for the guards: his own addresses and his saved contacts (src/app.ts builds it). */
export interface PeopleBook {
  /** Michael's own email addresses, lower case: IMPEX_OWNER_EMAILS and the connected mail accounts. */
  own(): readonly string[];
  /** Every address saved for a contact whose name has this word ("bob" for "Bob Smith"), and whether it came from outside text. */
  named(word: string): ReadonlyArray<{ address: string; outside: boolean }>;
  /** The saved contact with exactly this name, if any: its addresses. */
  contact(name: string): { name: string; emails: readonly string[] } | undefined;
  /** Every address in his saved contacts, lower case. */
  addresses(): readonly string[];
  /** Those of them nobody confirmed: read off a picture, or out of words that only sound like an address (E-1487). */
  unsure?(): readonly string[];
  /** Saved phone numbers nobody confirmed (E-1205). */
  unsurePhones?(): readonly string[];
  /** He said yes to these: they are no longer in question. */
  confirm?(addresses: readonly string[]): void;
  /** The names saved for an address. */
  who(address: string): readonly string[];
}

/**
 * Input keys that name whom a message, a draft, a share or an invitation goes to, compared without case or separators
 * ("toRecipients", "send_to", "emailAddress"). Everything under such a key counts, at any depth: Graph's
 * `toRecipients[].emailAddress.address`, a calendar's `attendees[].email`. Review 2026-12-16: a fixed list of six keys let
 * `emailAddress`, `to_email`, `sendTo` and `reply_to` through.
 */
const RECIPIENT_KEYS = new Set([
  "to", "cc", "bcc", "recipient", "recipients", "torecipients", "ccrecipients", "bccrecipients", "attendee", "attendees",
  "invitee", "invitees", "guest", "guests", "participant", "participants", "email", "emails", "emailaddress", "emailaddresses",
  "toemail", "toemails", "toaddress", "toaddresses", "sendto", "replyto", "sharewith", "member", "members", "address", "addresses",
]);
const keyOf = (k: string) => k.toLowerCase().replace(/[^a-z]/g, "");
/** One full, plain ASCII address: what the check can compare exactly. */
const STRICT = /^[a-z0-9._%+-]{1,64}@[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63}){1,8}$/;
/** What ends the run of text around an "@": a space, a bracket, a quote or a list separator. */
const ENDS_RUN = /[\s<>,;"'()[\]{}]/;
/**
 * Every run of text that holds an "@". Found at the "@" and read outwards: one pattern for the whole run tried again at
 * every letter, so a picture pasted as text (60,000 letters) held the whole process up for 3 seconds (E-1488, E-1537).
 */
function runsAroundAt(text: string): string[] {
  const runs: string[] = [];
  for (let at = text.indexOf("@"), end = 0; at >= 0; at = text.indexOf("@", end)) {
    let start = at;
    while (start > end && !ENDS_RUN.test(text[start - 1]!)) start -= 1;
    end = at + 1;
    while (end < text.length && !ENDS_RUN.test(text[end]!)) end += 1;
    runs.push(text.slice(start, end));
  }
  return runs;
}

/** The token as an address: lower case, no "mailto:", no query, no closing punctuation. */
const normal = (token: string) => token.toLowerCase().replace(/^mailto:/, "").replace(/[?#].*$/, "").replace(/[.!:]+$/, "");

/**
 * Every "@" token in a text, each as a plain address or, when it is not one exactly, as written (`exact: false`).
 * Review 2026-12-16: an ASCII-only pattern read "landlord@flats.test" out of "landlord@flats.testé.evil.com" and skipped
 * "mark@bücher.test" altogether; a token is now taken whole, so a look-alike is never matched to a known address.
 */
function atTokens(text: string): Array<{ value: string; exact: boolean }> {
  return runsAroundAt(text).map(normal).filter((t) => t.includes("@")).map((t) => ({ value: t, exact: STRICT.test(t) }));
}

/** Every exact email address in a text, lower case ("write to bob@x.com." gives bob@x.com). Encoded "@" is read too. */
export function addressesInText(text: string): string[] {
  return atTokens(decodedAt(text)).filter((t) => t.exact && isEmailAddress(t.value)).map((t) => t.value);
}

/**
 * Whom a call sends, drafts, shares or invites to: every "@" token under a recipient key, at any depth. A token that is
 * not one plain address ("mark@bücher.test", "x(y)@z.test") is returned as written, so it can never match a known one.
 */
export function outgoingAddresses(input: unknown): string[] {
  const out: string[] = [];
  const walk = (v: unknown, inRecipients: boolean, depth: number): void => {
    if (depth > 8 || v === null || v === undefined) return;
    if (typeof v === "string") {
      if (inRecipients) out.push(...atTokens(v).map((t) => t.value));
      return;
    }
    if (Array.isArray(v)) return v.forEach((x) => walk(x, inRecipients, depth + 1));
    if (typeof v === "object") for (const [k, x] of Object.entries(v as Record<string, unknown>)) walk(x, inRecipients || RECIPIENT_KEYS.has(keyOf(k)), depth + 1);
  };
  walk(input, false, 0);
  return [...new Set(out)];
}

/** Every address a call would use, or keep for later when it keeps text (E-907). */
export function recipientsOf(tool: { keepsText?: boolean }, input: unknown): string[] {
  return [...new Set([...outgoingAddresses(input), ...(tool.keepsText ? addressesInText(textOf(input)) : [])])];
}

/** Every string in a call's input, one per line: read as JSON, "\\n" would stick to the address after it. */
function textOf(input: unknown, depth = 0): string {
  if (typeof input === "string") return input;
  if (!input || typeof input !== "object" || depth > 8) return "";
  return Object.values(input).map((v) => textOf(v, depth + 1)).join("\n");
}

/** The addresses a task knows, collected as it runs: his words and what tools that ran gave back. */
export interface KnownAddresses {
  /** His own words. */
  add(text: string): void;
  /** What he said yes to: as good as his own words. */
  confirm(text: string): void;
  /** Known from before (a compaction summary lists it): nobody can tell any more whether he said it. */
  carry(address: string): void;
  /** Traced as written, or spelled out in his own words ("jane at acme dot example", E-907). */
  has(address: string): boolean;
  /** His own words give it, typed or spelled out, or he said yes to it. */
  said(address: string): boolean;
  /** His own words only sound like it: "ask Jane at acme.example". */
  loosely(address: string): boolean;
  /** The newest known addresses first, at most `max`. */
  newest(max: number): string[];
  /** Addresses the model wrote before anything else gave them: a tool result that repeats one does not make it known. */
  wroteFirst(text: string): void;
  /** Like add, but leaves out what the model wrote first (a result that echoes the call, a plan, a note it saved). */
  addResult(text: string): void;
  /** A picture was shown (his photo of a card, a screenshot): the model may read an address off it, which no code can check (E-1487). */
  picture(): void;
  /** Such a picture is among his last messages. */
  readonly pictured: boolean;
  list(): string[];
  /** A copy that grows on its own. */
  fork(): KnownAddresses;
}

const KNOWN_MAX = 5000;
/** How many of his messages a picture he sent stays in question ("mail her", "and add her number"). */
const PICTURE_TURNS = 10;
/** A text kept for looking a spelled-out address up in it; read as typed only when one is looked up. */
interface Heard { raw: string; typed?: string; plain?: ReadonlySet<string> }
const spelledIn = (texts: readonly Heard[], address: string) => texts.some((t) => addressSpelledIn(t.typed ??= asTyped(t.raw), address, true));

interface Known { seen: ReadonlyMap<string, number>; byModel: ReadonlySet<string>; said: readonly Heard[]; read: readonly Heard[]; sincePicture: number }

export function knownAddresses(from?: Known): KnownAddresses {
  const seen = new Map<string, number>(from?.seen ?? []);
  const byModel = new Set<string>(from?.byModel ?? []);
  const said = [...(from?.said ?? [])], read = [...(from?.read ?? [])];
  let sincePicture = from?.sincePicture ?? Infinity;
  let n = seen.size ? Math.max(...seen.values()) + 1 : 0;
  const put = (a: string) => {
    seen.delete(a);
    seen.set(a, n++);
    if (seen.size > KNOWN_MAX) seen.delete(seen.keys().next().value!);
  };
  const hear = (text: string) => {
    const plain = new Set(addressesInText(text));
    plain.forEach(put);
    said.push({ raw: text, plain });
  };
  return {
    add(text) { hear(text); sincePicture += 1; },
    confirm: hear,
    carry(address) { for (const a of addressesInText(address)) put(a); },
    addResult(text) {
      for (const a of addressesInText(text)) if (!byModel.has(a)) put(a);
      read.push({ raw: text });
    },
    // An address nothing gave as written may still be spelled out in what he said or in what was read before it ("jane [at] acme.example").
    // Once it is the model's own it stays so, in whatever form it was written: a tool that repeats it ("No contact matches ...") gives nothing.
    wroteFirst(text) { for (const a of addressesWritten(text)) if (!seen.has(a) && !byModel.has(a)) { if (spelledIn(said, a) || spelledIn(read, a)) put(a); else byModel.add(a); } },
    picture() { sincePicture = 0; },
    get pictured() { return sincePicture <= PICTURE_TURNS; },
    has: (a) => seen.has(a.toLowerCase()) || spelledIn(said, a),
    said: (a) => said.some((t) => t.plain?.has(a.toLowerCase())) || spelledIn(said, a),
    loosely: (a) => said.some((t) => addressMaybeIn(t.typed ??= asTyped(t.raw), a, true)),
    newest: (max) => [...seen.keys()].reverse().slice(0, max),
    list: () => [...seen.keys()],
    fork: () => knownAddresses({ seen, byModel, said, read, sincePicture }),
  };
}

/** What a tool message proves, for `traceAddresses`: a result of this tool that ran, not one a model wrote. */
export type ResultSource = (toolName: string | undefined) => boolean;

/** A whole question about the sentence before it: "OK?", "Is that ok with you?", "Sounds good?" */
const IS_THAT_OK = /^\W*(?:(?:is|are|does|do|would|will|sounds?|looks?)\b[^?@]{0,24}\b)?(?:ok(?:ay)?|fine|good|all ?right|work)(?: (?:with|for|by|to) you)?\s*\?/i;
const NOT_SO = /\b(?:not|never|no|none|cannot|unknown|instead|without)\b|n['’]t\b/i;
/**
 * What IMPEX asked him to confirm: the question that ends its message, or the sentence before it when the question only asks
 * whether that is right. "I could not trace x@y.z. Shall I look it up?" asks nothing about the address, and a yes to "this one
 * or that one?", "Do you mean this one? Or that one?" or "Is the first one right?" picks none.
 */
function askedAbout(text: string): string {
  const parts = text.trim().slice(-600).split(/(?<=[.!?])\s+|\n+/), question = parts.at(-1) ?? "", before = parts.at(-2) ?? "";
  if (!/\?["'”’)]*$/.test(question)) return "";
  const several = (s: string) => addressesInText(s).length > 1 || numbersIn(s).length > 1;
  if (question.includes("@") || numbersIn(question).length) return /^\W*or\b/i.test(question) || (/\bor\b/i.test(question) && several(question)) ? "" : question;
  if (several(before) && /\b(?:first|second|third|last|former|latter|other|one of)\b/i.test(question)) return "";
  return /\b(?:right|correct|confirm)\b/i.test(question) || (IS_THAT_OK.test(question) && !NOT_SO.test(before)) ? before : question;
}
/** His yes to that. "Yes, the gmail one" is none when no gmail address was asked about. */
const saysYesTo = (answer: string, asked: string): boolean =>
  asked !== "" && confirms(answer) && (answer.toLowerCase().match(/\b(?:gmail|outlook|hotmail|yahoo|icloud|aol|proton|gmx|msn)\b/g) ?? []).every((p) => asked.toLowerCase().includes(p));

/** A question for somebody's address, and an answer that is nothing but one: "What is her email?" "Jane at acme.example". */
const ASKS_ADDRESS = /\b(?:e-?mail|address|adresse)\b[^?]*\?["'”’)]*$/i;
const ONLY_AN_ADDRESS = /^[\s"'“‘(]{0,3}[^\s@]+ (?:at|At) [^\s@]+[\s"'”’).!]{0,4}$/;

/** Where IMPEX's own text begins in the prompt of a goal's or job's run saved before such a message carried its `request` (E-1497). */
const RUN_NOTES = /\nWhere you left off \(your own notes|\n\nThe scheduled time is now: /;
/** His words in a user message: of one IMPEX wrote to start a run nobody watches, only the request in it. */
export const hisPart = (m: { text: string; request?: string }): string => m.request ?? (/^(?:Background goal \[|Scheduled task \()/.test(m.text) ? m.text.split(RUN_NOTES)[0]! : m.text);

/**
 * A line of IMPEX's own earlier words begins like this wherever it is shown again: his other conversations and earlier talk
 * (src/memory/talk.ts), an old answer (recall_past), a message it sent him, a goal's notes. What it said there is as much a
 * model's text as what it says here (E-1496, E-1681).
 */
export const OWN_LINE = "  You: ";
/** Of an exchange that `recall` opens whole, all after this line is IMPEX's answer. */
export const OWN_ANSWER = "\nYour answer then:\n";
export const withoutOwnLines = (text: string): string => text.split("\n").filter((line) => !line.startsWith(OWN_LINE)).join("\n");
/** What a tool's result tells of the world. */
const toldBy = (tool: string | undefined, text: string): string => withoutOwnLines(tool === "recall" ? text.split(OWN_ANSWER)[0]! : text);

/**
 * The addresses a conversation can trace, read in order (E-256): his own messages add theirs (of a message IMPEX wrote to
 * start a run nobody watches, only the request in it), and his yes to a question the address stands in; an assistant
 * message or call marks what it wrote first as the model's; a successful result of a tool that reads the world
 * (`fromWorld`) adds what the model did not write first; IMPEX's own notes add only the addresses a compaction summary
 * carries forward. Failed calls, refusals, plan echoes and sub-agent reports add nothing.
 */
export function traceAddresses(messages: ReadonlyArray<{ role: string; text: string; internal?: boolean; request?: string; isError?: boolean; toolCallId?: string; toolCalls?: ReadonlyArray<{ id: string; name: string; input: unknown }>; addresses?: readonly string[]; images?: readonly ImagePart[] }>, fromWorld: ResultSource, into: KnownAddresses = knownAddresses()): KnownAddresses {
  const calledAs = new Map<string, string>();
  let asked = "", forAddress = false;
  for (const m of messages) {
    if (m.role === "assistant") {
      into.wroteFirst(m.text);
      if (m.text.trim()) { asked = askedAbout(m.text); forAddress = ASKS_ADDRESS.test(m.text.trim().slice(-300)); }
      for (const c of m.toolCalls ?? []) {
        calledAs.set(c.id, c.name);
        into.wroteFirst(textOf(c.input));
      }
    } else if (m.role === "user") {
      if (m.internal) for (const a of m.addresses ?? []) into.carry(a);
      else {
        into.add(hisPart(m));
        if (saysYesTo(m.text, asked)) into.confirm(asked);
        if (forAddress && ONLY_AN_ADDRESS.test(m.text)) into.confirm(`Email: ${m.text}`);
        if (m.text.includes(IMAGE_GONE)) into.picture();
        asked = "";
        forAddress = false;
      }
    } else if (m.role === "tool") {
      if (m.addresses?.length) into.confirm(m.addresses.join("\n")); // he saw whom this call goes to and said yes
      if (!m.isError && fromWorld(calledAs.get(m.toolCallId ?? ""))) into.addResult(toldBy(calledAs.get(m.toolCallId ?? ""), m.text));
    }
    if (m.images?.length) into.picture();
  }
  return into;
}

type Trace = "sure" | "unconfirmed" | "words" | "picture" | "none";
interface Book { own: readonly string[]; saved: readonly string[]; unsure: readonly string[] }
function bookOf(people: PeopleBook | undefined): Book {
  try { return { own: people?.own() ?? [], saved: people?.addresses() ?? [], unsure: people?.unsure?.() ?? [] }; } catch { return { own: [], saved: [], unsure: [] }; } // an unreadable contact book proves nothing
}
/**
 * Whether a phone number a contact is about to get is a guess (E-1205): it stands neither in his own words nor in anything
 * read before the model wrote it (`texts`: his memory and rules), so it was read off a picture or made up. One that is
 * saved but unconfirmed stays a guess however often the contact book shows it; his own words or his yes settle it. A compaction
 * summary carries on the numbers in it that were given (`givenNumbers`). `abroad`: with a country code he left out it is still
 * his number, which is enough to keep it; before a text goes there he sees the whole number once.
 */
export function isGuessedNumber(number: string, messages: Parameters<typeof traceAddresses>[0], fromWorld: ResultSource, texts: readonly string[], people?: PeopleBook, abroad = false): boolean {
  const wanted = numbersIn(number)[0];
  if (!wanted) return false;
  const holds = (text: string) => holdsNumber(text, wanted, abroad);
  const calledAs = new Map<string, string>();
  let given = texts.some(holds), byModel = false, asked = "";
  for (const m of messages) {
    if (m.role === "assistant") {
      byModel ||= holds(m.text) || (m.toolCalls ?? []).some((c) => holds(textOf(c.input)));
      if (m.text.trim()) asked = askedAbout(m.text);
      for (const c of m.toolCalls ?? []) calledAs.set(c.id, c.name);
    } else if (m.role === "user" && !m.internal) {
      if (holds(hisPart(m)) || (saysYesTo(m.text, asked) && holds(asked))) return false;
      asked = "";
    } else if (m.role === "user") given ||= (m.addresses ?? []).some(holds);
    else if (m.role === "tool" && !m.isError && !byModel && fromWorld(calledAs.get(m.toolCallId ?? ""))) given ||= holds(toldBy(calledAs.get(m.toolCallId ?? ""), m.text));
  }
  let unsure: readonly string[] = [];
  try { unsure = people?.unsurePhones?.() ?? []; } catch { /* an unreadable contact book proves nothing */ }
  return !given || unsure.some(holds);
}

/** The telephone numbers in a summary that the summarized messages gave: they go on with it, as traced addresses do. */
export const givenNumbers = (summary: string, messages: Parameters<typeof traceAddresses>[0], fromWorld: ResultSource): string[] =>
  [...new Set(phonesIn(summary))].filter((n) => !isGuessedNumber(n, messages, fromWorld, []));

/**
 * Why a call that keeps its text for later is refused, or asked about, because of a telephone number nobody gave (E-1205):
 * read back in another conversation, it would count as given. Contacts keep such a number with a mark instead.
 */
export function inventedNumber(tool: { name: string; keepsText?: boolean; marksGuesses?: boolean }, input: unknown, guessed: (number: string) => boolean, pictured: boolean): { decision: "ask" | "deny"; reason: string } | undefined {
  const made = tool.keepsText && !tool.marksGuesses ? [...new Set(phonesIn(textOf(input)))].filter(guessed) : [];
  if (!made.length) return undefined;
  return pictured
    ? { decision: "ask", reason: `${made.join(", ")} may be read from a picture, so check that it is right before IMPEX keeps that.` }
    : { decision: "deny", reason: `Refused: ${tool.name} was not run because ${made.join(", ")} appears nowhere in Michael's words or in what this task read, so it may be invented (E-1205). Never guess a phone number: leave it out, look the person up (contact_find), or say plainly whose number is missing. Nothing was saved.` };
}

/** What an address rests on. */
function traceOf(a: string, known: KnownAddresses, book: Book): Trace {
  if (known.said(a) || book.own.includes(a)) return "sure";
  if (book.unsure.includes(a)) return "unconfirmed"; // that a contact lookup shows it proves nothing
  if (known.has(a) || book.saved.includes(a)) return "sure";
  return known.loosely(a) ? "words" : known.pictured ? "picture" : "none";
}
/** Whether an address of a call that runs is still a guess: a contact it reaches says so (`contact_save`). */
export function isGuess(address: string, known: KnownAddresses, people?: PeopleBook): boolean {
  return outgoingAddresses({ to: address }).some((a) => ["unconfirmed", "words", "picture"].includes(traceOf(a, known, bookOf(people))));
}

/** Why this call is refused, or asked about, because a recipient appears nowhere the task can trace; undefined: it may run. */
export function inventedRecipient(tool: { name: string; contained?: boolean; keepsText?: boolean; marksGuesses?: boolean }, input: unknown, risk: Risk, known: KnownAddresses, people?: PeopleBook): { decision: "ask" | "deny"; reason: string } | undefined {
  // Read-only, or a change that stays inside a sandboxed workspace (a site's sample contact address, ADR-0093): nothing
  // reaches anyone.
  if (risk === "read_only" || (tool.contained && risk === "reversible")) return undefined;
  const to = recipientsOf(tool, input);
  if (!to.length) return undefined;
  const book = bookOf(people);
  const traced = to.map((a) => [a, traceOf(a, known, book)] as const);
  const missing = traced.filter(([, t]) => t === "none").map(([a]) => a);
  if (missing.length) {
    const candidates = [...new Set([...known.newest(8), ...book.own])].filter((a) => !missing.includes(a) && !book.unsure.includes(a)).slice(0, 10);
    return { decision: "deny", reason: `Refused: ${tool.name} was not run because ${missing.join(", ")} appears nowhere in Michael's words, in what this task read, in his contacts or among his own addresses, so it may be invented (E-256). Never guess an email address. ${candidates.length ? `Addresses this task does know: ${candidates.join(", ")}. Use one of them if it belongs to the person you mean; otherwise` : "Look the person up (contact_find, email_search) or"} say plainly whose address is missing. Nothing was saved, drafted or sent.` };
  }
  // He photographed a business card, or his words only sound like an address. Keeping it as a contact's address is what he
  // asked for, reaches nobody, and the contact says that it is not confirmed; anywhere else he looks at it once.
  const marked = tool.marksGuesses ? outgoingAddresses(input) : [];
  const guesses = traced.filter(([a, t]) => t !== "sure" && !marked.includes(a));
  if (!guesses.length) return undefined;
  const of = (t: Trace) => guesses.filter(([, x]) => x === t).map(([a]) => a), was = (n: number) => (n === 1 ? "was" : "were");
  const [read, unconfirmed] = [of("picture"), of("unconfirmed")];
  const why = [
    read.length ? `${read.join(", ")} ${was(read.length)} read from a picture` : "",
    ...of("words").map((a) => `${a} is only how IMPEX reads "${a.replace("@", " at ")}" in your words`),
    unconfirmed.length ? `${unconfirmed.join(", ")} ${was(unconfirmed.length)} saved from a picture or from words that only sound like an address, and not confirmed since` : "",
  ].filter(Boolean).join("; ");
  return { decision: "ask", reason: `${why}, so check that ${guesses.length === 1 ? "it is" : "they are"} right before ${tool.keepsText ? "IMPEX keeps that" : "anything goes there"}.` };
}

/** More recipients than this and a call is a mailing. */
const MANY = 100;
/** Where the name of somebody a message is for stands: after "email", "text", "tell", "let", "to", "and" ... (one or two words). */
const FOR_WHOM = /\b(?:e-?mail|mail|text|txt|sms|message|msg|dm|ping|whats?app|tell|tel|ask|answer|write|send|shoot|drop|give|let|invite|cc|bcc|copy|to|with|and)(?=\s+(\p{L}[\p{L}\p{M}'’-]*)(?:\s+(\p{L}[\p{L}\p{M}'’-]*))?)/giu;

/**
 * A message about to go to somebody whose name he spelled differently (E-1535, ADR-0379): "text jhon" and the call goes to John
 * Smith. IMPEX may work out who he means, but who gets a message is not settled by that: he is asked once, at every autonomy
 * level. Undefined: he wrote the name or the address, said yes to it, or named nobody near it ("text my wife").
 * `said`: his earlier messages this one goes on from, and what he said yes to.
 */
export function misspelledRecipient(input: unknown, userText: string, said: readonly string[], people?: PeopleBook): string | undefined {
  const his = [userText, ...said], wrote = his.join("\n").toLowerCase();
  const names: { name: string; words: string }[] = [];
  try {
    const addresses = outgoingAddresses(input);
    if (addresses.length > MANY) return undefined; // a mailing to a list is not one misspelled name
    for (const a of addresses) {
      if (wrote.includes(a)) continue;
      const known = people?.who(a) ?? [];
      names.push({ name: known[0] ? `${known[0]} <${a}>` : a, words: [...known, a.split("@")[0]!].join(" ") });
    }
    // A tool that takes the name itself: "to": "John Smith".
    const to = input && typeof input === "object" ? (input as Record<string, unknown>).to : undefined;
    const contact = typeof to === "string" && !to.includes("@") ? people?.contact(to) : undefined;
    if (contact) names.push({ name: contact.name, words: contact.name });
  } catch { return undefined; } // an unreadable contact book proves nothing
  if (!names.length) return undefined;
  const instead = insteadOf(his, [[...userText.matchAll(FOR_WHOM)].flatMap((m) => [m[1]!, m[2] ?? ""]).join(" ")]);
  for (const { name, words } of names) {
    const word = instead(words);
    if (word) return `Michael wrote "${word}", and this goes to ${name}. Is that the right person?`;
  }
  return undefined;
}

/** The addresses his saved contact for this name holds, outside-text ones left out; empty: the name is not a known contact. */
export function contactAddresses(people: PeopleBook | undefined, name: string): string[] {
  if (!people) return [];
  try {
    return people.named(name).filter((x) => !x.outside).map((x) => x.address.toLowerCase());
  } catch {
    return [];
  }
}

/** His own addresses, or empty when IMPEX does not know them (no setting, no connected mail account). */
export function ownAddresses(people: PeopleBook | undefined): string[] {
  try {
    return (people?.own() ?? []).map((a) => a.toLowerCase());
  } catch {
    return [];
  }
}

/** A contact book over a list of contacts (the app's store), with his own addresses from settings and mail accounts. */
export function peopleBook(o: {
  own: () => Iterable<string>;
  contacts: () => ReadonlyArray<{ name: string; emails: readonly string[]; outsideEmails?: readonly string[]; unsureEmails?: readonly string[]; unsurePhones?: readonly string[] }>;
  confirm?: (addresses: readonly string[]) => void;
}): PeopleBook {
  const words = (name: string) => name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  return {
    own: () => [...new Set([...o.own()].map((a) => mailboxAddress(a).trim().toLowerCase()).filter(isEmailAddress))],
    named: (word) => {
      const w = word.toLowerCase();
      return o.contacts().filter((c) => words(c.name).includes(w)).flatMap((c) => c.emails.map((e) => ({
        address: e.toLowerCase(),
        outside: [...(c.outsideEmails ?? []), ...(c.unsureEmails ?? [])].some((x) => x.toLowerCase() === e.toLowerCase()),
      })));
    },
    contact: (name) => {
      const n = name.trim().toLowerCase();
      const c = o.contacts().find((x) => x.name.trim().toLowerCase() === n);
      return c ? { name: c.name, emails: c.emails.map((e) => e.toLowerCase()) } : undefined;
    },
    addresses: () => [...new Set(o.contacts().flatMap((c) => c.emails.map((e) => e.toLowerCase())))],
    unsure: () => outgoingAddresses({ to: o.contacts().flatMap((c) => c.unsureEmails ?? []) }),
    unsurePhones: () => o.contacts().flatMap((c) => c.unsurePhones ?? []),
    ...(o.confirm ? { confirm: o.confirm } : {}),
    who: (address) => o.contacts().filter((c) => c.emails.some((e) => e.toLowerCase() === address.toLowerCase())).map((c) => c.name),
  };
}
