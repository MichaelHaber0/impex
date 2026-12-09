// The IMPEX contact card (a vCard 3.0 file) for the public iMessage line. Sent once, in the chat, as an attachment: iOS
// shows it as a contact bubble and "Add to Contacts" saves IMPEX with its name, number, logo and website, so a new
// user does not have to type the number into Contacts. Built here, on the server, from the line the person was
// actually given (a shared line's number differs per assignment). No network, no stored data, $0.
import { readFileSync } from "node:fs";

export interface ContactCardOptions {
  /** Display name on the card. */
  name?: string;
  /** Company line. */
  org?: string;
  /** Website on the card; HTTPS only, anything else is left out. */
  url?: string;
  /** A one-line note shown on the card. */
  note?: string;
  /** The logo: PNG bytes (square, under 100 KB keeps the card small). Without it the card has no picture. */
  photo?: Buffer;
  /** The sentence sent with the card. Plain text, no links needed. */
  intro?: string;
}

export interface ContactCardFile { name: string; mime: string; bytes: Buffer }

const PHONE = /^\+[1-9]\d{6,14}$/;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PHOTO_MAX = 150 * 1024;
export const DEFAULT_INTRO = "Tap the card below, then Add to Contacts, so IMPEX is saved in your phone.";

/** A text value for a vCard line: no control characters, and `\`, `;`, `,` and line breaks escaped as RFC 2426 says. */
function text(value: string, max: number): string {
  return value.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").replace(/\r\n|\r|\n/g, " ").trim().slice(0, max)
    .replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,");
}

/** Folds a line to at most 75 octets (RFC 2426): continuation lines begin with one space; never splits a UTF-8 character. */
function fold(line: string): string {
  const out: string[] = [];
  let current = "", size = 0, limit = 75;
  for (const ch of line) {
    const bytes = Buffer.byteLength(ch);
    if (size + bytes > limit) { out.push(current); current = " "; size = 1; limit = 75; }
    current += ch; size += bytes;
  }
  out.push(current);
  return out.join("\r\n");
}

/** The vCard text for the line `phone` (international format). Throws on a number that is not one. */
export function buildVCard(phone: string, options: ContactCardOptions = {}): string {
  if (!PHONE.test(phone)) throw new Error("The contact card needs the line's number in international format.");
  const name = text(options.name ?? "IMPEX", 80) || "IMPEX";
  const lines = ["BEGIN:VCARD", "VERSION:3.0", `N:${name};;;;`, `FN:${name}`];
  const org = options.org === undefined ? undefined : text(options.org, 80);
  if (org) lines.push(`ORG:${org}`);
  lines.push(`TEL;TYPE=CELL,VOICE,pref:${phone}`);
  if (options.url) {
    try {
      const url = new URL(options.url);
      if (url.protocol === "https:" && !url.username && !url.password) lines.push(`URL:${url.href}`);
    } catch { /* not a URL: left out */ }
  }
  const note = options.note ? text(options.note, 200) : "";
  if (note) lines.push(`NOTE:${note}`);
  const photo = options.photo;
  if (photo && photo.length <= PHOTO_MAX && photo.subarray(0, 8).equals(PNG)) lines.push(`PHOTO;ENCODING=b;TYPE=PNG:${photo.toString("base64")}`);
  lines.push("END:VCARD");
  return lines.map(fold).join("\r\n") + "\r\n";
}

/** The card as a file to attach. */
export function contactCardFile(phone: string, options: ContactCardOptions = {}): ContactCardFile {
  return { name: "IMPEX.vcf", mime: "text/vcard", bytes: Buffer.from(buildVCard(phone, options), "utf8") };
}

/** IMPEX's own card settings: the site's own app icon as the picture (read once from the web folder next to this file). */
export function defaultContactCard(options: Pick<ContactCardOptions, "url" | "note" | "intro"> = {}): ContactCardOptions {
  let photo: Buffer | undefined;
  try { photo = readFileSync(new URL("./web/apple-touch-icon.png", import.meta.url)); } catch { /* the card still works without a picture */ }
  return { name: "IMPEX", org: "IMPEX", note: "Your AI assistant in iMessage.", ...(photo ? { photo } : {}), ...options };
}
