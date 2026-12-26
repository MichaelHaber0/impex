// The one email-address check used everywhere (config, outgoing mail, sender matching): a bare addr-spec.
// No control character either (QA 2026-12-20, E-1043): a NUL or DEL in an address went into a header unchanged.
export const EMAIL_ADDRESS = /^[^\s<>@,;"\x00-\x1f\x7f\u0085]+@[^\s<>@,;"\x00-\x1f\x7f\u0085]+\.[^\s<>@,;"\x00-\x1f\x7f\u0085]+$/;

export function isEmailAddress(text: string): boolean {
  return EMAIL_ADDRESS.test(text);
}

/** `Display Name <address>`: the form of one entry of an address list that carries a display name. */
export const NAMED_MAILBOX = /^(.*?)\s*<([^<>]+)>$/;

/** An address list ("Bob <bob@x.com>, amy@y.org") split at the commas outside quotes, as outgoing mail splits it. */
export function splitAddresses(value: string): string[] {
  const parts: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]!;
    if (ch === "\\" && quoted && i + 1 < value.length) {
      cur += ch + value[++i]!;
      continue;
    }
    if (ch === '"') quoted = !quoted;
    if (ch === "," && !quoted) {
      parts.push(cur);
      cur = "";
    } else cur += ch;
  }
  parts.push(cur);
  return parts.map((p) => p.trim()).filter(Boolean);
}

/** Where one entry of an address list goes: the part in angle brackets when it has a display name, else the entry. */
export function mailboxAddress(entry: string): string {
  const named = entry.match(NAMED_MAILBOX);
  return (named ? named[2]! : entry).trim();
}

/** Stands for "at" in a text read as typed: no letter and no space, so "look at me@x.com" keeps its two parts apart. */
const AT = "\u0001";
/** The same for the ordinary word before a site: "jane at acme.example" may be her address, "ask jane at acme.example" says where she works. */
const MAYBE = "\u0002";
/** A dot in words or brackets: only somebody who gives an address writes one. */
const DOT = "\u0003";
/** What stands before an ordinary "at" that gives an address: "Email: jane at acme.example". */
const ANNOUNCED = /\b(?:e-?mail|mail|address|adresse) ?[:=] ?$/;

/**
 * A text with its addresses as one would type them (E-907). His voice is transcribed, and people write for people: "jane at
 * acme dot example", "jane (at) acme.example", "jane @ acme.example". Only good for looking one address up (`addressSpelledIn`,
 * `addressMaybeIn`): read the other way round, "look at acme.example" would be an address too.
 */
export function asTyped(text: string): string {
  return text.toLowerCase().replace(/[\s\u0001-\u0003]+/g, " ")
    .replace(/ ?[([{<] ?(?:at|ät|@) ?[)\]}>] ?| (?:ät|arroba|arobase) | ?@ ?/g, AT)
    .replace(/ ?[([{<] ?(?:dot|punkt|punto|\.) ?[)\]}>] ?| (?:dot|punkt|punto) /g, DOT)
    .replace(/ underscore /g, "_").replace(/ (?:dash|hyphen|minus) /g, "-").replace(/ plus /g, "+")
    .replace(/ at (?:(?<=\u0003[^ ]* at )|(?=[^ ]*\u0003))/g, AT).replace(/ at /g, MAYBE).replace(/\u0003/g, ".");
}

/** Whether `wanted` stands in a text as a whole, never as a part of a longer address or of one that only looks like it, and `fits` what is before it. */
function standsIn(said: string, wanted: string, fits: (before: string) => boolean = () => true): boolean {
  for (let i = said.indexOf(wanted); i >= 0; i = said.indexOf(wanted, i + 1)) {
    const before = said[i - 1] ?? " ", after = said.slice(i + wanted.length, i + wanted.length + 2);
    if (/[\s([{<"'“‘:;,/=\u0001\u0002]/.test(before) && /^(?:$|[\s)\]}>"'”’:;,!?\u0001\u0002]|\.(?:$|[\s)\]}>"'”’]))/.test(after) && fits(said.slice(Math.max(0, i - 30), i))) return true;
  }
  return false;
}

/**
 * Whether a text gives exactly this address, typed or spelled out; `typed`: the text is already read by `asTyped`. The ordinary
 * "at" counts only where an address is announced: "Email: jane at acme.example".
 */
export function addressSpelledIn(text: string, address: string, typed = false): boolean {
  const said = typed ? text : asTyped(text), wanted = address.toLowerCase();
  if (!wanted.includes("@")) return false;
  return standsIn(said, wanted.replace("@", AT)) || standsIn(said, wanted.replace("@", MAYBE), (before) => ANNOUNCED.test(before));
}

/** A text with an "@" that is written as a code in a page or a link. */
export const decodedAt = (text: string): string => text.replace(/&#0*64;|&#x0*40;|&commat;|%40/gi, "@");

/**
 * Every address a text writes, in whatever form and dress ("from:jane@acme.example", "**jane [at] acme.example**"). Broad on
 * purpose: it says what the model wrote itself (E-1487), never what somebody gave.
 */
export function addressesWritten(text: string): string[] {
  const said = asTyped(decodedAt(text)), out = new Set<string>();
  for (const { 0: mark, index: at } of said.matchAll(/[\u0001\u0002]/g)) {
    const local = /[a-z0-9._%+-]+$/.exec(said.slice(Math.max(0, at - 64), at))?.[0], domain = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+/.exec(said.slice(at + 1, at + 255))?.[0];
    if (local && domain && (mark === AT || ANNOUNCED.test(said.slice(Math.max(0, at - 94), at - local.length)))) out.add(`${local}@${domain}`);
  }
  return [...out];
}

/** Whether a text only sounds like this address: "ask jane at acme.example" (review of PR 207). He is asked before it is used. */
export function addressMaybeIn(text: string, address: string, typed = false): boolean {
  return address.includes("@") && standsIn(typed ? text : asTyped(text), address.toLowerCase().replace("@", MAYBE));
}
