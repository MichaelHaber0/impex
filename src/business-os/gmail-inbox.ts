// A business's own Gmail mailbox as the support inbox (ADR-0091): it reads one label in fixed time windows and answers
// in the same thread, only after checking that the signed-in account is the business's address, that the message
// passed DMARC for its sender's domain, and that nobody has written in the thread since. Customer replies are not sent
// on Saturday in the business's time zone. Moved here from the retired Saunders outreach engines (ADR-0108).
import { z } from "zod";
import type { GmailClient, Mail } from "../email/gmail.ts";
import { ProviderError, retryAfter } from "./errors.ts";
import { NotSent, Unsendable } from "./support.ts";

/** One message as the mailbox sees it: who wrote, in which thread, and whether the sender's domain vouched for it. */
export type GmailMessage = { id: string; thread: string; email: string; text: string; authenticated: boolean; receivedAt: number };
type Page<T> = { next: string | undefined; records: T[] };

const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";
const timed = () => AbortSignal.timeout(15_000);
const gmailPage = z.object({ messages: z.array(z.object({ id: z.string() })).default([]), nextPageToken: z.string().optional() });
const gmailCursor = z.object({ start: z.number(), end: z.number().optional(), token: z.string().optional() });
const threadIds = z.object({ messages: z.array(z.object({ id: z.string() })) });
const emailPattern = z.email();

async function getJson<T>(fetcher: typeof fetch, url: string, schema: z.ZodType<T>, token: string): Promise<T> {
  const response = await fetcher(url, { method: "GET", headers: { accept: "application/json", authorization: "Bearer " + token }, redirect: "error", signal: timed() });
  if (!response.ok) throw new ProviderError("Gmail", response.status, retryAfter(response));
  return schema.parse(await response.json());
}

function sender(from: string) {
  const match = /^[^<>]*<([^<>]+)>$/.exec(from.trim());
  const email = (match?.[1] ?? from.trim())?.toLowerCase();
  return emailPattern.safeParse(email).success ? email : undefined;
}

function gmailAuthenticated(message: Mail, email: string) {
  const auth = message.authResults?.replace(/\r?\n[ \t]+/g, " ") ?? "";
  const domain = email.split("@")[1];
  const passed = auth.split(";").find((item) => /^\s*dmarc=pass\b/i.test(item));
  return /^mx\.google\.com\s*;/i.test(auth) && /\bheader\.from=([a-z0-9.-]+)/i.exec(passed ?? "")?.[1]?.toLowerCase() === domain;
}

/** Sunday through Friday in the business's time zone. */
export function isReplyDay(now: number, timeZone = "America/New_York"): boolean {
  return new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short" }).format(new Date(now)) !== "Sat";
}

export function gmailThreadInbox(client: Pick<GmailClient, "token" | "read" | "send" | "profile">, options: { label: string; address: string; startAt: number; timeZone?: string }, fetcher = fetch, now = Date.now) {
  const authorize = async () => {
    const profile = await client.profile(timed());
    if (profile.emailAddress.toLowerCase() !== options.address.toLowerCase()) throw new Error("Gmail account does not match the business's mailbox");
  };
  const isLatest = async (thread: string, id: string) => {
    await authorize();
    const data = await getJson(fetcher, GMAIL + "/threads/" + encodeURIComponent(thread) + "?format=minimal", threadIds, await client.token(timed()));
    return data.messages.at(-1)?.id === id;
  };
  return {
    async pull(previous: string | undefined): Promise<Page<GmailMessage>> {
      await authorize();
      const state = previous ? gmailCursor.parse(JSON.parse(previous)) : { start: Math.floor(options.startAt / 1000) };
      const end = state.end ?? Math.floor(now() / 1000);
      if (state.start >= end) return { next: previous, records: [] };
      const params = new URLSearchParams({ q: "after:" + (state.start - 1) + " before:" + end, labelIds: options.label, maxResults: "25" });
      if (state.token) params.set("pageToken", state.token);
      const page = await getJson(fetcher, GMAIL + "/messages?" + params, gmailPage, await client.token(timed()));
      const records: GmailMessage[] = [];
      // Gmail returns newest first. Fetch the whole fixed time window before advancing the checkpoint.
      const messages = await Promise.all(page.messages.map(({ id }) => client.read(id, timed())));
      for (const message of messages) {
        const email = sender(message.from);
        if (!email || email === options.address.toLowerCase() || message.automated || message.labels.some((label) => ["SPAM", "TRASH", "SENT", "DRAFT"].includes(label))) continue;
        records.push({ id: message.id, thread: message.threadId, email, text: message.text, authenticated: gmailAuthenticated(message, email), receivedAt: message.receivedAt ?? 0 });
      }
      records.sort((a, b) => a.receivedAt - b.receivedAt);
      return { next: JSON.stringify(page.nextPageToken ? { start: state.start, end, token: page.nextPageToken } : { start: end }), records };
    },
    isLatest,
    /** Sends the answer in the thread. Unsendable: the thread cannot be identified with certainty; NotSent: not today. */
    async reply(message: GmailMessage, body: string, expectedLatest = message.id): Promise<string> {
      await authorize();
      const original = await client.read(message.id, timed());
      if (original.threadId !== message.thread || sender(original.from) !== message.email || !gmailAuthenticated(original, message.email) || !original.messageId || !original.labels.includes(options.label) || !await isLatest(message.thread, expectedLatest)) throw new Unsendable("Cannot safely identify the Gmail thread");
      if (!isReplyDay(now(), options.timeZone)) throw new NotSent("Saturday sending hold");
      const sent = await client.send({
        to: message.email, subject: /^Re:/i.test(original.subject) ? original.subject : "Re: " + original.subject,
        body, replyTo: { threadId: message.thread, messageId: original.messageId, ...(original.references ? { references: original.references } : {}) },
      }, timed());
      return sent.id;
    },
  };
}
