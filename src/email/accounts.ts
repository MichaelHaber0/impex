// Several Gmail accounts side by side (ADR-0085). The main account is the one IMPEX already had (GMAIL_* in .env or
// the Google connection); each extra account has a short label, its address and its own refresh token, kept only in
// the encrypted vault (never in prompts, logs or memory). Every email tool call names or resolves to exactly one
// account; a send never guesses: with several accounts it must name one or be a reply from the account that got the mail.
// With several accounts, message ids carry their account ("saunders:18c2..."), so one account's mail is never read or
// answered through another.
import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { SecretVault } from "../secrets/vault.ts";
import { createGmailClient, type GmailClient, type GmailCredentials } from "./gmail.ts";
import { NotAttempted } from "../tools/outcome.ts";
import { buildAuthUrl, exchangeGrant, pkce, startLoopback } from "./oauth.ts";

export const LABEL = /^[a-z0-9][a-z0-9-]{0,23}$/;
export const ACCOUNT_KEY = "gmail.account.";
const META_KEY = "gmail.accounts";
export const GMAIL_ONLY_SCOPE = "https://www.googleapis.com/auth/gmail.modify";
const PREFIXED = /^([a-z0-9][a-z0-9-]{0,23}):([^:\s]+)$/;

const stored = z.object({
  clientId: z.string().min(1), clientSecret: z.string().min(1), refreshToken: z.string().min(1),
  scope: z.string(), address: z.string().min(3), addedAt: z.string().optional(),
});
const metaSchema = z.object({ default: z.string().optional(), primaryLabel: z.string().optional() });
type Meta = z.infer<typeof metaSchema>;

export interface MailAccount {
  label: string;
  /** Known address: always for vault accounts, after the first profile call for the main one. */
  address?: string;
  primary: boolean;
  client: GmailClient;
}

export type Purpose = "read" | "send";

export interface MailAccounts {
  /** The main account first, then the vault accounts by label. Only the main one while the vault is locked. */
  list(): MailAccount[];
  /** True when the vault holds accounts that cannot be used because it is locked (or not unlocked yet). */
  locked(): boolean;
  /** The account reads use when none is named: the chosen default, else the main account. */
  defaultLabel(): string | undefined;
  /**
   * Exactly one account for this call, or an error that says why and lists the accounts.
   * `id` may carry an account prefix; it is returned without it. `send`: with several accounts, never a default.
   */
  resolve(o: { account?: string; id?: string; purpose: Purpose }, signal?: AbortSignal): Promise<{ account: MailAccount; id?: string }>;
  /** The account's address from Gmail itself. Refuses when a vault account's token now signs in to another mailbox. */
  verify(a: MailAccount, signal?: AbortSignal): Promise<string>;
  /** An id as shown to the model: prefixed with the label when there are several accounts. */
  showId(a: MailAccount, id: string): string;
  /** The vault account signed in to exactly this address (e.g. the Saunders sales mailbox), if any. */
  byAddress(address: string): MailAccount | undefined;
  /** "saunders <sales@x.com>" */
  describe(a: MailAccount): string;
  add(label: string, grant: GmailCredentials & { scope: string }, address: string): void;
  /** Learn the main account's address from Gmail, so add() can refuse a second label for the same mailbox. */
  learnAddresses(signal?: AbortSignal): Promise<void>;
  rename(from: string, to: string): void;
  setDefault(label: string): void;
  remove(label: string): boolean;
}

export function checkLabel(label: string): string {
  const l = label.trim().toLowerCase();
  if (!LABEL.test(l) || l === "all") throw new Error(`"${label}" is not a usable account label: use 1-24 lowercase letters, digits or dashes (e.g. personal, saunders), and not "all".`);
  return l;
}

export function createMailAccounts(o: {
  vault?: SecretVault;
  /** The main account (GMAIL_* or the Google connection), read each time: it can change at run time. */
  primary: () => GmailClient | undefined;
  makeClient?: (creds: GmailCredentials, checkAccess: () => void, label: string) => GmailClient;
  /** What Google says each time a vault account's sign-in is used for a new key: access taken back at Google shows there (E-2863). */
  onSignIn?: (label: string, outcome: { ok: true } | { ok: false; error: string }) => void;
}): MailAccounts {
  const make = o.makeClient ?? ((creds, checkAccess, label) => createGmailClient(creds, { checkAccess, reauthorizeHint: "Remove the account and add it again with email_accounts.", ...(o.onSignIn ? { onSignIn: (outcome) => o.onSignIn!(label, outcome) } : {}) }));
  const clients = new Map<string, { value: string; client: GmailClient }>();
  const profiles = new WeakMap<GmailClient, string>();
  const unlocked = () => o.vault?.state() === "unlocked";

  function meta(): Meta {
    const raw = unlocked() ? o.vault!.get(META_KEY) : undefined;
    if (!raw) return {};
    try { return metaSchema.parse(JSON.parse(raw)); } catch { return {}; }
  }
  function saveMeta(m: Meta) {
    requireVault();
    o.vault!.put(META_KEY, JSON.stringify(m));
  }
  function requireVault() {
    if (!o.vault) throw new Error("This IMPEX has no vault, so extra Gmail accounts cannot be stored.");
    if (!unlocked()) throw new Error("Unlock the IMPEX vault first (Telegram: /vault unlock <passphrase>, or the setup page email_accounts add opens).");
  }
  const primaryLabel = () => meta().primaryLabel ?? "main";

  function vaultAccounts(): MailAccount[] {
    if (!unlocked()) return [];
    const out: MailAccount[] = [];
    for (const name of o.vault!.list().filter((n) => n.startsWith(ACCOUNT_KEY)).sort()) {
      const label = name.slice(ACCOUNT_KEY.length);
      const value = o.vault!.get(name);
      if (!value || !LABEL.test(label)) continue;
      let entry: z.infer<typeof stored>;
      try { entry = stored.parse(JSON.parse(value)); } catch { continue; }
      let c = clients.get(label);
      if (c?.value !== value) {
        // The client stops working the moment the vault locks or this entry changes (removed, replaced).
        c = { value, client: make({ clientId: entry.clientId, clientSecret: entry.clientSecret, refreshToken: entry.refreshToken }, () => {
          if (!unlocked() || o.vault!.get(name) !== value) throw new Error(`The Gmail account ${label} is not available: unlock the vault, or add the account again.`);
        }, label) };
        clients.set(label, c);
      }
      out.push({ label, address: entry.address, primary: false, client: c.client });
    }
    return out;
  }

  function list(): MailAccount[] {
    const p = o.primary();
    const main: MailAccount[] = p ? [{ label: primaryLabel(), primary: true, client: p, ...(profiles.get(p) ? { address: profiles.get(p)! } : {}) }] : [];
    return [...main, ...vaultAccounts().filter((a) => !main.some((m) => m.label === a.label))];
  }

  const describe = (a: MailAccount) => `${a.label}${a.address ? ` <${a.address}>` : ""}${a.primary ? " (main)" : ""}`;
  const names = (all: MailAccount[]) => all.map(describe).join(", ");

  async function addressOf(a: MailAccount, signal?: AbortSignal): Promise<string | undefined> {
    if (a.address) return a.address;
    const known = profiles.get(a.client);
    if (known) return known;
    try {
      const addr = (await a.client.profile(signal)).emailAddress.toLowerCase();
      profiles.set(a.client, addr);
      return addr;
    } catch { return undefined; }
  }

  function defaultLabel(): string | undefined {
    const all = list();
    const d = meta().default;
    if (d && all.some((a) => a.label === d)) return d;
    return all.find((a) => a.primary)?.label ?? (all.length === 1 ? all[0]!.label : undefined);
  }

  return {
    list,
    locked: () => Boolean(o.vault && o.vault.state() === "locked"),
    defaultLabel,
    describe,
    byAddress: (address) => {
      const a = address.trim().toLowerCase();
      return a ? vaultAccounts().find((x) => x.address === a) : undefined;
    },
    showId: (a, id) => (list().length > 1 ? `${a.label}:${id}` : id),
    async resolve({ account, id, purpose }, signal) {
      const all = list();
      const lockedNote = o.vault?.state() === "locked" ? " Other accounts are in the vault, which is locked: unlock it to use them." : "";
      if (!all.length) throw new NotAttempted(`No Gmail account is connected.${lockedNote}`);
      let fromId: string | undefined;
      let bare = id;
      const m = id ? PREFIXED.exec(id.trim()) : null;
      if (m) { fromId = m[1]; bare = m[2]; }
      const find = async (name: string) => {
        const n = name.trim().toLowerCase().replace(/^.*<([^>]+)>.*$/, "$1");
        const byLabel = all.find((a) => a.label === n);
        if (byLabel || !n.includes("@")) return byLabel;
        for (const a of all) if ((await addressOf(a, signal)) === n) return a;
        return undefined;
      };
      const named = account && account.trim().toLowerCase() !== "default" ? await find(account) : undefined;
      if (account && account.trim().toLowerCase() !== "default" && !named) throw new NotAttempted(`No Gmail account "${account}". Connected: ${names(all)}.${lockedNote}`);
      const byId = fromId ? all.find((a) => a.label === fromId) : undefined;
      if (fromId && !byId) throw new NotAttempted(`The id ${id} belongs to the Gmail account "${fromId}", which is not connected. Connected: ${names(all)}.${lockedNote}`);
      if (named && byId && named !== byId) throw new NotAttempted(`Refused: ${id} is a message in the ${byId.label} account, not ${named.label}. One account's mail is never used from another account.`);
      let chosen = named ?? byId;
      if (!chosen && all.length === 1) chosen = all[0];
      if (!chosen && purpose === "read" && (!account || account.trim().toLowerCase() === "default")) {
        const d = defaultLabel();
        chosen = all.find((a) => a.label === d);
      }
      if (!chosen) {
        throw new NotAttempted(purpose === "send"
          ? `Several Gmail accounts are connected, so say which one to send from with account: ${names(all)}. IMPEX never picks the sending account by itself.`
          : `Several Gmail accounts are connected; name one with account: ${names(all)}.`);
      }
      return { account: chosen, ...(bare !== undefined ? { id: bare } : {}) };
    },
    async verify(a, signal) {
      const addr = (await a.client.profile(signal)).emailAddress.toLowerCase();
      profiles.set(a.client, addr);
      if (!a.primary && a.address && addr !== a.address.toLowerCase()) {
        throw new Error(`Refused: the sign-in stored for ${a.label} opens ${addr}, not ${a.address}. Remove the account and add it again.`);
      }
      return addr;
    },
    async learnAddresses(signal) {
      for (const a of list()) await addressOf(a, signal);
    },
    add(label, grant, address) {
      const l = checkLabel(label);
      requireVault();
      const addr = address.trim().toLowerCase();
      const clash = list().find((a) => a.label === l || (a.address ?? "").toLowerCase() === addr);
      if (clash?.label === l && !clash.primary && clash.address === addr) { /* same account signed in again: replace the token */ }
      else if (clash) throw new Error(clash.label === l
        ? `There is already a Gmail account labelled ${l} (${clash.address ?? "main"}). Pick another label or remove it first.`
        : `${addr} is already connected as ${clash.label}. Sign in with the other Google account.`);
      o.vault!.put(`${ACCOUNT_KEY}${l}`, JSON.stringify({ clientId: grant.clientId, clientSecret: grant.clientSecret, refreshToken: grant.refreshToken, scope: grant.scope, address: addr, addedAt: new Date().toISOString() }));
    },
    rename(from, to) {
      requireVault();
      const f = from.trim().toLowerCase();
      const t = checkLabel(to);
      const all = list();
      const acc = all.find((a) => a.label === f);
      if (!acc) throw new Error(`No Gmail account "${from}". Connected: ${names(all)}.`);
      if (all.some((a) => a.label === t)) throw new Error(`The label ${t} is already used.`);
      const m = meta();
      if (acc.primary) m.primaryLabel = t;
      else {
        const value = o.vault!.get(`${ACCOUNT_KEY}${f}`)!;
        o.vault!.put(`${ACCOUNT_KEY}${t}`, value);
        o.vault!.remove(`${ACCOUNT_KEY}${f}`);
        clients.delete(f);
      }
      if (m.default === f) m.default = t;
      saveMeta(m);
    },
    setDefault(label) {
      requireVault();
      const l = label.trim().toLowerCase();
      const all = list();
      if (!all.some((a) => a.label === l)) throw new Error(`No Gmail account "${label}". Connected: ${names(all)}.`);
      saveMeta({ ...meta(), default: l });
    },
    remove(label) {
      requireVault();
      const l = label.trim().toLowerCase();
      if (list().find((a) => a.label === l)?.primary) throw new Error(`${l} is the main Gmail account (from .env or the Google connection); disconnect it there.`);
      const removed = o.vault!.remove(`${ACCOUNT_KEY}${l}`);
      clients.delete(l);
      const m = meta();
      if (removed && m.default === l) { delete m.default; saveMeta(m); }
      return removed;
    },
  };
}

/** Google sign-in for one more account: the browser comes back to a one-time listener on 127.0.0.1 (as gmail:auth does). */
export interface SignInDeps {
  client: Omit<GmailCredentials, "refreshToken">;
  loopback?: typeof startLoopback;
  exchange?: typeof exchangeGrant;
  makeClient?: (creds: GmailCredentials) => Pick<GmailClient, "profile">;
}

/**
 * Starts the sign-in and returns the Google link at once; `done` settles when Google answers (or after 5 minutes).
 * Only Gmail is asked for, and Google always shows its account chooser, so the browser's current account is not taken silently.
 */
export async function startAccountSignIn(accounts: MailAccounts, label: string, deps: SignInDeps): Promise<{ url: string; done: Promise<string> }> {
  const l = checkLabel(label);
  if (accounts.list().some((a) => a.label === l)) throw new Error(`There is already a Gmail account labelled ${l}. Pick another label, or remove it first.`);
  const { verifier, challenge } = pkce();
  const state = randomBytes(16).toString("base64url");
  const lb = await (deps.loopback ?? startLoopback)({ state });
  const url = buildAuthUrl({ clientId: deps.client.clientId, redirectUri: lb.redirectUri, state, codeChallenge: challenge, scope: GMAIL_ONLY_SCOPE, chooseAccount: true });
  const done = (async () => {
    try {
      const code = await lb.code;
      const grant = await (deps.exchange ?? exchangeGrant)({ ...deps.client, code, verifier, redirectUri: lb.redirectUri });
      const creds = { ...deps.client, refreshToken: grant.refreshToken };
      const { emailAddress } = await (deps.makeClient ?? ((c) => createGmailClient(c)))(creds).profile();
      await accounts.learnAddresses();
      accounts.add(l, { ...creds, scope: grant.scope ?? GMAIL_ONLY_SCOPE }, emailAddress);
      return emailAddress.toLowerCase();
    } finally {
      lb.close();
    }
  })();
  done.catch(() => {}); // the caller reports the outcome
  return { url, done };
}
