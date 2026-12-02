// Wrong sign-in tries (audit B-22, review F-1 of 2026-12-02). /v1/login hands out the master API token, so it is
// guarded two ways:
// - Per client: five wrong tries in 15 minutes lock that client out, so nobody else can lock Michael out.
// - Across all clients: once many tries have failed, sign-in takes one try at a time with a pause between, so an
//   attacker who comes from many addresses gains nothing, while Michael can still sign in.
// Who a client is comes from the socket. A forwarded header (cf-connecting-ip, x-forwarded-for) is believed only when
// the owner said which proxy sits in front (IMPEX_TRUST_PROXY), and only on a connection from this machine: a header
// alone is written by whoever sends the request, so trusting it let every try pick a fresh, unlocked identity.
import type http from "node:http";

/** `cloudflare`: cloudflared on this machine (Cloudflare writes CF-Connecting-IP itself). `xff`: a proxy such as Caddy that appends the client's address as the last X-Forwarded-For hop. */
export type TrustedProxy = "cloudflare" | "xff";

export function trustedProxy(env: Record<string, string | undefined> = process.env): TrustedProxy | undefined {
  const set = env.IMPEX_TRUST_PROXY?.trim().toLowerCase();
  if (set === "cloudflare" || set === "xff") return set;
  if (set === "none" || set === "off") return undefined;
  return env.IMPEX_TUNNEL === "on" ? "cloudflare" : undefined; // IMPEX's own tunnel is cloudflared
}

const LOOPBACK = /^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/;

/** Who is signing in: the socket's address, or the address a trusted proxy on this machine forwards. */
export function clientKey(req: Pick<http.IncomingMessage, "socket" | "headers">, trust?: TrustedProxy): string {
  const remote = req.socket?.remoteAddress ?? "unknown";
  if (!trust || !LOOPBACK.test(remote)) return remote;
  const header = (name: string) => { const v = req.headers[name]; return Array.isArray(v) ? v.join(",") : String(v ?? ""); };
  const hops = (trust === "cloudflare" ? header("cf-connecting-ip") : header("x-forwarded-for")).split(",").map((h) => h.trim()).filter(Boolean);
  const fwd = trust === "cloudflare" ? hops[0] : hops.at(-1); // xff: the hop the proxy itself added, not what the client wrote before it
  return fwd && fwd.length <= 64 ? fwd : remote;
}

export interface LoginGuardOptions {
  now?: () => number;
  /** Wrong tries per client before it is locked out (default 5). */
  perClient?: number;
  /** Wrong tries across all clients before sign-in goes one try at a time (default 30). */
  globalSlow?: number;
  /** The pause between tries once that happens (default 3 s). */
  slowGapMs?: number;
  /** Clients remembered at most; the oldest are forgotten first (default 1000). */
  maxClients?: number;
  windowMs?: number;
}

export type LoginGate = { ok: true } | { ok: false; status: 429; error: string };

export interface LoginGuard {
  /** Before checking a password: may this client try now? A try that is let through is counted as started. */
  check(key: string): LoginGate;
  /** After a wrong password. */
  failed(key: string): void;
  /** After a right password: that client's count is cleared. */
  succeeded(key: string): void;
}

export function createLoginGuard(o: LoginGuardOptions = {}): LoginGuard {
  const now = o.now ?? Date.now;
  const window = o.windowMs ?? 15 * 60_000;
  const perClient = o.perClient ?? 5;
  const globalSlow = o.globalSlow ?? 30;
  const gap = o.slowGapMs ?? 3_000;
  const maxClients = o.maxClients ?? 1_000;
  const fails = new Map<string, number[]>();
  let all: number[] = [];
  let lastTry = 0;
  const recent = (list: number[]) => list.filter((t) => now() - t < window);
  return {
    check(key) {
      const mine = recent(fails.get(key) ?? []);
      if (mine.length) fails.set(key, mine); else fails.delete(key);
      if (mine.length >= perClient) return { ok: false, status: 429, error: "Too many wrong tries. Wait 15 minutes and try again." };
      all = recent(all);
      if (all.length >= globalSlow) {
        if (now() - lastTry < gap) return { ok: false, status: 429, error: "Sign-in is busy after many wrong tries from elsewhere. Try again in a few seconds." };
      }
      lastTry = now();
      return { ok: true };
    },
    failed(key) {
      const mine = recent(fails.get(key) ?? []);
      fails.delete(key); // re-inserted last: the Map's order is then oldest activity first
      fails.set(key, [...mine, now()]);
      all.push(now());
      while (fails.size > maxClients) fails.delete(fails.keys().next().value as string); // forget the oldest, never everyone
    },
    succeeded(key) { fails.delete(key); },
  };
}
