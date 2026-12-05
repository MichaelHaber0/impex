// How Michael's own words ask IMPEX to send something (E-81, E-90; ADR-0099). Used by the full-access guard in
// src/governor-refusals.ts once a task has read outside text.
//
// A send word counts only where it is a request: at the start of a sentence or clause, after "and", "then", "please",
// "can you", "I want you to"..., never right after "don't", "not" or "never", never in a question about it ("should I
// reply?", "what to tell her") and never as a noun ("my latest email", "the reply from Bob", "the blog post"). Before,
// any "message", "post" or "reply" anywhere in his words let an injected send go out (E-90), and "email bob@x.com that
// ...", "tell her ..." or "add the sender to my contacts" were refused as unasked (E-81).
//
// A request addressed at someone ("email X", "tell her", "let the team know") also says whom. An address, a phone number
// or a name holds the call's recipients to it (`recipientsNamed`); "her", "the sender" or "my accountant" name nobody his
// words spell out, so they hold nothing, as "reply" never has. "me" and "us" are Michael himself: "tell me", "let me
// know", "email me a summary" ask for no message to anyone else. This narrows; it does not prove intent (ADR-0099).

export type Addressee =
  | { kind: "address"; value: string }
  | { kind: "phone"; value: string }
  | { kind: "name"; value: string }
  | { kind: "someone" };

/** Verbs that ask for a message or a post with nobody named: the guard's original send words, now read as verbs. */
const SEND_VERBS = new Set(["send", "reply", "respond", "answer", "forward", "publish", "post", "share", "message", "notify", "submit"]);
/** Verbs addressed at someone: they ask for a message only together with whom it goes to. */
const ADDRESSED = new Set(["email", "mail", "text", "txt", "dm", "tell", "inform", "ping", "contact", "ask", "cc", "bcc"]);
/** Of those, the ones that also take "VERB something to someone" ("email the invoice to books@x.com"). */
const TAKES_OBJECT = new Set(["email", "mail", "text", "txt", "dm"]);

const BOUNDARY = /^[.!?;:,()[\]"\n•*—–-]$/;
const ADVERBS = new Set(["just", "now", "quickly", "immediately", "directly", "simply", "right", "away"]);
const STARTS = new Set(["and", "then", "or", "but", "so", "also", "plus", "next", "finally", "first", "afterwards", "please", "pls", "kindly", "ok", "okay", "yes", "sure", "alright", "fine", "let's", "lets"]);
const MODALS = new Set(["can", "could", "would", "will", "should", "must", "may"]);
/** Words before "to" that make the next word an instruction: "I want you to reply", "make sure to send", "time to post". */
const WANTS = new Set(["you", "want", "wanted", "need", "needs", "needed", "like", "love", "have", "has", "got", "going", "able", "sure", "forget", "try", "time", "ok", "okay", "fine", "free", "allowed", "mean", "meant", "supposed", "wish", "prefer", "decided"]);
const QUESTION = new Set(["what", "how", "whether", "when", "who", "whom", "which", "where", "why", "if"]);
const NEGATION = new Set(["don't", "dont", "not", "never", "no", "cannot", "can't", "won't", "wont", "shouldn't", "mustn't", "didn't", "doesn't"]);
/** The word after a send word that makes it a noun: "message from Rita", "the answer is", "reply button". */
const NOUN_NEXT = new Set(["from", "of", "is", "was", "are", "were", "says", "said", "button", "box", "field", "thread", "history", "count", "log", "settings"]);
const SELF = new Set(["me", "us", "myself", "ourselves"]);
const PRONOUN = new Set(["him", "her", "them"]);
const DETERMINER = new Set(["the", "my", "our", "his", "her", "their", "your", "this", "that", "these", "those", "each", "every", "all", "both", "any", "a", "an"]);
/** Words that name a person or a group by what they are, not by name. */
const PERSON = new Set([
  "sender", "client", "customer", "supplier", "vendor", "team", "boss", "manager", "accountant", "bookkeeper", "landlord", "tenant",
  "partner", "wife", "husband", "spouse", "mom", "mum", "dad", "mother", "father", "parent", "brother", "sister", "son", "daughter",
  "kid", "family", "friend", "colleague", "coworker", "co-worker", "staff", "employee", "lawyer", "attorney", "doctor", "dentist",
  "contact", "buyer", "seller", "guest", "member", "owner", "assistant", "agent", "recruiter", "candidate", "applicant", "student",
  "teacher", "professor", "group", "neighbor", "neighbour", "recipient", "lead", "prospect", "subscriber", "contractor", "plumber",
  "electrician", "support", "office", "people", "person", "everyone", "everybody", "folks", "guys", "crew", "board", "investor",
]);
/** Never a name: function words, Michael himself, and verbs that start the next part of a request. */
const NOT_A_NAME = new Set([
  ...SELF, ...QUESTION, ...DETERMINER, ...SEND_VERBS, ...ADDRESSED, ...NEGATION, ...MODALS,
  "you", "yourself", "yourselves", "it", "its", "i", "we", "he", "she", "they", "there", "here", "some", "none", "nothing",
  "anything", "something", "everything", "anyone", "anybody", "someone", "somebody", "nobody", "from", "about", "to", "for",
  "with", "in", "on", "at", "by", "into", "onto", "over", "under", "of", "as", "than", "like", "and", "or", "but", "then", "so",
  "too", "also", "just", "again", "back", "apart", "now", "later", "today", "tonight", "tomorrow", "soon", "yet", "please",
  "is", "are", "was", "were", "be", "been", "am", "do", "does", "did", "has", "have", "had", "up", "out", "off", "away",
  "say", "said", "says", "saying", "let", "write", "get", "know", "reach", "follow", "add", "put", "save", "keep", "store",
  "create", "make", "know", "more", "less", "one", "ones", "the", "difference", "truth", "time", "way", "story", "joke",
]);
// Bounded, so a long run of letters with no "@" costs a fixed amount per position, not the rest of the text.
const AT = "[a-z0-9._%+-]{1,64}@[a-z0-9-]{1,63}(?:\\.[a-z0-9-]{1,63}){1,8}";
const ADDRESS = new RegExp(`^${AT}$`);
const ADDRESSES = new RegExp(AT, "g");
const TOKEN = new RegExp(`${AT}|[a-z0-9]+(?:'[a-z]+)?|\\n|[.!?;:,()[\\]"•*—–+-]`, "g");

function tokens(text: string): string[] {
  const t = text.toLowerCase().replace(/[‘’ʼ]/g, "'").replace(/\be-mail/g, "email").replace(/&/g, " and ");
  return t.match(TOKEN) ?? [];
}

const person = (w: string | undefined) => Boolean(w && (PERSON.has(w) || PERSON.has(w.replace(/s$/, "")) || PERSON.has(w.replace(/es$/, ""))));

/** Is the word at `i` a request: placed where an instruction starts, and not negated? */
function requested(ws: string[], i: number): boolean {
  for (let j = i - 1, n = 0; j >= 0 && n < 3; j--, n++) {
    const w = ws[j]!;
    if (BOUNDARY.test(w) || w === "and" || w === "then" || w === "but" || w === "or") break;
    if (NEGATION.has(w) && ws[j + 1] !== "forget") return false; // "don't forget to send it" asks for it
  }
  let j = i - 1;
  while (j >= 0 && ADVERBS.has(ws[j]!) && !STARTS.has(ws[j]!)) j--;
  if (j < 0) return true;
  const w = ws[j]!;
  const before = ws[j - 1];
  if (BOUNDARY.test(w) || STARTS.has(w)) return true;
  if (w === "to") return Boolean(before && WANTS.has(before));
  if (w === "you") return Boolean(before && MODALS.has(before));
  if (MODALS.has(w)) return before === "you";
  return w === "me" && before === "help";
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
  if (PRONOUN.has(w)) return { who: { kind: "someone" }, end: at + 1 };
  if (person(w)) return { who: { kind: "someone" }, end: at + 1 };
  if (DETERMINER.has(w) || /'s$/.test(w)) {
    // "the sender", "my tax accountant", "all the clients", "bob's assistant": up to two words before the person.
    let k = at + 1;
    if (ws[k] === "the" || ws[k] === "my" || ws[k] === "our" || ws[k] === "of") k++;
    for (let n = 0; n < 3 && k < ws.length; n++, k++) if (person(ws[k])) return { who: { kind: "someone" }, end: k + 1 };
    return undefined;
  }
  if (NOT_A_NAME.has(w) || !/^[a-z]/.test(w)) return undefined;
  let k = at + 1;
  while (k < ws.length && /^[a-z]+$/.test(ws[k]!) && !NOT_A_NAME.has(ws[k]!) && !person(ws[k])) k++; // "Rita Lopez"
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

/** "email the invoice to books@x.com", "text it to her": the recipient after "to", if that is how the request reads. */
function objectThenTo(ws: string[], i: number): { who: Addressee[]; self: boolean } | undefined {
  const first = ws[i + 1];
  if (!first || !(DETERMINER.has(first) && !person(ws[i + 2])) && !["it", "this", "that", "these", "those", "them"].includes(first)) return undefined;
  for (let k = i + 1; k < ws.length && k <= i + 9; k++) {
    const w = ws[k]!;
    if (BOUNDARY.test(w) || QUESTION.has(w) || ["and", "then", "but", "or", "so", "that", "saying", "about", "because"].includes(w) && k > i + 1) return undefined;
    if (w === "to") {
      if (SELF.has(ws[k + 1] ?? "")) return { who: [], self: true };
      const r = recipients(ws, k + 1);
      return r.who.length ? { who: r.who, self: false } : undefined;
    }
  }
  return undefined;
}

/** Does he ask, in his own words, for something to be sent, replied, forwarded, posted or shared (to anyone)? */
export function askedToSend(text: string): boolean {
  const ws = tokens(text);
  return ws.some((w, i) => SEND_VERBS.has(w) && !NOUN_NEXT.has(ws[i + 1] ?? "") && requested(ws, i));
}

/** Whom his own words ask IMPEX to write to: "email bob@x.com that", "tell her", "let the team know". Empty: nobody. */
export function addressedSend(text: string): Addressee[] {
  const ws = tokens(text);
  const out: Addressee[] = [];
  ws.forEach((w, i) => {
    if (!requested(ws, i)) return;
    let at: number | undefined;
    if (ADDRESSED.has(w)) {
      if (SELF.has(ws[i + 1] ?? "")) return;
      if (TAKES_OBJECT.has(w)) {
        const o = objectThenTo(ws, i);
        if (o?.self) return;
        if (o) return void out.push(...o.who);
      }
      at = i + 1;
      if (ws[at] === "back") at++;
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
    for (let j = r.end; j < ws.length && j <= r.end + 8 && !BOUNDARY.test(ws[j]!); j++) {
      const place = (n: number) => CONTACT_PLACE.test(ws.slice(n, n + 2).join(" ")) || CONTACT_PLACE.test(ws[n] ?? "");
      const det = (n: number) => (["my", "the", "our", "a", "an"].includes(ws[n] ?? "") ? n + 1 : n);
      if (["to", "in", "into", "on"].includes(ws[j]!) && place(det(j + 1))) return void out.push(...r.who);
      if (ws[j] === "as" && (place(det(j + 1)) || (ws[det(j + 1)] === "new" && place(det(j + 1) + 1)))) return void out.push(...r.who);
    }
  });
  return unique(out);
}

const RECIPIENT_KEY = /^(to|cc|bcc|recipients?|emails?|emailaddress(es)?|address(es)?|phones?|phonenumbers?|numbers?|chat(id)?|channel(id)?|users?(id|name)?|handles?|contacts?)$|recipient/;
function values(v: unknown, key: string, keys: RegExp, out: string[] = []): string[] {
  if (typeof v === "string") { if (keys.test(key.replace(/[^a-z]/g, ""))) out.push(v); }
  else if (Array.isArray(v)) for (const x of v) values(x, key, keys, out);
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v as Record<string, unknown>)) values(x, k.toLowerCase(), keys, out);
  return out;
}

/** Does one recipient entry ("Bob <bob@x.com>", "+1 555 123 4567", "Rita") go to someone his words named? */
function named(entry: string, to: readonly Addressee[]): boolean {
  const e = entry.toLowerCase();
  const nameIn = (s: string) => to.some((a) => a.kind === "name" && s.split(/[^a-z0-9]+/).includes(a.value));
  const addrs = e.match(ADDRESSES) ?? [];
  // Where an entry holds addresses, the addresses are where it goes: each one must be his (a display name proves nothing).
  if (addrs.length) return addrs.every((x) => to.some((a) => a.kind === "address" && a.value === x) || nameIn(x));
  const digits = e.replace(/\D/g, "");
  if (digits.length >= 7 && !/[a-z]/.test(e)) return to.some((a) => a.kind === "phone" && (digits.endsWith(a.value) || a.value.endsWith(digits)) && Math.min(digits.length, a.value.length) >= 7);
  return nameIn(e);
}

/**
 * Do the call's recipients go only to whom he named? `every`: each recipient of a message (an added cc counts);
 * `some`: a record about one person (a contact) names him or her somewhere. No recipient found: false.
 */
export function recipientsNamed(input: unknown, to: readonly Addressee[], mode: "every" | "some", keys: RegExp = RECIPIENT_KEY): boolean {
  const entries = values(input, "", keys).flatMap((v) => v.split(/[,;]/)).map((s) => s.trim()).filter(Boolean);
  if (!entries.length) return false;
  return mode === "every" ? entries.every((e) => named(e, to)) : entries.some((e) => named(e, to));
}

/** The fields of a contact that say who it is. */
export const CONTACT_KEYS = /^(name|emails?|phones?)$/;
