// Mailbox addresses for public accounts (ADR-0171): derived, permanent, unique. The Worker's one route covers every
// name, so there is never a Cloudflare rule per user. Pure functions; the store keeps the assignment.

/** Names nobody may hold: role addresses mail systems and abuse desks expect, plus IMPEX's own. */
export const RESERVED_NAMES: ReadonlySet<string> = new Set([
  "admin", "administrator", "root", "postmaster", "hostmaster", "webmaster", "abuse", "security", "support", "help", "info",
  "contact", "sales", "billing", "legal", "privacy", "noreply", "no-reply", "donotreply", "do-not-reply", "mailer-daemon",
  "daemon", "bounce", "bounces", "dmarc", "dmarc-reports", "spam", "owner", "staff", "team", "office", "mail", "email",
  "www", "ftp", "smtp", "imap", "pop", "pop3", "ns1", "ns2", "api", "app", "web", "status", "test", "testing", "null",
  "undefined", "me", "you", "user", "users", "account", "accounts", "service", "system", "robot", "bot", "impex", "ai",
  "michael", "haber", "founder", "ceo", "press", "jobs", "careers", "hello", "hi", "feedback", "newsletter", "news",
]);

export const LOCAL_MIN = 3;
export const LOCAL_MAX = 30;

/** The part before the `@`, reduced to what we hand out: lowercase letters, digits, `.`, `_`, `-`; no `+tag`. */
export function cleanLocal(input: string): string {
  const base = input.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split("+")[0]!;
  return base.replace(/[^a-z0-9._-]+/g, "").replace(/[._-]{2,}/g, (m) => m[0]!).replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "").slice(0, LOCAL_MAX).replace(/[^a-z0-9]+$/g, "");
}

/** True when a name may be handed out as it is (shape, length, not reserved). */
export function usableLocal(name: string): boolean {
  return /^[a-z0-9][a-z0-9._-]*[a-z0-9]$/.test(name) && name.length >= LOCAL_MIN && name.length <= LOCAL_MAX && !RESERVED_NAMES.has(name);
}

/** The next candidate for `seed`: the clean name first, then with a short random suffix; `random` is injectable for tests. */
export function* candidates(seed: string, random: () => string): Generator<string> {
  const base = cleanLocal(seed);
  if (usableLocal(base)) yield base;
  const stem = (usableLocal(base) || base.length >= 2 ? base : "user").slice(0, LOCAL_MAX - 5).replace(/[^a-z0-9]+$/g, "") || "user";
  for (let i = 0; i < 64; i++) {
    const name = `${stem}${random()}`;
    if (usableLocal(name)) yield name;
  }
  // Last resort, no seed at all: a long random name.
  for (let i = 0; i < 64; i++) yield `user${random()}${random()}`.slice(0, LOCAL_MAX);
}

/**
 * Splits an address into its mailbox name and domain. `name+tag@domain` routes to `name`. Rejects anything that is not one
 * plain address (display names, comments, several addresses, control characters).
 */
export function parseAddress(raw: string): { local: string; domain: string } | undefined {
  const s = raw.trim();
  if (s.length > 254 || /[\s<>(),;:"\\\u0000-\u001f]/.test(s)) return undefined;
  const at = s.lastIndexOf("@");
  if (at < 1 || at !== s.indexOf("@")) return undefined;
  const local = s.slice(0, at).toLowerCase();
  const domain = s.slice(at + 1).toLowerCase();
  if (!/^[a-z0-9._+-]{1,64}$/.test(local) || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)) return undefined;
  return { local: local.split("+")[0]!, domain };
}

export const DEFAULT_MAIL_DOMAIN = "impex.dpdns.org";
