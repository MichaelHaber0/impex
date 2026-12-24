// How Michael's own words ask IMPEX to send something (E-81, E-90; ADR-0099 addendum 2026-12-05). Used by the
// full-access guard in src/governor-refusals.ts once a task has read outside text.
//
// A send word counts only where it is a request: at the start of a sentence or clause, after "and", "then", "please",
// "can you", "I want you to"..., never under "don't", "not" or "never" (src/shared/forbids.ts), never in a question ("should I reply?",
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
//
// E-131 (ADR-0280): with `{ self: true }` (the guard knows his own addresses), "send me", "email me", "cc me" and "forward it
// to my phone" give `self`, which holds the call to his own addresses instead of letting anyone through; and a name he
// wrote binds to the address saved for that contact (src/governor-recipients.ts), not to one a mail chose.
import { contactAddresses, ownAddresses, type PeopleBook } from "./governor-recipients.ts";
import { isEmailAddress, mailboxAddress, splitAddresses } from "./shared/address.ts";
import { ADDRESS, ADDRESSED, ADVERBS, BOUNDARY, forbidden, MODALS, NEGATION, REACH, SELF, SEND_VERBS, SENTENCE_END, STARTS, tokens } from "./shared/forbids.ts";

export { SEND_VERBS };

export type Addressee =
  | { kind: "address"; value: string }
  | { kind: "phone"; value: string }
  | { kind: "name"; value: string }
  | { kind: "self" }
  | { kind: "someone" };
/** How a reading treats "me": `self: true` when his own addresses are known to the guard (E-131). */
export interface Reading { self?: boolean }

/** Send verbs that also describe IMPEX's own answer: "reply in German", "answer briefly", "message me when done". */
const ABOUT_THE_ANSWER = new Set(["reply", "respond", "answer", "message", "notify"]);
const ANSWER_HOW = new Set(["in", "briefly", "concisely", "only", "like", "as", "here", "below", "short", "shortly", "simply", "clearly", "honestly", "directly", "me", "us"]);
/** First words of the longer addressed requests: "let X know", "write back to", "reach out to", "get back to", "follow up with". */
const LEADS = new Set(["let", "write", "reach", "get", "follow"]);
/** Of those, the ones that also take "VERB something to someone" ("email the invoice to books@x.com"). */
const TAKES_OBJECT = new Set(["email", "mail", "text", "txt", "dm"]);

/** Words before "to" that make the next word an instruction: "I want you to reply", "make sure to send", "time to post". */
const WANTS = new Set(["you", "want", "wanted", "need", "needs", "needed", "like", "love", "have", "has", "got", "going", "able", "sure", "forget", "remember", "try", "time", "ok", "okay", "fine", "free", "allowed", "mean", "meant", "supposed", "wish", "prefer", "decided"]);
const QUESTION = new Set(["what", "how", "whether", "when", "who", "whom", "which", "where", "why", "if"]);
/** A sentence that starts with one of these asks something, with or without a question mark. */
const ASKS = new Set(["what", "how", "whether", "who", "whom", "which", "where", "why"]);
/** Michael as the one who wants it done ("I need to reply to Bob"), and words that may come before "need to"/"sure to". */
const ME = new Set(["i", "we", "i'd", "we'd", "i'm", "we're"]);
const LEAD_IN = new Set(["really", "still", "make", "be", "it's", "is", "don't", "dont", "do", "not", "definitely"]);
/** A sentence that starts like this sets a condition; the instruction may follow without a comma ("if he asks reply no"). */
const CONDITION = new Set(["if", "when", "whenever", "once", "after", "before", "until", "unless"]);
const SUBJECTS = new Set(["i", "we", "you", "he", "she", "they", "who"]);
const OBJECT_NEXT = new Set(["it", "them", "this", "that", "these", "those", "to", "him", "her", "back", "a", "an", "the", "all", "everyone", "yes", "no", "with"]);
/** The word after a send word that makes it a noun: "message from Rita", "the answer is", "share price". */
const NOUN_NEXT = new Set(["from", "of", "is", "was", "are", "were", "says", "said", "button", "box", "field", "thread", "history", "count", "log", "settings", "price", "prices", "office"]);
/** "to my phone", "to my inbox": the things of his that a message to him goes to (E-131). */
const MY_OWN = new Set(["phone", "cell", "mobile", "inbox", "email", "mail", "address", "account", "gmail", "outlook", "icloud", "own", "work", "personal"]);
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
const person = (w: string | undefined) => Boolean(w && (PERSON.has(w) || PERSON.has(w.replace(/s$/, "")) || PERSON.has(w.replace(/es$/, ""))));
/** A plain word that continues a noun: "the client list", "her tone". */
const noun = (w: string | undefined) => Boolean(w && /^[a-z]+$/.test(w) && !NOT_A_NAME.has(w) && !person(w));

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
  if (forbidden(ws).has(i)) return false;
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
function objectThenTo(ws: string[], i: number): { who: Addressee[]; self: boolean; mine?: boolean } | undefined {
  const first = ws[i + 1];
  if (!first || !DETERMINER.has(first) && !["it", "this", "that", "these", "those", "them", "your"].includes(first)) return undefined;
  for (let k = i + 1; k < ws.length && k <= i + 9; k++) {
    const w = ws[k]!;
    if (BOUNDARY.test(w) || QUESTION.has(w) || ["and", "then", "but", "or", "so", "that", "saying", "about", "because"].includes(w) && k > i + 1) return undefined;
    if (w !== "to") continue;
    const next = ws[k + 1] ?? "";
    if (SELF.has(next)) return { who: [], self: true, mine: true };
    const r = recipients(ws, k + 1);
    if (r.who.length) return { who: r.who, self: false };
    // "to my phone", "to my inbox": his own. "to the printer", "to my landlord Mark": somebody this reading cannot name.
    if (DETERMINER.has(next) || next === "your") return { who: [], self: true, mine: (next === "my" || next === "our") && MY_OWN.has(ws[k + 2] ?? "") };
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

/** Handing a file to a website. "send" too, unless he says to whom: to himself or to an address is a message. */
const UPLOADS: ReadonlySet<string> = new Set(["upload", "attach", "submit", "send"]);
/** These ask for it only together with the name of a file: "put my taxes.pdf in the form", not "put the total in the summary". */
const GIVES: ReadonlySet<string> = new Set(["put", "add", "drop", "insert", "include", "give", "provide", "share", "post", "publish", "apply", "fill", "load", "deliver", "turn", "hand"]);
const UPLOAD_NOUN_NEXT: ReadonlySet<string> = new Set([...NOUN_NEXT, ...SELF]);
/** After these stands where it goes or what else he wants, no longer what is uploaded. */
const AFTER_OBJECT = new Set(["to", "on", "onto", "in", "into", "at", "via", "through", "with", "for", "from", "so", "because", "and", "or", "then", "but"]);
const LIST_ENDS = new Set(["then", "but", "not", "except", "without", "never"]);
/** Endings of files people hand in. Not .md, .zip, .mov or .ai, which are endings of web addresses too. */
const FILE_NAME = /^(.*[\p{L}\p{N}].*\.(?:pdf|docx?|xlsx?|pptx?|csv|txt|rtf|od[tsp]|png|jpe?g|gif|webp|heic|svg|bmp|tiff?|mp[34]|m4a|wav|avi|mkv|json|xml|html?|ics|vcf|epub|psd|stl))([^\p{L}\p{N}]{0,6})$/isu;
/** The words of a file's name, without its folder and ending: "C:\\Docs\\Haber Resume.PDF" gives haber, resume. */
const nameWords = (file: string): string[] => file.normalize("NFC").toLowerCase().split(/[\\/]/).at(-1)!.replace(/\.[a-z0-9]{1,5}$/, "").split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** A path taken apart: "C:\\Users\\M\\Scans" and "~/Users/m/./scans/x/.." both give users, m, scans. */
function pathParts(file: string): string[] {
  const out: string[] = [];
  for (const p of file.normalize("NFC").toLowerCase().split(/[\\/]+/)) if (p === "..") out.pop(); else if (p && !/^(?:\.|~|[a-z]:)$/.test(p)) out.push(p);
  return out;
}
/** A folder he names by its path. Not an address ("jobs.test/apply", "https://…") and not a date. */
const isPlace = (w: string) => /[\\/]/.test(w) && !/:\/\//.test(w) && !/^[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+\//u.test(w) && pathParts(w).some((p) => /\p{L}/u.test(p));
const FOLDER_WORD = /^(?:folders?|director(?:y|ies)|path)$/;

/**
 * Does he ask, in his own words, for this file to be handed to a website (E-1754)? "other": he named the files or the folder he wants there, and it
 * is none of them. A name is matched by its words: "upload my resume.pdf" also means "Haber Resume 2026.pdf". `whole`: it is a folder, that goes
 * with everything in it; then he must have named that folder.
 */
export function askedToUpload(text: string, file: string, whole = false): "yes" | "no" | "other" {
  // `tokens` would read "resume.pdf" as the end of a sentence: every file name becomes one word, "the file0x", and every path of a folder too.
  const names: string[] = [];
  const word = (kind: "file" | "place", name: string) => ` the ${kind}${names.push(name) - 1}x `;
  const his = text.replace(/["“«]([^"“”«»\n]{1,200})["”»]/g, (all, quoted: string) => (FILE_NAME.test(quoted) ? word("file", quoted) : isPlace(quoted) ? word("place", quoted) : all))
    .replace(/[^\s,;()<>|"*?]+/g, (w) => {
      if (w.length > 300) return w;
      const m = FILE_NAME.exec(w), [, place, end] = /^(.*?)([.!':]*)$/s.exec(w)!;
      return m ? word("file", m[1]!) + m[2]! : isPlace(place!) ? word("place", place!) + end! : w;
    });
  const ws = tokens(his), of = (kind: "file" | "place", w: string | undefined) => { const n = new RegExp(`^${kind}(\\d+)x$`).exec(w ?? "")?.[1]; return n === undefined ? undefined : names[Number(n)]; };
  const named = (w: string | undefined) => of("file", w);
  const object = (w: string | undefined) => w !== undefined && (DETERMINER.has(w) || w === "it" || w === "them");
  const wanted: string[] = [], places: string[][] = [];
  let anyFile = false, namedBefore = false, sendsAway: boolean | undefined;
  ws.forEach((w, i) => {
    let from = i + 1, uploads = UPLOADS.has(w);
    // "turn in my essay", "hand it in"; not "turn in early", "turn the page in the reader".
    if (w === "turn" || w === "hand") {
      const at = ws[from] === "in" ? from : object(ws[from]) ? [from + 1, from + 2].find((k) => ws[k] === "in" && !DETERMINER.has(ws[k + 1] ?? "")) : undefined;
      if (at !== undefined && object(ws[at === from ? at + 1 : from])) { uploads = true; if (at === from) from++; }
    }
    if (!uploads && !GIVES.has(w) || !sendWordAsked(ws, i, UPLOAD_NOUN_NEXT)) return;
    if (w === "send" && !(sendsAway ??= sendRequestRecipients(his, { self: true }) === undefined)) return;
    const list: string[] = [];
    for (let k = from; k < ws.length && k < from + REACH && !SENTENCE_END.test(ws[k]!) && !LIST_ENDS.has(ws[k]!); k++) {
      const name = named(ws[k]);
      if (ws[k] === "with" && named(ws[DETERMINER.has(ws[k + 1] ?? "") ? k + 2 : k + 1])) continue; // "submit the form with resume.pdf"
      // No file among what he wants uploaded ("upload my photo, and read notes.txt"): then any file may be the one he means.
      if (!list.length && !name && (uploads ? AFTER_OBJECT.has(ws[k]!) || BOUNDARY.test(ws[k]!) : ws[k] === "and" || ws[k] === "or" || k > from + 12)) break;
      let before = k - 1;
      while (before > i && DETERMINER.has(ws[before]!)) before--;
      if (name && !["to", "in", "into", "on", "onto", "at"].includes(ws[before]!)) list.push(name); // "add the total to summary.xlsx": where it goes
    }
    // The folder they come from: "upload the photos in Documents/photos", not "to the folder jobs/2026" and not "put the total in Documents/sums".
    for (let k = from, to = !uploads; k < ws.length && k < from + REACH && !SENTENCE_END.test(ws[k]!) && !LIST_ENDS.has(ws[k]!); k++) {
      if (/^(?:in|on)?to$/.test(ws[k]!)) to = true;
      const place = of("place", ws[k]);
      if (place === undefined) continue;
      let before = k - 1;
      while (before >= from && (DETERMINER.has(ws[before]!) || FOLDER_WORD.test(ws[before]!))) before--;
      if (ws[before] === "from" || (!to && (before < from || /^(?:in|inside|under|within|of)$/.test(ws[before]!)))) places.push(pathParts(place));
    }
    // "Attach resume.pdf to the form and send it": what he named before.
    if (uploads && !list.length) if (/^(?:it|them|this|that|these|those)$/.test(ws[from] ?? "") && !noun(ws[from + 1])) namedBefore = true; else anyFile = true;
    wanted.push(...list);
  });
  const at = pathParts(file), folders = whole ? at : at.slice(0, -1);
  if (places.some((place) => folders.some((_, s) => place.every((p, n) => folders[s + n] === p)))) return "yes";
  const some = wanted.length + places.length > 0;
  if (whole) {
    if (!some && !anyFile && !namedBefore) return "no";
    const said = new Set(text.normalize("NFC").toLowerCase().split(/[^\p{L}\p{N}]+/u)), name = nameWords(file);
    return [...said].some((w) => FOLDER_WORD.test(w)) && name.length && name.every((w) => said.has(w) || said.has(`${w}s`) || said.has(w.replace(/s$/, ""))) ? "yes" : "other";
  }
  if ((anyFile && !places.length) || (namedBefore && !some)) return "yes";
  const has = new Set(nameWords(file));
  return !some ? "no" : wanted.some((name) => { const all = nameWords(name); return all.length > 0 && all.every((x) => has.has(x)); }) ? "yes" : "other";
}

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
function sendWordRecipients(ws: string[], i: number, o: Reading = {}): Addressee[] {
  const w = ws[i]!;
  const next = ws[i + 1] ?? "";
  // "send me ...": his own addresses when the guard knows them (E-131); otherwise, as before, anyone.
  const me: Addressee[] = [o.self ? { kind: "self" } : { kind: "someone" }];
  if (SELF.has(next)) return me;
  // Only the addresses: a word after one ("to books@x.com and archive the rest") is not read as a name (review 2026-12-09).
  const bound = (who: readonly Addressee[]): Addressee[] => (who.some((a) => a.kind === "address") ? who.filter((a) => a.kind === "address") : [{ kind: "someone" }]);
  if (SENDS_TO.has(w)) {
    const t = objectThenTo(ws, i);
    if (t) return t.self ? (t.mine ? me : [{ kind: "someone" }]) : bound(t.who);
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
    if (SELF.has(ws[at] ?? "")) return me;
    return bound(recipients(ws, at).who);
  }
  return [{ kind: "someone" }];
}

/**
 * Whom his own send requests may go to (E-91): undefined when one of them names no address ("reply yes", "send it",
 * "send me", "cc me"), so any recipient runs as before; otherwise the addresses they hold. Empty: no message asked for.
 */
export function sendRequestRecipients(text: string, o: Reading = {}): Addressee[] | undefined {
  const ws = tokens(text);
  const out: Addressee[] = [];
  // "cc me", "copy me in": a copy to him. Without his own addresses known here, anyone, as before.
  if (ws.some((w, i) => ["cc", "bcc", "copy"].includes(w) && SELF.has(ws[i + 1] ?? ""))) {
    if (!o.self) return undefined;
    out.push({ kind: "self" });
  }
  const content = contentWords(ws);
  for (let i = 0; i < ws.length; i++) {
    const w = ws[i]!;
    // publish, post and notify ask for a post or a note to him, not a message to someone: they hold nothing here.
    if (!SENDS_TO.has(w) && !ANSWERS_TO.has(w)) continue;
    if (content.has(i) || !sendWordAsked(ws, i)) continue;
    const who = sendWordRecipients(ws, i, o);
    if (who.some((a) => a.kind === "someone")) return undefined;
    out.push(...who);
  }
  return unique(out);
}

/**
 * The words of what he asks to be said (E-131 (4)): "email bob@x.com that we can share the file" asks for one message, to
 * Bob, and "share" is part of what it says, not a second request with nobody named. The span starts at "that" or "saying"
 * after an addressed request and ends at a comma or full stop, "then", or "and" before another request word.
 */
function contentWords(ws: string[]): Set<number> {
  const inside = new Set<number>();
  ws.forEach((w, i) => {
    if (!(ADDRESSED.has(w) || LEADS.has(w) || SENDS_TO.has(w) || ANSWERS_TO.has(w)) || !requested(ws, i)) return;
    let k = i + 1;
    while (k < ws.length && k <= i + 10 && ws[k] !== "that" && ws[k] !== "saying" && !BOUNDARY.test(ws[k]!)) k++;
    if (ws[k] !== "that" && ws[k] !== "saying") return;
    for (let j = k + 1; j < ws.length && j <= k + REACH; j++) {
      const t = ws[j]!;
      if (BOUNDARY.test(t) || t === "then") break;
      if ((t === "and" || t === "also") && [ws[j + 1], ws[j + 2]].some((x) => x !== undefined && (SEND_VERBS.has(x) || ADDRESSED.has(x) || LEADS.has(x)))) break;
      inside.add(j);
    }
  });
  return inside;
}

/**
 * Whom his send requests that name no address name instead (E-131 (4)): "reply yes to Rita" gives Rita. Undefined when one
 * of them names nobody at all ("reply yes", "send it", "reply to the sender"): that one may go to anyone, as before.
 */
export function sendWordNames(text: string, o: Reading = {}): Addressee[] | undefined {
  const ws = tokens(text);
  const content = contentWords(ws);
  const out: Addressee[] = [];
  if (ws.some((w, i) => ["cc", "bcc", "copy"].includes(w) && SELF.has(ws[i + 1] ?? ""))) {
    if (!o.self) return undefined; // a copy to him, and his own address is not known here
    out.push({ kind: "self" });
  }
  for (let i = 0; i < ws.length; i++) {
    const w = ws[i]!;
    if (!SENDS_TO.has(w) && !ANSWERS_TO.has(w)) continue;
    if (content.has(i) || !sendWordAsked(ws, i)) continue;
    const who = sendWordRecipients(ws, i, o);
    if (!who.some((a) => a.kind === "someone")) { out.push(...who); continue; }
    // "reply yes to Rita", "send the price to Bob": the recipient after "to", within the request.
    let named: Addressee[] | undefined;
    for (let k = i + 1; k < ws.length && k <= i + 9; k++) {
      const t = ws[k]!;
      if (BOUNDARY.test(t) || ["and", "then", "but", "or", "so", "that", "saying", "about", "because"].includes(t)) break;
      if (t !== "to") continue;
      const r = recipients(ws, k + 1).who;
      if (r.length && !r.some((a) => a.kind === "someone")) named = r;
      break;
    }
    if (!named) return undefined;
    out.push(...named);
  }
  return unique(out);
}

/** First words of a plan step that take whom it goes to right after them ("Email Bob the report"), and those that take it after "to". */
const STEP_TO_WHOM = new Set(["email", "mail", "text", "txt", "dm", "message", "whatsapp", "send", "tell", "ask", "inform", "notify", "contact", "invite", "let"]);
const STEP_THEN_TO = new Set([...STEP_TO_WHOM, "forward", "share", "write", "reply", "respond"]);

/**
 * Does this step of a plan go to somebody else (E-983): "Email Bob the report", "Send the summary to the client", "Reply to
 * Dana's mail"? The model writes the title, so a name counts only when it is written as one ("Bob"; not "Email validation" nor
 * "Contact Form Handler"). `self` are the names Michael goes by: a step that goes to him, to "the user" or to "them" is the answer.
 * A draft goes to nobody, and "Write the reply to the landlord" makes a text: only "Write to Dana" goes to somebody.
 */
export function stepGoesToSomeone(title: string, self: readonly string[]): boolean {
  if (/\bdraft/i.test(title)) return false;
  const ws = tokens(title.replace(/['’]s\b/g, " ,").replace(/\b(?:him|her|them|the owner)\b/gi, "me"));
  const at = ws.findIndex((w) => !BOUNDARY.test(w) && !/^\d+$/.test(w) && !STARTS.has(w));
  const verb = ws[at] ?? "";
  if (!STEP_THEN_TO.has(verb) || (verb === "write" && ws[at + (ws[at + 1] === "back" ? 2 : 1)] !== "to")) return false;
  const words = title.match(/[A-Za-z']+/g) ?? [];
  const cased = words.length <= 2 || words.some((w) => /^[a-z]/.test(w)); // a title with every word in capitals says nothing about names
  const isName = (n: string) => cased && !self.includes(n) && new RegExp(`\\b${n[0]!.toUpperCase()}${n.slice(1)}\\b`).test(title);
  const goes = (who: readonly Addressee[]) => who.some((a) => (a.kind === "name" ? isName(a.value) : a.kind !== "self"));
  const first = STEP_TO_WHOM.has(verb) ? recipients(ws, at + 1) : { who: [], end: at };
  if (verb === "let") return ws[first.end] === "know" && goes(first.who);
  const to = ws.findIndex((w, i) => i > at && (w === "to" || (verb === "share" && w === "with")));
  return goes(first.who) || (to > 0 && goes(recipients(ws, to + 1).who));
}

const sendWordAsked = (ws: string[], i: number, nounNext: ReadonlySet<string> = NOUN_NEXT): boolean => {
  const w = ws[i]!;
  return !nounNext.has(ws[i + 1] ?? "") && !(ABOUT_THE_ANSWER.has(w) && ANSWER_HOW.has(ws[i + 1] ?? "")) && requested(ws, i);
};

/** Whom his own words ask IMPEX to write to: "email bob@x.com that", "tell her", "let the team know". Empty: nobody. */
export function addressedSend(text: string, reading: Reading = {}): Addressee[] {
  const ws = tokens(text);
  const out: Addressee[] = [];
  ws.forEach((w, i) => {
    if (!ADDRESSED.has(w) && !LEADS.has(w)) return;
    if (!requested(ws, i)) return;
    let at: number | undefined;
    if (ADDRESSED.has(w)) {
      // "email me a summary", "cc me": a message to his own address (E-131), when the guard knows it. "tell me", "ask me"
      // and "let me know" are about IMPEX's answer and ask for no message.
      if (SELF.has(ws[i + 1] ?? "")) return void (reading.self && (TAKES_OBJECT.has(w) || w === "cc" || w === "bcc") && out.push({ kind: "self" }));
      if (TAKES_OBJECT.has(w)) {
        const o = objectThenTo(ws, i);
        if (o) return void out.push(...(o.self ? (o.mine && reading.self ? [{ kind: "self" } as const] : []) : o.who));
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

/** Verbs that hand a thing over: whoever stands after "to" gets it. After the second group only a person, a name or an address does ("take it to the next level"). */
const HANDS = new Set(["give", "hand", "deliver", "fax", "ship", "courier"]);
const CARRIES = new Set(["get", "bring", "take", "pass", "drop", "return"]);
const HAS = new Set(["has", "have", "get", "gets", "receive", "receives"]);
/** What somebody is to have, when it is the thing he asks for: "it", "a copy", "the letter"; not "a row" and not "an operation". */
const THE_THING = new Set(["it", "them", "this", "one", "copy", "copies", "file", "document", "letter", "pdf", "link", "message"]);
const DEFINITE = new Set(["the", "my", "our", "this", "that"]);
const EACH = new Set(["each", "every", "all", "both", "any"]);
const CLAUSE_WORDS = new Set(["and", "then", "but", "or", "so", "that", "saying", "about", "because"]);

/** Programs and formats: "pass the table to Excel" is no message to anybody. */
const PROGRAM = new Set(["word", "excel", "powerpoint", "pdf", "csv", "html", "json", "markdown", "google", "docs", "sheets", "slides", "canva", "notion", "github"]);

/**
 * Does he want what he asks for to reach somebody else (E-1774)? "Give it to Alice", "get it to my landlord", "make sure Dana has it",
 * "she has to receive it today", "email it to her", "send it". Not "send it to me", and not what he says he does with it himself ("I have
 * to give a talk to my class", "I need to send it on Friday"), unless he gives an address: that is there to be used. `named`: only when
 * the words say who, for the title of a plan step ("Email Bob the report"; not "Email validation", "Post the results").
 */
export function toReachSomeone(text: string, named = false): boolean {
  const ws = tokens(text);
  const content = contentWords(ws);
  const address = ws.some((w) => ADDRESS.test(w));
  // Read as a name only when it is written as one ("get it to Dana", not "get it to work"); a title with every word in capitals says nothing.
  const capitals = new Set(/(?:^|[\s(])[a-z]{3,}/.test(text) ? (text.match(/(?<![A-Za-z0-9])[A-Z][A-Za-z0-9]*/g) ?? []).map((w) => w.toLowerCase()) : []);
  const name = (w: string) => capitals.has(w) && !PROGRAM.has(w);
  const goes = (who: readonly Addressee[], strict = named) => who.some((a) => (a.kind === "name" ? !strict || name(a.value) : a.kind !== "self"));
  const somebody = (at: number) => goes(recipients(ws, at).who, true) || (DETERMINER.has(ws[at] ?? "") && [1, 2, 3].some((n) => person(ws[at + n])));
  if (goes(addressedSend(text))) return true;
  return ws.some((w, i) => {
    if (HAS.has(w) && isToHave(ws, i, address, name)) return true;
    if (w === "reach" || w === "reaches") return ws.slice(Math.max(0, i - 7), i).some((x) => ["sure", "ensure", "must", "should", "has", "needs"].includes(x)) && !sentence(ws, i).question && somebody(i + 1);
    const sends = SENDS_TO.has(w) || w === "post" || w === "publish";
    if ((!sends && !HANDS.has(w) && !CARRIES.has(w) && !ANSWERS_TO.has(w)) || content.has(i) || !requested(ws, i)) return false;
    const next = ws[i + 1] ?? "";
    if (SELF.has(next) || next === "-" || (sends && NOUN_NEXT.has(next)) || (!address && ws[i - 1] === "to" && ME.has(ws[i - 3] ?? ""))) return false;
    const direct = recipients(ws, i + 1); // "give Alice the letter"; not "give examples of"
    if (goes(direct.who) && (DETERMINER.has(ws[direct.end] ?? "") || THE_THING.has(ws[direct.end] ?? "") || named)) return true;
    for (let k = i + 1; k < ws.length && k <= i + 9; k++) {
      const t = ws[k]!, to = ws[k + 1] ?? "";
      if (t === "here") return false; // "post it here"
      if (BOUNDARY.test(t) || (k > i + 1 && CLAUSE_WORDS.has(t))) break;
      if (t !== "to" && !(t === "with" && w === "share")) continue;
      if (SELF.has(to) || (to === "my" && MY_OWN.has(ws[k + 2] ?? ""))) return false;
      return (!named && (sends || HANDS.has(w))) || somebody(k + 1);
    }
    return sends && !named; // "send it", "post it on my website": nobody named, so not him
  });
}

/** "Make sure my landlord has it", "Dana must receive the letter": who is to have it stands before `i`, and before that an order or a need. */
function isToHave(ws: string[], i: number, address: boolean, name: (w: string) => boolean): boolean {
  const before = ws[i - 1] ?? "", what = ws[i + 1] ?? "", receives = ws[i]!.startsWith("receive");
  const thing = [what, ws[i + 2], ws[i + 3]].slice(0, DETERMINER.has(what) ? 3 : 1).some((x) => THE_THING.has(x ?? ""));
  if ((!thing && !DEFINITE.has(what)) || sentence(ws, i).question) return false;
  const need = before === "to" && ["has", "have", "needs", "need", "ought"].includes(ws[i - 2] ?? "") ? i - 2 : before === "must" || before === "should" ? i - 1 : undefined;
  let end = need ?? i;
  if (ws[end - 1] === ")") for (let k = end - 2; k >= 0 && k > end - 12; k--) if (ws[k] === "(") { end = k; break; } // "my landlord (landlord@rent.test) has"
  const who = ws[end - 1] ?? "", known = person(who) || ["he", "she", "they"].includes(who) || ADDRESS.test(who);
  if (!known && !(noun(who) && (receives || name(who)))) return false;
  let s = end - 1;
  for (let k = s; k > s - 4 && k >= 0; k--) if (DETERMINER.has(ws[k]!) && ws[k] !== "that") { s = k; break; }
  const start = ws[s - 1] ?? "", lead = start === "that" ? s - 2 : s - 1;
  const order = ws[lead] === "ensure" || (ws[lead] === "sure" && ws[lead - 1] === "make") || (start === "that" && (ws[lead] === "see" || (ws[lead] === "it" && ws[lead - 2] === "see")));
  // "Every employee gets the right salary" is about the table, "my landlord gets the notice" about what is made.
  if (!thing && (EACH.has(ws[s]!) || !(address || receives || (order && ws[i]!.startsWith("get"))))) return false;
  return order || (need !== undefined && (known || s < end - 1 || !start || BOUNDARY.test(start) || STARTS.has(start)));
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
export function recipientsNamed(tool: string, input: unknown, to: readonly Addressee[], people?: PeopleBook): boolean {
  const names = to.flatMap((a) => (a.kind === "name" ? [a.value] : []));
  const addresses = new Set(to.flatMap((a) => (a.kind === "address" ? [a.value] : [])));
  // E-131: "me" is his own addresses; a name that is one of his contacts is that contact's saved addresses, and only those.
  if (to.some((a) => a.kind === "self")) for (const a of ownAddresses(people)) addresses.add(a);
  const saved = new Map(names.map((n) => [n, contactAddresses(people, n)] as const));
  const nameHolds = (address: string) => names.some((n) => {
    const book = saved.get(n)!;
    return book.length ? book.includes(address) : parts(address).includes(n);
  });
  if (tool === "contact_save") {
    const values = CONTACT_FIELDS.flatMap((k) => field(input, k)).map((v) => v.toLowerCase());
    return values.some((v) => addresses.has(v.trim()) || parts(v).some((p) => names.includes(p)));
  }
  const fields = RECIPIENT_FIELDS[tool];
  if (!fields) return false;
  const entries = fields.flatMap((k) => field(input, k)).flatMap((v) => splitAddresses(v));
  return entries.length > 0 && entries.every((e) => {
    const address = mailboxAddress(e).toLowerCase();
    return isEmailAddress(address) && (addresses.has(address) || nameHolds(address));
  });
}
