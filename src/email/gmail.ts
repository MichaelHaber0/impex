// Gmail over its REST API with plain fetch: no dependency (ADR-0009).
// OAuth 2: a long-lived refresh token (from `npm run gmail:auth`) buys short-lived access tokens.
// Secrets (client secret, refresh token, access tokens) never appear in errors.
import { isEmailAddress, NAMED_MAILBOX, splitAddresses } from "../shared/address.ts";
import { htmlToText } from "../shared/html.ts";

export interface GmailCredentials {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}

export interface GmailPart {
  mimeType?: string;
  filename?: string;
  headers?: Array<{ name: string; value: string }>;
  body?: { size?: number; data?: string; attachmentId?: string };
  parts?: GmailPart[];
}

interface GmailMessage {
  id: string;
  threadId: string;
  snippet?: string;
  internalDate?: string;
  labelIds?: string[];
  payload?: GmailPart;
}

export interface MailSummary {
  id: string;
  threadId: string;
  from: string;
  subject: string;
  date: string;
  snippet: string;
  unread: boolean;
}

/** One file of a message. `attachmentId` holds only for the answer it came with, so a file is fetched right after its message is read. */
export interface MailFile { name: string; type: string; size: number; attachmentId?: string; /** A small file can come with the message itself. */ data?: string }

export interface Mail extends Omit<MailSummary, "snippet"> {
  to: string;
  cc: string;
  messageId?: string;
  references?: string;
  /** The topmost Authentication-Results header (the one Gmail's own servers added). */
  authResults?: string;
  receivedAt?: number;
  automated?: boolean;
  /** IMPEX wrote this message itself (it carries IMPEX_HEADER): never a command from Michael. */
  fromImpex?: boolean;
  text: string;
  attachments: string[];
  /** The same files with what is needed to fetch them. */
  files?: MailFile[];
  /** Gmail labels, e.g. SENT for mail the account itself sent (outsiders cannot set it). */
  labels: string[];
}

/** A message of a conversation without its text: whose word it was, and its first words. */
export interface ThreadMail { id: string; from: string; to: string; cc: string; subject: string; snippet: string; at: number; labels: string[]; automated?: true }
export interface MailThread { id: string; messages: ThreadMail[] }

export interface OutgoingMail {
  from?: string; // e.g. "IMPEX <michael@gmail.com>" (the account's own address)
  replyToAddress?: string; // Reply-To header
  to: string;
  cc?: string;
  subject: string;
  body: string;
  replyTo?: { threadId: string; messageId?: string; references?: string };
}

export interface GmailClient {
  /** A current access token for Google APIs (Drive uses the same sign-in). `refused`: the one a Google service has just turned away, so a new one is fetched. */
  token(signal?: AbortSignal, refused?: string): Promise<string>;
  /** Ids of matching messages, newest first: one API call per 100 (no per-message fetch). */
  listIds(query: string, max: number, signal?: AbortSignal): Promise<string[]>;
  search(query: string, max: number, signal?: AbortSignal): Promise<MailSummary[]>;
  read(id: string, signal?: AbortSignal): Promise<Mail>;
  /** Conversations with a matching message, newest first, each with all its messages (headers and first words only). */
  threads(query: string, max: number, signal?: AbortSignal): Promise<MailThread[]>;
  thread(id: string, signal?: AbortSignal): Promise<MailThread>;
  /** The bytes of one of a message's files (`Mail.files`). */
  attachment(id: string, file: MailFile, signal?: AbortSignal): Promise<Buffer>;
  send(mail: OutgoingMail, signal?: AbortSignal): Promise<{ id: string; threadId: string }>;
  createDraft(mail: OutgoingMail, signal?: AbortSignal): Promise<{ id: string }>;
  markRead(id: string, signal?: AbortSignal): Promise<void>;
  profile(signal?: AbortSignal): Promise<{ emailAddress: string }>;
}

export const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/calendar.events";
export const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API = "https://gmail.googleapis.com/gmail/v1/users/me";

// --- Reading MIME ---

function header(part: GmailPart | undefined, name: string): string | undefined {
  const n = name.toLowerCase();
  return part?.headers?.find((h) => h.name.toLowerCase() === n)?.value;
}

/** Of a mail's own text, in base64: 4 MB of it. All of a 24 MB web page took 650 to 880 MB of memory, and the server has 600. */
const MOST_BODY = 5_600_000;
function decodeBody(part: GmailPart): string {
  const bytes = Buffer.from((part.body?.data ?? "").slice(0, MOST_BODY), "base64url");
  const charset = header(part, "Content-Type")?.match(/charset\s*=\s*"?([^";\s]+)/i)?.[1] ?? "utf-8";
  const decoder = (() => {
    try {
      return new TextDecoder(charset);
    } catch {
      return new TextDecoder("utf-8"); // unknown charset label
    }
  })();
  return decoder.decode(bytes).replace(/\r\n/g, "\n");
}

/** The readable text of a message: the first text/plain part, else its HTML reduced to text. */
export function extractText(payload: GmailPart): { text: string; attachments: string[]; files: MailFile[] } {
  const found: { plain?: string; html?: string; files: MailFile[] } = { files: [] };
  const add = (p: GmailPart, name: string) => found.files.push({ name, type: (p.mimeType ?? "").toLowerCase(), size: p.body?.size ?? 0, ...(p.body?.attachmentId ? { attachmentId: p.body.attachmentId } : {}), ...(p.body?.data ? { data: p.body.data } : {}) });
  let invite: GmailPart | undefined;
  const walk = (p: GmailPart) => {
    if (p.filename) {
      add(p, p.filename);
      return;
    }
    if (p.parts?.length) return p.parts.forEach(walk);
    const type = (p.mimeType ?? "").toLowerCase();
    if (type === "text/plain" && found.plain === undefined && p.body?.data !== undefined) found.plain = decodeBody(p);
    else if (type === "text/calendar") invite ??= p; // an invitation without a file name
    else if (type === "text/html" && found.html === undefined && p.body?.data !== undefined) found.html = decodeBody(p);
  };
  walk(payload);
  if (invite && !found.files.some((f) => f.type.startsWith("text/calendar") || /\.ics$/i.test(f.name))) add(invite, "invite.ics");
  return { text: found.plain ?? (found.html !== undefined ? htmlToText(found.html, { lines: true }) : ""), attachments: found.files.map((f) => f.name), files: found.files };
}

/** Written by a program: a list, a notice, an answering machine. */
const automatic = (p: GmailPart | undefined): boolean => {
  const auto = header(p, "Auto-Submitted");
  return (auto !== undefined && auto.toLowerCase() !== "no") || /^(bulk|list|junk)$/i.test(header(p, "Precedence") ?? "") || Boolean(header(p, "List-Id"));
};

/** Gmail escapes the first words of a message for a web page. */
const unescaped = (s: string): string => s.replace(/&(?:#(\d{1,6})|(amp|lt|gt|quot));/g, (all, n: string | undefined, name: string | undefined) =>
  n ? (Number(n) <= 0x10ffff && Number(n) > 0 ? String.fromCodePoint(Number(n)) : all) : { amp: "&", lt: "<", gt: ">", quot: '"' }[name!] ?? all);

// --- Writing RFC 5322 ---

function noBreak(name: string, value: string): string {
  if (/[\r\n]/.test(value)) throw new Error(`${name} must not contain a line break.`);
  return value;
}

/** RFC 2047 encoded words (≤ 52 base64 characters each, so lines stay under 78), folded onto continuation lines. */
function encodeWords(text: string): string {
  if (/^[\x20-\x7e]*$/.test(text)) return text;
  const chunks: string[] = [];
  let cur = "";
  for (const ch of text) {
    if (Buffer.byteLength(cur + ch) > 39) {
      chunks.push(cur);
      cur = "";
    }
    cur += ch;
  }
  if (cur) chunks.push(cur);
  return chunks.map((c) => `=?UTF-8?B?${Buffer.from(c).toString("base64")}?=`).join("\r\n ");
}

/** Split an address list on commas that are not inside a quoted display name ("Doe, John" <j@x.com>). */
/** A display name as it may appear in a header: plain, quoted (ASCII specials) or encoded (non-ASCII). */
function displayName(text: string): string {
  if (!/^[\x20-\x7e]*$/.test(text)) return encodeWords(text);
  return /[()<>[\]:;@\\,."]/.test(text) ? `"${text.replace(/(["\\])/g, "\\$1")}"` : text;
}

function addressList(name: string, value: string): string {
  noBreak(name, value);
  const list = splitAddresses(value);
  if (!list.length) throw new Error(`${name}: no email address given.`);
  return list.map((a) => {
    const named = a.match(NAMED_MAILBOX);
    const addr = named ? named[2]!.trim() : a;
    if (!isEmailAddress(addr)) throw new Error(`${name}: "${a}" is not an email address.`);
    if (!named) return addr;
    const display = named[1]!.trim().replace(/^"([\s\S]*)"$/, "$1").replace(/\\(["\\])/g, "$1").trim();
    return display ? `${displayName(display)} <${addr}>` : addr;
  }).join(", ");
}

const MSG_ID = /^<[^<>\s]+>$/;

/** The header on every message IMPEX itself writes (send or draft). */
export const IMPEX_HEADER = "X-IMPEX";

export function buildRawMessage(mail: OutgoingMail): string {
  const lines = mail.from ? [`From: ${addressList("from", mail.from)}`] : [];
  lines.push(`To: ${addressList("to", mail.to)}`);
  if (mail.replyToAddress) lines.push(`Reply-To: ${addressList("reply-to", mail.replyToAddress)}`);
  if (mail.cc?.trim()) lines.push(`Cc: ${addressList("cc", mail.cc)}`);
  lines.push(`Subject: ${encodeWords(noBreak("subject", mail.subject))}`);
  const r = mail.replyTo;
  if (r) {
    // These come from the original message (third-party text): keep only well-formed ids.
    const refs = (r.references ?? "").split(/\s+/).filter((x) => MSG_ID.test(x));
    const id = r.messageId?.trim();
    if (id && MSG_ID.test(id)) {
      lines.push(`In-Reply-To: ${id}`);
      refs.push(id);
    }
    if (refs.length) lines.push(`References: ${refs.join(" ")}`);
  }
  // Every mail IMPEX writes is marked (bug B-14): it carries the account's SENT label like Michael's own mail, so
  // without the mark a message IMPEX was talked into sending to its own address would read as his command.
  lines.push(`${IMPEX_HEADER}: sent`);
  lines.push("MIME-Version: 1.0", "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64");
  const body = Buffer.from(mail.body.replace(/\r?\n/g, "\r\n"), "utf8").toString("base64").replace(/.{76}(?=.)/g, "$&\r\n");
  return `${lines.join("\r\n")}\r\n\r\n${body}`;
}

// --- Client ---

export interface GmailOptions {
  fetch?: typeof globalThis.fetch;
  now?: () => number;
  checkAccess?: () => void;
  reauthorizeHint?: string;
  /** Told each time Google answers a request for a new access token: accepted, or refused with Google's own error word (never a token). */
  onSignIn?: (outcome: { ok: true } | { ok: false; error: string }) => void;
}

export function createGmailClient(creds: GmailCredentials, opts: GmailOptions = {}): GmailClient {
  const fetchFn = opts.fetch ?? globalThis.fetch;
  const now = opts.now ?? Date.now;
  let cached: { token: string; expiresAt: number } | undefined;
  const scrub = (s: string) => {
    for (const secret of [creds.clientSecret, creds.refreshToken, cached?.token]) if (secret) s = s.split(secret).join("[REDACTED]");
    return s;
  };
  const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

  async function accessToken(signal?: AbortSignal, refused?: string): Promise<string> {
    opts.checkAccess?.();
    if (cached && cached.token !== refused && now() < cached.expiresAt) return cached.token;
    const form = new URLSearchParams({
      grant_type: "refresh_token", refresh_token: creds.refreshToken, client_id: creds.clientId, client_secret: creds.clientSecret,
    });
    let res: Response;
    try {
      res = await fetchFn(TOKEN_URL, {
        method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: form.toString(), ...(signal ? { signal } : {}),
      });
    } catch (e) {
      throw new Error(scrub(`Gmail sign-in request failed: ${why(e)}`));
    }
    const data = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string; error_description?: string };
    opts.checkAccess?.();
    if (!res.ok || !data.access_token) {
      if (res.status >= 400 && res.status < 500) opts.onSignIn?.({ ok: false, error: String(data.error ?? `HTTP ${res.status}`).replace(/[^\w .-]/g, "").slice(0, 40) });
      const detail = `${data.error ?? `HTTP ${res.status}`}${data.error_description ? ` (${data.error_description})` : ""}`;
      throw new Error(scrub(`Gmail sign-in failed: ${detail}. ${opts.reauthorizeHint ?? "Run npm run gmail:auth again and update GMAIL_REFRESH_TOKEN in .env."}`));
    }
    cached = { token: data.access_token, expiresAt: now() + (data.expires_in ?? 3600) * 1000 - 60_000 };
    opts.onSignIn?.({ ok: true });
    return cached.token;
  }

  async function api<T>(op: string, method: "GET" | "POST", path: string, query?: URLSearchParams, body?: unknown, signal?: AbortSignal): Promise<T> {
    const url = `${API}${path}${query ? `?${query.toString()}` : ""}`;
    for (let attempt = 0; ; attempt++) {
      const token = await accessToken(signal);
      let res: Response;
      try {
        res = await fetchFn(url, {
          method,
          headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { "content-type": "application/json" } : {}) },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
          ...(signal ? { signal } : {}),
        });
      } catch (e) {
        throw new Error(scrub(`Gmail ${op} request failed: ${why(e)}`));
      }
      if (res.status === 401 && attempt === 0) {
        cached = undefined; // revoked or expired early: get a new one and try once more
        continue;
      }
      const data = (await res.json().catch(() => ({}))) as T & { error?: { message?: string } };
      if (!res.ok) throw new Error(scrub(`Gmail ${op} failed: HTTP ${res.status}${data.error?.message ? ` ${data.error.message}` : ""}`));
      return data;
    }
  }

  const msgPath = (id: string) => `/messages/${encodeURIComponent(id)}`;

  const threadHeaders = new URLSearchParams([["format", "metadata"], ...["From", "To", "Cc", "Subject", "Auto-Submitted", "Precedence", "List-Id", "List-Unsubscribe"].map((h): [string, string] => ["metadataHeaders", h])]);
  // A conversation costs 40 of the 6,000 units Gmail allows a minute; one that has not changed since is not fetched again.
  const seenThreads = new Map<string, { historyId: string; thread: MailThread }>();
  async function fetchThread(id: string, signal?: AbortSignal): Promise<MailThread> {
    const t = await api<{ id: string; historyId?: string; messages?: GmailMessage[] }>("thread", "GET", `/threads/${encodeURIComponent(id)}`, threadHeaders, undefined, signal);
    const thread: MailThread = {
      id: t.id,
      messages: (t.messages ?? []).map((m) => {
        const h = (name: string) => header(m.payload, name) ?? "", at = Number(m.internalDate);
        return {
          id: m.id, from: h("From"), to: h("To"), cc: h("Cc"), subject: h("Subject"), snippet: unescaped(m.snippet ?? ""), at: Number.isFinite(at) ? at : 0, labels: m.labelIds ?? [],
          ...(automatic(m.payload) || h("List-Unsubscribe") ? { automated: true as const } : {}),
        };
      }),
    };
    if (t.historyId) {
      seenThreads.delete(id);
      seenThreads.set(id, { historyId: t.historyId, thread });
      if (seenThreads.size > 400) seenThreads.delete(seenThreads.keys().next().value!);
    }
    return thread;
  }

  return {
    token: accessToken,
    async listIds(query, max, signal) {
      const ids: string[] = [];
      let pageToken: string | undefined;
      do {
        const q = new URLSearchParams({ q: query, maxResults: String(Math.min(100, max - ids.length)) });
        if (pageToken) q.set("pageToken", pageToken);
        const page = await api<{ messages?: Array<{ id: string }>; nextPageToken?: string }>("list", "GET", "/messages", q, undefined, signal);
        for (const m of page.messages ?? []) if (ids.length < max) ids.push(m.id);
        pageToken = page.nextPageToken;
      } while (pageToken && ids.length < max);
      return ids;
    },

    async search(query, max, signal) {
      const list = await api<{ messages?: Array<{ id: string }> }>("search", "GET", "/messages", new URLSearchParams({ q: query, maxResults: String(max) }), undefined, signal);
      const metaQuery = new URLSearchParams([["format", "metadata"], ["metadataHeaders", "From"], ["metadataHeaders", "Subject"], ["metadataHeaders", "Date"]]);
      return Promise.all((list.messages ?? []).slice(0, max).map(async ({ id }) => {
        const m = await api<GmailMessage>("search", "GET", msgPath(id), metaQuery, undefined, signal);
        return {
          id: m.id, threadId: m.threadId,
          from: header(m.payload, "From") ?? "", subject: header(m.payload, "Subject") ?? "", date: header(m.payload, "Date") ?? "",
          snippet: m.snippet ?? "", unread: m.labelIds?.includes("UNREAD") ?? false,
        };
      }));
    },

    async read(id, signal) {
      const m = await api<GmailMessage>("read", "GET", msgPath(id), new URLSearchParams({ format: "full" }), undefined, signal);
      const p = m.payload ?? {};
      const { text, attachments, files } = extractText(p);
      const opt = (name: string) => header(p, name);
      return {
        id: m.id, threadId: m.threadId,
        from: opt("From") ?? "", to: opt("To") ?? "", cc: opt("Cc") ?? "", subject: opt("Subject") ?? "", date: opt("Date") ?? "",
        ...(opt("Message-ID") ? { messageId: opt("Message-ID")! } : {}),
        ...(opt("References") ? { references: opt("References")! } : {}),
        ...(opt("Authentication-Results") ? { authResults: opt("Authentication-Results")! } : {}),
        ...(m.internalDate && /^\d+$/.test(m.internalDate) ? { receivedAt: Number(m.internalDate) } : {}),
        ...(opt(IMPEX_HEADER) !== undefined ? { fromImpex: true } : {}),
        ...(automatic(p) ? { automated: true } : {}),
        text, attachments, ...(files.length ? { files } : {}), unread: m.labelIds?.includes("UNREAD") ?? false, labels: m.labelIds ?? [],
      };
    },

    thread: fetchThread,
    async threads(query, max, signal) {
      const page = await api<{ threads?: Array<{ id: string; historyId?: string }> }>("threads", "GET", "/threads", new URLSearchParams({ q: query, maxResults: String(max) }), undefined, signal);
      const list = (page.threads ?? []).slice(0, max), out: Array<MailThread | undefined> = [];
      for (let i = 0; i < list.length; i += 8) {
        out.push(...await Promise.all(list.slice(i, i + 8).map(async ({ id, historyId }) => {
          const known = seenThreads.get(id);
          if (known && known.historyId === historyId) return known.thread;
          try { return await fetchThread(id, signal); } catch (e) {
            if (/failed: HTTP 404\b/.test(why(e))) return undefined; // deleted in between
            throw e;
          }
        })));
      }
      return out.filter((t) => t !== undefined);
    },

    async attachment(id, file, signal) {
      if (file.data !== undefined) return Buffer.from(file.data, "base64url");
      if (!file.attachmentId) throw new Error(`Gmail gave no way to fetch "${file.name}".`);
      const r = await api<{ data?: string }>("attachment", "GET", `${msgPath(id)}/attachments/${encodeURIComponent(file.attachmentId)}`, undefined, undefined, signal);
      if (typeof r.data !== "string") throw new Error(`Gmail returned "${file.name}" without its content.`);
      return Buffer.from(r.data, "base64url");
    },

    async send(mail, signal) {
      const raw = Buffer.from(buildRawMessage(mail)).toString("base64url");
      const r = await api<{ id: string; threadId: string }>("send", "POST", "/messages/send", undefined, { raw, ...(mail.replyTo ? { threadId: mail.replyTo.threadId } : {}) }, signal);
      if (typeof r?.id !== "string" || !r.id.trim() || typeof r.threadId !== "string" || !r.threadId.trim()) {
        throw new Error("Gmail did not return a valid message receipt. The send outcome is unconfirmed.");
      }
      return { id: r.id, threadId: r.threadId };
    },

    async createDraft(mail, signal) {
      const raw = Buffer.from(buildRawMessage(mail)).toString("base64url");
      const r = await api<{ id: string }>("draft", "POST", "/drafts", undefined, { message: { raw, ...(mail.replyTo ? { threadId: mail.replyTo.threadId } : {}) } }, signal);
      if (typeof r?.id !== "string" || !r.id.trim()) throw new Error("Gmail did not return a valid draft receipt. The draft outcome is unconfirmed.");
      return { id: r.id };
    },

    async markRead(id, signal) {
      await api("mark read", "POST", `${msgPath(id)}/modify`, undefined, { removeLabelIds: ["UNREAD"] }, signal);
    },

    async profile(signal) {
      const r = await api<{ emailAddress: string }>("profile", "GET", "/profile", undefined, undefined, signal);
      return { emailAddress: r.emailAddress };
    },
  };
}
