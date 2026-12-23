// The record of one conversation (ADR-0185): what came in, what IMPEX did, what went out, and what went wrong, one JSON
// line per event. Written by the chat hub (the owner's own chats) and, metadata only, by the public iMessage line.
// Nothing here is sent anywhere: the files stay in IMPEX's data folder, and every text in them has been through the
// logger's redaction and `scrubContacts` before it is written.
import { z } from "zod";

/** `owner`: Michael's own chat, so redacted text is kept. `metadata`: anyone else, lengths, tool names and outcomes only. */
export type Level = "owner" | "metadata";

const Step = z.object({
  tool: z.string().max(80),
  ok: z.boolean(),
  /** The governor or the user refused it. */
  denied: z.boolean().optional(),
  /** Michael was asked and said this. */
  approved: z.boolean().optional(),
  risk: z.enum(["read_only", "reversible", "consequential"]).optional(),
  /** An action that may or may not have happened. */
  unknown: z.boolean().optional(),
  /** Refused for its input before it acted. */
  rejected: z.boolean().optional(),
  errorClass: z.enum(["transient", "ambiguous", "auth", "invalid", "permanent"]).optional(),
  ms: z.number().int().min(0).optional(),
  /** The failure's own words, redacted and cut (owner level only). */
  error: z.string().max(240).optional(),
}).strict();
export type StepSummary = z.infer<typeof Step>;

export const EventSchema = z.object({
  t: z.enum([
    "start", // first line of a conversation file
    "in", // a message arrived
    "task", // a request was handled (reply made)
    "reply_empty", // nothing was said back
    "send_failed", // a reply could not be sent
    "undelivered", // a reply the line took: `outcome` "failed" (known not to have arrived) or "unconfirmed" (nobody knows, E-1305)
    "timeout", "stopped", "error", // a request ended without a reply
    "approval", // IMPEX asked and was answered or not
    "restart_cut", // IMPEX restarted while requests were open
    "control", // a command (/new, /stop, ...)
    "truncated", // the file hit its size cap
  ]),
  at: z.string(),
  /** Message or reply length in characters. */
  len: z.number().int().min(0).optional(),
  files: z.number().int().min(0).optional(),
  /** Redacted text, owner level only, at most 400 characters. */
  text: z.string().max(400).optional(),
  ms: z.number().int().min(0).optional(),
  status: z.string().max(40).optional(),
  steps: z.array(Step).max(60).optional(),
  notices: z.array(z.string().max(240)).max(12).optional(),
  incomplete: z.array(z.string().max(120)).max(8).optional(),
  models: z.array(z.string().max(80)).max(6).optional(),
  tool: z.string().max(80).optional(),
  outcome: z.string().max(40).optional(),
  count: z.number().int().min(0).optional(),
  detail: z.string().max(240).optional(),
  // start
  id: z.string().max(80).optional(),
  channel: z.string().max(24).optional(),
  who: z.string().max(24).optional(),
  level: z.enum(["owner", "metadata"]).optional(),
}).strict();
export type SessionEvent = z.infer<typeof EventSchema>;
/** What a caller gives: `at` is stamped by the recorder. */
export type EventInput = Omit<SessionEvent, "at">;

/** Emails, phone numbers and long digit runs (cards, accounts) of other people, replaced by a mark. */
export function scrubContacts(text: string): string {
  return text
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "[email]")
    .replace(/(?<![\w.])\+?\d[\d\s().-]{7,}\d(?![\w])/g, (m) => (/^\d{4}-\d{2}-\d{2}/.test(m) ? m : "[number]"));
}

/** A text as it may be kept: credentials redacted, contacts masked, one line, cut. */
export function keepText(text: string, redact: (s: string) => string, max = 400): string {
  // Cut and flattened first: the patterns below then run on a short single line (linear time on pasted text).
  return scrubContacts(redact(text.slice(0, 6000)).replace(/\s+/g, " ").trim()).slice(0, max);
}
