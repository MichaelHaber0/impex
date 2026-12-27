// Contacts out of a file of his phone, Google or Outlook, and back into one (ADR-0434). A card file (.vcf, versions 2.1 to 4.0) or a
// table with a header row (.csv). Pure code: what is known already and what is kept is decided in contact-import.ts.
import { fold, escaped } from "../shared/cards.ts";
import { parseYearDay, type YearDay } from "../shared/people-dates.ts";
import { containsCredential } from "../shared/logger.ts";
import { parseCsv } from "../tools/builtin/data.ts";

export interface FileContact { name: string; kind: "person" | "company"; emails: string[]; phones: string[]; company?: string; role?: string; tags: string[]; note?: string; birthday?: YearDay }
/** `nameless`: cards or rows without anybody's name; `lost`: fields left out, by reason. */
export interface ReadContacts { contacts: FileContact[]; nameless: number; lost: string[] }

const MOST = 20_000, EACH = 10;
const clean = (v: string, max: number): string => v.normalize("NFC").replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, " ").replace(/ {2,}/g, " ").trim().slice(0, max);
const line = (v: string, max: number): string => clean(v.replace(/\n/g, " "), max);
const isMail = (v: string): boolean => v.length <= 200 && /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;.]+$/.test(v);
const isPhone = (v: string): boolean => { const n = v.replace(/\D/g, "").length; return n >= 3 && n <= 17 && /^[+(]?[\d\s().\-/*#+]+(?:\s*(?:;?ext=?|x|ext\.?)\s*\d+)?$/i.test(v); };
const each = (all: readonly string[]): string[] => { const seen = new Map<string, string>(); for (const v of all) if (!seen.has(v.toLowerCase())) seen.set(v.toLowerCase(), v); return [...seen.values()].slice(0, EACH); };

/** One contact out of the raw fields, or undefined when nobody's name is in them. */
function made(raw: { name: string; emails: string[]; phones: string[]; company?: string | undefined; role?: string | undefined; tags: string[]; note?: string | undefined; birthday?: string | undefined; isCompany?: boolean }, lost: Map<string, number>): FileContact | undefined {
  const count = (why: string) => lost.set(why, (lost.get(why) ?? 0) + 1), company = line(raw.company ?? "", 150), name = line(raw.name, 150) || company;
  if (!name) return undefined;
  const emails = raw.emails.map((e) => line(e, 300).replace(/^mailto:/i, "")).filter(Boolean), phones = raw.phones.map((p) => line(p, 60).replace(/^tel:/i, "")).filter(Boolean);
  for (const e of emails) if (!isMail(e)) count("an email address that is none");
  for (const p of phones) if (!isPhone(p)) count("a phone number that is none");
  const note = clean(raw.note ?? "", 1_000), secret = note !== "" && holdsSecret(note);
  if (secret) count("a note that looks like a password or a card number");
  const birthday = raw.birthday?.trim() ? parseYearDay(raw.birthday.replace(/^(\d{4})(\d\d)(\d\d)(?:T.*)?$/, "$1-$2-$3").replace(/^--(\d\d)(\d\d)$/, "--$1-$2")) : undefined;
  if (raw.birthday?.trim() && !birthday && !/^0+[/-]0+[/-]0+$/.test(raw.birthday.trim())) count("a birthday in a form I can't read");
  const isCompany = raw.isCompany || (!line(raw.name, 150) && company !== ""), role = line(raw.role ?? "", 100);
  return {
    name, kind: isCompany ? "company" : "person", emails: each(emails.filter(isMail)), phones: each(phones.filter(isPhone)), tags: each(raw.tags.map((t) => line(t, 40)).filter(Boolean)),
    ...(company && !isCompany ? { company } : {}), ...(role ? { role } : {}), ...(note && !secret ? { note } : {}), ...(birthday ? { birthday } : {}),
  };
}
/** A password, a key, or the number of a payment card (its check digit fits). */
function holdsSecret(text: string): boolean {
  if (containsCredential(text) || /\b(?:cvv|cvc|pin(?: ?code)?|pass(?:word|code)|social security|ssn)\b\W{0,3}(?:is\W{0,3})?[^\s]*\d/i.test(text)) return true;
  return [...text.matchAll(/(?<![\d+])\d(?:[ -]?\d){12,18}(?!\d)/g)].some((m) => {
    const d = m[0].replace(/\D/g, "");
    return [...d].reverse().reduce((sum, c, i) => { const n = Number(c) * (i % 2 ? 2 : 1); return sum + (n > 9 ? n - 9 : n); }, 0) % 10 === 0;
  });
}

// ---- cards

/** The lines of a card file: folded ones joined, also the way quoted-printable breaks them. */
function* linesOf(text: string): Generator<string, void> {
  // In parts, joined once: a line broken a million times took minutes, and IMPEX is one thread.
  let held: string[] | undefined, soft = false, quoted = false;
  for (const raw of text.split(/\r\n|\n|\r/)) {
    if (held && soft) { held[held.length - 1] = held.at(-1)!.slice(0, -1); held.push(raw); }
    else if (held && /^[ \t]/.test(raw)) { held.push(raw.slice(1)); continue; }
    else { if (held) yield held.join(""); held = [raw]; quoted = /^[^:]{0,200}quoted-printable/i.test(raw); }
    soft = quoted && raw.endsWith("=");
  }
  if (held) yield held.join("");
}
const unescaped = (v: string): string => v.replace(/\\([nN\\;,:])/g, (_, c: string) => (c === "n" || c === "N" ? "\n" : c));
/** Parts of a value at the signs that are not escaped. */
const splitAt = (v: string, sign: ";" | ","): string[] => { const out = [""]; for (let i = 0; i < v.length; i++) { if (v[i] === "\\" && i + 1 < v.length) out[out.length - 1] += v[i]! + v[++i]!; else if (v[i] === sign) out.push(""); else out[out.length - 1] += v[i]!; } return out.map(unescaped); };
function quotedPrintable(v: string, charset: string): string | undefined {
  const bytes: number[] = [];
  for (let i = 0; i < v.length; i++) {
    const hex = v[i] === "=" ? /^[0-9a-f]{2}/i.exec(v.slice(i + 1, i + 3)) : null;
    if (hex) { bytes.push(parseInt(hex[0], 16)); i += 2; } else bytes.push(...Buffer.from(v[i]!));
  }
  try { return new TextDecoder(charset, { fatal: true }).decode(Uint8Array.from(bytes)); } catch { return undefined; }
}

function readCards(text: string): ReadContacts {
  const contacts: FileContact[] = [], lost = new Map<string, number>();
  let nameless = 0, card: { fn: string; n: string; org: string; title: string; note: string; bday: string; emails: string[]; phones: string[]; tags: string[]; company: boolean } | undefined, depth = 0;
  for (const l of linesOf(text)) {
    let at = 0;
    for (let quoted = false; at < l.length && (quoted || l[at] !== ":"); at++) if (l[at] === '"') quoted = !quoted;
    if (at === l.length) at = l.indexOf(":");
    if (at < 1) continue;
    const [prop = "", ...params] = l.slice(0, at).split(";"), key = prop.replace(/^[^.]*\./, "").trim().toUpperCase(), raw = l.slice(at + 1);
    if (key === "BEGIN" && /^vcard$/i.test(raw.trim())) { if (depth++ === 0) card = { fn: "", n: "", org: "", title: "", note: "", bday: "", emails: [], phones: [], tags: [], company: false }; continue; }
    if (key === "END" && /^vcard$/i.test(raw.trim())) {
      if (depth && --depth === 0 && card) {
        const c = made({ name: card.fn || card.n, emails: card.emails, phones: card.phones, company: card.org, role: card.title, tags: card.tags, note: card.note, birthday: card.bday, isCompany: card.company }, lost);
        if (c) contacts.push(c); else nameless++;
        card = undefined;
        if (contacts.length > MOST) throw new Error(`it holds more than ${MOST.toLocaleString("en-US")} contacts`);
      }
      continue;
    }
    if (!card || depth !== 1 || !/^(?:FN|N|ORG|TITLE|NOTE|BDAY|EMAIL|TEL|CATEGORIES|KIND|X-ABSHOWAS)$/.test(key)) continue;
    const how = params.join(";");
    if (/(?:^|;)(?:encoding=)?(?:b|base64)(?:;|$)/i.test(how)) { lost.set("a field in a form I can't read", (lost.get("a field in a form I can't read") ?? 0) + 1); continue; }
    const v = /quoted-printable/i.test(how) ? quotedPrintable(raw, /charset="?([\w-]+)/i.exec(how)?.[1] ?? "utf-8") : raw;
    if (v === undefined) { lost.set("a field in a form I can't read", (lost.get("a field in a form I can't read") ?? 0) + 1); continue; }
    if (key === "FN") card.fn ||= unescaped(v);
    else if (key === "N") { const [family = "", given = "", more = ""] = splitAt(v, ";"); card.n ||= [given, more, family].map((x) => x.trim()).filter(Boolean).join(" "); }
    else if (key === "ORG") card.org ||= splitAt(v, ";")[0]!;
    else if (key === "TITLE") card.title ||= unescaped(v);
    else if (key === "NOTE") { if (card.note.length < 2_000) card.note = [card.note, unescaped(v)].filter(Boolean).join("\n"); }
    else if (key === "BDAY") card.bday ||= v;
    else if (key === "EMAIL") card.emails.push(unescaped(v));
    else if (key === "TEL") card.phones.push(unescaped(v));
    else if (key === "CATEGORIES") card.tags.push(...splitAt(v, ","));
    else if (key === "KIND") card.company ||= /^org/i.test(v.trim());
    else card.company ||= /^company$/i.test(v.trim());
  }
  return { contacts, nameless, lost: said(lost) };
}
const said = (lost: ReadonlyMap<string, number>): string[] => [...lost].map(([why, n]) => `${why}${n > 1 ? ` (${n} times)` : ""}`);

// ---- tables

function readTable(text: string): ReadContacts {
  const rows = parseCsv(text).map((r) => r.map((c) => (c === null ? "" : String(c).replace(/^\uFEFF/, "").trim()))), head = (rows[0] ?? []).map((h) => h.toLowerCase());
  const one = (...names: string[]): number | undefined => { for (const n of names) { const i = head.indexOf(n); if (i >= 0) return i; } return undefined; };
  const all = (is: RegExp, not: RegExp): number[] => head.flatMap((h, i) => (is.test(h) && !not.test(h) ? [i] : []));
  const first = one("first name", "given name", "first", "firstname"), middle = one("middle name", "additional name"), last = one("last name", "family name", "surname", "last", "lastname"), full = one("name", "full name", "display name", "contact", "contact name", "file as");
  const company = one("organization name", "organization 1 - name", "company", "company name", "organization", "business"), role = one("organization title", "organization 1 - title", "job title", "title", "role");
  const emails = all(/\be-?mail\b/, /\b(?:type|label|display name|opt)\b/), phones = all(/\b(?:phone|mobile|cell|telephone|tel)\b/, /\b(?:type|label|fax|yomi)\b/);
  const birthday = one("birthday", "date of birth", "birth date"), notes = one("notes", "note", "comments"), tags = one("labels", "group membership", "categories", "tags", "tag");
  if ((first ?? last ?? full ?? company) === undefined || !(emails.length || phones.length || first !== undefined || full !== undefined)) throw new Error("its first row names no columns I know (First Name, Last Name, Phone, E-mail)");
  if (rows.length > MOST + 1) throw new Error(`it holds more than ${MOST.toLocaleString("en-US")} contacts`);
  const contacts: FileContact[] = [], lost = new Map<string, number>();
  let nameless = 0;
  for (const r of rows.slice(1)) {
    const at = (i: number | undefined) => (i === undefined ? "" : r[i] ?? ""), many = (is: readonly number[]) => is.flatMap((i) => at(i).split(":::")).map((x) => x.trim());
    const name = [at(first), at(middle), at(last)].filter(Boolean).join(" ") || at(full);
    const c = made({ name, emails: many(emails), phones: many(phones), company: at(company), role: at(role), note: at(notes), birthday: at(birthday), tags: at(tags).split(/:::|;/).map((t) => t.trim()).filter((t) => t && !t.startsWith("*")) }, lost);
    if (c) contacts.push(c); else nameless++;
  }
  return { contacts, nameless, lost: said(lost) };
}

/** What a file of contacts holds. Throws in words that go behind "I could not read it: ". */
export function readContacts(bytes: Buffer): ReadContacts {
  const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe;
  let text: string;
  try { text = new TextDecoder(utf16 ? "utf-16le" : "utf-8", { fatal: true }).decode(bytes); } catch { text = new TextDecoder("windows-1252").decode(bytes); }
  if (text.includes("\0")) throw new Error("it is no text file");
  if (!text.trim()) throw new Error("it is empty");
  return /^\uFEFF?\s*BEGIN:VCARD/i.test(text) ? readCards(text) : readTable(text);
}

// ---- and back

export interface ToFile { name: string; kind: "person" | "company"; emails: readonly string[]; phones: readonly string[]; company?: string | undefined; role?: string | undefined; tags: readonly string[]; birthday?: YearDay | undefined }
const pad = (n: number) => String(n).padStart(2, "0");

export function cardsOf(all: readonly ToFile[]): Buffer {
  const one = (v: string, max: number) => escaped(v, max).replaceAll("\\n", " ");
  return Buffer.from(all.flatMap((c) => {
    const [given = "", ...family] = c.name.split(/\s+/), b = c.birthday;
    return ["BEGIN:VCARD", "VERSION:3.0", c.kind === "company" ? "N:;;;;" : `N:${one(family.join(" "), 150)};${one(given, 150)};;;`, `FN:${one(c.name, 150)}`,
      ...(c.kind === "company" ? [`ORG:${one(c.name, 150)}`, "X-ABSHOWAS:COMPANY"] : c.company ? [`ORG:${one(c.company, 150)}`] : []), ...(c.role ? [`TITLE:${one(c.role, 100)}`] : []),
      ...c.phones.map((p) => `TEL;TYPE=CELL,VOICE:${one(p, 60)}`), ...c.emails.map((m) => `EMAIL;TYPE=INTERNET:${one(m, 200)}`),
      ...(c.tags.length ? [`CATEGORIES:${c.tags.map((t) => one(t, 40)).join(",")}`] : []), ...(b?.year !== undefined ? [`BDAY:${b.year}-${pad(b.month)}-${pad(b.day)}`] : b ? [`BDAY:--${pad(b.month)}-${pad(b.day)}`] : []), "END:VCARD"];
  }).map(fold).join("\r\n") + "\r\n", "utf8");
}
/** With the columns Google reads. A value that a table program would take for a formula is written as text. */
export function tableOf(all: readonly ToFile[]): Buffer {
  const most = (n: (c: ToFile) => number) => Math.max(1, ...all.map(n)), mails = most((c) => c.emails.length), phones = most((c) => c.phones.length);
  const cell = (v: string) => { const t = /^\s*=/.test(v) || (/^\s*[+\-@]/.test(v) && /\||[a-z][\w.]{0,40}\s{0,3}\(/i.test(v)) ? `'${v}` : v; return /[",\r\n']/.test(t) ? `"${t.replaceAll('"', '""')}"` : t; };
  const head = ["First Name", "Last Name", "Organization Name", "Organization Title", "Birthday", "Labels", ...Array.from({ length: mails }, (_, i) => `E-mail ${i + 1} - Value`), ...Array.from({ length: phones }, (_, i) => `Phone ${i + 1} - Value`)];
  const rows = all.map((c) => {
    const [given = "", ...family] = c.kind === "company" ? [] : c.name.split(/\s+/), b = c.birthday;
    return [given, family.join(" "), c.kind === "company" ? c.name : c.company ?? "", c.role ?? "", b ? `${b.year ?? "-"}-${pad(b.month)}-${pad(b.day)}` : "", c.tags.join(" ::: "), ...Array.from({ length: mails }, (_, i) => c.emails[i] ?? ""), ...Array.from({ length: phones }, (_, i) => c.phones[i] ?? "")];
  });
  return Buffer.from("\uFEFF" + [head, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n", "utf8");
}
