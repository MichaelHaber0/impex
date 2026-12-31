// A person's own IMPEX app and their iMessage chat on the public line (ADR-0519), under /call/link on the line's own address.
// The app registers itself and gets a code; the person texts the code from their phone, which proves that the phone is theirs
// and that it takes iMessages. From then on the app may send texts into that one chat and no other: reminders it has due.
// Nothing here is a relay for anybody else's number. What the person texts goes to their app only when they said so in the
// chat itself ("use my app"), and only while the app is there to take it; it waits in memory and is never written down.
import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { DatabaseSync } from "node:sqlite";

const MIN = 60_000, DAY = 24 * 60 * MIN;
const POLL_MS = 25_000, CODE_MS = 15 * MIN, AWAY_MS = 75_000;
/** How long a text of the person waits for the app, and how many may wait. */
const MAX_WAITING = 20;
/** An app that leaves a text lying this long is not there: the person is told, and the line answers the next one itself. */
const STALE_MS = 40_000;
const MAX_BODY = 8 * 1024, MAX_TEXT = 2000, WRONG_CODES = 5;
/** Texts one app may put into its chat. */
const SENDS_HOUR = 60, SENDS_DAY = 300;
const LOOSE_APPS = 500, APPS_PER_CHAT = 3;
const UNLINKED_MS = DAY, SILENT_MS = 180 * DAY;
const KEY = /^[\w.:-]{1,120}$/;

const HEADERS = { "cache-control": "no-store", "x-content-type-options": "nosniff", "x-robots-tag": "noindex, nofollow", "referrer-policy": "no-referrer" };
const plain = (text: string) => text.trim().replace(/[’‘]/g, "'").replace(/\s+/g, " ");

/** "link 1234 5678": the code the app shows, so that this chat takes that app's reminders. */
export const linkCode = (text: string): string | undefined => /^(?:impex )?link(?: my app)? ([0-9]{4}) ?([0-9]{4})[.!]?$/i.exec(plain(text))?.slice(1).join("");
export const unlinksApp = (text: string): boolean => /^(?:unlink|disconnect|forget|remove) (?:my |the )?(?:impex )?app[.!]?$/i.test(plain(text));
/** What the person texts is for their own app from now on, or for IMPEX on this line again. */
export const usesApp = (text: string): boolean => /^use my (?:own )?(?:impex )?app(?: here)?[.!]?$/i.test(plain(text));
export const usesLine = (text: string): boolean => /^use impex here[.!]?$/i.test(plain(text));

class Refused extends Error { readonly status: number; constructor(status: number, message: string) { super(message); this.status = status; } }
const hash = (s: string) => createHash("sha256").update(s).digest("hex");

export interface AppLinkOptions {
  db: DatabaseSync;
  /** One text into the account's own chat, under a name that makes a repeat the same text. Undefined: the account has no chat here. Throws when it was refused. */
  send: (account: string, text: string, origin: string) => Promise<readonly string[] | undefined>;
  /** What became of an earlier send; undefined when nothing is known of it. */
  states: (account: string, origin: string) => readonly string[] | undefined;
  /** Whether the chat that texts the code belongs to the phone number the app was given. */
  ownsPhone: (account: string, phone: string) => boolean;
  now?: () => number;
  log?: (event: string, data?: Record<string, unknown>) => void;
  pollMs?: number;
}

interface Waiting { at: number; id: string; text: string }
interface Box { items: Waiting[]; wake?: (() => void) | undefined; seen: number; account?: string }
const MISSED = "Your IMPEX app did not pick up what you just texted, so nobody answered it. Send it again: I answer here until your app is back.";
interface Row { id: string; account: string | null; two_way: number }

export type AppLinks = ReturnType<typeof createAppLinks>;
export function createAppLinks(o: AppLinkOptions) {
  const now = o.now ?? Date.now, log = o.log ?? (() => {}), pollMs = o.pollMs ?? POLL_MS;
  o.db.exec(`CREATE TABLE IF NOT EXISTS app_links (id TEXT PRIMARY KEY, secret TEXT NOT NULL, account TEXT REFERENCES accounts(id) ON DELETE SET NULL,
    created INTEGER NOT NULL, seen INTEGER NOT NULL, two_way INTEGER NOT NULL DEFAULT 0)`);
  o.db.exec("CREATE INDEX IF NOT EXISTS app_links_account ON app_links (account)");
  const codes = new Map<string, { app: string; phone: string; until: number }>(), wrong = new Map<string, { n: number; until: number }>();
  const hits = new Map<string, { n: number; until: number }>(), boxes = new Map<string, Box>();
  let closed = false, watch: NodeJS.Timeout | undefined;
  /** A text the app did not take in time is never dropped without a word (E-2885): the person is told once, and the line answers until the app asks again. */
  function sweep(): void {
    let left = 0;
    for (const [app, b] of boxes) {
      if (!b.items.length) continue;
      if (now() - b.items[0]!.at <= STALE_MS) { left++; continue; }
      const account = b.account, id = b.items[0]!.id;
      b.items = []; b.seen = 0;
      log("public_app_text_missed");
      if (account) void o.send(account, MISSED, `app-missed:${app}:${id}`).catch(() => {});
    }
    if (!left && watch) { clearInterval(watch); watch = undefined; }
  }
  const watching = () => { if (!watch && !closed) { watch = setInterval(sweep, 1000); watch.unref?.(); } };

  function limit(key: string, n: number, ms = MIN): void {
    const t = now(), h = hits.get(key);
    if (!h || h.until <= t) {
      if (hits.size > 5000) { for (const [k, v] of hits) if (v.until <= t) hits.delete(k); if (hits.size > 20_000) hits.clear(); }
      hits.set(key, { n: 1, until: t + ms });
      return;
    }
    if (++h.n > n) throw new Refused(429, "Too much at once. Try again later.");
  }
  const rowOf = (app: string) => o.db.prepare("SELECT id, account, two_way FROM app_links WHERE id = ?").get(app) as Row | undefined;
  const appsOf = (account: string) => o.db.prepare("SELECT id, account, two_way FROM app_links WHERE account = ? ORDER BY seen DESC").all(account) as unknown as Row[];
  const boxOf = (app: string): Box => { let b = boxes.get(app); if (!b) boxes.set(app, b = { items: [], seen: 0 }); return b; };
  const online = (app: string) => now() - (boxes.get(app)?.seen ?? 0) < AWAY_MS;
  /** The app that takes this chat's texts now: the person said so here, and it asked a moment ago. */
  const taker = (account: string) => appsOf(account).find((r) => r.two_way && online(r.id) && !boxes.get(r.id)?.items.some((l) => now() - l.at > STALE_MS));

  function signedIn(req: IncomingMessage): string {
    const m = /^Bearer ([\w-]{22})\.([\w-]{43})$/.exec(req.headers.authorization ?? "");
    const row = m && o.db.prepare("SELECT secret FROM app_links WHERE id = ?").get(m[1]!) as { secret: string } | undefined;
    if (!m || !row || !timingSafeEqual(Buffer.from(row.secret), Buffer.from(hash(m[2]!)))) throw new Refused(401, "This app is not known here.");
    return m[1]!;
  }
  function register(): { id: string; secret: string } {
    const t = now();
    o.db.prepare("DELETE FROM app_links WHERE (account IS NULL AND seen < ?) OR seen < ?").run(t - UNLINKED_MS, t - SILENT_MS);
    o.db.prepare("DELETE FROM app_links WHERE account IS NULL AND id NOT IN (SELECT id FROM app_links WHERE account IS NULL ORDER BY seen DESC, rowid DESC LIMIT ?)").run(LOOSE_APPS - 1);
    const id = randomBytes(16).toString("base64url"), secret = randomBytes(32).toString("base64url");
    o.db.prepare("INSERT INTO app_links (id, secret, created, seen) VALUES (?, ?, ?, ?)").run(id, hash(secret), t, t);
    return { id, secret };
  }
  function newCode(app: string, phone: string): string {
    for (const [c, v] of codes) if (v.app === app || v.until <= now()) codes.delete(c);
    let code: string;
    do code = String(randomInt(1e8)).padStart(8, "0"); while (codes.has(code));
    codes.set(code, { app, phone, until: now() + CODE_MS });
    return `${code.slice(0, 4)} ${code.slice(4)}`;
  }
  function tie(account: string, code: string): string {
    const w = wrong.get(account);
    if (w && w.until > now() && w.n >= WRONG_CODES) return "Too many wrong codes. Wait 15 minutes, then try again.";
    const c = codes.get(code);
    if (!c || c.until <= now()) {
      wrong.set(account, { n: (w && w.until > now() ? w.n : 0) + 1, until: now() + 15 * MIN });
      return "That code is wrong or too old. Ask the IMPEX app for a new one.";
    }
    // The code stays good: the right phone may still text it.
    if (!o.ownsPhone(account, c.phone)) return "That code was made for another phone number. Enter this phone's number in the IMPEX app and text the new code.";
    codes.delete(code);
    wrong.delete(account);
    const have = appsOf(account);
    for (const old of have.slice(APPS_PER_CHAT - 1)) o.db.prepare("UPDATE app_links SET account = NULL, two_way = 0 WHERE id = ?").run(old.id);
    o.db.prepare("UPDATE app_links SET account = ?, two_way = 0, seen = ? WHERE id = ?").run(account, now(), c.app);
    boxOf(c.app).wake?.();
    log("public_app_linked");
    return "Your IMPEX app is linked. Reminders you set in the app arrive here as iMessages. "
      + "To have your own app answer what you text here, send \"use my app\". \"Unlink my app\" ends the link. "
      + "Did somebody else give you this code? Then send \"unlink my app\" now.";
  }
  function untie(account: string): number {
    const apps = appsOf(account);
    for (const a of apps) { o.db.prepare("UPDATE app_links SET account = NULL, two_way = 0 WHERE id = ?").run(a.id); const b = boxes.get(a.id); if (b) { b.items = []; b.wake?.(); } }
    return apps.length;
  }
  async function take(box: Box, gone: AbortSignal): Promise<Waiting[]> {
    box.seen = now();
    box.wake?.();
    const fresh = () => box.items.length > 0;
    if (!fresh()) await new Promise<void>((resolve) => {
      const done = () => { clearTimeout(timer); if (box.wake === done) box.wake = undefined; resolve(); };
      const timer = setTimeout(done, pollMs);
      box.wake = done;
      gone.addEventListener("abort", done, { once: true });
    });
    box.seen = now();
    if (gone.aborted) return [];
    return box.items.splice(0);
  }

  return {
    /** One text of an account on the line: the link words, or a text its own app takes. `reply` absent: the app answers. */
    text(account: string, text: string): { handled: boolean; reply?: string } {
      const done = (reply: string) => ({ handled: true, reply });
      const code = linkCode(text);
      if (code) return done(tie(account, code));
      const apps = appsOf(account);
      if (unlinksApp(text)) return done(untie(account) ? "Unlinked. Your IMPEX app sends nothing here any more." : "No IMPEX app is linked to this chat.");
      if (usesApp(text)) {
        if (!apps.length) return done("No IMPEX app is linked to this chat. In the app, open Connections, then \"iMessage reminders\".");
        o.db.prepare("UPDATE app_links SET two_way = 1 WHERE account = ?").run(account);
        for (const a of apps) boxes.get(a.id)?.wake?.();
        return done("Done. While your IMPEX app is running, it answers what you text here. \"Use IMPEX here\" switches back.");
      }
      if (usesLine(text)) {
        if (!apps.some((a) => a.two_way)) return { handled: false };
        o.db.prepare("UPDATE app_links SET two_way = 0 WHERE account = ?").run(account);
        for (const a of apps) { const b = boxes.get(a.id); if (b) { b.items = []; b.wake?.(); } }
        return done("Done. I answer your texts here again. Your app's reminders still arrive.");
      }
      const to = taker(account);
      if (!to) return { handled: false };
      const box = boxOf(to.id);
      box.account = account;
      if (box.items.length >= MAX_WAITING) return done("Your IMPEX app has not picked up your last texts. Wait a moment, or send \"use IMPEX here\".");
      box.items.push({ at: now(), id: randomBytes(9).toString("base64url"), text: text.slice(0, 8000) });
      box.wake?.();
      watching();
      return { handled: true };
    },
    /** Whether a plain "stop" is for the person's app now. */
    takes: (account: string) => taker(account) !== undefined,
    forget(account: string): void { untie(account); wrong.delete(account); },
    linked: (account: string) => appsOf(account).length > 0,

    /** Answers what is below /call/link; false for any other path. `source`: the client's address. */
    async http(req: IncomingMessage, res: ServerResponse, url: URL, source: string): Promise<boolean> {
      if (!url.pathname.startsWith("/call/link/")) return false;
      const json = (status: number, body: object) => { res.writeHead(status, { ...HEADERS, "content-type": "application/json; charset=utf-8" }).end(JSON.stringify(body)); return true; };
      const gone = new AbortController();
      res.on("close", () => gone.abort());
      const body = async (): Promise<Record<string, unknown>> => {
        const parts: Buffer[] = [];
        let size = 0;
        for await (const c of req) { size += (c as Buffer).length; if (size > MAX_BODY) throw new Refused(413, "Too large."); parts.push(c as Buffer); }
        try { const v: unknown = JSON.parse(Buffer.concat(parts).toString("utf8") || "{}"); if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>; } catch { /* below */ }
        throw new Refused(400, "That is not JSON.");
      };
      /** The app and the chat it is linked to; `seen` keeps a linked app from being forgotten. */
      const linked = (): { app: string; account: string } => {
        const app = signedIn(req), row = rowOf(app);
        if (!row?.account) throw new Refused(409, "This app is not linked to a chat. Text the code from your phone first.");
        return { app, account: row.account };
      };
      try {
        // A browser page has no business here: the app's own process asks, and it sends no Origin.
        if (req.headers.origin) throw new Refused(403, "Refused.");
        // The service is stopping: an app that waits here is sent away, so that it does not hold the server open (E-1306).
        if (closed) throw new Refused(503, "Restarting. Try again in a moment.");
        switch (`${req.method} ${url.pathname.slice("/call/link/".length)}`) {
          case "POST register": limit(`register ${source}`, 5); limit(`registered ${source}`, 40, DAY); return json(200, register());
          case "POST code": {
            const app = signedIn(req);
            limit(`code ${app}`, 6, 10 * MIN);
            const phone = String((await body()).phone ?? "");
            if (!/^\+[1-9]\d{6,14}$/.test(phone)) throw new Refused(400, "Give the phone number with its country code, like +14155550123.");
            return json(200, { code: newCode(app, phone), minutes: CODE_MS / MIN });
          }
          case "GET state": {
            const app = signedIn(req), row = rowOf(app)!;
            limit(`state ${app}`, 120);
            o.db.prepare("UPDATE app_links SET seen = ? WHERE id = ?").run(now(), app);
            return json(200, { linked: row.account !== null, twoWay: row.two_way === 1 });
          }
          case "POST send": {
            const { app, account } = linked();
            limit(`send ${app}`, SENDS_HOUR, 60 * MIN);
            limit(`sent ${app}`, SENDS_DAY, DAY);
            const b = await body(), text = typeof b.text === "string" ? b.text.trim() : "", key = String(b.key ?? "");
            if (!text || text.length > MAX_TEXT) throw new Refused(400, `Give text of at most ${MAX_TEXT} characters.`);
            if (!KEY.test(key)) throw new Refused(400, "Give a key for this message.");
            o.db.prepare("UPDATE app_links SET seen = ? WHERE id = ?").run(now(), app);
            let states: readonly string[] | undefined;
            try { states = await o.send(account, text, `app:${app}:${key}`); }
            // Refused before anything was written down: failed. Written down and not out yet: its row says what it is, and it may still go.
            catch { return json(200, { states: o.states(account, `app:${app}:${key}`) ?? ["failed"] }); }
            if (!states) throw new Refused(503, "The chat of this phone is not active on the line now. Text IMPEX from the phone once.");
            return json(200, { states });
          }
          case "GET status": {
            const { app, account } = linked();
            limit(`status ${app}`, 120);
            const key = url.searchParams.get("key") ?? "";
            if (!KEY.test(key)) throw new Refused(400, "Give the key of the message.");
            return json(200, { states: o.states(account, `app:${app}:${key}`) ?? [] });
          }
          case "GET wait": {
            const app = signedIn(req);
            limit(`wait ${app}`, 240);
            const box = boxOf(app), items = await take(box, gone.signal);
            // The app left while its texts were handed over: they wait again, and the sweep speaks if it stays away.
            if (gone.signal.aborted || res.destroyed) { box.items.unshift(...items); if (items.length) watching(); return true; }
            const row = rowOf(app);
            return json(200, { linked: Boolean(row?.account), twoWay: row?.two_way === 1, items: items.map((i) => ({ id: i.id, text: i.text, at: i.at })) });
          }
          case "POST leave": { const app = signedIn(req); boxes.delete(app); o.db.prepare("DELETE FROM app_links WHERE id = ?").run(app); return json(200, {}); }
          default: return json(404, { error: "Not found." });
        }
      } catch (e) {
        if (gone.signal.aborted) return true;
        if (!(e instanceof Refused)) log("public_app_link_failed", { error: e instanceof Error ? e.name : "error" });
        return res.headersSent || json(e instanceof Refused ? e.status : 500, { error: e instanceof Refused ? e.message : "That did not work." });
      }
    },
    close(): void { closed = true; if (watch) clearInterval(watch); watch = undefined; for (const b of boxes.values()) b.wake?.(); },
  };
}
