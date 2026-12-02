import { z } from "zod";
import { hashKey, isSalesSendDay } from "./sales.ts";
import type { GmailClient, Mail } from "../email/gmail.ts";
import { itemSchema, quoteSchema, type Ordering } from "./sales-dialog.ts";
import { consentSchema } from "./sales-qualification.ts";
import { outcomeSchema, ProviderError, SalesScheduleHold, SalesUnidentified, type Campaign, type Consents, type Inbox, type Marketing } from "./sales-operations.ts";
import { retryAfter } from "./sales-discovery.ts";

const timed = () => AbortSignal.timeout(15_000);
const sendId = z.number().int().positive();
const count = z.number().int().nonnegative();
const rawCampaign = z.object({
  id: sendId, status: z.string(), type: z.string(), modifiedAt: z.string(), name: z.string(),
  recipients: z.object({ lists: z.array(sendId).default([]), exclusionLists: z.array(sendId).default([]) }).passthrough(),
  statistics: z.object({ globalStats: z.object({
    sent: count.default(0), delivered: count.default(0), hardBounces: count.default(0), softBounces: count.default(0),
    complaints: count.default(0), unsubscriptions: count.default(0),
  }).optional() }).optional(),
}).passthrough();
const person = z.object({ email: z.email().transform((email) => email.toLowerCase()), emailBlacklisted: z.boolean(),
  listIds: z.array(sendId).default([]), listUnsubscribed: z.array(sendId).default([]) });
const flags = (contact: z.infer<typeof person>) => !contact.emailBlacklisted && contact.listUnsubscribed.length === 0;
const stringifyStable = (value: unknown): string => {
  if (Array.isArray(value)) return "[" + value.map(stringifyStable).join(",") + "]";
  if (value && typeof value === "object") return "{" + Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
    .map(([key, item]) => JSON.stringify(key) + ":" + stringifyStable(item)).join(",") + "}";
  return JSON.stringify(value);
};

async function jsonCall<T>(fetcher: typeof fetch, provider: string, url: string, schema: z.ZodType<T>, options: {
  method?: string; headers?: Record<string, string>; body?: unknown; allowMissing?: boolean;
} = {}): Promise<T | undefined> {
  const response = await fetcher(url, {
    method: options.method ?? "GET", headers: { accept: "application/json", ...options.headers, ...(options.body !== undefined ? { "content-type": "application/json" } : {}) },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    redirect: "error", signal: timed(),
  });
  if (response.status === 404 && options.allowMissing) return;
  if (!response.ok) throw new ProviderError(provider, response.status, retryAfter(response));
  return schema.parse(response.status === 204 ? undefined : await response.json());
}

export function brevoMarketing(apiKey: () => string, history: (email: string) => boolean, fetcher = fetch): Marketing {
  async function request<T>(route: string, schema: z.ZodType<T>, options?: { method?: string; body?: unknown; allowMissing?: boolean }) {
    return jsonCall(fetcher, "Brevo", "https://api.brevo.com/v3" + route, schema, { ...options, headers: { "api-key": apiKey() } });
  }
  const contactRoute = (email: string) => "/contacts/" + encodeURIComponent(email);
  return {
    async campaign(id): Promise<Campaign> {
      const raw = (await request("/emailCampaigns/" + id + "?statistics=globalStats", rawCampaign))!;
      const { statistics, status, ...revision } = raw;
      const { lists, exclusionLists, ...targeting } = raw.recipients;
      const stats = statistics?.globalStats;
      if (status !== "draft" && !stats) throw new Error("Campaign safety statistics unavailable");
      return {
        id: raw.id, status, fingerprint: hashKey(stringifyStable(revision)), lists,
        segmented: raw.type !== "classic" || exclusionLists.length > 0 || Object.values(targeting).some((value) => Array.isArray(value) ? value.length > 0 : Boolean(value)),
        sent: stats?.sent ?? 0, delivered: stats?.delivered ?? 0, hardBounces: stats?.hardBounces ?? 0,
        softBounces: stats?.softBounces ?? 0, complaints: stats?.complaints ?? 0, unsubscribes: stats?.unsubscriptions ?? 0,
      };
    },
    async members(list, cap) {
      const rows = (await request("/contacts/lists/" + list + "/contacts?limit=" + (cap + 1),
        z.object({ contacts: z.array(person), count })))!;
      if (rows.count !== rows.contacts.length && rows.contacts.length <= cap) throw new Error("Incomplete Brevo list snapshot");
      return rows.contacts.map((contact) => ({ email: contact.email, eligible: flags(contact) }));
    },
    async priorSend(email) {
      if (history(email)) return true;
      const current = await request(contactRoute(email), person, { allowMissing: true });
      if (!current) return false;
      if (!flags(current)) return true;
      const stats = (await request(contactRoute(email) + "/campaignStats", z.object({ messagesSent: z.array(z.unknown()).optional(),
        delivered: z.array(z.unknown()).optional(), hardBounces: z.array(z.unknown()).optional(), complaints: z.array(z.unknown()).optional(), unsubscriptions: z.unknown().optional(),
      })))!;
      return [stats.messagesSent, stats.delivered, stats.hardBounces, stats.complaints].some((events) => Boolean(events?.length)) || Boolean(stats.unsubscriptions);
    },
    async enroll(email, list) {
      const route = contactRoute(email);
      const before = await request(route, person, { allowMissing: true });
      if (before) {
        if (!flags(before)) return "blocked";
        if (before.listIds.includes(list)) return "enrolled";
        await request("/contacts/lists/" + list + "/contacts/add", z.object({ contacts: z.unknown() }), { method: "POST", body: { emails: [email] } });
      } else await request("/contacts", z.object({ id: sendId }), { method: "POST", body: { email, listIds: [list], updateEnabled: false } });
      const after = await request(route, person);
      return after && flags(after) && after.listIds.includes(list) ? "enrolled" : "blocked";
    },
    async send(id) { await request("/emailCampaigns/" + id + "/sendNow", z.undefined(), { method: "POST" }); },
    async pause(id) { await request("/emailCampaigns/" + id + "/status", z.undefined(), { method: "PUT", body: { status: "suspended" } }); },
  };
}

const cursor = z.string().min(1).max(2000).optional();
const pageSchema = <T>(record: z.ZodType<T>) => z.object({ next: cursor, records: z.array(record).max(250) });
const checkoutSchema = z.object({ url: z.url({ protocol: /^https$/ }).max(1500), reference: z.string().min(1).max(160) });

function apiBase(url: string) {
  const base = new URL(url);
  if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash) throw new Error("Sales gateway requires HTTPS");
  return base.href.replace(/\/$/, "");
}

export function orderingGateway(baseUrl: string, key: () => string, fetcher = fetch): Ordering {
  const base = apiBase(baseUrl);
  const headers = () => ({ authorization: "Bearer " + key() });
  return {
    async catalog() { return (await jsonCall(fetcher, "ordering", base + "/catalog", z.array(itemSchema).max(5000), { headers: headers() }))!; },
    async quote(body) { return jsonCall(fetcher, "ordering", base + "/quote", quoteSchema, { method: "POST", body, headers: headers(), allowMissing: true }); },
    async checkout(body) {
      return (await jsonCall(fetcher, "ordering", base + "/checkout", checkoutSchema, {
        method: "POST", body, headers: { ...headers(), "idempotency-key": body.idempotencyKey },
      }))!;
    },
    async outcomes(last) {
      const page = (await jsonCall(fetcher, "ordering", base + "/outcomes?" + new URLSearchParams(last ? { cursor: last } : {}), pageSchema(outcomeSchema), { headers: headers() }))!;
      return { next: page.next, records: page.records };
    },
  };
}

export function consentGateway(baseUrl: string, key: () => string, fetcher = fetch): Consents {
  const base = apiBase(baseUrl);
  return {
    async pull(last) {
      const page = (await jsonCall(fetcher, "consent", base + "/consents?" + new URLSearchParams(last ? { cursor: last } : {}),
        pageSchema(consentSchema).extend({ caughtUp: z.boolean(), next: cursor.unwrap() }), { headers: { authorization: "Bearer " + key() } }))!;
      return { next: page.next, records: page.records, caughtUp: page.caughtUp };
    },
  };
}

const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";
const gmailPage = z.object({ messages: z.array(z.object({ id: z.string() })).default([]), nextPageToken: z.string().optional() });
const gmailCursor = z.object({ start: z.number(), end: z.number().optional(), token: z.string().optional() });
const emailPattern = z.email();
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

export function gmailSalesInbox(client: Pick<GmailClient, "token" | "read" | "send" | "profile">, options: { label: string; address: string; startAt: number }, fetcher = fetch, now = Date.now): Inbox {
  const authorize = async () => {
    const profile = await client.profile(timed());
    if (profile.emailAddress.toLowerCase() !== options.address.toLowerCase()) throw new Error("Gmail account does not match the approved sales mailbox");
  };
  const isLatest = async (thread: string, id: string) => {
    await authorize();
    const data = (await jsonCall(fetcher, "Gmail", GMAIL + "/threads/" + encodeURIComponent(thread) + "?format=minimal",
      z.object({ messages: z.array(z.object({ id: z.string() })) }), { headers: { authorization: "Bearer " + await client.token(timed()) } }))!;
    return data.messages.at(-1)?.id === id;
  };
  return {
    async pull(previous) {
      await authorize();
      const state = previous ? gmailCursor.parse(JSON.parse(previous)) : { start: Math.floor(options.startAt / 1000) };
      const end = state.end ?? Math.floor(now() / 1000);
      if (state.start >= end) return { next: previous, records: [] };
      const params = new URLSearchParams({ q: "after:" + (state.start - 1) + " before:" + end, labelIds: options.label, maxResults: "25" });
      if (state.token) params.set("pageToken", state.token);
      const page = (await jsonCall(fetcher, "Gmail", GMAIL + "/messages?" + params, gmailPage, { headers: { authorization: "Bearer " + await client.token(timed()) } }))!;
      const records = [];
      // Gmail returns newest first. Fetch the whole fixed time window before advancing the checkpoint.
      // A same-page conversation is processed oldest first. Cross-page ambiguity is escalated by the worker.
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
    async reply(message, body, expectedLatest = message.id) {
      await authorize();
      const original = await client.read(message.id, timed());
      if (original.threadId !== message.thread || sender(original.from) !== message.email || !gmailAuthenticated(original, message.email) || !original.messageId || !original.labels.includes(options.label) || !await isLatest(message.thread, expectedLatest)) throw new SalesUnidentified("Cannot safely identify the Gmail thread");
      if (!isSalesSendDay(now())) throw new SalesScheduleHold("Saturday sales sending hold");
      const sent = await client.send({
        to: message.email, subject: /^Re:/i.test(original.subject) ? original.subject : "Re: " + original.subject,
        body, replyTo: { threadId: message.thread, messageId: original.messageId, ...(original.references ? { references: original.references } : {}) },
      }, timed());
      return sent.id;
    },
  };
}

