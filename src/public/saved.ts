// Accounts for the IMPEX desktop app (ADR-0424): a name and a password open one sealed box with a person's settings and information, so
// they are there again after a restart, a reinstall or on another computer. It is an account like every other here (the same `accounts`
// row, the same deletion that takes everything along). The app stretches the password and encrypts the box itself (src/account/crypto.ts):
// here are only the blinded name, blinded fingerprints of 256-bit keys, the wrapped data key and bytes nobody here can read. That is why no
// slow hash is needed here: a guess costs whoever steals this database the app's own scrypt. No email is asked for, so none is verified or
// written to; who loses the password has the recovery code.
import type { IncomingMessage, ServerResponse } from "node:http";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { DAY, opaque, type Accounts } from "./accounts.ts";
import { equal, HttpError, input, readBody, send } from "./http.ts";
import { immediate } from "./sqlite-tx.ts";

export const SAVED_LIMITS = {
  /** One person's box. The app keeps its own below 3.5 MB. */
  box: 4 * 1024 * 1024,
  /** Everybody's boxes together. */
  all: 1024 ** 3,
  /** Boxes that travel at once: this process has 180 MB. */
  atOnce: 4,
  /** A computer stays logged in this long after it was last there. */
  device: 180 * DAY,
  devices: 20,
} as const;

const name = z.string().min(3).max(64).regex(/^[\p{L}\p{N}][\p{L}\p{N}._@+-]*$/u);
const auth = z.string().regex(/^[\w-]{43}$/);
const way = z.object({ auth, wrap: z.string().min(40).max(200).regex(/^[\w-]+$/) }).strict();
const S = {
  none: z.object({}).strict(),
  create: z.object({ name, password: way, recovery: way }).strict(),
  login: z.object({ name, auth }).strict(),
  password: z.object({ name, kind: z.enum(["password", "recovery"]), auth, next: way }).strict(),
  delete: z.object({ auth }).strict(),
};
const WRONG = "Wrong name or password.";

export interface SavedOptions {
  now: () => number;
  source: string;
  network?: string | undefined;
  signupsPaused: boolean;
  /** The server is short of memory or disk. */
  full: boolean;
  suspended: (account: string) => boolean;
  onAccountDeleted?: ((account: string) => void) | undefined;
}

export function savedBoxes(accounts: Accounts) {
  const db = accounts.attach((d: DatabaseSync) => d);
  db.exec(`
    CREATE TABLE IF NOT EXISTS saved_accounts (
      account TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE, name TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL, password_wrap TEXT NOT NULL, recovery TEXT NOT NULL, recovery_wrap TEXT NOT NULL,
      rev INTEGER NOT NULL DEFAULT 0, bytes INTEGER NOT NULL DEFAULT 0, box BLOB, updated INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS saved_devices (token TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS saved_devices_account ON saved_devices(account);
  `);
  const moving = new Set<string>();
  const nameOf = (n: string) => accounts.blind(`saved-name:${n.normalize("NFKC").toLowerCase()}`);
  const mark = (kind: "password" | "recovery", id: string, a: string) => accounts.blind(`saved-${kind}:${id}:${a}`);
  const token = (t: string) => accounts.blind(`saved-device:${t}`);

  const start = (account: string, now: number): string => immediate(db, () => {
    const t = opaque();
    db.prepare("DELETE FROM saved_devices WHERE expires <= ?").run(now);
    db.prepare("INSERT INTO saved_devices VALUES (?, ?, ?)").run(token(t), account, now + SAVED_LIMITS.device);
    db.prepare("DELETE FROM saved_devices WHERE account = ? AND token NOT IN (SELECT token FROM saved_devices WHERE account = ? ORDER BY expires DESC, rowid DESC LIMIT ?)").run(account, account, SAVED_LIMITS.devices);
    return t;
  });

  async function handle(req: IncomingMessage, res: ServerResponse, path: string, o: SavedOptions): Promise<void> {
    const now = o.now();
    const limit = (limits: { key: string; max: number; window: number }[], say: string) => {
      if (!accounts.take(limits.map((l) => ({ ...l, sliding: true })), now)) throw new HttpError(429, say);
    };
    const from = accounts.blind(o.source), net = o.network ? accounts.blind(o.network) : undefined;
    /** Who knows the password or the recovery code. Only wrong tries count against a name, and who is logged in already is not held by them. */
    const known = (n: string, kind: "password" | "recovery", a: string) => {
      const id = nameOf(n), mine = `savedfail:${id}:${from}`, all = `savedfail:${id}`;
      if (accounts.used(mine, 900_000, now, true) >= 10 || accounts.used(all, 3_600_000, now, true) >= 100) throw new HttpError(429, "Too many wrong tries. Wait 15 minutes and try again.");
      limit([{ key: `saved-login:${from}`, max: 30, window: 900_000 }, ...(net ? [{ key: `saved-login:net:${net}`, max: 100, window: 900_000 }] : [])], "Too many tries. Wait 15 minutes and try again.");
      const row = db.prepare("SELECT account, password, password_wrap, recovery, recovery_wrap, rev FROM saved_accounts WHERE name = ?").get(id);
      if (!equal(String(row?.[kind] ?? "0".repeat(64)), mark(kind, id, a)) || !row) {
        accounts.charge([{ key: mine, window: 900_000, units: 1, sliding: true }, { key: all, window: 3_600_000, units: 1, sliding: true }], now);
        throw new HttpError(401, kind === "password" ? WRONG : "Wrong name or recovery code.");
      }
      if (o.suspended(String(row.account))) throw new HttpError(403, "This account is suspended.");
      return { account: String(row.account), id, rev: Number(row.rev), wrap: String(row[`${kind}_wrap`]) };
    };
    const device = () => {
      const given = /^Bearer ([\w-]{43})$/.exec(String(req.headers.authorization ?? ""))?.[1];
      const row = given && db.prepare("SELECT account, expires FROM saved_devices WHERE token = ? AND expires > ?").get(token(given), now);
      if (!row) throw new HttpError(401, "This computer is no longer logged in. Log in again.");
      const account = String(row.account);
      if (o.suspended(account)) throw new HttpError(403, "This account is suspended.");
      if (Number(row.expires) - now < SAVED_LIMITS.device - DAY) db.prepare("UPDATE saved_devices SET expires = ? WHERE token = ?").run(now + SAVED_LIMITS.device, token(given!));
      return { account, given: given! };
    };
    const inTurn = async (account: string, work: () => Promise<void>) => {
      if (moving.size >= SAVED_LIMITS.atOnce || moving.has(account)) throw new HttpError(503, "IMPEX is busy right now. Try again in a moment.");
      moving.add(account);
      const slow = setTimeout(() => req.socket.destroy(), 30_000); // nobody holds a place by reading or sending slowly
      try { await work(); } finally { clearTimeout(slow); moving.delete(account); }
    };

    switch (path) {
      case "/api/saved/hello": await input(req, S.none); return send(res, 200, { accounts: true });
      case "/api/saved/create": {
        const b = await input(req, S.create);
        if (o.signupsPaused) throw new HttpError(503, "New accounts are paused right now. Try again later.");
        if (o.full) throw new HttpError(503, "IMPEX is busy right now. Try again later.");
        limit([{ key: `saved-try:${from}`, max: 30, window: 3_600_000 }], "Too many tries. Try again in an hour.");
        const id = nameOf(b.name);
        const taken = () => Boolean(db.prepare("SELECT 1 FROM saved_accounts WHERE name = ?").get(id));
        if (taken()) throw new HttpError(409, "That name is taken. Log in, or choose another one.");
        limit([{ key: `saved-new:${from}`, max: 5, window: DAY }, ...(net ? [{ key: `saved-new:net:${net}`, max: 20, window: DAY }] : []), { key: "saved-new", max: 500, window: DAY }], "Too many new accounts from here today. Try again tomorrow.");
        const account = immediate(db, () => {
          const made = accounts.createChannelAccount();
          db.prepare("INSERT INTO saved_accounts (account, name, password, password_wrap, recovery, recovery_wrap, updated) VALUES (?, ?, ?, ?, ?, ?, ?)")
            .run(made, id, mark("password", id, b.password.auth), b.password.wrap, mark("recovery", id, b.recovery.auth), b.recovery.wrap, now);
          return made;
        });
        return send(res, 200, { token: start(account, now) });
      }
      case "/api/saved/login": {
        const b = await input(req, S.login), who = known(b.name, "password", b.auth);
        return send(res, 200, { token: start(who.account, now), wrap: who.wrap, rev: who.rev });
      }
      case "/api/saved/recover": {
        const b = await input(req, S.login);
        return send(res, 200, { wrap: known(b.name, "recovery", b.auth).wrap });
      }
      case "/api/saved/password": {
        const b = await input(req, S.password), who = known(b.name, b.kind, b.auth);
        const t = immediate(db, () => {
          db.prepare("UPDATE saved_accounts SET password = ?, password_wrap = ? WHERE account = ?").run(mark("password", who.id, b.next.auth), b.next.wrap, who.account);
          db.prepare("DELETE FROM saved_devices WHERE account = ?").run(who.account);
          return start(who.account, now);
        });
        return send(res, 200, { token: t, rev: who.rev });
      }
      case "/api/saved/rev": {
        await input(req, S.none);
        const { account } = device();
        return send(res, 200, { rev: Number(db.prepare("SELECT rev FROM saved_accounts WHERE account = ?").get(account)?.rev ?? 0) });
      }
      case "/api/saved/get": {
        await input(req, S.none);
        const { account } = device();
        limit([{ key: `saved-get:${account}`, max: 120, window: 3_600_000 }], "Too many requests. Try again later.");
        return inTurn(account, async () => {
          const row = db.prepare("SELECT rev, box FROM saved_accounts WHERE account = ? AND box IS NOT NULL").get(account);
          if (!row) { res.writeHead(204).end(); return; }
          const box = Buffer.from(row.box as Uint8Array);
          await new Promise<void>((done) => {
            res.once("close", done);
            res.writeHead(200, { "content-type": "application/octet-stream", "content-length": box.length, "x-impex-rev": String(row.rev) });
            res.end(box);
          });
        });
      }
      case "/api/saved/put": {
        const { account } = device();
        const on = Number(req.headers["x-impex-rev"]);
        if (!Number.isSafeInteger(on) || on < 0 || req.headers["content-type"] !== "application/octet-stream") throw new HttpError(400, "Invalid request.");
        if (o.full) throw new HttpError(503, "IMPEX is busy right now. Try again later.");
        limit([{ key: `saved-put:${account}`, max: 120, window: 3_600_000 }], "Too many saves. Try again later.");
        return inTurn(account, async () => {
          const box = await readBody(req, SAVED_LIMITS.box);
          if (box.length < 29) throw new HttpError(400, "Invalid request.");
          const saved = immediate(db, () => {
            const had = Number(db.prepare("SELECT bytes FROM saved_accounts WHERE account = ?").get(account)?.bytes ?? 0);
            const all = Number(db.prepare("SELECT COALESCE(SUM(bytes), 0) n FROM saved_accounts").get()!.n);
            if (all - had + box.length > SAVED_LIMITS.all) throw new HttpError(507, "IMPEX has no room for more saved information right now. Everything stays on your computer.");
            return db.prepare("UPDATE saved_accounts SET box = ?, bytes = ?, rev = rev + 1, updated = ? WHERE account = ? AND rev = ?").run(box, box.length, now, account, on).changes === 1;
          });
          send(res, saved ? 200 : 409, saved ? { rev: on + 1 } : { error: "Another computer has saved since." });
        });
      }
      case "/api/saved/logout": {
        await input(req, S.none);
        db.prepare("DELETE FROM saved_devices WHERE token = ?").run(token(device().given));
        return send(res, 200, { ok: true });
      }
      case "/api/saved/delete": {
        const b = await input(req, S.delete), { account } = device();
        const row = db.prepare("SELECT name, password FROM saved_accounts WHERE account = ?").get(account);
        const fails = `saved-delete:${account}`;
        if (accounts.used(fails, 900_000, now, true) >= 5) throw new HttpError(429, "Too many wrong tries. Wait 15 minutes and try again.");
        if (!row || !equal(String(row.password), mark("password", String(row.name), b.auth))) {
          accounts.charge([{ key: fails, window: 900_000, units: 1, sliding: true }], now);
          throw new HttpError(403, "Wrong password. Nothing was deleted.");
        }
        accounts.delete(account);
        o.onAccountDeleted?.(account);
        return send(res, 200, { ok: true });
      }
      default: throw new HttpError(404, "Not found.");
    }
  }
  return { handle };
}
