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
//    address known: that is where an invented one comes from.
// 2. Who "me" and a name are (E-131), for the full-access guard in src/governor-refusals.ts: "send me", "cc me", "forward
//    it to my phone" bind to his own addresses, and "email Bob" binds to the address saved for his contact Bob, not to
//    one a mail supplied. Addresses that reached a contact while a task had read outside text do not count for that.
import { isEmailAddress, mailboxAddress, splitAddresses } from "./shared/address.ts";
import { insteadOf } from "./shared/typos.ts";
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
/**
 * A run of text up to a space, a bracket, a quote or a list separator; those with an "@" in them are read. Looking for the "@" in
 * the pattern itself took 7 s for 100,000 characters without a space, such as a picture inside a page (E-1537).
 */
const RUN = /[^\s<>,;"'()[\]{}]+/gu;

/** The token as an address: lower case, no "mailto:", no query, no closing punctuation. */
const normal = (token: string) => token.toLowerCase().replace(/^mailto:/, "").replace(/[?#].*$/, "").replace(/[.!:]+$/, "");

/**
 * Every "@" token in a text, each as a plain address or, when it is not one exactly, as written (`exact: false`).
 * Review 2026-12-16: an ASCII-only pattern read "landlord@flats.test" out of "landlord@flats.testé.evil.com" and skipped
 * "mark@bücher.test" altogether; a token is now taken whole, so a look-alike is never matched to a known address.
 */
function atTokens(text: string): Array<{ value: string; exact: boolean }> {
  if (!text.includes("@")) return [];
  return (text.match(RUN) ?? []).filter((t) => t.includes("@")).map(normal).filter((t) => t.includes("@")).map((t) => ({ value: t, exact: STRICT.test(t) }));
}

/** Every exact email address in a text, lower case ("write to bob@x.com." gives bob@x.com). Encoded "@" is read too. */
export function addressesInText(text: string): string[] {
  const plain = text.replace(/&#0*64;|&#x0*40;|&commat;/gi, "@").replace(/%40/g, "@");
  return atTokens(plain).filter((t) => t.exact && isEmailAddress(t.value)).map((t) => t.value);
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

/** The addresses a task knows, collected as it runs: his words and what tools that ran gave back. */
export interface KnownAddresses {
  add(text: string): void;
  has(address: string): boolean;
  /** The newest known addresses first, at most `max`. */
  newest(max: number): string[];
  /** Addresses the model wrote before anything else gave them: a tool result that repeats one does not make it known. */
  wroteFirst(text: string): void;
  /** Like add, but leaves out what the model wrote first (a result that echoes the call, a plan, a note it saved). */
  addResult(text: string): void;
  list(): string[];
  /** A copy that grows on its own. */
  fork(): KnownAddresses;
}

const KNOWN_MAX = 5000;

export function knownAddresses(from?: { seen: ReadonlyMap<string, number>; byModel: ReadonlySet<string> }): KnownAddresses {
  const seen = new Map<string, number>(from?.seen ?? []);
  const byModel = new Set<string>(from?.byModel ?? []);
  let n = seen.size ? Math.max(...seen.values()) + 1 : 0;
  const put = (a: string) => {
    seen.delete(a);
    seen.set(a, n++);
    if (seen.size > KNOWN_MAX) seen.delete(seen.keys().next().value!);
  };
  return {
    add(text) { for (const a of addressesInText(text)) put(a); },
    addResult(text) { for (const a of addressesInText(text)) if (!byModel.has(a)) put(a); },
    wroteFirst(text) { for (const a of addressesInText(text)) if (!seen.has(a)) byModel.add(a); },
    has: (a) => seen.has(a.toLowerCase()),
    newest: (max) => [...seen.keys()].reverse().slice(0, max),
    list: () => [...seen.keys()],
    fork: () => knownAddresses({ seen, byModel }),
  };
}

/** What a tool message proves, for `traceAddresses`: a result of this tool that ran, not one a model wrote. */
export type ResultSource = (toolName: string | undefined) => boolean;

/**
 * The addresses a conversation can trace, read in order (E-256): his own messages add theirs; an assistant message or
 * call marks what it wrote first as the model's; a successful result of a tool that reads the world (`fromWorld`) adds
 * what the model did not write first; IMPEX's own notes add only the addresses a compaction summary carries forward.
 * Failed calls, refusals, plan echoes and sub-agent reports add nothing.
 */
export function traceAddresses(messages: ReadonlyArray<{ role: string; text: string; internal?: boolean; isError?: boolean; toolCallId?: string; toolCalls?: ReadonlyArray<{ id: string; name: string; input: unknown }>; addresses?: readonly string[] }>, fromWorld: ResultSource, into: KnownAddresses = knownAddresses()): KnownAddresses {
  const calledAs = new Map<string, string>();
  for (const m of messages) {
    if (m.role === "assistant") {
      into.wroteFirst(m.text);
      for (const c of m.toolCalls ?? []) {
        calledAs.set(c.id, c.name);
        into.wroteFirst(JSON.stringify(c.input ?? ""));
      }
    } else if (m.role === "user") {
      if (!m.internal) into.add(m.text);
      else for (const a of m.addresses ?? []) into.add(a);
    } else if (m.role === "tool" && !m.isError && fromWorld(calledAs.get(m.toolCallId ?? ""))) into.addResult(m.text);
  }
  return into;
}

/** Why this call is refused because a recipient appears nowhere the task can trace, or undefined: it may run. */
export function inventedRecipient(tool: { name: string; contained?: boolean }, input: unknown, risk: Risk, known: KnownAddresses, people?: PeopleBook): string | undefined {
  // Read-only, or a change that stays inside a sandboxed workspace (a site's sample contact address, ADR-0093): nothing
  // reaches anyone.
  if (risk === "read_only" || (tool.contained && risk === "reversible")) return undefined;
  const to = outgoingAddresses(input);
  if (!to.length) return undefined;
  let own: readonly string[] = [];
  let saved: readonly string[] = [];
  try { own = people?.own() ?? []; saved = people?.addresses() ?? []; } catch { /* an unreadable contact book proves nothing */ }
  const traced = (a: string) => known.has(a) || own.includes(a) || saved.includes(a);
  const missing = to.filter((a) => !traced(a));
  if (!missing.length) return undefined;
  const candidates = [...new Set([...known.newest(8), ...own])].filter((a) => !missing.includes(a)).slice(0, 10);
  return `Refused: ${tool.name} was not run because ${missing.join(", ")} appears nowhere in Michael's words, in what this task read, in his contacts or among his own addresses, so it may be invented (E-256). Never guess an email address. ${candidates.length ? `Addresses this task does know: ${candidates.join(", ")}. Use one of them if it belongs to the person you mean; otherwise` : "Look the person up (contact_find, email_search) or"} say plainly whose address is missing. Nothing was drafted or sent.`;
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
  contacts: () => ReadonlyArray<{ name: string; emails: readonly string[]; outsideEmails?: readonly string[] }>;
}): PeopleBook {
  const words = (name: string) => name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  return {
    own: () => [...new Set([...o.own()].map((a) => mailboxAddress(a).trim().toLowerCase()).filter(isEmailAddress))],
    named: (word) => {
      const w = word.toLowerCase();
      return o.contacts().filter((c) => words(c.name).includes(w)).flatMap((c) => c.emails.map((e) => ({
        address: e.toLowerCase(),
        outside: (c.outsideEmails ?? []).some((x) => x.toLowerCase() === e.toLowerCase()),
      })));
    },
    contact: (name) => {
      const n = name.trim().toLowerCase();
      const c = o.contacts().find((x) => x.name.trim().toLowerCase() === n);
      return c ? { name: c.name, emails: c.emails.map((e) => e.toLowerCase()) } : undefined;
    },
    addresses: () => [...new Set(o.contacts().flatMap((c) => c.emails.map((e) => e.toLowerCase())))],
    who: (address) => o.contacts().filter((c) => c.emails.some((e) => e.toLowerCase() === address.toLowerCase())).map((c) => c.name),
  };
}
