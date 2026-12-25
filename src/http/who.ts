// Who asks (ADR-0408). IMPEX's sign-in code stands in .env, and on a computer without the kernel's fence every program of the same user can read it
// there. So a request that shows only the code may come from anybody on this computer. What shows more:
//   window   IMPEX's desktop app, by the key the two share (shared/window-key.ts).
//   phone    Michael's phone: what his server sends over the bridge, by a key IMPEX gives it at every start (bridge.ts); or what the proxy on the
//            server hands on, where the fence keeps every program away from the code and the address. Without a fence any program can write that header.
//   address  anybody else who has the code.
// Once IMPEX knows its window, "address" may look and stop: no order, no yes, no change. An IMPEX that never had the desktop app (a browser tab),
// or whose server is older than this, goes on as before: only what costs money asks for more than the code at any time (`Asker` in the routes).
import { randomBytes, timingSafeEqual } from "node:crypto";
import type http from "node:http";
import { fenceOn } from "../shell/fence.ts";
import { WINDOW_KEY, windowKeyGiven } from "../shared/window-key.ts";

export type Asker = "window" | "phone" | "address";

/** What shows who asks: "window <key>" or "server <key>". */
export const PROOF = "x-impex-proof";
/** "unknown" on an answer: the key that was shown is not the one IMPEX has (one of the two was started anew). The window then asks for it; his server tries again. */
export const PROOF_NOTE = "x-impex-window";

const ONLY_HIS = "Only IMPEX's own window and your phone give orders here. Open IMPEX from its desktop icon, or write from your phone. A browser tab or another program on this computer may look and stop, nothing more.";
const NOT_YET = "IMPEX and its window are just finding each other again. Try once more in a moment. If this stays, click IMPEX beside the clock with the right mouse button and choose Restart IMPEX.";
const LINK_NOT_YET = "IMPEX on this computer and IMPEX on the server are just finding each other again. Try once more in a minute.";
const COSTS = "This can cost money, so only IMPEX's own window and your phone may do it. Open IMPEX from its desktop icon, or do it on your phone.";
/** Open to everybody with the code: they stop, look or only speak. /v1/halt, /v1/approvals and /v1/models/claude look at the body: stopping, a no and switching off are free. */
const FREE = new Set(["/v1/stop", "/v1/halt", "/v1/approvals", "/v1/models/claude", "/v1/window", "/v1/status", "/v1/models/refresh", "/v1/voice/transcribe", "/v1/voice/speak"]);
const PROXIED = ["x-forwarded-for", "cf-connecting-ip", "forwarded"];
const INTRODUCE_EVERY_MS = 3_000;

type Request = Pick<http.IncomingMessage, "headers">;
export interface Refusal { status: 403 | 409; error: string }

export interface Who {
  of(req: Request): Asker;
  /** The request shows a key that is not the right one: a window or a server that has not got the new one yet. */
  stale(req: Request): boolean;
  /** There is a window that has the key. */
  known(): boolean;
  /** IMPEX knows its window: who has only the code looks and stops. */
  strict(): boolean;
  /** Why this request is not carried out, whatever it says. */
  refusal(req: Request, method: string, route: string): Refusal | undefined;
  /** Why this one, which orders, allows or changes something, is not. */
  order(req: Request): Refusal | undefined;
  /** Why this one may cause no costs. Asks for more than the code at any time, known window or not. Behind the fence no program gets here: that is his own computer, over ssh. */
  money(req: Request): Refusal | undefined;
  /** Called when a request was refused that did not come from his window: his server may have been changed for an older or a newer one. */
  onRefused(fn: () => void): void;
  /** Gives the key to the window that is open already. false: there is none here. */
  introduce(): boolean;
  /** What IMPEX's own parts show when they speak to its address (the desktop pet). */
  readonly own: Record<string, string>;
  /** The key his server shows, and whether that server knows what to do with it ("older": it does not yet). */
  readonly linkKey: string;
  server(state: "knows" | "older"): void;
}

export function createWho(o: { windowKey?: string; given?: boolean; linkKey?: string; check?: boolean; introduce?: () => boolean; now?: () => number } = {}): Who {
  const now = o.now ?? Date.now;
  const windowKey = o.windowKey ?? WINDOW_KEY, linkKey = o.linkKey ?? randomBytes(32).toString("base64url");
  let known = o.given ?? windowKeyGiven, older = false, introducedAt = -Infinity, introduced = false;
  const listeners: Array<() => void> = [];
  const same = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
  const proof = (req: Request) => { const [kind, key = ""] = String(req.headers[PROOF] ?? "").split(" "); return { kind, key }; };

  const who: Who = {
    of(req) {
      const { kind, key } = proof(req);
      if (kind === "window" && same(key, windowKey)) { known = true; return "window"; }
      if (kind === "server" && same(key, linkKey)) return "phone";
      return fenceOn() && PROXIED.some((h) => req.headers[h]) ? "phone" : "address";
    },
    stale(req) { const { kind, key } = proof(req); return (kind === "window" && !same(key, windowKey)) || (kind === "server" && !same(key, linkKey)); },
    known: () => known,
    strict: () => o.check !== false && known && !older,
    refusal: (req, method, route) => (method === "GET" || method === "HEAD" || FREE.has(route) ? undefined : who.order(req)),
    order(req) {
      if (who.of(req) !== "address" || !who.strict()) return undefined;
      const { kind } = proof(req);
      if (kind === "window") return { status: 409, error: NOT_YET };
      for (const fn of listeners) fn();
      return kind === "server" ? { status: 409, error: LINK_NOT_YET } : { status: 403, error: ONLY_HIS };
    },
    money(req) {
      if (who.of(req) !== "address" || fenceOn()) return undefined;
      const { kind } = proof(req);
      return kind === "window" ? { status: 409, error: NOT_YET } : kind === "server" ? { status: 409, error: LINK_NOT_YET } : { status: 403, error: COSTS };
    },
    onRefused: (fn) => void listeners.push(fn),
    introduce() {
      if (now() - introducedAt < INTRODUCE_EVERY_MS) return introduced;
      introducedAt = now();
      return (introduced = o.introduce?.() ?? false);
    },
    own: { [PROOF]: `window ${windowKey}` },
    linkKey,
    server(state) { older = state === "older"; },
  };
  return who;
}
