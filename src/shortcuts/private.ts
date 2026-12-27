// What must not reach the outside service that signs a shortcut (ADR-0384): numbers, mail addresses, streets, keys and codes, in
// a text as well as in a web address, where "+" and "%20" are spaces. Only known forms are found: a name, or a password that is
// an ordinary word, is not, and the privacy page says so.
import { containsCredential, redactRecord } from "../shared/logger.ts";

// ---- Numbers, mail and streets: the phone asks for them ----
const EMAIL = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu;
const DIGITS = /(?<![\p{L}\p{N}.,:/{=_-])\+?\(?\d[\d ().-]{5,18}\d(?![\p{L}\p{N}:/}]|[.,-]\d)/gu;
/** Written as a phone number, whatever stands before it: "Tel:305-555-0101", "Tel:+44 20 7946 0958". */
const SHAPED = /(?<!\d)(?:\(\d{3}\) ?|\d{3}[ .-])\d{3}[ .-]\d{4}(?!\d)/gu, PLUS = /(?<![\p{L}\p{N}])\+\(?\d[\d ().-]{6,18}\d(?!\d)/gu;
/** "Mom:3055550101", but not in an address, where the number of a page or a meeting looks the same. */
const NAMED = /(?<=[\p{L}}][:=,/_-])\(?\d[\d ().-]{7,16}\d(?![\p{L}\p{N}:/}]|[.,-]\d)/gu;
/** The same in an address that is about a person: "tel:", "wa.me/", "?phone=". */
const IN_LINK = /(?<=^\s*(?:tel|sms|smsto|callto|imessage|facetime(?:-audio)?):(?:\/\/)?|\bwa\.me\/|[?&#/](?:phone|tel|telephone|mobile|msisdn|whatsapp|recipient|number)[=/])\+?\(?\d[\d ().-]{5,18}\d/gi;
const isPhone = (s: string) => {
  const n = s.replace(/\D/g, "").length;
  return !/^\d{4}-\d{1,2}-\d{1,2}|^\d{1,3}(?:\.\d{1,3}){3}$|^\d\.\d+$|^\d(?:[ .-]\d)+$/.test(s) && !/^\d{1,2}([.-])\d{1,2}\1\d{2,4}$/.test(s) && (/^(?:\+|00[1-9])/.test(s) ? n >= 8 && n <= 16 : (n >= 9 && n <= 11) || /^\d{3}-\d{4}$/.test(s));
};
const NOT_STREET = "minutes?|mins?|hours?|hrs?|seconds?|days?|weeks?|steps?|miles?|km|kilometers?|meters?|feet|percent|people|persons?|items?|times?|more|left|per|to|of|on|in|for|and|or|by|at|is|until|with|from|a|an|your|my|am|pm";
const TOWN = "(?:,?\\s+(?:apt|apartment|unit|#)\\s*\\w+)?(?:,\\s*\\p{Lu}[\\p{L} .'-]+(?:,\\s*[A-Z]{2})?(?:\\s+\\d{5})?)?";
const STREETS = [
  new RegExp(`\\b\\d{1,5}[a-z]?\\s+(?:(?!(?:${NOT_STREET})\\b)[\\p{L}\\d.'-]+\\s+){1,4}(?:street|st|avenue|ave|road|rd|lane|ln|drive|dr|boulevard|blvd|court|ct|terrace|parkway|pkwy|highway|hwy|way|place|pl)\\b\\.?${TOWN}`, "giu"),
  // Words that mean something else as well count only in capital letters: "7 Hillside Close", not "3 sets, then close".
  new RegExp(`\\b\\d{1,5}[A-Za-z]?\\s+(?:(?!(?:Sets|Reps|Laps|Pages|Then)\\b)(?:\\p{Lu}[\\p{L}.'-]*|\\d{1,3}(?:st|nd|rd|th))\\s+){1,4}(?:Close|Circle|Cir|Crescent|Cres|Trail|Trl|Square|Sq|Loop|Row|Alley|Plaza|Pike|Turnpike|Gardens?|Grove|Mews|Quay|Broadway)\\b\\.?${TOWN}`, "gu"),
  new RegExp(`\\b\\d{1,5}\\s+Broadway\\b(?!\\s+(?:shows?|musicals?|plays?|tickets?)\\b)${TOWN}`, "gu"),
  /\bP\.?\s?O\.?\s?Box\s+\d+/gi,
  /(?<!\p{L})\p{Lu}[\p{L}.-]*(?:straße|strasse|str\.|weg|allee|gasse|straat|laan)\s+\d{1,4}(?:\s?[a-z])?(?!\p{L}|\d)/gu,
  /\b\d{1,4}(?:-\d{1,4})?(?:\s?(?:bis|ter))?,?\s+(?:[Rr]ue|avenue|boulevard|bd|chemin|impasse|quai|place|allée)\s+(?:d[eu]s?\s+(?:la\s+|l['’])?|d['’])?\p{Lu}[\p{L}'’-]*/gu,
  /(?<!\p{L})(?:[Cc]alle|[Cc]arrer|[Rr]ua|[Aa]venida|[Vv]iale|[Pp]iazza|[Cc]orso|(?<=^|[:,(]\s?|\b(?:at|to|in|near)\s)Via)\s+(?!(?:Zoom|FaceTime|Skype|Teams|Email|Text|WhatsApp|Uber)\b)(?:d[aeio]l{0,2}[aeo]?\s+)?(?:\p{Lu}[\p{L}'’]+,?\s+){1,3}\d{1,4}(?!\p{L}|\d|\s*[ap]m\b)/gu,
  /(?:רחוב|רח'|שדרות|שד')\s+[\p{L}"'׳״ ]{2,30}\s\d{1,4}/gu,
];
/** So exact that it is a door, not a town. */
const SPOT = /-?\d{1,3}\.\d{5,}\s*,\s*-?\d{1,3}\.\d{5,}/g;

export interface Private { found: string; said: string; name: string; question: string }
const PHONE = { name: "phone number", question: "Which phone number should it use?" }, ADDRESS = { name: "address", question: "Which address should it use?" };

/** A web address as a person reads it, with the place of every sign in what was written. */
function asRead(t: string): { text: string; at: number[] } {
  let text = "", from = 0;
  const at: number[] = [];
  const add = (said: string, start: number, width: (ch: string) => number) => { for (const ch of said) { for (let i = 0; i < ch.length; i++) at.push(start); text += ch; start += width(ch); } };
  for (const m of t.matchAll(/(?:%[0-9a-f]{2})+|\+(?!\(?\d[\d().-]{6})/gi)) {
    let said = " ";
    if (m[0] !== "+") try { said = decodeURIComponent(m[0]); } catch { said = m[0]; }
    add(t.slice(from, m.index), from, (ch) => ch.length);
    add(said, m.index, said === m[0] || m[0] === "+" ? (ch) => ch.length : (ch) => 3 * Buffer.byteLength(ch));
    from = m.index + m[0].length;
  }
  add(t.slice(from), from, (ch) => ch.length);
  at.push(t.length);
  return { text, at };
}
const LINK = /\b[a-z][a-z\d+.-]*:\/\/[^\s]+|^\s*(?:tel|sms|smsto|callto|mailto|imessage|facetime(?:-audio)?|whatsapp|maps):\S+/gi;

/** The first private detail in a text, with the question that stands in for it. `found` is how it is written, `said` how it is read. */
export function privateIn(t: string): Private | undefined {
  const read = t.search(LINK) < 0 ? undefined : asRead(t), text = read?.text ?? t;
  const look = (re: RegExp, what: { name: string; question: string }, ok: (s: string) => boolean = () => true, within = text): Private | undefined => {
    for (const m of within.matchAll(re)) {
      const said = m[0].trim(), start = m.index + m[0].indexOf(said);
      if (ok(said)) return { found: read ? t.slice(read.at[start], read.at[start + said.length]) : said, said, ...what };
    }
    return undefined;
  };
  const email = look(EMAIL, { name: "email address", question: "Which email address should it use?" });
  if (email) return email;
  for (const re of STREETS) { const street = look(re, ADDRESS); if (street) return street; }
  return look(SPOT, ADDRESS) ?? look(DIGITS, PHONE, isPhone) ?? look(PLUS, PHONE, isPhone) ?? look(SHAPED, PHONE)
    ?? (read ? look(IN_LINK, PHONE, (s) => { const n = s.replace(/\D/g, "").length; return n >= 7 && n <= 15; }) : undefined)
    ?? look(NAMED, PHONE, isPhone, text.replace(LINK, (link) => " ".repeat(link.length)));
}
/** The same text for the file: the person reads the whole one in the chat. */
export function withoutPrivate(text: string): string {
  let t = text;
  for (let p = privateIn(t); p; p = privateIn(t)) t = t.replace(p.found, `the ${p.name}`);
  return t;
}

// ---- Keys, passwords and codes: never in the file, not even as an answer the card shows ----
const VALUE = "(?!\\{|DEMO_KEY\\b)";
const SECRETS = [
  // An address that is a key as a whole: who knows it can use it.
  /\/key\/(?=[\w-]*\d|[\w-]{16})[\w-]{8,}/i, /\bhooks\.slack\.com\/\w+\/[^\s{]{10,}/i, /\bdiscord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/\d+\/[\w-]{10,}/i, /\/bot\d{6,}:[\w-]{20,}/, /\/\/(?:web)?hooks?\.[^\s/]+\/(?=[^\s{]*\d|[^\s{]{24})[^\s{]{10,}/i, /\/(?:webhooks?|hooks?)\/(?:[\w-]+\/)*(?=[\w-]*\d)[\w-]{6,}/i, /\/api\/webhook\/[\w-]{3,}/i, /\/macros\/s\/[\w-]{20,}/, /\/private-\w{16,}/i,
  new RegExp(`[?&#](?:key|api[_-]?key|appid|token|access[_-]?token|auth(?:key)?|sig|signature|secret|client[_-]?secret|pwd|pass(?:word|wd)?)=${VALUE}(?:(?=[^&\\s{]*\\d)[^&\\s{]{6,}|[^&\\s{]{16,})`, "i"), /[?&#]pin=\d{4,8}\b/i,
  /\bWIFI:(?:[^;]*;)*?P:(?!\{)[^;]+;/i,
  // Said in words: only with a number in it, because "the password is copied" is no password.
  /\b(?:password|passcode|passwd|passphrase|pwd|pw)\b(?:\s+(?:is|are|was))?\s*[:=]?\s*["'“]?(?!1Password)(?=[^\s"'”{}]*\d)[^\s"'”{}]{4,}/i,
  /\b(?:pin(?: (?:code|number))?|passcode|key ?pad|lock ?box|(?:door|gate|alarm|garage|entry|entrance|access|security|safe|lock|locker|building|lobby|sim|voicemail) (?:pin|code)|code (?:for|to|of) (?:the|my|our) (?:door|gate|alarm|garage|safe|building|lobby))(?:\s+(?:is|was|for|to)\b[^.\n\d{]{0,20})?\s*[:=#]?\s*#?\d{4,8}\b|(?<![\w#])\d{4,8}#(?!\w)/i,
  /(?<![\d-])(?!000|666|9)\d{3}-\d{2}-\d{4}(?![\d-])/,
  /\b(?:account|acct|routing|member(?:ship)?|policy|passport|licen[cs]e|social security|insurance)\s*(?:id|no\.?|nr\.?|number|#)?\s*(?:is|:|=|#)?\s*[A-Z]{0,3}\d{6,}\b/i,
];
/** The check digit every payment card has. */
const isCard = (s: string) => { const d = s.replace(/\D/g, ""); return d.length >= 13 && d.length <= 19 && [...d].reverse().reduce((n, c, i) => n + (i % 2 ? (+c * 2 > 9 ? +c * 2 - 9 : +c * 2) : +c), 0) % 10 === 0; };
/** The check digits every IBAN has. */
const isIban = (s: string) => { const c = s.replace(/\s/g, ""); return c.length >= 15 && c.length <= 34 && [...c.slice(4) + c.slice(0, 4)].reduce((n, ch) => { const v = parseInt(ch, 36); return (n * (v > 9 ? 100 : 10) + v) % 97; }, 0) === 1; };
export const isSecret = (s: string): boolean =>
  containsCredential(s) || redactRecord(s, []) !== s || SECRETS.some((re) => re.test(s)) || /\b(?:\d{4}[ -]){3}\d{4}\b/.test(s)
  || [...s.matchAll(/(?<![\d/.=-])(?:\d{16}|3[47]\d{2}[ -]?\d{6}[ -]?\d{5})(?![\d-])/g)].some((m) => isCard(m[0])) || [...s.matchAll(/\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?\b/g)].some((m) => isIban(m[0]));
