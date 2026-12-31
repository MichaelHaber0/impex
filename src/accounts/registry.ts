// One list of every account of Michael's that IMPEX can act with (ADR-0514): the Google sign-in with each permission it
// holds, further Gmail accounts, every connection (an official API with a key, a hosted connector, a website signed in to
// in IMPEX's own browser). It owns no sign-in and keeps no secret: it reads what the existing parts already know and says it
// in one shape, for the model (`my_accounts`), for the window (`accounts` in GET /v1/overview) and for Dive. A new service needs no change
// here: it arrives as a connection.
// What is kept (data/accounts-health.json): for each account the time of the last request that worked and of the last one the
// service refused, and a word for why. Never a token, a key, a cookie or an answer of the service.
import { z } from "zod";
import { GOOGLE_SCOPE_ABOUT } from "../connections/google-services.ts";
import type { ConnectionView } from "../connections/manager.ts";
import { jsonFile, objectOf } from "../shared/json-store.ts";
import type { Tool } from "../tools/registry.ts";

export type AccountMethod = "oauth" | "api_key" | "connector" | "browser_session";
export type AccountStatus = "connected" | "unverified" | "needs_sign_in" | "locked" | "error";

export interface AccountView {
  /** Stable name: "google", "gmail:saunders", or a connection's name. */
  id: string;
  service: string;
  /** Who is signed in, from the service itself. Undefined: the service was never asked, or does not say. */
  identity?: string;
  method: AccountMethod;
  status: AccountStatus;
  /** What he allowed, in his words. */
  permissions: string[];
  /** Tool groups (load_tools) or tools that use this account. */
  capabilities: string[];
  lastOkAt?: string;
  lastRefusedAt?: string;
  /** One line: what its state means and, when something is needed, what only he can do. */
  health: string;
  /** The account reads use when a task names none (several accounts of one service). */
  isDefault?: boolean;
}

export interface GoogleState {
  /** Who signed in, kept with the sign-in. */
  address?: string;
  scopes: string[]; gmail: boolean; driveRead: boolean; driveFile: boolean; calendar: boolean; youtube: boolean; youtubeManage: boolean;
}
/** `env`: the mailbox set up in .env (GMAIL_*), whose sign-in nobody watches. */
export interface ExtraMail { label: string; address?: string; isDefault: boolean; env?: boolean }

export interface AccountsDeps {
  file: string;
  now: () => number;
  vaultState: () => "uninitialized" | "locked" | "unlocked";
  google: () => GoogleState | undefined;
  /** The Google account's address, asked of Google. */
  googleIdentity: (signal?: AbortSignal) => Promise<string | undefined>;
  /** Gmail accounts beyond the main one. */
  extraMail: () => ExtraMail[];
  /** The main mailbox is the default for reads. */
  mainMailIsDefault: () => boolean;
  connections: () => ConnectionView[];
  warn?: (detail: string) => void;
  /** A request with this account's sign-in worked. Told each time: a job may have waited for it over a restart (E-2874). */
  onBack?: (id: string) => void;
}

interface Health { okAt?: string; refusedAt?: string; why?: string }
const WHY = /^[a-z_]{1,24}$/;

/** A failure's class from its own text: only these words are kept, never the text. */
export function refusalClass(message: string): string | undefined {
  if (/\binvalid_grant\b|expired or (?:taken back|revoked)|no longer accepts/i.test(message)) return "sign_in_ended";
  if (/\b(?:HTTP|status|code)\s*:?\s*401\b|unauthori[sz]ed|invalid_client|deleted_client/i.test(message)) return "refused";
  if (/does not include|insufficient|\b(?:HTTP|status|code)\s*:?\s*403\b|refused:/i.test(message)) return "permission_missing";
  return undefined;
}

export function createAccounts(o: AccountsDeps) {
  const store = jsonFile<Record<string, Health>>(o.file, {
    empty: () => ({}),
    parse: (data) => Object.fromEntries(Object.entries(objectOf(data)).flatMap(([k, v]) => {
      const h = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
      const at = (x: unknown) => (typeof x === "string" && !Number.isNaN(Date.parse(x)) ? x : undefined);
      const entry: Health = { ...(at(h.okAt) ? { okAt: at(h.okAt)! } : {}), ...(at(h.refusedAt) ? { refusedAt: at(h.refusedAt)! } : {}), ...(typeof h.why === "string" && WHY.test(h.why) ? { why: h.why } : {}) };
      return /^[a-z0-9:_-]{1,64}$/.test(k) ? [[k, entry]] : [];
    })),
    holds: "account health", ...(o.warn ? { warn: o.warn } : {}), now: o.now,
  });
  let health: Record<string, Health> = {};
  try { health = store.read(); } catch (e) { o.warn?.(e instanceof Error ? e.message : String(e)); }
  let savedAt = 0;
  const save = (force: boolean) => {
    if (!force && o.now() - savedAt < 60_000) return; // a busy task does not write the file on every request
    savedAt = o.now();
    try { store.write(health); } catch (e) { o.warn?.(e instanceof Error ? e.message : String(e)); }
  };
  /** Who a sign-in without a kept address is, for that very sign-in: the next account may hold the same permissions (E-2862). */
  let identity: { of: GoogleState; who?: string; at: number } | undefined;

  /** A request with this account's sign-in worked. */
  function worked(id: string): void {
    const h = (health[id] ??= {});
    const cleared = h.refusedAt !== undefined;
    h.okAt = new Date(o.now()).toISOString();
    delete h.refusedAt; delete h.why;
    save(cleared);
    o.onBack?.(id); // a job that waited for this sign-in can go on (src/accounts/go-on.ts)
  }
  /** The service refused this account's sign-in or permission. Other failures (a timeout, a 500) say nothing about the account. */
  function failed(id: string, message: string): void {
    const why = refusalClass(message);
    if (!why) return;
    Object.assign((health[id] ??= {}), { refusedAt: new Date(o.now()).toISOString(), why });
    save(true);
  }
  /** Runs a call that uses the account and keeps what it says about the sign-in. */
  function watch<A extends unknown[], R>(id: string, fn: (...a: A) => Promise<R>): (...a: A) => Promise<R> {
    return async (...a) => {
      try { const r = await fn(...a); worked(id); return r; } catch (e) { failed(id, e instanceof Error ? e.message : String(e)); throw e; }
    };
  }

  function googleView(g: GoogleState): AccountView {
    const h = health.google ?? {};
    const caps = [...(g.gmail ? ["email (Gmail)"] : []), ...(g.driveRead || g.driveFile ? ["email (Drive: drive_search, drive_read)"] : []), ...(g.calendar ? ["schedule (Google Calendar)"] : []), ...(g.youtube ? ["youtube"] : [])];
    const who = g.address ?? (identity?.of === g ? identity.who : undefined);
    const ended = h.why === "sign_in_ended" || h.why === "refused";
    return {
      id: "google", service: "Google Account", ...(who ? { identity: who } : {}), method: "oauth",
      status: ended ? "needs_sign_in" : h.okAt ? "connected" : "unverified",
      permissions: g.scopes.map((s) => GOOGLE_SCOPE_ABOUT[s]).filter((s): s is string => Boolean(s)),
      capabilities: caps, ...(h.okAt ? { lastOkAt: h.okAt } : {}), ...(h.refusedAt ? { lastRefusedAt: h.refusedAt } : {}),
      health: ended ? "Google no longer accepts the sign-in. He connects again: connect_service {\"name\":\"google\"}."
        : h.why === "permission_missing" ? "Signed in, but a permission was missing for the last request. Ask for it with connect_service (for YouTube: {\"name\":\"youtube\"})."
        : h.okAt ? "Working: Google accepted the sign-in." : "Signed in; no request has been made with it since it was saved.",
      ...(g.gmail && o.mainMailIsDefault() ? { isDefault: true } : {}),
    };
  }
  function connectionView(c: ConnectionView): AccountView {
    const method: AccountMethod = c.route === "browser" ? "browser_session" : c.route === "api" || c.usesKey ? "api_key" : "connector";
    const status: AccountStatus = c.waitingForVault ? "locked" : c.status === "sign_in" ? "needs_sign_in" : c.status === "error" ? "error" : c.verified ? "connected" : "unverified";
    return {
      id: c.name, service: c.title, method, status,
      permissions: [method === "browser_session" ? "whatever he can do on the website himself" : method === "api_key" ? "what the key he entered allows" : "what he allowed on the service's own page"],
      capabilities: c.status === "connected" || c.status === "configured" ? c.groups ?? [c.name] : [],
      ...(c.evidence ? { lastOkAt: c.evidence.at } : {}),
      health: status === "locked" ? "Its key is in the vault, which is locked."
        : status === "needs_sign_in" ? c.needs ?? "He has to sign in on the service's own page."
        : status === "error" ? `Not working. check_connection {"name":"${c.name}"} tries it now and says why.` // the reason can be the other server's own words (E-2860)
        : status === "connected" ? (method === "browser_session" ? "A sign-in was completed in IMPEX's browser on this computer." : "Working: a real request succeeded.")
        : "Set up; the first request that succeeds proves it. Who is signed in was not checked.",
    };
  }

  function list(): AccountView[] {
    const out: AccountView[] = [];
    const g = o.google();
    if (g) out.push(googleView(g));
    else if (o.vaultState() === "locked") out.push({ id: "google", service: "Google Account", method: "oauth", status: "locked", permissions: [], capabilities: [], health: "The vault is locked: whether a Google sign-in is kept is known once he unlocks it." });
    for (const m of o.extraMail()) {
      const id = `gmail:${m.label}`;
      const h = health[id] ?? {};
      out.push({ id, service: "Gmail", ...(m.address ? { identity: m.address } : {}), method: "oauth", status: h.why ? "needs_sign_in" : m.env ? "unverified" : "connected",
        permissions: [GOOGLE_SCOPE_ABOUT["https://www.googleapis.com/auth/gmail.modify"]!], capabilities: [`email (account "${m.label}")`],
        ...(h.okAt ? { lastOkAt: h.okAt } : {}), ...(h.refusedAt ? { lastRefusedAt: h.refusedAt } : {}),
        health: h.why ? "Google refused this account's sign-in. He adds the account again (email_accounts, action add)." : m.env ? "Set up in .env (GMAIL_*); the first request that succeeds proves it." : "Signed in; the address was confirmed by Gmail when it was added.",
        ...(m.isDefault ? { isDefault: true } : {}) });
    }
    for (const c of o.connections()) if (c.name !== "google") out.push(connectionView(c));
    return out;
  }

  /** Ask Google who the connected account is (once per sign-in; again after ten minutes when it could not say). */
  async function learnIdentity(signal?: AbortSignal): Promise<void> {
    const g = o.google();
    if (!g) return void (identity = undefined);
    if (g.address || (identity?.of === g && (identity.who || o.now() - identity.at < 600_000))) return;
    try {
      const who = await o.googleIdentity(signal);
      identity = { of: g, at: o.now(), ...(who ? { who } : {}) };
      if (who) worked("google");
    } catch (e) {
      identity = { of: g, at: o.now() };
      failed("google", e instanceof Error ? e.message : String(e));
    }
  }

  const describe = (a: AccountView): string =>
    `- ${a.id}: ${a.service}${a.identity ? ` as ${a.identity}` : ""}${a.isDefault ? " (default)" : ""} | ${a.method.replace("_", " ")} | ${a.status.replace(/_/g, " ")}${a.lastOkAt ? `, last worked ${a.lastOkAt.slice(0, 16)}Z` : ""}\n  allows: ${a.permissions.join("; ") || "nothing yet"}\n  use: ${a.capabilities.join(", ") || "nothing until it is connected"}\n  ${a.health}`;

  const input = z.object({ service: z.string().min(2).max(40).optional().describe("Only accounts of this service, e.g. google, youtube, github.") }).strict();
  const tool: Tool<z.infer<typeof input>> = {
    name: "my_accounts",
    group: "connections", // not sent with every request (free models have a small window); "my accounts", a service's name or a sign-in word loads it
    description: "Which of Michael's accounts IMPEX is connected to, as whom, what each allows and whether it works now. Look here before asking him which service or account to use, and when a sign-in fails.",
    risk: "read_only",
    privateOutput: true,
    input,
    async run(i, ctx) {
      await learnIdentity(ctx.signal);
      const want = i.service?.toLowerCase();
      const all = list();
      const shown = want ? all.filter((a) => `${a.id} ${a.service} ${a.capabilities.join(" ")} ${a.permissions.join(" ")}`.toLowerCase().includes(want)) : all;
      if (!shown.length) return want ? `No connected account for "${i.service}". Connected: ${all.map((a) => a.id).join(", ") || "none"}. connect_service connects one; a website he is signed in to on his PC can be used in the PC's browser.` : "No account is connected yet. connect_service connects one.";
      return `${shown.map(describe).join("\n")}\nA website with no entry here can still be used where he is already signed in: IMPEX's own browser or the PC's browser. Check on the page which account is signed in before acting.`;
    },
  };

  /** When the service ended this account's sign-in, while that is still its state. */
  const endedAt = (id: string): string | undefined => (health[id]?.why === "sign_in_ended" ? health[id]!.refusedAt : undefined);

  return { list, learnIdentity, worked, failed, watch, tool, endedAt, flush: () => save(true) };
}

export type Accounts = ReturnType<typeof createAccounts>;

/**
 * For Dive, which works his real screen (ADR-0514, E-2854): how it treats the accounts there, in the words of its own instructions ("the
 * user"; "him" would be whoever he writes to). It names no account of his: `my_accounts` keeps that list from models that may learn from it,
 * and Dive's live model is one (E-2868). Passwords and sign-in pages stay as ADR-0443 has them.
 */
const DIVE_ACCOUNTS = "Accounts, no job by itself: when the user names an account (my school account, my work mail), first of all see which one is signed in, on the page or in its account menu, "
  + "and switch to theirs there before you do anything else. If you cannot switch, stop and say which account is signed in. When they name none, use the one that is signed in, and after you sent, "
  + "bought or deleted something say with which account. A code sent to the user and a check that one is human are theirs to do: say so, wait, then go on.";
/** His own rules first. Dive takes the first twelve entries: from twelve rules on the line stands under the twelfth, so that neither falls out. */
export const forDive = (rules: readonly string[]): string[] =>
  rules.length < 12 ? [...rules, DIVE_ACCOUNTS] : rules.map((r, i) => (i === 11 ? `${r}\n${DIVE_ACCOUNTS}` : r));
