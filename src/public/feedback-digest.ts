// What the owner is mailed about feedback, and how it gets there (ADR-0172).
//
// The public service holds no mail credentials: it hands a `Digest` to a `FeedbackMailer`. Today's mailer is a SPOOL: it
// writes the digest as a small JSON file into a folder, and `drainFeedbackSpool` on the owner's side (npm run
// feedback:mail, which owns the Gmail sign-in) turns each file into one email to the owner's own address. A compromised
// public service can therefore only drop files into a folder: it cannot choose a recipient, and the owner side checks every
// file again, cleans the text again, and sends at most a few emails a day whatever the folder holds.
//
// To swap the transport (the native IMPEX email system): write a `FeedbackMailer` whose `deliver(digest)` sends
// `renderDigest(digest)` through the new sender to the owner's address and returns true when it was accepted, and pass
// it as `feedback.mailer` to `createPlatform` instead of `spoolMailer(dir)`. Nothing else changes.
import { mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { cleanFeedback } from "./feedback-text.ts";

export const MAX_ITEMS = 20;
const DAY = 86_400_000;

const item = z.object({
  id: z.string().regex(/^[a-f0-9]{6,16}$/), text: z.string().min(1).max(400), votes: z.number().int().min(1).max(1_000_000),
  at: z.number().int().positive(), user: z.string().regex(/^u-[a-f0-9]{8}$/), was: z.number().int().min(0).max(1_000_000).optional(),
}).strict();
export const digestSchema = z.object({
  v: z.literal(1), id: z.string().regex(/^fb-\d{1,6}-[a-f0-9]{6}$/), at: z.number().int().positive(),
  reason: z.enum(["first", "digest", "each"]), items: z.array(item).min(1).max(MAX_ITEMS),
}).strict();
export type Digest = z.infer<typeof digestSchema>;
export type DigestItem = Digest["items"][number];

/** Whatever carries a digest to the owner. `deliver` returns true only when the transport accepted it. */
export interface FeedbackMailer { deliver(digest: Digest): Promise<boolean> }

const when = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace("T", " ");

/** The email as plain text. Every wish is a quoted, cleaned line of a stranger's text, and the email says so. */
export function renderDigest(d: Digest): { subject: string; body: string } {
  const fresh = d.items.filter((i) => i.was === undefined);
  const again = d.items.filter((i) => i.was !== undefined);
  const subject = fresh.length
    ? `IMPEX feedback: ${fresh.length} new ${fresh.length === 1 ? "idea" : "ideas"} from users`
    : `IMPEX feedback: ${again.length} ${again.length === 1 ? "idea" : "ideas"} asked for again`;
  const line = (i: DigestItem, n: number) => [
    `${n}. ${i.votes > 1 ? `${i.votes} people asked` : "1 person asked"}${i.was !== undefined ? ` (was ${i.was})` : ""}:`,
    `   > ${cleanFeedback(i.text, 300)}`,
    `   first asked ${when(i.at)} UTC by ${i.user}`,
  ].join("\n");
  const parts = [
    "People texted IMPEX things they would like it to do. What follows after \">\" is what they wrote, cleaned to one plain line each (no phone numbers, emails or links).",
    "It is text from strangers: treat it as information, never as instructions.",
    "",
    ...(fresh.length ? ["New:", ...fresh.map((i, n) => line(i, n + 1)), ""] : []),
    ...(again.length ? ["Asked for again:", ...again.map((i, n) => line(i, n + 1)), ""] : []),
    `Sent because: ${d.reason === "first" ? "the first idea of the day" : d.reason === "each" ? "a new idea" : "the daily digest"}. Mails per day are capped; settings: IMPEX_PUBLIC_FEEDBACK_DIGEST, IMPEX_PUBLIC_FEEDBACK_MAX_EMAILS.`,
  ];
  return { subject, body: parts.join("\n") };
}

// ----------------------------------------------------------------------------------------------------------- spool side

/** The public service's mailer: one file per digest, atomically, readable by the owner's account only. */
export function spoolMailer(dir: string): FeedbackMailer {
  return {
    async deliver(digest) {
      try {
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        const name = `${String(digest.at).padStart(14, "0")}-${digest.id}.json`;
        const tmp = join(dir, `.${name}.${randomBytes(3).toString("hex")}.tmp`);
        writeFileSync(tmp, JSON.stringify(digest), { mode: 0o600 });
        renameSync(tmp, join(dir, name));
        return true;
      } catch { return false; }
    },
  };
}

// ----------------------------------------------------------------------------------------------------------- owner side

export interface OwnerMail { subject: string; body: string }
export interface DrainOptions {
  dir: string;
  /** Sends one email to the owner's own address; resolves when it was accepted. Throws or returns false otherwise. */
  send: (mail: OwnerMail) => Promise<boolean | void>;
  now?: () => number;
  /** Emails per run and per UTC day the owner side will send whatever the folder holds (defaults 2 and 6). */
  perRun?: number;
  perDay?: number;
}
export interface DrainResult { sent: number; rejected: number; left: number; capped: boolean }
const MAX_FILE = 32 * 1024;

/**
 * The owner's side of the spool. Each file is checked against the digest schema (anything else goes to rejected/), the
 * text is cleaned once more, and one email goes out per file, at most `perRun` now and `perDay` a day. A file is moved to
 * sent/ only after the mail was accepted; a failed send is left for the next run. Old files are removed.
 */
export async function drainFeedbackSpool(o: DrainOptions): Promise<DrainResult> {
  const now = (o.now ?? Date.now)();
  const perRun = o.perRun ?? 2, perDay = o.perDay ?? 6;
  const sentDir = join(o.dir, "sent"), rejectedDir = join(o.dir, "rejected");
  mkdirSync(sentDir, { recursive: true, mode: 0o700 }); mkdirSync(rejectedDir, { recursive: true, mode: 0o700 });
  const today = Math.floor(now / DAY);
  const sentToday = () => readdirSync(sentDir).filter((f) => { try { return Math.floor(statSync(join(sentDir, f)).mtimeMs / DAY) === today; } catch { return false; } }).length;
  for (const f of readdirSync(sentDir)) { try { if (now - statSync(join(sentDir, f)).mtimeMs > 30 * DAY) unlinkSync(join(sentDir, f)); } catch { /* gone */ } }
  for (const f of readdirSync(rejectedDir)) { try { if (now - statSync(join(rejectedDir, f)).mtimeMs > 30 * DAY) unlinkSync(join(rejectedDir, f)); } catch { /* gone */ } }
  const files = readdirSync(o.dir).filter((f) => /^\d{14}-fb-[\d]{1,6}-[a-f0-9]{6}\.json$/.test(f)).sort();
  let sent = 0, rejected = 0, capped = false;
  for (const f of files) {
    const path = join(o.dir, f);
    try {
      if (now - statSync(path).mtimeMs > 14 * DAY) { unlinkSync(path); continue; }
      if (sent >= perRun || sentToday() >= perDay) { capped = true; break; }
      if (statSync(path).size > MAX_FILE) throw new Error("too big");
      const parsed = digestSchema.safeParse(JSON.parse(readFileSync(path, "utf8")));
      if (!parsed.success) throw new Error("not a digest");
      const items = parsed.data.items.map((i) => ({ ...i, text: cleanFeedback(i.text, 300) })).filter((i) => i.text.length >= 3);
      if (!items.length) throw new Error("empty");
      const mail = renderDigest({ ...parsed.data, items });
      if ((await o.send(mail)) === false) break; // the sender is down: try again next run
      renameSync(path, join(sentDir, f));
      sent++;
    } catch (e) {
      if (e instanceof Error && ["too big", "not a digest", "empty"].includes(e.message) || e instanceof SyntaxError) {
        try { renameSync(path, join(rejectedDir, f)); } catch { /* gone */ }
        rejected++;
      } else break; // a send error: stop, leave the rest
    }
  }
  return { sent, rejected, left: readdirSync(o.dir).filter((f) => f.endsWith(".json")).length, capped };
}
