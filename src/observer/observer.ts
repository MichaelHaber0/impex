// Observers (ADR-0186): connect IMPEX to a service so it can SEE and REPORT, never change. One store of sources (no secrets),
// secrets in the vault, one pairing flow (a one-time setup page, shown as a QR code or opened from a link, or a scanned
// payload), and one `read` that goes through guard.ts / imap.ts, the only code that talks to the outside.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { joinApiUrl } from "../connections/api.ts";
import type { SecretVault } from "../secrets/vault.ts";
import { jsonFile, objectOf } from "../shared/json-store.ts";
import { ObserverRefusal, isObservableUrl, observerGet } from "./guard.ts";
import { parseFeed, renderItems, selectItems } from "./feeds.ts";
import { imapCriteria, withImap, type ImapConnect } from "./imap.ts";
import { KINDS, pairingFields, parsePairing, type ObserverKind, type PairingFields } from "./pairing.ts";
import { PRESETS, expandView, findPreset, isHostname, nextLink, summarizeRows, type ApiPreset, type ViewDef } from "./presets.ts";
import { qrSvg } from "./qr.ts";

const TTL = 15 * 60_000;
const MAX_PENDING = 64;
const MAX_RESULT = 9000;
const HOOK_MAX_BODY = 16 * 1024;
const HOOK_KEEP = 200;
const HOOK_PER_MINUTE = 60;
const secretName = (id: string) => `observer.${id}`;

const source = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{1,39}$/),
  kind: z.enum(KINDS),
  title: z.string().max(80),
  about: z.string().max(200),
  preset: z.string().max(40).optional(),
  /** api, page: the base address (no secret in it). feed: the address with its query cut off, for display only. */
  base: z.string().max(2048).optional(),
  header: z.string().max(80).optional(),
  prefix: z.string().max(20).optional(),
  headers: z.record(z.string(), z.string()).optional(),
  probe: z.string().max(400).optional(),
  imap: z.object({ server: z.string(), port: z.number().int(), user: z.string(), mailbox: z.string() }).optional(),
  /** webhook: SHA-256 of the secret in the address, so events are accepted while the vault is locked. */
  hookHash: z.string().length(64).optional(),
  addedAt: z.string(),
  verified: z.boolean().optional(),
  lastOk: z.string().optional(),
  lastError: z.string().max(300).optional(),
}).strict();
export type ObserverSource = z.infer<typeof source>;

export interface ObserverView {
  id: string; kind: ObserverKind; title: string; about: string; preset?: string; where: string;
  views: Array<{ id: string; about: string }>; verified: boolean; lastOk?: string; lastError?: string; needsVault: boolean;
}

export const submitInput = pairingFields.extend({
  id: z.string().regex(/^[A-Za-z0-9_-]{20,64}$/),
  payload: z.string().max(12_000).optional(),
  passphrase: z.string().max(1024).optional(),
}).strict();

export const readInput = z.object({
  source: z.string().min(2).max(40),
  view: z.string().max(40).optional(),
  args: z.record(z.string().max(40), z.string().max(100)).optional(),
  path: z.string().max(2000).optional(),
  query: z.record(z.string().max(100), z.string().max(500)).optional(),
  pages: z.number().int().min(1).max(5).optional(),
  limit: z.number().int().min(1).max(50).optional(),
  from: z.string().max(40).optional(),
  unread: z.boolean().optional(),
  sender: z.string().max(100).optional(),
  subject: z.string().max(100).optional(),
  since: z.string().max(10).optional(),
  uid: z.number().int().min(1).optional(),
  mailbox: z.string().max(100).optional(),
}).strict();
export type ReadInput = z.infer<typeof readInput>;

interface Draft { fields: PairingFields; at: number; busy?: boolean }
const RESERVED_HEADER = /^(?:accept|connection|content-.+|cookie2?|expect|forwarded|host|keep-alive|origin|proxy-.+|referer|sec-.+|te|trailer|transfer-encoding|upgrade|via|x-forwarded-.+)$/i;
const slugOf = (s: string) => s.toLowerCase().replace(/^https?:\/\//, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32);

export function createObserver(o: {
  vault: SecretVault;
  file: string;
  hooksDir: string;
  /** The address a phone or another device can open: IMPEX_PUBLIC_URL, else the local window's address. */
  baseUrl: () => string | undefined;
  now: () => number;
  fetch?: typeof globalThis.fetch;
  imapConnect?: ImapConnect;
  /** Told that an event arrived on a webhook source (its text is never passed on: it is untrusted). */
  onEvent?: (id: string) => void;
}) {
  const store = jsonFile<{ sources: ObserverSource[] }>(o.file, {
    parse: (data) => {
      const list = objectOf(data).sources;
      if (!Array.isArray(list)) throw new Error("no sources list");
      return { sources: list.flatMap((s) => { const p = source.safeParse(s); return p.success ? [p.data] : []; }) };
    },
    empty: () => ({ sources: [] }),
    indent: 2, mode: 0o600, holds: "observers",
  });
  const save = (list: ObserverSource[]) => store.write({ sources: list });
  const all = (): ObserverSource[] => store.read().sources;
  const drafts = new Map<string, Draft>();
  const hookTimes = new Map<string, number[]>();

  const setting = (id: string) => all().find((s) => s.id === id);
  function update(id: string, patch: Partial<ObserverSource>): void {
    save(all().map((s) => (s.id === id ? { ...s, ...patch } : s)));
  }
  /** A read worked: remember when, and forget an old problem. */
  function worked(id: string): void {
    save(all().map((s) => {
      if (s.id !== id) return s;
      const { lastError: _gone, ...rest } = s;
      return { ...rest, lastOk: new Date(o.now()).toISOString(), verified: true };
    }));
  }
  function secretOf(s: ObserverSource): string {
    if (o.vault.state() !== "unlocked") throw new Error(`Unlock the IMPEX vault to read ${s.title}.`);
    const v = o.vault.get(secretName(s.id));
    if (!v) throw new Error(`${s.title} has no saved credential. Connect it again.`);
    return v;
  }
  function draftFor(id: string): Draft | undefined {
    const d = drafts.get(id);
    if (d && o.now() - d.at < TTL) return d;
    drafts.delete(id);
    return undefined;
  }
  function unlock(passphrase?: string): void {
    const state = o.vault.state();
    if (state === "unlocked") return;
    if (!passphrase) throw new Error("Enter your vault passphrase. A new vault needs a passphrase of at least 12 characters.");
    if (state === "locked") o.vault.unlock(passphrase);
    else o.vault.create(passphrase);
  }
  const originOf = (): URL => {
    const base = o.baseUrl();
    if (!base) throw new Error("Start the IMPEX web app to open an observer setup link.");
    const u = new URL(base);
    if (u.protocol !== "https:" && !(u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname))) {
      throw new Error("Observer setup needs an HTTPS IMPEX address or a local IMPEX window.");
    }
    return u;
  };

  // ---------- reading ----------
  const credentialHeaders = (s: ObserverSource, token: string): Record<string, string> => ({
    ...(s.headers ?? {}),
    ...(s.header ? { [s.header]: `${s.prefix ?? ""}${token}` } : {}),
  });
  const trim = (text: string) => (text.length > MAX_RESULT ? `${text.slice(0, MAX_RESULT)}\n[Cut at ${MAX_RESULT} characters: ask for a narrower view]` : text);

  async function readApi(s: ObserverSource, q: ReadInput, signal: AbortSignal): Promise<string> {
    if (!s.base) throw new Error(`${s.title} has no address.`);
    const token = secretOf(s);
    const preset = s.preset ? findPreset(s.preset) : undefined;
    const view: ViewDef | undefined = q.view ? preset?.views.find((v) => v.id === q.view) : undefined;
    if (q.view && !view) throw new Error(`${s.title} has no view "${q.view}". Views: ${(preset?.views ?? []).map((v) => v.id).join(", ") || "none (use a path)"}.`);
    if (!view && !q.path) throw new Error(`Name a view${preset ? ` (${preset.views.map((v) => v.id).join(", ")})` : ""} or give a path under ${s.base}.`);
    const first = view
      ? (() => { const x = expandView(view, q.args ?? {}, o.now()); return joinApiUrl(s.base, x.path, x.query); })()
      : joinApiUrl(s.base, q.path!, q.query);
    const root = new URL(s.base);
    const rootPath = root.pathname.replace(/\/+$/, "");
    const pages = Math.min(q.pages ?? view?.pages ?? 1, 5);
    const texts: string[] = [];
    const rows: unknown[] = [];
    let url: URL | undefined = first;
    for (let i = 0; i < pages && url; i++) {
      const reply = await observerGet({ url, headers: credentialHeaders(s, token), secret: token, signal, ...(o.fetch ? { fetch: o.fetch } : {}), title: s.title });
      let next: URL | undefined;
      const link = nextLink(reply.headers.get("link"));
      if (link) {
        const n = URL.parse(link, url.href);
        // The next page must stay on the same service: a token is never sent anywhere else.
        if (n && n.origin === root.origin && (n.pathname === rootPath || n.pathname.startsWith(`${rootPath}/`)) && !n.username) next = n;
      }
      let data: unknown;
      try { data = JSON.parse(reply.text); } catch { texts.push(reply.text.slice(0, 2000)); url = next; continue; }
      if (view) {
        const piece = Array.isArray(data) ? data : null;
        if (piece) rows.push(...piece); else { texts.push(summarizeRows(data, view)); }
      } else texts.push(JSON.stringify(data));
      url = next;
    }
    const body = view && rows.length ? summarizeRows(rows, view) : texts.join("\n");
    worked(s.id);
    return trim(body || "Nothing there.");
  }

  async function readFeed(s: ObserverSource, q: ReadInput, signal: AbortSignal): Promise<string> {
    const url = secretOf(s);
    const reply = await observerGet({ url: new URL(url), secret: url, signal, ...(o.fetch ? { fetch: o.fetch } : {}), maxBytes: 1_000_000, title: s.title });
    const from = q.from ?? new Date(o.now() - 86_400_000).toISOString();
    const items = selectItems(parseFeed(reply.text), { limit: q.limit ?? 20, from });
    worked(s.id);
    return trim(renderItems(items));
  }

  async function readPage(s: ObserverSource, q: ReadInput, signal: AbortSignal): Promise<string> {
    if (!s.base) throw new Error(`${s.title} has no address.`);
    const token = s.header ? secretOf(s) : undefined;
    const url = q.path ? joinApiUrl(s.base, q.path, q.query) : new URL(s.base);
    const reply = await observerGet({ url, ...(token ? { headers: credentialHeaders(s, token), secret: token } : {}), signal, ...(o.fetch ? { fetch: o.fetch } : {}), title: s.title });
    worked(s.id);
    try { return trim(JSON.stringify(JSON.parse(reply.text))); } catch { /* not JSON: shown as plain text */ }
    return trim(reply.text.replace(/<(?:script|style)[\s\S]*?<\/(?:script|style)>/gi, " ").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim());
  }

  async function readMail(s: ObserverSource, q: ReadInput, signal: AbortSignal): Promise<string> {
    if (!s.imap) throw new Error(`${s.title} has no mail account.`);
    const password = secretOf(s);
    const account = { server: s.imap.server, port: s.imap.port, user: s.imap.user, password };
    const mailbox = q.mailbox ?? s.imap.mailbox;
    const text = await withImap(account, signal, async (session) => {
      await session.examine(mailbox);
      if (q.uid) return `Message ${q.uid}:\n${await session.body(q.uid, 6000)}`;
      const found = await session.search(imapCriteria({ ...(q.unread !== undefined ? { unread: q.unread } : { unread: true }), ...(q.sender ? { from: q.sender } : {}), ...(q.subject ? { subject: q.subject } : {}), ...(q.since ? { since: q.since } : {}) }));
      const newest = found.slice(-(q.limit ?? 10)).reverse();
      const headers = (await session.headers(newest)).sort((a, b) => b.uid - a.uid);
      if (!headers.length) return "No messages match.";
      return `${headers.length} of ${found.length} matching, newest first (read-only: nothing was marked as read):\n${headers.map((h) => `- uid ${h.uid}${h.seen ? "" : " (unread)"} ${h.date} from ${h.from}: ${h.subject}`).join("\n")}`;
    }, o.imapConnect);
    worked(s.id);
    return trim(text);
  }

  function readHook(s: ObserverSource, q: ReadInput): string {
    const file = path.join(o.hooksDir, `${s.id}.jsonl`);
    let lines: string[] = [];
    try { lines = fs.readFileSync(file, "utf8").split("\n").filter(Boolean); } catch { /* no events yet */ }
    const events = lines.slice(-(q.limit ?? 10)).reverse().flatMap((l) => { try { return [JSON.parse(l) as { at: string; type: string; body: string }]; } catch { return []; } });
    if (!events.length) return "No events have arrived yet.";
    return trim(events.map((e) => `- ${e.at} (${e.type}) ${e.body.replace(/\s+/g, " ").slice(0, 600)}`).join("\n"));
  }

  // ---------- connecting ----------
  const verifiedNote = (verified: boolean, what: string) => verified ? `${what} IMPEX read from it with your credential.` : `${what} The credential was not refused; it is proven by the first request that succeeds.`;

  async function connectApi(f: PairingFields): Promise<{ record: ObserverSource; secret: string; note: string }> {
    const preset: ApiPreset | undefined = f.preset && f.preset !== "generic" ? findPreset(f.preset) : undefined;
    if (f.preset && f.preset !== "generic" && !preset) throw new Error(`"${f.preset.slice(0, 30)}" is not an observer preset. Presets: ${PRESETS.map((p) => p.id).join(", ")}, generic.`);
    let base: string;
    if (preset) {
      if (preset.hostLabel) {
        const host = (f.host ?? "").replace(/^https?:\/\//i, "").replace(/\/.*$/, "").toLowerCase();
        if (!isHostname(host)) throw new Error(`Enter ${preset.hostLabel}.`);
        base = preset.base(host);
      } else base = preset.base();
    } else {
      const u = URL.parse(f.url ?? "");
      if (!u || !isObservableUrl(u) || u.search) throw new Error("Enter the service's https API address, without a query string or password.");
      base = `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
    }
    if (!isObservableUrl(base)) throw new Error("An observer reads over https at a public address.");
    const token = (f.token ?? "").replace(/^(?:Bearer|Token)\s+/i, "").trim();
    if (!token || /\s/.test(token)) throw new Error(`Enter ${preset?.keyLabel ?? "the access token"}.`);
    const header = (preset?.header ?? f.header?.toLowerCase() ?? "authorization");
    if (!/^[a-z][a-z0-9-]{0,79}$/.test(header) || RESERVED_HEADER.test(header)) throw new Error("That header name cannot carry a credential.");
    const prefix = preset ? preset.prefix : header === "authorization" ? "Bearer " : undefined;
    const title = preset ? `${preset.title}${preset.hostLabel ? ` (${new URL(base).hostname})` : ""}` : `${new URL(base).hostname} API`;
    const id = uniqueId(f.name ?? preset?.id ?? slugOf(new URL(base).hostname));
    const record: ObserverSource = {
      id, kind: "api", title, about: preset?.about ?? `read-only access to ${new URL(base).hostname}'s API`, ...(preset ? { preset: preset.id } : {}), base,
      header, ...(prefix ? { prefix } : {}), ...(preset?.headers ? { headers: preset.headers } : {}), ...(preset ? { probe: preset.probe } : {}),
      addedAt: new Date(o.now()).toISOString(),
    };
    // One harmless GET proves the token. A refused token or an unreachable service saves nothing.
    let verified = false;
    try {
      const url = joinApiUrl(base, preset?.probe.split("?")[0] ?? "/", preset?.probe.includes("?") ? Object.fromEntries(new URLSearchParams(preset.probe.split("?")[1])) : undefined);
      await observerGet({ url, headers: credentialHeaders(record, token), secret: token, signal: AbortSignal.timeout(20_000), ...(o.fetch ? { fetch: o.fetch } : {}), title });
      verified = true;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (/HTTP 401\b/.test(msg)) throw new Error(`${title} rejected the token (HTTP 401). Nothing was saved.`);
      if (/did not answer|could not be reached/i.test(msg) || e instanceof ObserverRefusal) throw new Error(`${title} could not be reached: ${msg.slice(0, 200)} Nothing was saved.`);
      // 403, 404 and the like: the service answered and did not refuse the token as such (a generic API may have no probe path).
    }
    if (verified) record.verified = true;
    return { record, secret: token, note: verifiedNote(verified, `${title} is connected as an observer (read only).`) };
  }

  async function connectFeed(f: PairingFields): Promise<{ record: ObserverSource; secret: string; note: string }> {
    const u = URL.parse(f.url ?? "");
    if (!u || !isObservableUrl(u)) throw new Error("Enter the feed's https address (an RSS, Atom or .ics link).");
    const href = u.href;
    const reply = await observerGet({ url: u, secret: href, signal: AbortSignal.timeout(20_000), ...(o.fetch ? { fetch: o.fetch } : {}), maxBytes: 1_000_000, title: u.hostname });
    const items = parseFeed(reply.text);
    const kinds = new Set(items.map((i) => i.kind));
    const what = kinds.has("event") ? "calendar" : kinds.has("task") ? "task list" : "feed";
    const record: ObserverSource = {
      id: uniqueId(f.name ?? slugOf(u.hostname)), kind: "feed", title: `${u.hostname} ${what}`, about: `${what} from ${u.hostname} (${items.length} entries)`,
      base: `${u.origin}${u.pathname.length > 24 ? "/…" : u.pathname}`, addedAt: new Date(o.now()).toISOString(), verified: true,
    };
    // The whole address is the secret: calendar feeds carry a private key in it.
    return { record, secret: href, note: `${record.title} is connected as an observer: ${items.length} entries read. The address is kept in the vault.` };
  }

  async function connectPage(f: PairingFields): Promise<{ record: ObserverSource; secret: string; note: string }> {
    const u = URL.parse(f.url ?? "");
    if (!u || !isObservableUrl(u) || u.search) throw new Error("Enter the page or API address (https, without a query string or password).");
    const token = (f.token ?? "").replace(/^(?:Bearer|Token)\s+/i, "").trim();
    const header = f.header?.toLowerCase() ?? "authorization";
    if (token && (!/^[a-z][a-z0-9-]{0,79}$/.test(header) || RESERVED_HEADER.test(header))) throw new Error("That header name cannot carry a credential.");
    const base = `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
    const record: ObserverSource = {
      id: uniqueId(f.name ?? slugOf(u.hostname)), kind: "page", title: u.hostname, about: `read-only look at ${u.hostname}${u.pathname}`, base,
      ...(token ? { header, ...(header === "authorization" ? { prefix: "Bearer " } : {}) } : {}), addedAt: new Date(o.now()).toISOString(),
    };
    await observerGet({ url: new URL(base), ...(token ? { headers: credentialHeaders(record, token), secret: token } : {}), signal: AbortSignal.timeout(20_000), ...(o.fetch ? { fetch: o.fetch } : {}), title: u.hostname });
    record.verified = true;
    return { record, secret: token, note: `${record.title} is connected as an observer: one read succeeded.` };
  }

  async function connectImap(f: PairingFields): Promise<{ record: ObserverSource; secret: string; note: string }> {
    const server = (f.imapServer ?? "").toLowerCase();
    if (!isHostname(server)) throw new Error("Enter the mail server's address, e.g. imap.example.com.");
    if (!f.imapUser || !f.imapPassword) throw new Error("Enter the mail account and its app password.");
    const mailbox = f.mailbox || "INBOX";
    const account = { server, port: 993, user: f.imapUser, password: f.imapPassword };
    await withImap(account, AbortSignal.timeout(30_000), (s) => s.examine(mailbox), o.imapConnect);
    const record: ObserverSource = {
      id: uniqueId(f.name ?? `mail-${slugOf(server.replace(/^imap\./, ""))}`), kind: "imap", title: `Mail ${f.imapUser}`, about: `read-only mailbox ${mailbox} of ${f.imapUser} (mail is never marked read, moved or deleted)`,
      imap: { server, port: 993, user: f.imapUser, mailbox }, addedAt: new Date(o.now()).toISOString(), verified: true,
    };
    return { record, secret: f.imapPassword, note: `${record.title} is connected as an observer: the server accepted the login and opened ${mailbox} read-only.` };
  }

  function uniqueId(wanted: string): string {
    const base = slugOf(wanted) || "source";
    const ids = new Set(all().map((s) => s.id));
    let id = /^[a-z0-9]/.test(base) && base.length >= 2 ? base : `src-${base}`;
    for (let n = 2; ids.has(id); n++) id = `${base.slice(0, 36)}-${n}`;
    return id;
  }

  function list(): ObserverView[] {
      return all().map((s) => {
        const preset = s.preset ? findPreset(s.preset) : undefined;
        return {
          id: s.id, kind: s.kind, title: s.title, about: s.about, ...(s.preset ? { preset: s.preset } : {}),
          where: s.kind === "imap" ? `${s.imap?.server}` : s.kind === "webhook" ? "events posted to its address" : s.base ?? "", views: (preset?.views ?? []).map((v) => ({ id: v.id, about: v.about })),
          verified: Boolean(s.verified), ...(s.lastOk ? { lastOk: s.lastOk } : {}), ...(s.lastError ? { lastError: s.lastError } : {}),
          needsVault: s.kind !== "webhook" && o.vault.state() !== "unlocked",
        };
      });
  }

  return {
    kinds: KINDS,
    presets: PRESETS,
    list,
    get: (id: string) => setting(id),

    /** A one-time setup page (15 minutes) for one connection; opened by link or by scanning the QR code of that link. */
    pair(fields: PairingFields = {}): { id: string; url: string; qr: string } {
      const origin = originOf();
      for (const k of drafts.keys()) draftFor(k);
      if (drafts.size >= MAX_PENDING) throw new Error("Too many setup links are open. Wait for one to expire and try again.");
      const parsed = pairingFields.safeParse(fields);
      if (!parsed.success) throw new Error("Those pairing details are not valid.");
      if (parsed.data.token || parsed.data.imapPassword) throw new Error("Never put a token or password into a setup link: it is entered on the setup page.");
      const id = randomBytes(24).toString("base64url");
      drafts.set(id, { fields: parsed.data, at: o.now() });
      const url = `${origin.origin}/connect/observe?id=${id}`;
      return { id, url, qr: qrSvg(url) };
    },

    inspect(id: string) {
      const d = draftFor(id);
      if (!d) return undefined;
      const origin = originOf();
      const url = `${origin.origin}/connect/observe?id=${id}`;
      return {
        fields: d.fields, vault: o.vault.state(), qr: qrSvg(url), link: url,
        publicLink: origin.protocol === "https:",
        presets: PRESETS.map((p) => ({ id: p.id, title: p.title, about: p.about, hostLabel: p.hostLabel, keyLabel: p.keyLabel, keyUrl: p.keyUrl, help: p.help, views: p.views.map((v) => v.id) })),
        kinds: KINDS,
      };
    },

    async submit(input: z.infer<typeof submitInput>): Promise<{ message: string; source: ObserverView; hookUrl?: string }> {
      const d = draftFor(input.id);
      if (!d) throw new Error("This setup link expired. Ask IMPEX for a new one.");
      if (d.busy) throw new Error("This connection is already being set up.");
      d.busy = true;
      try {
        const { id: _id, payload, passphrase, ...entered } = input;
        let fields: PairingFields = { ...d.fields };
        for (const [k, v] of Object.entries(entered)) if (v !== undefined && v !== "") (fields as Record<string, unknown>)[k] = v;
        if (payload) {
          const parsed = parsePairing(payload);
          if ("link" in parsed) throw new Error("That is this IMPEX page's own link, not a connection code.");
          // What was typed wins; the scanned code fills the rest.
          fields = { ...parsed.fields, ...Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined && v !== "")) };
        }
        const kind = fields.kind ?? (fields.imapServer ? "imap" : fields.preset ? "api" : fields.url ? (fields.token ? "page" : "feed") : undefined);
        if (!kind) throw new Error("Choose what to connect: a service, a feed, a mailbox, a page or a webhook.");
        if (kind !== "webhook") unlock(passphrase);
        let made: { record: ObserverSource; secret: string; note: string };
        let hookUrl: string | undefined;
        if (kind === "api") made = await connectApi(fields);
        else if (kind === "feed") made = await connectFeed(fields);
        else if (kind === "page") made = await connectPage(fields);
        else if (kind === "imap") made = await connectImap(fields);
        else {
          const origin = originOf();
          const secret = randomBytes(24).toString("base64url");
          const id = uniqueId(fields.name ?? "webhook");
          made = { record: { id, kind: "webhook", title: `Webhook ${id}`, about: "events that other services post to IMPEX's address", hookHash: createHash("sha256").update(secret).digest("hex"), addedAt: new Date(o.now()).toISOString(), verified: false }, secret: "", note: "" };
          hookUrl = `${origin.origin}/hook/observer/${id}/${secret}`;
          made.note = "The webhook is ready. Give the address below to the service that should post events; it is shown only now.";
        }
        if (made.secret) o.vault.put(secretName(made.record.id), made.secret);
        save([...all(), made.record]);
        drafts.delete(input.id);
        const view = list().find((v) => v.id === made.record.id)!;
        return { message: made.note, source: view, ...(hookUrl ? { hookUrl } : {}) };
      } finally {
        d.busy = false;
      }
    },

    async read(id: string, q: ReadInput, signal: AbortSignal): Promise<string> {
      const s = setting(id) ?? all().find((x) => x.title.toLowerCase() === id.toLowerCase());
      if (!s) throw new Error(`No observer called "${id.slice(0, 40)}". Connected: ${all().map((x) => x.id).join(", ") || "none"}.`);
      try {
        if (s.kind === "api") return await readApi(s, q, signal);
        if (s.kind === "feed") return await readFeed(s, q, signal);
        if (s.kind === "page") return await readPage(s, q, signal);
        if (s.kind === "imap") return await readMail(s, q, signal);
        return readHook(s, q);
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        // Only what the service did is remembered as its problem: a wrong argument or a locked vault is not.
        if (/answered HTTP|did not answer|ended before|refused \w+:|redirected/.test(message)) update(s.id, { lastError: message.slice(0, 280) });
        throw e;
      }
    },

    remove(id: string): boolean {
      const s = setting(id);
      if (!s) return false;
      save(all().filter((x) => x.id !== id));
      if (o.vault.state() === "unlocked") o.vault.remove(secretName(id));
      fs.rmSync(path.join(o.hooksDir, `${id}.jsonl`), { force: true });
      return true;
    },

    /** A POST to /hook/observer/<id>/<secret>: stored as an untrusted event. 404 hides whether the id or the secret was wrong. */
    ingest(id: string, secret: string, body: Buffer, contentType: string): "ok" | "unknown" | "limited" {
      const s = setting(id);
      if (!s || s.kind !== "webhook" || !s.hookHash) return "unknown";
      const given = createHash("sha256").update(secret).digest();
      if (!timingSafeEqual(given, Buffer.from(s.hookHash, "hex"))) return "unknown";
      const recent = (hookTimes.get(id) ?? []).filter((t) => o.now() - t < 60_000);
      if (recent.length >= HOOK_PER_MINUTE) { hookTimes.set(id, recent); return "limited"; }
      hookTimes.set(id, [...recent, o.now()]);
      const text = body.subarray(0, HOOK_MAX_BODY).toString("utf8").replace(/\0/g, "");
      const file = path.join(o.hooksDir, `${id}.jsonl`);
      fs.mkdirSync(o.hooksDir, { recursive: true });
      fs.appendFileSync(file, `${JSON.stringify({ at: new Date(o.now()).toISOString(), type: contentType.slice(0, 60), body: text })}\n`, { mode: 0o600 });
      try {
        const lines = fs.readFileSync(file, "utf8").split("\n").filter(Boolean);
        if (lines.length > HOOK_KEEP * 2) fs.writeFileSync(file, `${lines.slice(-HOOK_KEEP).join("\n")}\n`, { mode: 0o600 });
      } catch { /* trimming is housekeeping */ }
      worked(id);
      try { o.onEvent?.(id); } catch { /* a listener never fails an accepted event */ }
      return "ok";
    },
  };
}
export type Observer = ReturnType<typeof createObserver>;
