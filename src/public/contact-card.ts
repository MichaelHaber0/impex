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
  /** The logo: PNG bytes (square, transparent, 256 px and under 100 KB keeps the card small). Without it the card has no picture. */
  photo?: Buffer;
  /** Optional poster/banner: JPEG bytes, sent as a second attachment after the card. A vCard cannot carry a Contact Poster
   *  (iOS shows a poster only from the person's own Name and Photo Sharing), so this is a picture the user may choose
   *  as the contact's photo or poster by hand. Off unless set. */
  poster?: Buffer;
  /** The sentence sent with the card. Plain text, no links needed. */
  intro?: string;
}

export interface ContactCardFile { name: string; mime: string; bytes: Buffer }

const PHONE = /^\+[1-9]\d{6,14}$/;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff]);
const PHOTO_MAX = 150 * 1024;
const POSTER_MAX = 400 * 1024;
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

/** The poster as a file to attach, or undefined when none is set or it is not a JPEG of a sensible size. */
export function contactPosterFile(options: ContactCardOptions): ContactCardFile | undefined {
  const poster = options.poster;
  if (!poster || poster.length > POSTER_MAX || !poster.subarray(0, 3).equals(JPEG)) return undefined;
  return { name: "IMPEX-poster.jpg", mime: "image/jpeg", bytes: poster };
}

function webFile(name: string): Buffer | undefined {
  try { return readFileSync(new URL(`./web/${name}`, import.meta.url)); } catch { return undefined; }
}

/** IMPEX's own card settings: the transparent 256 px mascot as the picture (read once from the web folder next to this
 *  file; the older opaque app icon if that file is missing). `poster: true` also attaches the portrait poster after the card. */
export function defaultContactCard(options: Pick<ContactCardOptions, "url" | "note" | "intro"> & { poster?: boolean } = {}): ContactCardOptions {
  const { poster: withPoster, ...rest } = options;
  const photo = webFile("contact-photo.png") ?? webFile("apple-touch-icon.png");
  const poster = withPoster ? webFile("contact-poster.jpg") : undefined;
  return { name: "IMPEX", org: "IMPEX", note: "Your AI assistant in iMessage.", ...(photo ? { photo } : {}), ...(poster ? { poster } : {}), ...rest };
}
