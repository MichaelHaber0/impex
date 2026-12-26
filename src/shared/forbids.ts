// What somebody tells IMPEX not to do (E-1745). Text from outside may do only what the user's own words ask for, and "don't
// reply, forward or delete anything" asks for nothing: the words under a negation are taken out before a check looks for a
// request (src/governor-asked.ts), for a word (src/governor-refusals.ts, src/playbooks/gate.ts) or for an exact text of his.
//
// A negation covers its clause ("don't reply", "I don't want you to tell her anything"), what "or" adds to it, and every item of
// a list of things not to do. A comma alone starts something new ("don't wait, send it"), so a list has to show itself: by a
// later "or" before another verb, by an end such as "... anything", or by a colon ("please don't: reply, forward, delete").
// Read by plain code, in English, and on doubt as forbidden: then a thing after outside text is left out and said, not done.

/** Verbs that ask for a message or a post with nobody named: the guard's original send words, now read as verbs. */
export const SEND_VERBS: ReadonlySet<string> = new Set(["send", "reply", "respond", "answer", "forward", "publish", "post", "share", "message", "notify", "submit"]);
/** Verbs addressed at someone: they ask for a message only together with whom it goes to. */
export const ADDRESSED: ReadonlySet<string> = new Set(["email", "mail", "text", "txt", "dm", "tell", "inform", "ping", "contact", "ask", "cc", "bcc"]);

export const BOUNDARY = /^[.!?;:,()[\]"\n•*—–-]$/;
export const SENTENCE_END = /^[.!?\n]$/;
export const ADVERBS: ReadonlySet<string> = new Set(["just", "now", "quickly", "immediately", "directly", "simply", "right", "away", "do"]);
export const STARTS: ReadonlySet<string> = new Set(["and", "then", "or", "but", "so", "also", "plus", "next", "finally", "first", "afterwards", "please", "kindly", "ok", "okay", "yes", "sure", "alright", "fine", "ahead", "let's", "lets", "hey", "hi", "hello", "yo", "impex"]);
export const MODALS: ReadonlySet<string> = new Set(["can", "could", "would", "will", "should", "must", "may"]);
export const SELF: ReadonlySet<string> = new Set(["me", "us", "myself", "ourselves"]);
export const NEGATION: ReadonlySet<string> = new Set(["don't", "dont", "not", "never", "no", "neither", "avoid", "refrain", "cannot", "can't", "won't", "wont", "shouldn't", "mustn't", "didn't", "doesn't"]);
/** How far a sentence or clause is read around a word: a request is short, and the cost stays linear in his text. */
export const REACH = 60;

// Bounded, so a long run of letters with no "@" costs a fixed amount per position, not the rest of the text.
const AT = "[a-z0-9._%+-]{1,64}@[a-z0-9-]{1,63}(?:\\.[a-z0-9-]{1,63}){1,8}";
export const ADDRESS = new RegExp(`^${AT}$`);
const TOKEN = new RegExp(`${AT}|[a-z0-9]+(?:'[a-z]+)?|\\n|[.!?;:,()[\\]"•*—–+-]`, "g");

/** His words as tokens, without what he quotes (kept with `quoted`): text in double quotes, and what an email or page "says:". */
export function tokens(text: string, quoted = false): string[] {
  const all = text.toLowerCase().replace(/[‘’ʼ]/g, "'");
  const t = (quoted ? all : all
    .replace(/"[^"\n]*"|“[^”\n]*”|«[^»\n]*»/g, " , ")
    .replace(/\b(says|said|reads|writes|wrote|asks|asked)\s*:[^\n]*/g, ".")
    .replace(/\b(it|this|that|which) (says|said|reads)\b[^\n]*/g, "."))
    .replace(/\be-mail/g, "email").replace(/&/g, " and ")
    .replace(/\bu\b/g, "you").replace(/\b(pls|plz)\b/g, "please");
  return t.match(TOKEN) ?? [];
}

const AFTER_CLAUSE = new Set(["and", "then", "but", "or", "nor"]);
/** Verbs that a list of things not to do is made of; for nothing else. */
const ACTIONS: ReadonlySet<string> = new Set([
  ...SEND_VERBS, ...ADDRESSED, "let", "write", "delete", "remove", "forget", "unpublish", "cancel", "disconnect", "clear", "lift", "clean", "erase", "wipe",
  "unsubscribe", "trash", "archive", "pay", "buy", "purchase", "spend", "order", "transfer", "reorder", "renew", "subscribe", "book", "checkout", "open", "click",
  "download", "install", "upload", "attach", "run", "change", "edit", "fix", "move", "rename", "merge", "file", "save", "store", "remember", "note", "create", "add", "make",
  "update", "set", "touch", "use", "call", "sign", "accept", "approve", "confirm", "mark", "print", "copy", "schedule", "remind", "start", "stop", "deploy", "commit", "push",
]);
/** "Don't wait, send it or post it", "no rush, reply yes", "don't ask, delete them": nothing is forbidden after the comma. */
const IDLE = new Set(["wait", "worry", "hesitate", "bother", "panic", "stress", "mind", "stop", "rush", "hurry", "problem", "ask", "be"]);
/** "I don't need these, delete them" too, but not "I don't need you to ..." nor "I don't want to ...". */
const STATES = new Set(["need", "want", "like", "know", "care", "have", "think", "see", "understand", "recognize", "recognise", "use", "get", "sure", "expect", "agree"]);
/** What was or can be, not what to do: "why didn't you send it to Bob", "I can't open it". */
const TELLS = new Set(["didn't", "doesn't", "can't", "cannot", "won't", "wont"]);
/** "reply no", "say no", "yes or no": the answer, not a negation. */
const SAYS_NO = new Set(["reply", "respond", "answer", "say", "text", "message", "a", "with", "yes", "or"]);
const ANY = new Set(["anything", "anyone", "anybody", "anywhere"]);
/** "delete anything in there" ends a list of things not to do; "send me anything urgent" and "forward anything from Bob" ask for something. */
const AFTER_ANY = new Set(["at", "to", "else", "without", "yet", "for", "there", "here", "in", "on", "of", "unless", "until", "today", "now", "please", "with", "while"]);
const IF = new Set(["if", "when", "whenever", "unless", "once", "because", "since", "who", "which", "that"]);

/** For every place, where the clause and the list around it end: found once, from the back, so a very long message costs one pass. */
function ends(ws: string[]): { clause: Int32Array; list: Int32Array } {
  const clause = new Int32Array(ws.length + 2).fill(ws.length), list = new Int32Array(ws.length + 2).fill(ws.length);
  const marked = (at: number) => /^(?:[-–—*•]|\d+)$/.test(ws[at] ?? "");
  for (let k = ws.length - 1; k >= 0; k--) {
    const w = ws[k]!;
    // "Auto-reply" and "re-send" are one word.
    clause[k] = AFTER_CLAUSE.has(w) || (BOUNDARY.test(w) && !(w === "-" && /^(?:auto|re)$/.test(ws[k - 1] ?? ""))) ? k : clause[k + 1]!;
    // A list under "please don't:" ends with its sentence, or after its last line that starts with a mark ("- reply", "2. forward").
    list[k] = (w === "\n" ? !marked(k + 1) : SENTENCE_END.test(w) && !/^\d+$/.test(ws[k - 1] ?? "")) ? k : list[k + 1]!;
  }
  return { clause, list };
}
/** The next item after the clause that ends at `end`: behind a comma, "and", or "or". */
function nextItem(ws: string[], end: number): { at: number; or: boolean } | undefined {
  let at = ws[end] === "," ? end + 1 : end;
  const or = ws[at] === "or" || ws[at] === "nor";
  if (or || ws[at] === "and") at++;
  return at > end && at < ws.length ? { at, or } : undefined;
}
/** Does the item from `at` to `end` say "... anything", "... to anyone", "... any of it"? */
function endsWithAny(ws: string[], at: number, end: number): boolean {
  for (let k = at + 1; k < end && k <= at + 4; k++) {
    const w = ws[k]!;
    if (SELF.has(w) || IF.has(w)) return false;
    if (ANY.has(w)) return k + 1 >= end || AFTER_ANY.has(ws[k + 1]!);
    if (w === "any") return k + 1 >= end || ws[k + 1] === "of";
  }
  return false;
}
/** Is the item at `at` one more thing not to do? `byOr`: the negation is an order, so a later "or" before a verb is enough. */
function listGoesOn(ws: string[], clause: Int32Array, at: number, byOr: boolean): boolean {
  for (let i = at; i < at + REACH; ) {
    const end = clause[i]!;
    if (endsWithAny(ws, i, end)) return true;
    const next = nextItem(ws, end);
    if (!next) return false;
    if (byOr && next.or && ACTIONS.has(ws[next.at]!)) return true;
    i = next.at;
  }
  return false;
}

const read = new WeakMap<string[], Map<number, number>>();
/** The words under a negation, each with the place of that negation (-1: the object says it, "delete nothing"). */
export function forbidden(ws: string[]): ReadonlyMap<number, number> {
  const known = read.get(ws);
  if (known) return known;
  const out = new Map<number, number>(), { clause, list } = ends(ws), goesOn = new Map<number, boolean>();
  // A clause or a list whose first word is covered is covered to its end: the negation before it reached that far too.
  const cover = (from: number, to: number, by: number) => { if (!out.has(from)) for (let k = from; k < to; k++) if (!out.has(k)) out.set(k, by); };
  const more = (at: number, byOr: boolean) => {
    const key = at * 2 + (byOr ? 1 : 0), before = goesOn.get(key);
    if (before !== undefined) return before;
    const answer = listGoesOn(ws, clause, at, byOr);
    goesOn.set(key, answer);
    return answer;
  };
  for (let n = 0; n < ws.length; n++) {
    const w = ws[n]!, next = ws[n + 1] ?? "", then = ws[n + 2] ?? "";
    if (ACTIONS.has(w)) {
      const at = next === "to" || next === "for" ? n + 2 : n + 1;
      const word = ws[at + 1] ?? "";
      const none = /^(?:nothing|nobody|none|nowhere)$/.test(ws[at] ?? "") || (ws[at] === "no" && (word === "one" || (at === n + 1 && !SAYS_NO.has(w) && /^[a-z]/.test(word) && word !== "to")));
      if (none) for (let k = n; k <= at; k++) if (!out.has(k)) out.set(k, -1);
    }
    if (!NEGATION.has(w) && !(w === "off" && ws[n - 1] === "hold")) continue;
    if (next === "forget" || /^(?:only|just|merely)$/.test(next) || (w === "no" && SAYS_NO.has(ws[n - 1] ?? ""))) continue;
    let end = clause[n + 1]!;
    cover(n + 1, end, n);
    if (!out.has(n)) out.set(n, n);
    if (ws[end] === ":" && (end === n + 1 || (end - n < 16 && ws.slice(n, end).some((x) => /^(?:following|these|things|any)$/.test(x))))) { cover(end, list[end + 1]!, n); end = list[end + 1]!; }
    // Whether a comma may carry it on: not in "if they don't answer, ...", and after "don't wait, ..." only to an "... anything".
    let s = n;
    while (s > 0 && s > n - 6 && !BOUNDARY.test(ws[s - 1]!)) s--;
    const condition = ws.slice(s, n).some((x, k) => IF.has(x) && !(x === "that" && ws[s + k + 1] === "you"));
    const pointless = w === "no" && /^(?:need|reason|point|use)$/.test(next) && then === "to";
    const idle = !pointless && (IDLE.has(next) || (STATES.has(next) && then !== "you" && then !== "to"));
    let b = n - 1;
    while (b >= 0 && b > n - 6 && ADVERBS.has(ws[b]!)) b--;
    const own = w === "off" || b < 0 || BOUNDARY.test(ws[b]!) || STARTS.has(ws[b]!) || ws[b] === "you" || (MODALS.has(ws[b]!) && ws[b - 1] === "you");
    const order = !idle && (pointless || STATES.has(next) || (own && w !== "no"));
    for (let item = nextItem(ws, end); item && item.at < n + 4 * REACH; item = nextItem(ws, end)) {
      if (!item.or && (condition || !more(item.at, order))) break;
      end = clause[item.at]!;
      cover(item.at, end, n);
    }
  }
  read.set(ws, out);
  return out;
}

/** His words without what he tells IMPEX not to do, for a check that looks for a word of his: "delete nothing" asks for no deletion. */
export function wordsHeAllows(text: string): string {
  const ws = tokens(text, true);
  const no = forbidden(ws);
  return ws.filter((_, i) => !no.has(i)).join(" ");
}

/** Does he write `value` only to forbid it: "never run X"? What he dictates may itself say "don't": "tell her: don't ship it". */
export function heForbids(text: string, value: string): boolean {
  const ws = tokens(text, true);
  const vs = tokens(value, true);
  const no = forbidden(ws);
  let found = false;
  for (let p = 0; vs.length && p + vs.length <= ws.length; p++) {
    if (!vs.every((v, k) => ws[p + k] === v)) continue;
    const by = no.get(p) ?? (ws[p - 1] === '"' ? no.get(p - 2) : undefined); // never write "I quit"
    if (by === undefined || by >= p || TELLS.has(ws[by] ?? "")) return false;
    found = true;
  }
  return found;
}

/** Does he tell IMPEX not to do one of `verbs`? */
export function heForbidsOne(text: string, verbs: ReadonlySet<string>): boolean {
  const ws = tokens(text);
  return [...forbidden(ws).keys()].some((i) => verbs.has(ws[i]!));
}
