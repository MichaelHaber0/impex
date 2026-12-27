// The meeting point of a computer and its owner's iPhone (ADR-0457), under /call/pc on the public line's own address. The computer only
// ever connects out and waits here; what the phone's page and the computer tell each other is passed on as it is and never written down.
// Nobody is let in here: the computer itself decides, by the phone's passkey (Face ID), so neither a link, nor a phone number, nor this
// server's word opens it. Kept: which computer belongs to which chat. What waits to be passed on lives in memory for a minute.
import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { DatabaseSync } from "node:sqlite";
import { asksForPc, facetimeLink, forgetsPc, pcCode } from "./words.ts";

const MIN = 60_000, DAY = 24 * 60 * MIN;
const POLL_MS = 25_000, KEEP_MS = MIN, CODE_MS = 10 * MIN;
/** A computer that has not asked for so long is off. */
const AWAY_MS = 75_000;
const MAX_BODY = 64 * 1024, MAX_WAITING = 40, PAGES = 4, MAX_PCS = 2000, WRONG_CODES = 5;
/** An unlinked computer is forgotten after a day, a linked one that never comes back after half a year. */
const UNLINKED_MS = DAY, SILENT_MS = 180 * DAY;
const ID = /^[\w-]{22}$/;

const WEB = new URL("./web/", import.meta.url);
const FILES: Record<string, { file: URL; type: string }> = {
  "/call/pc": { file: new URL("pc.html", WEB), type: "text/html; charset=utf-8" },
  "/call/pc/pc.css": { file: new URL("pc.css", WEB), type: "text/css; charset=utf-8" },
  "/call/pc/pc.js": { file: new URL("pc.js", WEB), type: "text/javascript; charset=utf-8" },
};
const HEADERS = {
  "cache-control": "no-store", "x-frame-options": "DENY", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff", "x-robots-tag": "noindex, nofollow",
  "permissions-policy": "microphone=(self), camera=(), geolocation=(), publickey-credentials-get=(self), publickey-credentials-create=(self)",
  "content-security-policy": "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self'; media-src 'self' blob: mediastream:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

export type PcItem = { t: "page"; page: string; data: unknown } | { t: "text"; text: string } | { t: "tied" } | { t: "untied" };
export interface PcRelayOptions {
  db: DatabaseSync;
  /** The public HTTPS origin of the page. */
  origin: string;
  now?: () => number;
  log?: (event: string, data?: Record<string, unknown>) => void;
  pollMs?: number;
}
interface Box { items: Array<{ at: number; item: unknown }>; wake?: (() => void) | undefined; seen: number }
class Refused extends Error { readonly status: number; constructor(status: number, message: string) { super(message); this.status = status; } }
const hash = (s: string) => createHash("sha256").update(s).digest("hex");

const HOW = "On your PC open IMPEX Dive, its settings, then \"Use from my iPhone\", and scan the code with your iPhone's camera.";

export type PcRelay = ReturnType<typeof createPcRelay>;
export function createPcRelay(o: PcRelayOptions) {
  const now = o.now ?? Date.now, log = o.log ?? (() => {}), pollMs = o.pollMs ?? POLL_MS;
  for (const f of Object.values(FILES)) fs.accessSync(f.file);
  o.db.exec(`CREATE TABLE IF NOT EXISTS phone_pcs (id TEXT PRIMARY KEY, secret TEXT NOT NULL, account TEXT UNIQUE REFERENCES accounts(id) ON DELETE SET NULL, created INTEGER NOT NULL, seen INTEGER NOT NULL)`);
  const pcs = new Map<string, Box>(), pages = new Map<string, Box & { pc: string }>();
  const live = new Set<string>(); // computers whose screen is on a phone right now
  const codes = new Map<string, { pc: string; until: number }>(), wrong = new Map<string, { n: number; until: number }>();
  const hits = new Map<string, { n: number; until: number }>();

  /** `n` in a minute for one address or computer. */
  function limit(key: string, n: number): void {
    const t = now(), h = hits.get(key);
    if (!h || h.until <= t) { if (hits.size > 5000) for (const [k, v] of hits) if (v.until <= t) hits.delete(k); hits.set(key, { n: 1, until: t + MIN }); return; }
    if (++h.n > n) throw new Refused(429, "Too much at once. Wait a minute.");
  }
  const online = (pc: string) => now() - (pcs.get(pc)?.seen ?? 0) < AWAY_MS;
  function put(box: Box, item: unknown): void {
    box.items.push({ at: now(), item });
    if (box.items.length > MAX_WAITING) box.items.shift();
    box.wake?.();
  }
  /** What waits in the box, or what comes within the time of one question. Only one question at a time: a newer one takes the place of the older. */
  async function take(box: Box, gone: AbortSignal): Promise<unknown[]> {
    box.seen = now();
    box.wake?.();
    const fresh = () => { box.items = box.items.filter((i) => now() - i.at < KEEP_MS); return box.items.length > 0; };
    if (!fresh()) await new Promise<void>((resolve) => {
      const done = () => { clearTimeout(timer); if (box.wake === done) box.wake = undefined; resolve(); };
      const timer = setTimeout(done, pollMs);
      box.wake = done;
      gone.addEventListener("abort", done, { once: true });
    });
    box.seen = now();
    if (gone.aborted) return []; // what waits is for the next question
    fresh();
    return box.items.splice(0).map((i) => i.item);
  }

  function signedIn(req: IncomingMessage): string {
    const m = /^Bearer ([\w-]{22})\.([\w-]{43})$/.exec(req.headers.authorization ?? "");
    const row = m && o.db.prepare("SELECT secret FROM phone_pcs WHERE id = ?").get(m[1]!) as { secret: string } | undefined;
    if (!m || !row || !timingSafeEqual(Buffer.from(row.secret), Buffer.from(hash(m[2]!)))) throw new Refused(401, "This computer is not known here.");
    return m[1]!;
  }
  const boxOf = (pc: string): Box => { let b = pcs.get(pc); if (!b) pcs.set(pc, b = { items: [], seen: 0 }); return b; };
  const accountOf = (pc: string) => (o.db.prepare("SELECT account FROM phone_pcs WHERE id = ?").get(pc) as { account: string | null } | undefined)?.account ?? undefined;
  const pcOf = (account: string) => (o.db.prepare("SELECT id FROM phone_pcs WHERE account = ?").get(account) as { id: string } | undefined)?.id;

  function register(): { id: string; secret: string } {
    const t = now();
    o.db.prepare("DELETE FROM phone_pcs WHERE (account IS NULL AND seen < ?) OR seen < ?").run(t - UNLINKED_MS, t - SILENT_MS);
    if ((o.db.prepare("SELECT COUNT(*) AS n FROM phone_pcs").get() as { n: number }).n >= MAX_PCS) throw new Refused(503, "No more computers can be connected right now.");
    const id = randomBytes(16).toString("base64url"), secret = randomBytes(32).toString("base64url");
    o.db.prepare("INSERT INTO phone_pcs VALUES (?, ?, NULL, ?, ?)").run(id, hash(secret), t, t);
    return { id, secret };
  }
  function newCode(pc: string): string {
    for (const [c, v] of codes) if (v.pc === pc || v.until <= now()) codes.delete(c);
    let code: string;
    do code = String(randomInt(1e8)).padStart(8, "0"); while (codes.has(code));
    codes.set(code, { pc, until: now() + CODE_MS });
    return `${code.slice(0, 4)} ${code.slice(4)}`;
  }
  /** The chat that texts the code belongs to that computer from now on; an earlier tie of either ends. */
  function tie(account: string, code: string): string {
    const w = wrong.get(account);
    if (w && w.until > now() && w.n >= WRONG_CODES) return "Too many wrong codes. Wait 15 minutes, then try again.";
    const c = codes.get(code);
    if (!c || c.until <= now()) {
      wrong.set(account, { n: (w && w.until > now() ? w.n : 0) + 1, until: now() + 15 * MIN });
      return "That code is wrong or too old. Scan the code on your PC again for a new one.";
    }
    codes.delete(code);
    wrong.delete(account);
    untie(account);
    o.db.prepare("UPDATE phone_pcs SET account = ? WHERE id = ?").run(account, c.pc);
    put(boxOf(c.pc), { t: "tied" } satisfies PcItem);
    log("public_pc_tied");
    return "Your PC is connected. Text \"FaceTime me\" and I show you its screen.";
  }
  function untie(account: string): boolean {
    const pc = pcOf(account);
    if (!pc) return false;
    o.db.prepare("UPDATE phone_pcs SET account = NULL WHERE id = ?").run(pc);
    live.delete(pc);
    put(boxOf(pc), { t: "untied" } satisfies PcItem);
    return true;
  }

  return {
    /** One text of an account on the line. While its computer is on its phone, every text is for Dive: `reply` is absent then, because the screen shows what happens. */
    text(account: string, text: string): { handled: boolean; reply?: string } {
      const done = (reply: string) => ({ handled: true, reply });
      const code = pcCode(text);
      if (code) return done(tie(account, code));
      const pc = pcOf(account);
      if (forgetsPc(text)) return pc && untie(account) ? done("Disconnected. Your PC no longer shows itself to this chat.") : done("No PC is connected to this chat.");
      const asks = asksForPc(text);
      if (pc && live.has(pc) && online(pc) && !asks) { put(boxOf(pc), { t: "text", text: text.slice(0, 8000) } satisfies PcItem); return { handled: true }; }
      if (!asks) return { handled: false };
      if (!pc) return done(`I can show you your PC on FaceTime, and you tell it what to do. Connect it once: ${HOW}`);
      if (!online(pc)) return done("Your PC does not answer. It has to be on, with IMPEX running.");
      const link = facetimeLink(text);
      return done(`Tap this, then use Face ID:\n${o.origin}/call/pc#${pc}${link ? `&${encodeURIComponent(link)}` : ""}`);
    },
    /** A plain "stop" during a call stops Dive. */
    stop(account: string): boolean {
      const pc = pcOf(account);
      if (!pc || !live.has(pc) || !online(pc)) return false;
      put(boxOf(pc), { t: "text", text: "stop" } satisfies PcItem);
      return true;
    },
    forget(account: string): void { untie(account); wrong.delete(account); },
    tied: (account: string) => pcOf(account) !== undefined,

    /** Answers /call/pc and what is below it; false for any other path. `source`: the client's address. */
    async http(req: IncomingMessage, res: ServerResponse, url: URL, source: string): Promise<boolean> {
      const route = url.pathname === "/call/pc/" ? "/call/pc" : url.pathname;
      if (route !== "/call/pc" && !route.startsWith("/call/pc/")) return false;
      const json = (status: number, body: object) => { res.writeHead(status, { ...HEADERS, "content-type": "application/json; charset=utf-8" }).end(JSON.stringify(body)); return true; };
      const file = FILES[route];
      if (file) {
        if (req.method !== "GET" && req.method !== "HEAD") return json(405, { error: "Use GET." });
        res.writeHead(200, { ...HEADERS, "content-type": file.type }).end(req.method === "HEAD" ? undefined : fs.readFileSync(file.file));
        return true;
      }
      const gone = new AbortController();
      res.on("close", () => gone.abort());
      const body = async (): Promise<Record<string, unknown>> => {
        const parts: Buffer[] = [];
        let size = 0;
        for await (const c of req) { size += (c as Buffer).length; if (size > MAX_BODY) throw new Refused(413, "Too large."); parts.push(c as Buffer); }
        try { const v: unknown = JSON.parse(Buffer.concat(parts).toString("utf8") || "{}"); if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>; } catch { /* below */ }
        throw new Refused(400, "That is not JSON.");
      };
      try {
        switch (`${req.method} ${route.slice("/call/pc/".length)}`) {
          // ---- the computer ----
          case "POST register": limit(`register ${source}`, 5); return json(200, register());
          case "GET wait": {
            const pc = signedIn(req);
            o.db.prepare("UPDATE phone_pcs SET seen = ? WHERE id = ?").run(now(), pc);
            const says = url.searchParams.get("live"); // said again with each question, so a restart of this server loses no call
            if (says === "1") live.add(pc); else if (says === "0") live.delete(pc);
            const items = await take(boxOf(pc), gone.signal);
            return gone.signal.aborted || json(200, { items, tied: accountOf(pc) !== undefined });
          }
          case "POST send": {
            const pc = signedIn(req), b = await body(), page = pages.get(String(b.page));
            if (page?.pc === pc) put(page, b.data);
            return json(200, { there: page?.pc === pc && now() - page.seen < AWAY_MS });
          }
          case "POST code": return json(200, { code: newCode(signedIn(req)) });
          case "POST live": { const pc = signedIn(req); if ((await body()).on === true) live.add(pc); else live.delete(pc); return json(200, {}); }
          case "POST leave": { const pc = signedIn(req); live.delete(pc); pcs.delete(pc); o.db.prepare("DELETE FROM phone_pcs WHERE id = ?").run(pc); return json(200, {}); }
          // ---- the phone's page: it may knock, and the computer decides ----
          case "POST knock": {
            limit(`knock ${source}`, 120);
            if (req.headers.origin !== o.origin) throw new Refused(403, "Refused.");
            const b = await body(), pc = String(b.pc), id = String(b.page);
            if (!ID.test(pc) || !ID.test(id) || b.data === undefined) throw new Refused(400, "That is not a request of this page.");
            if (!online(pc)) throw new Refused(404, "Your PC does not answer. It has to be on, with IMPEX running.");
            for (const [k, p] of pages) if (now() - p.seen > AWAY_MS) pages.delete(k);
            let page = pages.get(id);
            if (page && page.pc !== pc) throw new Refused(403, "Refused.");
            if (!page) {
              if ([...pages.values()].filter((p) => p.pc === pc).length >= PAGES) throw new Refused(429, "Too many pages are open for this PC. Wait a minute.");
              pages.set(id, page = { pc, items: [], seen: now() });
            }
            page.seen = now();
            put(boxOf(pc), { t: "page", page: id, data: b.data } satisfies PcItem);
            return json(200, {});
          }
          case "GET hear": {
            limit(`hear ${source}`, 240);
            const page = pages.get(url.searchParams.get("page") ?? "");
            if (!page) throw new Refused(404, "This page is too old. Open the link again.");
            const items = await take(page, gone.signal);
            return gone.signal.aborted || json(200, { items, there: online(page.pc) });
          }
          default: return json(404, { error: "Not found." });
        }
      } catch (e) {
        if (gone.signal.aborted) return true;
        if (!(e instanceof Refused)) log("public_pc_failed", { error: e instanceof Error ? e.name : "error" });
        return res.headersSent || json(e instanceof Refused ? e.status : 500, { error: e instanceof Refused ? e.message : "That did not work." });
      }
    },
    close(): void { for (const b of [...pcs.values(), ...pages.values()]) b.wake?.(); },
  };
}
