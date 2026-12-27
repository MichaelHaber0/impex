// The IMPEX account of the desktop app (ADR-0424): log in once, and his settings and information are there again after a reinstall or on
// another computer. Everything works without one. What is on this computer stays the working copy: logging out, a wrong password or a
// service that is away take nothing from it. No tool reaches this; the password is neither kept, logged nor sent anywhere.
import fs from "node:fs";
import path from "node:path";
import type { Sealer } from "../secrets/seal.ts";
import { writeFileAtomic } from "../shared/json-store.ts";
import { readOwn } from "../shared/own-files.ts";
import { accountName, easyToGuess, keysFrom, MAX_PASSWORD, MIN_PASSWORD, newDataKey, newRecoveryCode, openBox, recoveryCode, sealBox, unwrapKey, wrapKey } from "./crypto.ts";
import { asEntries, basisOf, factsHere, join, lentHere, ownHere, printOf, readHere, signOf, stillOdd, trimmed, writeHere, type Base, type Entries, type Mode, type Odd, type Places } from "./saved.ts";
import { ServiceError, type AccountService } from "./service.ts";

/** Below the service's own 4 MB. */
const BOX_MOST = 3.5 * 1024 * 1024, BOX_AIM = 3.3 * 1024 * 1024;
const OLDER = "The account service has an older copy than this computer. Nothing was taken from it. Log out and log in again to go on with it.";
const EVERY_MS = 5 * 60_000, FIRST_MS = 20_000, KEEP_ASIDE = 10;

/** Something he can put right; `code` lets the window ask the right question. */
export class AccountProblem extends Error {
  readonly code: string | undefined;
  constructor(message: string, code?: string) { super(message); this.code = code; }
}

interface State {
  v: 1;
  /** Whose information this computer holds; stays after logging out. */
  name?: string;
  /** Which account of that name: one that was deleted and made again is another one. */
  id?: string;
  rev: number;
  base: Base;
  odd?: Odd;
  /** Names, never values, of the model keys that stood only in .env at the last save: when .env is gone, they were not removed (E-2277). */
  lent?: string[];
  /** The account's vault and the one here were made separately. */
  vaults?: true;
  savedAt?: string;
  /** Logged in, but what the account holds has not come yet: when it does, it counts as at a login. */
  fresh?: boolean;
  /** He chose "Not now" at the first start. */
  later?: boolean;
}
interface Secret { token: string; dataKey: Buffer }

export interface AccountStatus {
  /** off: switched off in the settings (IMPEX_ACCOUNT_URL). away: not reachable. */
  service: "on" | "off" | "away";
  loggedIn: boolean;
  name?: string;
  savedAt?: string;
  later: boolean;
  /** Something he should know: the last save did not work, or this computer has to log in again. */
  problem?: string;
  /** Something to know that needs nothing from him. */
  note?: string;
  look?: Record<string, string>;
}
export interface LoggedIn { restored: string[]; restart: boolean }

export interface Account {
  /** `ask`: look whether the service is there. */
  status(o?: { ask?: boolean }): Promise<AccountStatus>;
  create(name: string, password: string, o?: { mix?: boolean }): Promise<{ recovery: string }>;
  login(name: string, password: string, o?: { mix?: boolean }): Promise<LoggedIn>;
  recover(name: string, code: string, password: string, o?: { mix?: boolean }): Promise<LoggedIn>;
  changePassword(now: string, next: string): Promise<void>;
  /** A new recovery code; the one before opens nothing any more. */
  newCode(password: string): Promise<{ recovery: string }>;
  logout(): Promise<void>;
  remove(password: string): Promise<void>;
  save(): Promise<void>;
  later(): void;
  look(look: Record<string, string>): void;
  /** Saves by itself from now on. */
  start(): void;
  close(): void;
}

export interface AccountOptions extends Places {
  service: AccountService | undefined;
  /** Windows seals the login to his Windows account; elsewhere it is a file only he can read. */
  sealer?: Sealer | undefined;
  /** The connections and the vault read their files again. */
  onChanged?: () => void;
  log?: (event: string, data?: Record<string, unknown>) => void;
}

export function createAccount(o: AccountOptions): Account {
  const file = path.join(o.dataDir, "account.json"), keyFile = path.join(o.dataDir, "account.key"), asideDir = path.join(o.dataDir, "account-before");
  const log = o.log ?? (() => {});
  let state: State = { v: 1, rev: 0, base: {} };
  let secret: Secret | undefined, problem: string | undefined, sign: string | undefined, timer: NodeJS.Timeout | undefined;
  let seen: { at: number; ok: boolean } | undefined, offered = false;
  try {
    const s = JSON.parse(readOwn(file).toString("utf8")) as State;
    if (s.v === 1) state = { ...state, ...s, rev: Number.isSafeInteger(s.rev) ? s.rev : 0, base: s.base && typeof s.base === "object" ? s.base : {} };
  } catch { /* no account yet, or a damaged file: he logs in again, his information is in its own files */ }

  const keep = () => writeFileAtomic(file, JSON.stringify(state), 0o600);
  const keepSecret = (s: Secret) => {
    secret = s;
    problem = undefined;
    const plain = Buffer.from(JSON.stringify({ token: s.token, dataKey: s.dataKey.toString("base64") }));
    let kept: unknown;
    try { kept = o.sealer ? { sealed: o.sealer.protect(plain).toString("base64") } : { plain: plain.toString("base64") }; } catch (e) {
      // Never readable on the disk of a computer that could have sealed it.
      fs.rmSync(keyFile, { force: true });
      log("account_key_not_sealed", { detail: e instanceof Error ? e.message : String(e) });
      problem = "Windows could not protect your login, so IMPEX asks for your password again after a restart.";
      return;
    }
    writeFileAtomic(keyFile, JSON.stringify(kept), 0o600);
  };
  const forgetSecret = () => { secret = undefined; fs.rmSync(keyFile, { force: true }); };
  /** Opened when it is first needed: Windows takes a second for it. */
  const mySecret = (): Secret | undefined => {
    if (secret || !fs.existsSync(keyFile)) return secret;
    try {
      const k = JSON.parse(readOwn(keyFile).toString("utf8")) as { sealed?: string; plain?: string };
      const plain = k.sealed ? o.sealer!.unprotect(Buffer.from(k.sealed, "base64")) : Buffer.from(k.plain ?? "", "base64");
      const s = JSON.parse(plain.toString("utf8")) as { token: string; dataKey: string };
      secret = { token: s.token, dataKey: Buffer.from(s.dataKey, "base64") };
    } catch (e) {
      log("account_key_unreadable", { detail: e instanceof Error ? e.message : String(e) });
      forgetSecret();
      problem = "This computer has to log in again.";
    }
    return secret;
  };

  const service = (): AccountService => { if (!o.service) throw new AccountProblem("Accounts are switched off on this IMPEX (IMPEX_ACCOUNT_URL)."); return o.service; };
  const nameFrom = (typed: string): string => {
    const name = accountName(typed);
    if (!name) throw new AccountProblem("Use 3 to 64 letters, digits or . _ - + @ for the name. An email address works too.");
    return name;
  };
  const checkNew = (password: string, name: string) => {
    if (password.length < MIN_PASSWORD) throw new AccountProblem(`Use at least ${MIN_PASSWORD} characters for the password.`);
    if (password.length > MAX_PASSWORD) throw new AccountProblem(`Use at most ${MAX_PASSWORD} characters for the password.`);
    if (password.trim().toLowerCase() === name) throw new AccountProblem("The password must not be the name.");
    if (easyToGuess(password)) throw new AccountProblem("That password is one of the first a stranger would try. Choose another one, for example four words that have nothing to do with each other.");
  };
  /** What stands here goes into the account he uses. He is asked first when it is somebody else's, or when he logs in to an account this computer never had. */
  const checkWhose = (name: string, mix: boolean | undefined, login = true) => {
    if (mix || state.name === name) return;
    if (state.name) throw new AccountProblem(`This IMPEX holds the information of ${state.name}. If you go on, it is put into the account ${name} as well.`, "other");
    const own = login ? ownHere(o) : [];
    if (own.length) throw new AccountProblem(`What is on this computer is put into the account ${name} as well: ${own.join(", ")}.`, "other");
  };
  const begin = (name: string, id: string, s: Secret) => {
    if (state.name !== name || state.id !== id) state = { v: 1, name, id, rev: 0, base: {} };
    delete state.later;
    sign = undefined;
    keep();
    keepSecret(s);
  };

  let line: Promise<unknown> = Promise.resolve();
  /** One thing after the other: two saves at once would each undo the other's. */
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => { const r = line.then(work); line = r.catch(() => {}); return r; };

  /** The last ten of a login and the last ten of the background, so that the second kind never pushes out the first. */
  const asideNow = (mode: Mode): string => {
    const end = mode === "quiet" ? "-background" : "";
    try {
      const old = fs.readdirSync(asideDir).filter((n) => n.endsWith("-background") === Boolean(end)).sort();
      for (const n of old.slice(0, Math.max(0, old.length - KEEP_ASIDE + 1))) fs.rmSync(path.join(asideDir, n), { recursive: true, force: true });
    } catch { /* none yet */ }
    return path.join(asideDir, new Date(o.now()).toISOString().replace(/[:.]/g, "-") + end);
  };

  /** Takes in what the account has, puts in what is new here. */
  async function exchange(mode: Mode): Promise<LoggedIn> {
    const s = mySecret(), name = state.name;
    if (!s || !name) throw new AccountProblem("Log in first.");
    const done: LoggedIn = { restored: [], restart: false };
    for (let tries = 0; tries < 4; tries++) {
      const before = signOf(o);
      const rev = await service().rev(s.token);
      if (rev < state.rev) {
        if (mode !== "login") throw new AccountProblem(OLDER);
        // The service was put back to a copy from before. He has logged in himself, so it is joined like something new, and what stands here counts.
        state.rev = 0;
        state.base = {};
        mode = "quiet";
      }
      if (mode === "quiet" && rev === state.rev && before === sign) return done;
      const got = rev > 0 ? await service().get(s.token) : undefined;
      let there: Entries = {};
      if (got) {
        let opened: unknown;
        try { opened = openBox(s.dataKey, name, got.rev, got.bytes); } catch { throw new AccountProblem("What the account service sent could not be opened. Nothing was changed here."); }
        there = asEntries(opened);
      }
      const at = got?.rev ?? 0;
      if (at < state.rev) throw new AccountProblem(OLDER);
      // From here to the writing nothing waits, so no task changes a file in between.
      const j = join(readHere(o), there, state.base, mode, o.now(), { ...factsHere(o), odd: state.odd ?? {}, offered, lent: Array.isArray(state.lent) ? state.lent : [] });
      const w = writeHere(o, j, mode, asideNow(mode));
      offered = true;
      if (w.changed.length) o.onChanged?.();
      done.restored = [...new Set([...done.restored, ...w.changed])];
      done.restart ||= w.restart;
      state.rev = at;
      state.base = basisOf(there);
      state.odd = stillOdd(o, { ...state.odd, ...w.odd });
      state.lent = lentHere(o);
      if (j.vaults) state.vaults = true; else delete state.vaults;
      keep();
      const all = trimmed(j.all, BOX_AIM);
      if (printOf(basisOf(all)) !== printOf(basisOf(there))) {
        const box = sealBox(s.dataKey, name, at + 1, { v: 1, entries: all });
        if (box.length > BOX_MOST) throw new AccountProblem("Your notes and lists are too large to be saved in the account. They stay on this computer.");
        const put = await service().put(s.token, at, box);
        if (put === "newer") continue;
        state.rev = put;
        state.base = basisOf(all);
      }
      state.savedAt = new Date(o.now()).toISOString();
      delete state.fresh;
      keep();
      sign = w.changed.length ? undefined : before;
      problem = undefined;
      return done;
    }
    throw new AccountProblem("Another computer is saving at the same time. IMPEX tries again in a few minutes.");
  }

  const quietly = async (): Promise<void> => {
    try {
      const r = await exchange(state.fresh ? "late" : "quiet");
      if (r.restored.length) log("account_taken_in", { what: r.restored.join(", ") });
    } catch (e) {
      if (e instanceof ServiceError && e.loggedOut) { forgetSecret(); problem = "This computer has to log in again. Your information is still here."; }
      else problem = `The last save did not work. ${e instanceof Error ? e.message : String(e)}`;
      throw e;
    }
  };
  const enter = async (name: string, id: string, s: Secret): Promise<LoggedIn> => {
    begin(name, id, s);
    state.fresh = true;
    keep();
    try { return await exchange("login"); } catch (e) {
      problem = `You are logged in, but your information did not come yet. ${e instanceof Error ? e.message : String(e)}`;
      throw new AccountProblem(problem);
    }
  };

  return {
    async status(q) {
      if (o.service && q?.ask !== false && !(seen && o.now() - seen.at < (seen.ok ? 10 * 60_000 : 15_000))) seen = { at: o.now(), ok: await o.service.ready() };
      const loggedIn = Boolean(state.name) && (Boolean(secret) || fs.existsSync(keyFile));
      let look: Record<string, string> | undefined;
      try { look = loggedIn ? JSON.parse(fs.readFileSync(path.join(o.dataDir, "window-look.json"), "utf8")) as Record<string, string> : undefined; } catch { /* none yet */ }
      return {
        service: !o.service ? "off" : seen && !seen.ok ? "away" : "on", loggedIn, later: Boolean(state.later),
        ...(state.name ? { name: state.name } : {}), ...(state.savedAt ? { savedAt: state.savedAt } : {}), ...(problem ? { problem } : {}),
        ...(loggedIn && state.vaults ? { note: "The vault on this computer and the one in your account were made separately, so each stays where it is and this one is not saved." } : {}), ...(look ? { look } : {}),
      };
    },
    create: (typed, password, q) => inTurn(async () => {
      const name = nameFrom(typed);
      checkNew(password, name);
      checkWhose(name, q?.mix, false);
      const recovery = newRecoveryCode(), dataKey = newDataKey();
      const p = await keysFrom(password, name, "password"), r = await keysFrom(recovery, name, "recovery");
      const { token, id } = await service().create(name, { auth: p.auth, wrap: wrapKey(p.wrap, dataKey, name) }, { auth: r.auth, wrap: wrapKey(r.wrap, dataKey, name) });
      state = { v: 1, name, rev: 0, base: {} };
      begin(name, id, { token, dataKey });
      await quietly().catch((e) => log("account_first_save_failed", { detail: e instanceof Error ? e.message : String(e) })); // the account is made; the code must reach him
      return { recovery };
    }),
    login: (typed, password, q) => inTurn(async () => {
      const name = nameFrom(typed);
      checkWhose(name, q?.mix);
      const k = await keysFrom(password.slice(0, MAX_PASSWORD), name, "password");
      const r = await service().login(name, k.auth);
      return enter(name, r.id, { token: r.token, dataKey: unwrapKey(k.wrap, r.wrap, name) });
    }),
    recover: (typed, code, password, q) => inTurn(async () => {
      const name = nameFrom(typed), right = recoveryCode(code);
      if (!right) throw new AccountProblem("A recovery code has 25 letters and digits, in five groups.");
      checkNew(password, name);
      checkWhose(name, q?.mix);
      const r = await keysFrom(right, name, "recovery"), p = await keysFrom(password, name, "password");
      const dataKey = unwrapKey(r.wrap, (await service().recover(name, r.auth)).wrap, name);
      const { token, id } = await service().password(name, "recovery", r.auth, { auth: p.auth, wrap: wrapKey(p.wrap, dataKey, name) });
      return enter(name, id, { token, dataKey });
    }),
    changePassword: (was, next) => inTurn(async () => {
      const s = mySecret(), name = state.name;
      if (!s || !name) throw new AccountProblem("Log in first.");
      checkNew(next, name);
      const a = await keysFrom(was, name, "password"), b = await keysFrom(next, name, "password");
      const { token } = await service().password(name, "password", a.auth, { auth: b.auth, wrap: wrapKey(b.wrap, s.dataKey, name) });
      keepSecret({ token, dataKey: s.dataKey });
    }),
    newCode: (password) => inTurn(async () => {
      const s = mySecret(), name = state.name;
      if (!s || !name) throw new AccountProblem("Log in first.");
      const recovery = newRecoveryCode(), a = await keysFrom(password, name, "password"), r = await keysFrom(recovery, name, "recovery");
      await service().recovery(name, a.auth, { auth: r.auth, wrap: wrapKey(r.wrap, s.dataKey, name) });
      return { recovery };
    }),
    logout: () => inTurn(async () => {
      const s = mySecret();
      if (s) {
        await quietly().catch(() => {}); // what is new here goes along when it can
        await service().logout(s.token).catch(() => {});
      }
      forgetSecret();
      problem = undefined;
    }),
    remove: (password) => inTurn(async () => {
      const s = mySecret(), name = state.name;
      if (!s || !name) throw new AccountProblem("Log in first.");
      await service().remove(s.token, (await keysFrom(password, name, "password")).auth);
      forgetSecret();
      state = { v: 1, rev: 0, base: {}, later: true };
      keep();
      problem = undefined;
    }),
    save: () => inTurn(async () => { sign = undefined; await quietly(); }),
    later() { state.later = true; keep(); },
    look(look) {
      const at = path.join(o.dataDir, "window-look.json"), text = JSON.stringify(look);
      let was: string | undefined;
      try { was = fs.readFileSync(at, "utf8"); } catch { /* first */ }
      if (was !== text) writeFileAtomic(at, text, 0o600);
    },
    start() {
      if (timer || !o.service) return;
      const round = (ms: number) => {
        timer = setTimeout(() => {
          void (fs.existsSync(keyFile) || secret ? inTurn(quietly).catch((e) => log("account_save_failed", { detail: e instanceof Error ? e.message : String(e) })) : Promise.resolve()).then(() => { if (timer) round(EVERY_MS); });
        }, ms);
        timer.unref();
      };
      round(FIRST_MS);
    },
    close() { clearTimeout(timer); timer = undefined; },
  };
}
