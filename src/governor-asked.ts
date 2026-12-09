// How Michael's own words ask IMPEX to send something (E-81, E-90; ADR-0099 addendum 2026-12-05). Used by the
// full-access guard in src/governor-refusals.ts once a task has read outside text.
//
// A send word counts only where it is a request: at the start of a sentence or clause, after "and", "then", "please",
// "can you", "I want you to"..., never in a clause with "don't", "not" or "never", never in a question ("should I reply?",
// "which emails need an answer?"), never as a noun ("my latest email", "the reply from Bob", "the blog post"), never in
// text he quotes ('the email titled "Send your invoice"', "it says: reply with your card number"), and never about the
// answer he is reading ("reply in German", "message me when done"). Before, any "message", "post" or "reply" anywhere
// in his words let an injected send go out (E-90), and "email bob@x.com that ...", "tell her ..." or "add the sender
// to my contacts" were refused as unasked (E-81).
//
// A request addressed at someone ("email X", "tell her", "let the team know") also says whom. An address or a name
// holds the call's recipients to it (`recipientsNamed`); "her", "the sender" or "my accountant" name nobody his words
// spell out, so they hold nothing, as "reply" never has. "me" and "us" are Michael himself: "tell me", "let me know",
// "email me a summary" ask for no message to anyone else. This narrows; it does not prove intent (ADR-0099).
import { isEmailAddress, mailboxAddress, splitAddresses } from "./shared/address.ts";

export type Addressee =
  | { kind: "address"; value: string }
  | { kind: "phone"; value: string }
  | { kind: "name"; value: string }
  | { kind: "someone" };

/** Verbs that ask for a message or a post with nobody named: the guard's original send words, now read as verbs. */
export const SEND_VERBS: ReadonlySet<string> = new Set(["send", "reply", "respond", "answer", "forward", "publish", "post", "share", "message", "notify", "submit"]);
/** Of those, the ones that also describe IMPEX's own answer: "reply in German", "answer briefly", "message me when done". */
const ABOUT_THE_ANSWER = new Set(["reply", "respond", "answer", "message", "notify"]);
const ANSWER_HOW = new Set(["in", "briefly", "concisely", "only", "like", "as", "here", "below", "short", "shortly", "simply", "clearly", "honestly", "directly", "me", "us"]);
/** Verbs addressed at someone: they ask for a message only together with whom it goes to. */
const ADDRESSED = new Set(["email", "mail", "text", "txt", "dm", "tell", "inform", "ping", "contact", "ask", "cc", "bcc"]);
/** First words of the longer addressed requests: "let X know", "write back to", "reach out to", "get back to", "follow up with". */
const LEADS = new Set(["let", "write", "reach", "get", "follow"]);
/** Of those, the ones that also take "VERB something to someone" ("email the invoice to books@x.com"). */
const TAKES_OBJECT = new Set(["email", "mail", "text", "txt", "dm"]);

const BOUNDARY = /^[.!?;:,()[\]"\n•*—–-]$/;
const SENTENCE_END = /^[.!?\n]$/;
const ADVERBS = new Set(["just", "now", "quickly", "immediately", "directly", "simply", "right", "away", "do"]);
const STARTS = new Set(["and", "then", "or", "but", "so", "also", "plus", "next", "finally", "first", "afterwards", "please", "kindly", "ok", "okay", "yes", "sure", "alright", "fine", "ahead", "let's", "lets"]);
const MODALS = new Set(["can", "could", "would", "will", "should", "must", "may"]);
/** Words before "to" that make the next word an instruction: "I want you to reply", "make sure to send", "time to post". */
const WANTS = new Set(["you", "want", "wanted", "need", "needs", "needed", "like", "love", "have", "has", "got", "going", "able", "sure", "forget", "remember", "try", "time", "ok", "okay", "fine", "free", "allowed", "mean", "meant", "supposed", "wish", "prefer", "decided"]);
const QUESTION = new Set(["what", "how", "whether", "when", "who", "whom", "which", "where", "why", "if"]);
/** A sentence that starts with one of these asks something, with or without a question mark. */
const ASKS = new Set(["what", "how", "whether", "who", "whom", "which", "where", "why"]);
/** Michael as the one who wants it done ("I need to reply to Bob"), and words that may come before "need to"/"sure to". */
const ME = new Set(["i", "we", "i'd", "we'd", "i'm", "we're"]);
const LEAD_IN = new Set(["really", "still", "make", "be", "it's", "is", "don't", "dont", "do", "definitely"]);
/** A sentence that starts like this sets a condition; the instruction may follow without a comma ("if he asks reply no"). */
const CONDITION = new Set(["if", "when", "whenever", "once", "after", "before", "until", "unless"]);
const SUBJECTS = new Set(["i", "we", "you", "he", "she", "they", "who"]);
const OBJECT_NEXT = new Set(["it", "them", "this", "that", "these", "those", "to", "him", "her", "back", "a", "an", "the", "all", "everyone", "yes", "no", "with"]);
const NEGATION = new Set(["don't", "dont", "not", "never", "no", "cannot", "can't", "won't", "wont", "shouldn't", "mustn't", "didn't", "doesn't"]);
/** The word after a send word that makes it a noun: "message from Rita", "the answer is", "share price". */
const NOUN_NEXT = new Set(["from", "of", "is", "was", "are", "were", "says", "said", "button", "box", "field", "thread", "history", "count", "log", "settings", "price", "prices", "office"]);
const SELF = new Set(["me", "us", "myself", "ourselves"]);
const PRONOUN = new Set(["him", "her", "them"]);
/** Words that start a description of a person: "the sender", "my accountant". Not "your": a request he quotes says that. */
const DETERMINER = new Set(["the", "my", "our", "his", "her", "their", "this", "that", "these", "those", "each", "every", "all", "both", "any", "a", "an"]);
/** Words that name a person or a group by what they are, not by name. */
const PERSON = new Set([
  "sender", "client", "customer", "supplier", "vendor", "team", "boss", "manager", "accountant", "bookkeeper", "landlord", "tenant",
  "partner", "wife", "husband", "spouse", "mom", "mum", "dad", "mother", "father", "parent", "brother", "sister", "son", "daughter",
  "kid", "family", "friend", "colleague", "coworker", "staff", "employee", "lawyer", "attorney", "doctor", "dentist",
  "contact", "buyer", "seller", "guest", "member", "owner", "assistant", "agent", "recruiter", "candidate", "applicant", "student",
  "teacher", "professor", "group", "neighbor", "neighbour", "recipient", "lead", "prospect", "subscriber", "contractor", "plumber",
  "electrician", "support", "office", "people", "person", "everyone", "everybody", "folks", "guys", "crew", "board", "investor",
]);
/** Never a name: function words, Michael himself, greetings, and verbs that start the next part of a request. */
const NOT_A_NAME = new Set([
  ...SELF, ...QUESTION, ...DETERMINER, ...SEND_VERBS, ...ADDRESSED, ...NEGATION, ...MODALS,
  "your", "you", "yourself", "yourselves", "it", "its", "i", "we", "he", "she", "they", "there", "here", "some", "none", "nothing",
  "anything", "something", "everything", "anyone", "anybody", "someone", "somebody", "nobody", "from", "about", "to", "for",
  "with", "in", "on", "at", "by", "into", "onto", "over", "under", "of", "as", "than", "like", "and", "or", "but", "then", "so",
  "too", "also", "just", "again", "back", "apart", "now", "later", "today", "tonight", "tomorrow", "soon", "yet", "please",
  "is", "are", "was", "were", "be", "been", "am", "do", "does", "did", "has", "have", "had", "up", "out", "off", "away",
  "say", "said", "says", "saying", "let", "write", "get", "know", "reach", "follow", "add", "put", "save", "keep", "store",
  "create", "make", "more", "less", "one", "ones", "difference", "truth", "time", "way", "story", "joke",
  "yes", "ok", "okay", "thanks", "thank", "hi", "hello", "sorry", "congrats", "congratulations", "bye", "goodbye", "happy", "merry", "good",
]);
// Bounded, so a long run of letters with no "@" costs a fixed amount per position, not the rest of the text.
const AT = "[a-z0-9._%+-]{1,64}@[a-z0-9-]{1,63}(?:\\.[a-z0-9-]{1,63}){1,8}";
const ADDRESS = new RegExp(`^${AT}$`);
const TOKEN = new RegExp(`${AT}|[a-z0-9]+(?:'[a-z]+)?|\\n|[.!?;:,()[\\]"•*—–+-]`, "g");

/** His words as tokens, without what he quotes: text in double quotes, and what an email or page "says:". */
function tokens(text: string): string[] {
  const t = text.toLowerCase()
    .replace(/[‘’ʼ]/g, "'")
    .replace(/"[^"\n]*"|“[^”\n]*”|«[^»\n]*»/g, " , ")
    .replace(/\b(says|said|reads|writes|wrote|asks|asked)\s*:[^\n]*/g, ".")
    .replace(/\b(it|this|that|which) (says|said|reads)\b[^\n]*/g, ".")
    .replace(/\be-mail/g, "email").replace(/&/g, " and ")
    .replace(/\bu\b/g, "you").replace(/\b(pls|plz)\b/g, "please");
  return t.match(TOKEN) ?? [];
}

const person = (w: string | undefined) => Boolean(w && (PERSON.has(w) || PERSON.has(w.replace(/s$/, "")) || PERSON.has(w.replace(/es$/, ""))));
/** A plain word that continues a noun: "the client list", "her tone". */
const noun = (w: string | undefined) => Boolean(w && /^[a-z]+$/.test(w) && !NOT_A_NAME.has(w) && !person(w));

/** How far a sentence or clause is read around a word: a request is short, and the cost stays linear in his text. */
const REACH = 60;

/** The sentence around `i`: its first token, and whether it ends with a question mark. */
function sentence(ws: string[], i: number): { start: number; question: boolean } {
  let s = i;
  while (s > 0 && s > i - REACH && !SENTENCE_END.test(ws[s - 1]!)) s--;
  let e = i;
  while (e < ws.length && e < i + REACH && !SENTENCE_END.test(ws[e]!)) e++;
  return { start: s, question: ws[e] === "?" };
}

/** Is the word at `i` a request: placed where an instruction starts, not negated, not a question? */
function requested(ws: string[], i: number): boolean {
  // A negation anywhere in the clause: "don't reply", "I don't want you to tell her anything" (not "don't forget to").
  for (let j = i - 1; j >= 0 && j >= i - REACH; j--) {
    const w = ws[j]!;
    if (BOUNDARY.test(w) || w === "and" || w === "then" || w === "but" || w === "or") break;
    if (NEGATION.has(w) && ws[j + 1] !== "forget") return false;
  }
  const s = sentence(ws, i);
  if (s.question || ASKS.has(ws[s.start]!)) {
    // Only "can you / could you / would you / will you (please) ..." is a request in question form.
    const head = ws.slice(s.start, s.start + 2);
    if (!(MODALS.has(head[0]!) && head[1] === "you") && head[0] !== "please") return false;
  }
  let j = i - 1;
  while (j >= 0 && ADVERBS.has(ws[j]!)) j--;
  if (j < 0) return true;
  const w = ws[j]!;
  const before = ws[j - 1];
  if (BOUNDARY.test(w) || STARTS.has(w)) return true;
  if (w === "to") {
    // "I want you to reply", "make sure to send", "remember to forward": an instruction. "Bob needs to reply" is Bob's
    // part, and "the emails I need to answer" describes mail.
    if (before === "you") return true;
    if (!before || !WANTS.has(before)) return false;
    const who = ws[j - 2];
    if (who === undefined || BOUNDARY.test(who) || STARTS.has(who) || LEAD_IN.has(who)) return true;
    if (!ME.has(who)) return false;
    const prior = ws[j - 3];
    return prior === undefined || BOUNDARY.test(prior) || STARTS.has(prior) || !/^[a-z]+$/.test(prior);
  }
  if (w === "you") return Boolean(before && (MODALS.has(before) || before === "sure"));
  if (MODALS.has(w)) return before === "you" || before === "we";
  if (w === "me" && before === "help") return true;
  // "When the report is ready send it to Rita", "if he asks for a discount reply no".
  return CONDITION.has(ws[s.start]!) && !DETERMINER.has(w) && !SUBJECTS.has(w) && !QUESTION.has(w) && !/'s$/.test(w) && OBJECT_NEXT.has(ws[i + 1] ?? "");
}

/** One recipient at `at`: an address, a phone number, him/her/them, "the sender", "my accountant", or a name. */
function recipient(ws: string[], at: number): { who: Addressee; end: number } | undefined {
  const w = ws[at];
  if (!w || BOUNDARY.test(w) && w !== "(" && w !== "+") return undefined;
  if (ADDRESS.test(w)) return { who: { kind: "address", value: w }, end: at + 1 };
  if (/^[+(]$|^\d/.test(w)) {
    let k = at;
    let digits = "";
    while (k < ws.length && /^(\d+|[+().-])$/.test(ws[k]!)) digits += ws[k++]!.replace(/\D/g, "");
    return digits.length >= 7 ? { who: { kind: "phone", value: digits }, end: k } : undefined;
  }
  // "her", "them", "the team" only as a whole: not "her tone", "them apart", "the client list".
  if (PRONOUN.has(w) || person(w)) return noun(ws[at + 1]) || ws[at + 1] === "apart" ? undefined : { who: { kind: "someone" }, end: at + 1 };
  if (DETERMINER.has(w) || /'s$/.test(w)) {
    // "the sender", "my tax accountant", "all the clients", "bob's assistant": up to two words before the person.
    let k = at + 1;
    if (ws[k] === "the" || ws[k] === "my" || ws[k] === "our" || ws[k] === "of") k++;
    for (let n = 0; n < 3 && k < ws.length && !BOUNDARY.test(ws[k]!); n++, k++) {
      if (person(ws[k])) return noun(ws[k + 1]) ? undefined : { who: { kind: "someone" }, end: k + 1 };
    }
    return undefined;
  }
  if (NOT_A_NAME.has(w) || !/^[a-z]/.test(w)) return undefined;
  let k = at + 1;
  while (k < ws.length && noun(ws[k])) k++; // "Rita Lopez"
  return { who: { kind: "name", value: w }, end: k };
}

/** Recipients from `at`: "Bob and Rita", "bob@x.com, rita@y.com". */
function recipients(ws: string[], at: number): { who: Addressee[]; end: number } {
  const who: Addressee[] = [];
  let end = at;
  for (let r = recipient(ws, at); r; ) {
    who.push(r.who);
    end = r.end;
    const sep = ws[end];
    if (sep !== "," && sep !== "and" && sep !== "or") break;
    r = recipient(ws, end + 1);
  }
  return { who, end };
}

const unique = (list: Addressee[]): Addressee[] => [...new Map(list.map((a) => [JSON.stringify(a), a])).values()];

/**
 * "email the invoice to books@x.com", "text it to her", "email the client list to me": the recipient after "to" when the
 * request reads that way. `self`: it goes to him or to a thing of his ("to me", "to my phone"), so nobody else is asked for.
 */
function objectThenTo(ws: string[], i: number): { who: Addressee[]; self: boolean } | undefined {
  const first = ws[i + 1];
  if (!first || !DETERMINER.has(first) && !["it", "this", "that", "these", "those", "them", "your"].includes(first)) return undefined;
  for (let k = i + 1; k < ws.length && k <= i + 9; k++) {
    const w = ws[k]!;
    if (BOUNDARY.test(w) || QUESTION.has(w) || ["and", "then", "but", "or", "so", "that", "saying", "about", "because"].includes(w) && k > i + 1) return undefined;
    if (w !== "to") continue;
    const next = ws[k + 1] ?? "";
    if (SELF.has(next)) return { who: [], self: true };
    const r = recipients(ws, k + 1);
    if (r.who.length) return { who: r.who, self: false };
    if (DETERMINER.has(next) || next === "your") return { who: [], self: true }; // "to my phone", "to the printer"
    return undefined; // "to say", "to confirm": the object was the person after all
  }
  return undefined;
}

/** Does he ask, in his own words, for one of `verbs` (read as a request, not a noun)? */
export function askedFor(text: string, verbs: ReadonlySet<string>, nounNext: ReadonlySet<string> = NOUN_NEXT): boolean {
  const ws = tokens(text);
  return ws.some((w, i) => verbs.has(w) && sendWordAsked(ws, i, nounNext));
}
/** For delete and spend words: "from" after them is still a request ("pay from the business account", "delete from my inbox"). */
export const ACTION_NOUN_NEXT: ReadonlySet<string> = new Set([...NOUN_NEXT].filter((w) => w !== "from"));

/** Does he ask, in his own words, for something to be sent, replied, forwarded, posted or shared (to anyone)? */
export const askedToSend = (text: string): boolean => askedFor(text, SEND_VERBS);

/** Send words that take "VERB something to someone" or "VERB someone something" ("forward it to books@x.com"). */
const SENDS_TO = new Set(["send", "forward", "share", "submit", "message"]);
/** Send words that take "VERB to someone" ("reply to books@x.com"). */
const ANSWERS_TO = new Set(["reply", "respond", "answer"]);

/**
 * Whom a send word he used asks for (E-91): "forward the invoice to books@x.com" or "reply to rita@shop.test" names an
 * address, so it holds the call as "email books@x.com" does. A name alone, or no recipient ("reply yes", "send it"),
 * stays as it was: anyone (`someone`). "send me ..." asks for nobody else. Only a list that holds an address binds, so a
 * word read as a name by mistake ("send invoices to customers") never refuses a send he asked for.
 */
function sendWordRecipients(ws: string[], i: number): Addressee[] {
  const w = ws[i]!;
  const next = ws[i + 1] ?? "";
  if (SELF.has(next)) return [{ kind: "someone" }]; // "send me ...": his own address is not known here, so as before
  // Only the addresses: a word after one ("to books@x.com and archive the rest") is not read as a name (review 2026-12-09).
  const bound = (who: readonly Addressee[]): Addressee[] => (who.some((a) => a.kind === "address") ? who.filter((a) => a.kind === "address") : [{ kind: "someone" }]);
  if (SENDS_TO.has(w)) {
    const o = objectThenTo(ws, i);
    if (o) return o.self ? [{ kind: "someone" }] : bound(o.who);
    // "forward Bob's invoice to books@x.com", "send invoices to a@x.com": any object, then "to" and an address.
    for (let k = i + 2; k < ws.length && k <= i + 9; k++) {
      const t = ws[k]!;
      if (BOUNDARY.test(t) || ["and", "then", "but", "or", "so", "that", "saying", "about", "because"].includes(t)) break;
      if (t !== "to") continue;
      const r = recipients(ws, k + 1);
      if (r.who.some((a) => a.kind === "address")) return r.who.filter((a) => a.kind === "address");
      break;
    }
    const direct = recipients(ws, i + 1); // "send bob@x.com the file"
    if (direct.who.length) return bound(direct.who);
  }
  if (next === "to" || (next === "back" && ws[i + 2] === "to")) {
    const at = next === "to" ? i + 2 : i + 3;
    if (SELF.has(ws[at] ?? "")) return [{ kind: "someone" }];
    return bound(recipients(ws, at).who);
  }
  return [{ kind: "someone" }];
}

/**
 * Whom his own send requests may go to (E-91): undefined when one of them names no address ("reply yes", "send it",
 * "send me", "cc me"), so any recipient runs as before; otherwise the addresses they hold. Empty: no message asked for.
 */
export function sendRequestRecipients(text: string): Addressee[] | undefined {
  const ws = tokens(text);
  // "cc me", "copy me in": a copy to him, and his own address is not known here.
  if (ws.some((w, i) => ["cc", "bcc", "copy"].includes(w) && SELF.has(ws[i + 1] ?? ""))) return undefined;
  const out: Addressee[] = [];
  for (let i = 0; i < ws.length; i++) {
    const w = ws[i]!;
    // publish, post and notify ask for a post or a note to him, not a message to someone: they hold nothing here.
    if (!SENDS_TO.has(w) && !ANSWERS_TO.has(w)) continue;
    if (!sendWordAsked(ws, i)) continue;
    const who = sendWordRecipients(ws, i);
    if (who.some((a) => a.kind === "someone")) return undefined;
    out.push(...who);
  }
  return unique(out);
}

const sendWordAsked = (ws: string[], i: number, nounNext: ReadonlySet<string> = NOUN_NEXT): boolean => {
  const w = ws[i]!;
  return !nounNext.has(ws[i + 1] ?? "") && !(ABOUT_THE_ANSWER.has(w) && ANSWER_HOW.has(ws[i + 1] ?? "")) && requested(ws, i);
};

/** Whom his own words ask IMPEX to write to: "email bob@x.com that", "tell her", "let the team know". Empty: nobody. */
export function addressedSend(text: string): Addressee[] {
  const ws = tokens(text);
  const out: Addressee[] = [];
  ws.forEach((w, i) => {
    if (!ADDRESSED.has(w) && !LEADS.has(w)) return;
    if (!requested(ws, i)) return;
    let at: number | undefined;
    if (ADDRESSED.has(w)) {
      if (SELF.has(ws[i + 1] ?? "")) return;
      if (TAKES_OBJECT.has(w)) {
        const o = objectThenTo(ws, i);
        if (o) return void out.push(...o.who);
      }
      at = ws[i + 1] === "back" ? i + 2 : i + 1;
    } else if (w === "let") {
      const r = recipients(ws, i + 1);
      if (r.who.length && ws[r.end] === "know") out.push(...r.who);
      return;
    } else if (w === "write" && (ws[i + 1] === "back" || ws[i + 1] === "to")) {
      at = i + 2; // "write to Bob", "write back to her"; "write back" alone answers whoever wrote
      if (ws[i + 1] === "back") {
        if (ws[at] !== "to") return void out.push({ kind: "someone" });
        at++;
      }
    } else if (w === "reach" && ws[i + 1] === "out" && ws[i + 2] === "to") at = i + 3;
    else if (w === "get" && ws[i + 1] === "back" && ws[i + 2] === "to") at = i + 3;
    else if (w === "get" && ws[i + 1] === "in" && ws[i + 2] === "touch" && ws[i + 3] === "with") at = i + 4;
    else if (w === "follow" && ws[i + 1] === "up" && ws[i + 2] === "with") at = i + 3;
    if (at === undefined || SELF.has(ws[at] ?? "")) return;
    out.push(...recipients(ws, at).who);
  });
  return unique(out);
}

const CONTACT_PLACE = /^(contacts?|contact list|contact book|address ?book|phone ?book)$/;
/** Whom his own words ask IMPEX to add to his contacts: "add the sender to my contacts", "save Rita as a contact". */
export function askedToAddContact(text: string): Addressee[] {
  const ws = tokens(text);
  const out: Addressee[] = [];
  ws.forEach((w, i) => {
    if (!["add", "put", "save", "store", "keep", "create", "make"].includes(w) || !requested(ws, i)) return;
    // "add a new contact for Rita"
    let k = i + 1;
    if (ws[k] === "a" || ws[k] === "an") k++;
    if (ws[k] === "new") k++;
    if (ws[k] === "contact" && ["for", "with", "from"].includes(ws[k + 1] ?? "")) return void out.push(...recipients(ws, k + 2).who);
    const r = recipients(ws, i + 1);
    if (!r.who.length) return;
    const place = (n: number) => CONTACT_PLACE.test(ws.slice(n, n + 2).join(" ")) || CONTACT_PLACE.test(ws[n] ?? "");
    const det = (n: number) => (["my", "the", "our", "a", "an"].includes(ws[n] ?? "") ? n + 1 : n);
    for (let j = r.end; j < ws.length && j <= r.end + 8 && !BOUNDARY.test(ws[j]!); j++) {
      if (["to", "in", "into", "on"].includes(ws[j]!) && place(det(j + 1))) return void out.push(...r.who);
      if (ws[j] === "as" && (place(det(j + 1)) || (ws[det(j + 1)] === "new" && place(det(j + 1) + 1)))) return void out.push(...r.who);
    }
  });
  return unique(out);
}

/** Can the guard read this tool's recipients exactly (so a named recipient can hold the call)? */
export const readsRecipients = (tool: string): boolean => Object.hasOwn(RECIPIENT_FIELDS, tool);
/** Tools whose recipients the guard can read exactly, and the fields that hold them (parsed as the tool parses them). */
const RECIPIENT_FIELDS: Readonly<Record<string, readonly string[]>> = { email_send: ["to", "cc"] };
/** The fields of a contact that say who it is. */
const CONTACT_FIELDS = ["name", "emails", "phones"];

const field = (input: unknown, key: string): string[] => {
  const v = input && typeof input === "object" ? (input as Record<string, unknown>)[key] : undefined;
  return typeof v === "string" ? [v] : Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
};
/** The words of an address a name may match: "bob.smith@supplier.test" gives bob, smith, supplier, test. */
const parts = (address: string) => address.split(/[^a-z0-9]+/).filter(Boolean);

/**
 * Does this call go only to whom he named? A message (`email_send`): every recipient, read as the mail is built, is an
 * address he wrote or holds a name he wrote; a display name proves nothing. A contact (`contact_save`): the record is
 * the person he named. Any other tool, or a call with no recipient: false.
 */
export function recipientsNamed(tool: string, input: unknown, to: readonly Addressee[]): boolean {
  const names = to.flatMap((a) => (a.kind === "name" ? [a.value] : []));
  const addresses = new Set(to.flatMap((a) => (a.kind === "address" ? [a.value] : [])));
  if (tool === "contact_save") {
    const values = CONTACT_FIELDS.flatMap((k) => field(input, k)).map((v) => v.toLowerCase());
    return values.some((v) => addresses.has(v.trim()) || parts(v).some((p) => names.includes(p)));
  }
  const fields = RECIPIENT_FIELDS[tool];
  if (!fields) return false;
  const entries = fields.flatMap((k) => field(input, k)).flatMap((v) => splitAddresses(v));
  return entries.length > 0 && entries.every((e) => {
    const address = mailboxAddress(e).toLowerCase();
    return isEmailAddress(address) && (addresses.has(address) || parts(address).some((p) => names.includes(p)));
  });
}
