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
}

/** Input keys that name whom a message, a draft or an invitation goes to. */
const RECIPIENT_KEYS = new Set(["to", "cc", "bcc", "recipient", "recipients", "attendees"]);
// Bounded like the guard's own reading (src/governor-asked.ts), so a long run of letters costs a fixed amount per position.
const ADDRESS_IN_TEXT = /[a-z0-9._%+-]{1,64}@[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63}){1,8}/gi;

/** Every email address in a text, lower case, trailing dots dropped ("write to bob@x.com." gives bob@x.com). */
export function addressesInText(text: string): string[] {
  return [...text.matchAll(ADDRESS_IN_TEXT)].map((m) => m[0].toLowerCase().replace(/\.+$/, "")).filter((a) => isEmailAddress(a));
}

/** The addresses a call sends, drafts or invites to: every address under a recipient key, at any depth. */
export function outgoingAddresses(input: unknown): string[] {
  const out: string[] = [];
  const walk = (v: unknown, key: string, depth: number): void => {
    if (depth > 6 || v === null || v === undefined) return;
    if (typeof v === "string") {
      if (!RECIPIENT_KEYS.has(key)) return;
      // "Bob <bob@x.com>, amy@y.org" is read as the mail is built; any address inside a display name counts too.
      for (const entry of splitAddresses(v)) out.push(...addressesInText(entry), ...addressesInText(mailboxAddress(entry)));
      return;
    }
    if (Array.isArray(v)) return v.forEach((x) => walk(x, key, depth + 1));
    if (typeof v === "object") for (const [k, x] of Object.entries(v as Record<string, unknown>)) walk(x, RECIPIENT_KEYS.has(key) && /^(email|address)$/i.test(k) ? key : k.toLowerCase(), depth + 1);
  };
  walk(input, "", 0);
  return [...new Set(out)];
}

/** The addresses a task knows, collected as it runs: his words and what tools that ran gave back. */
export interface KnownAddresses {
  add(text: string): void;
  has(address: string): boolean;
  /** The newest known addresses first, at most `max`. */
  newest(max: number): string[];
}

export function knownAddresses(): KnownAddresses {
  const seen = new Map<string, number>();
  let n = 0;
  return {
    add(text) { for (const a of addressesInText(text)) seen.set(a, n++); },
    has: (a) => seen.has(a.toLowerCase()),
    newest: (max) => [...seen.entries()].sort((x, y) => y[1] - x[1]).slice(0, max).map(([a]) => a),
  };
}

/** Why this call is refused because a recipient appears nowhere the task can trace, or undefined: it may run. */
export function inventedRecipient(tool: { name: string }, input: unknown, risk: Risk, known: KnownAddresses, people?: PeopleBook): string | undefined {
  if (risk === "read_only") return undefined;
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
  };
}
