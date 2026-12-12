// Pairing payloads (ADR-0186): what a scanned QR code, a pasted link or a one-time setup address can carry.
//   impex-observe://connect?k=api&p=canvas&h=school.instructure.com&t=TOKEN
//   impex-observe://connect?k=feed&u=https://example.com/calendar.ics
//   impex-observe://connect?k=imap&s=imap.example.com&a=me@example.com&w=APP_PASSWORD
//   https://<impex address>/connect/observe?id=<one-time id>      (the link IMPEX itself shows as a QR code)
// Parsing only reads text: nothing here connects to anything. A payload with a secret in it is as sensitive as the secret:
// it is read from the scan on the user's own device, never logged, and never echoed back in an error.
import { z } from "zod";

export const KINDS = ["api", "feed", "imap", "page", "webhook"] as const;
export type ObserverKind = (typeof KINDS)[number];

/** The values one connection is made from, whichever way they arrived. Every field is plain text, bounded. */
export const pairingFields = z.object({
  kind: z.enum(KINDS).optional(),
  preset: z.string().trim().max(40).optional(),
  host: z.string().trim().max(253).optional(),
  name: z.string().trim().max(40).optional(),
  token: z.string().trim().max(8192).optional(),
  url: z.string().trim().max(2048).optional(),
  header: z.string().trim().max(80).optional(),
  imapServer: z.string().trim().max(253).optional(),
  imapUser: z.string().trim().max(254).optional(),
  imapPassword: z.string().max(1024).optional(),
  mailbox: z.string().trim().max(100).optional(),
}).strict();
export type PairingFields = z.infer<typeof pairingFields>;

const SHORT: Record<string, keyof PairingFields> = { k: "kind", p: "preset", h: "host", n: "name", t: "token", u: "url", g: "header", s: "imapServer", a: "imapUser", w: "imapPassword", m: "mailbox" };
export const PAIRING_SCHEME = "impex-observe:";

/** The fields in a scanned or pasted payload. A bare setup link gives `{ link }` (its one-time id) instead. */
export function parsePairing(text: string): { fields: PairingFields } | { link: { id: string; origin: string } } {
  const raw = text.trim();
  if (!raw || raw.length > 12_000) throw new Error("That QR code or link is empty or too long to be an IMPEX pairing code.");
  const url = URL.parse(raw);
  if (!url) throw new Error("That is not an IMPEX pairing code.");
  if (url.protocol === "https:" || url.protocol === "http:") {
    const id = url.searchParams.get("id");
    if (url.pathname === "/connect/observe" && id && /^[A-Za-z0-9_-]{20,64}$/.test(id)) return { link: { id, origin: url.origin } };
    throw new Error("That address is not an IMPEX pairing link.");
  }
  if (url.protocol !== PAIRING_SCHEME) throw new Error("That is not an IMPEX pairing code.");
  const found: Record<string, string> = {};
  for (const [k, v] of url.searchParams) {
    const field = SHORT[k];
    // An unknown key is refused rather than ignored: a code that says more than IMPEX understands is not applied halfway.
    if (!field) throw new Error(`The pairing code has a field IMPEX does not know ("${k.slice(0, 12)}").`);
    if (field in found) throw new Error(`The pairing code names "${field}" twice.`);
    found[field] = v;
  }
  const parsed = pairingFields.safeParse(found);
  if (!parsed.success) throw new Error(`The pairing code is not valid: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  return { fields: parsed.data };
}

/** The payload for a connection, for the user to turn into a QR code on another device. */
export function buildPairing(fields: PairingFields): string {
  const params = new URLSearchParams();
  for (const [short, field] of Object.entries(SHORT)) {
    const v = fields[field];
    if (v) params.set(short, v);
  }
  return `${PAIRING_SCHEME}//connect?${params.toString()}`;
}
