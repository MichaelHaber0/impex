// The key Michael entered for his organization, and the switch of the two paid Claude models (ADR-0401). It lies in one
// small file of its own on each of his machines (data/paid-claude.json), never in .env and never beside another key: what
// is not in this file is never used. There it is locked (lock.ts), and so is what the PC and the server hand each other over
// their SSH link; the later change wins on both, and of two changes made at the same moment the one that stops. The file is
// read again on every use, so a switch thrown in one program, or on the other machine, holds in all of them; the key is
// opened only when it is needed, because the lock of Windows takes up to a second.
import { createHash } from "node:crypto";
import fs from "node:fs";
import type { ClaudeHelper } from "../../config/paid.ts";
import { whileLocked } from "../../shared/fs-retry.ts";
import { writeFileAtomic } from "../../shared/json-store.ts";
import type { GateAlarm, PaidAccount } from "./gate.ts";
import type { LaneProblem } from "./lane.ts";
import { isLocked, type KeyLock } from "./lock.ts";

const BODY = String.raw`\d*-[\w.~+/=-]{40,}`;
/** A key that may call Claude, whatever its kind (E-1896): sk-ant-api, the newer personal sk-ant-usr, and what comes after them. A
 *  sign-in (sk-ant-oat, sk-ant-ort, sk-ant-sid) or an admin key is not one. Whose key it is, Claude says before it is kept. */
export const isClaudeKey = (s: string): boolean => s.length <= 500 && new RegExp(`^sk-ant-(?!oat|ort|sid|admin)[a-z]+${BODY}$`).test(s);
/** A text without the keys, sign-ins and admin keys of Claude in it. One that is only an example (sk-ant-your-key-here) stays. */
export const hideClaudeKeys = (text: string): string => text.replace(new RegExp(`sk-ant-[a-z]+${BODY}`, "g"), "[REDACTED]");
/** What he pasted, without what a copy can bring along: spaces, line breaks, signs nobody sees, quotes, the name of the setting. */
export const pasted = (s: string): string => s.replace(/[\s\u200b-\u200f\u2060\ufeff"'`]/g, "").replace(/^[A-Z_]+=/, "");
export const isOrganizationId = (s: string): boolean => /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(s);

export interface KeyRecord {
  /** When it was changed (ms on that machine's clock), and always later than the change before it. */
  rev: number;
  on: boolean;
  /** The key, locked by this machine's lock (in what travels: by the one both know). */
  key?: string;
  /** Tells one key from another without opening them (the start of its SHA-256). There whenever `key` is. */
  id?: string;
  organization?: string;
  /** What the key may use, as Claude said when it was entered. */
  models?: Record<ClaudeHelper, boolean>;
  /** Why it is off: his own switch, or an alarm of the gate. */
  off?: "owner" | GateAlarm;
}

export interface KeyStore {
  /** What the file says now; undefined when no key was ever entered (or the file is damaged). */
  get(): KeyRecord | undefined;
  /** There is a key and it is switched on. Opens nothing. */
  ready(): boolean;
  /** The key to use, opened; undefined when there is none or it is switched off, "locked" when this machine cannot open it. */
  account(): PaidAccount | "locked" | undefined;
  /** The key, opened, also when it is switched off. */
  key(): string | undefined;
  /** A key whose organization was checked. Switches the help on. */
  enter(a: PaidAccount & { models: Record<ClaudeHelper, boolean> }): void;
  /** Off, by his own switch or by an alarm of the gate, until `enter` is called again: nothing goes on without asking whose key it is. Holds in this program even when it cannot be written down, which is an error. */
  stop(why: "owner" | GateAlarm): void;
  /** Forget the key, on the other machine too. */
  remove(): void;
  /** What the other machine should take in; "" when it holds this change (`theirs`: its file) or there is none. */
  export(theirs?: string): string;
  /** Take in the other machine's file. True when it changed anything here. */
  merge(text: string): boolean;
  /** Whether he should be told about this problem now: once a week (what is over for good: once), and anew once he changed something. */
  tellNow(p: LaneProblem): boolean;
}

export interface KeyStoreOptions {
  file: string;
  /** How the key is locked in this machine's file. */
  lock: KeyLock;
  /** How it is locked on the way to the other machine, when that is not the same. */
  link?: KeyLock;
  /** Where the other machine leaves its file (the server cannot fetch it). Taken in on the next use, then deleted. */
  inbox?: string;
  now?: () => number;
  write?: (file: string, text: string) => void;
}

type Told = Partial<Record<LaneProblem, number>>;
const WEEK = 7 * 86_400_000;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The record without what he was told, always written the same way. */
const say = (r: KeyRecord): string => JSON.stringify({
  v: 1, rev: r.rev, on: r.on, ...(r.off ? { off: r.off } : {}), ...(r.key ? { key: r.key, id: r.id, organization: r.organization } : {}),
  ...(r.key && r.models ? { models: { sonnet: r.models.sonnet, opus: r.models.opus } } : {}),
});

/** The file's content when it is one; undefined for anything else. */
function parse(text: string): { record: KeyRecord; told: Told } | undefined {
  let d: unknown;
  try { d = JSON.parse(text); } catch { return undefined; }
  if (!isObj(d) || d.v !== 1 || typeof d.rev !== "number" || !Number.isSafeInteger(d.rev) || typeof d.on !== "boolean") return undefined;
  const whole = typeof d.key === "string" && isLocked(d.key) && typeof d.id === "string" && /^[0-9a-f]{16}$/.test(d.id) && typeof d.organization === "string" && isOrganizationId(d.organization);
  if (!whole && (d.on || d.key !== undefined || d.organization !== undefined)) return undefined;
  const off = (["owner", "organization", "cost", "key"] as const).find((x) => x === d.off);
  const told: Told = {};
  if (isObj(d.told)) for (const [p, at] of Object.entries(d.told)) if (typeof at === "number") told[p as LaneProblem] = at;
  return {
    record: {
      rev: d.rev, on: d.on, ...(off ? { off } : {}),
      ...(whole ? { key: d.key as string, id: d.id as string, organization: d.organization as string } : {}),
      ...(whole && isObj(d.models) ? { models: { sonnet: d.models.sonnet === true, opus: d.models.opus === true } } : {}),
    },
    told,
  };
}

const idOf = (key: string): string => createHash("sha256").update(key).digest("hex").slice(0, 16);
/** The change itself: the same on both machines, whatever lock the key lies in. */
const change = (r: KeyRecord): string => say(r.key ? { ...r, key: r.id! } : r);
/** Which of two changes holds. */
const beats = (a: KeyRecord, b: KeyRecord): boolean => (a.rev !== b.rev ? a.rev > b.rev : a.on !== b.on ? !a.on : change(a) > change(b));
const without = ({ key: _key, id: _id, organization: _organization, models: _models, ...r }: KeyRecord): KeyRecord => r;

export function createKeyStore(o: KeyStoreOptions): KeyStore {
  const now = o.now ?? Date.now;
  const write = o.write ?? ((file: string, text: string) => writeFileAtomic(file, text, 0o600));
  const link = o.link ?? o.lock;
  /** The key as it was last opened or locked here, and the locked text that could not be opened. */
  let opened: { locked: string; key: string } | undefined;
  let stuck: string | undefined;
  /** The file as this program last read or wrote it, for a moment in which Windows does not let it be read. */
  let last: ReturnType<typeof parse>;
  /** A stop this program could not write down. */
  let held: KeyRecord | undefined;
  let toldHere: Told = {};

  const read = (): ReturnType<typeof parse> => {
    try {
      last = parse(whileLocked(() => fs.readFileSync(o.file, "utf8")));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") last = undefined;
    }
    return last;
  };
  const save = (record: KeyRecord, told: Told): void => {
    write(o.file, `${JSON.stringify({ ...(JSON.parse(say(record)) as object), ...(Object.keys(told).length ? { told } : {}) })}\n`);
    last = { record, told };
    held = undefined;
  };
  /** A change. Once it is switched on again he hears of every problem anew. */
  const put = (record: KeyRecord): void => {
    if (record.on) toldHere = {};
    else held = record;
    save(record, {});
  };

  const current = (): KeyRecord | undefined => {
    const disk = read()?.record;
    return held && (!disk || beats(held, disk)) ? held : disk;
  };
  const told = (): Told => ({ ...read()?.told, ...toldHere });

  /** The key in a record, when it is the one the record speaks of. */
  const unlock = (r: KeyRecord | undefined, lock: KeyLock): string | undefined => {
    const key = r?.key ? lock.open(r.key) : undefined;
    return key !== undefined && isClaudeKey(key) && idOf(key) === r!.id ? key : undefined;
  };
  const open = (r: KeyRecord): string | undefined => {
    if (opened?.locked === r.key) return opened!.key;
    const key = unlock(r, o.lock);
    if (key === undefined) stuck = r.key;
    else opened = { locked: r.key!, key };
    return key;
  };
  const lockUp = (key: string): string => {
    const locked = o.lock.close(key);
    opened = { locked, key };
    return locked;
  };

  const merge = (text: string): boolean => {
    const theirs = parse(text)?.record;
    const mine = current();
    if (!theirs) return false;
    // The same change again is taken when this machine could not open its own copy of the key.
    const again = mine?.key !== undefined && mine.key === stuck && change(mine) === change(theirs);
    if (mine && !again && !beats(theirs, mine)) return false;
    let locked = !again && theirs.id === mine?.id ? mine?.key : undefined;
    const key = locked ? undefined : unlock(theirs, link);
    if (key) try { locked = lockUp(key); } catch (e) { if (theirs.on) throw e; }
    if (!locked && (theirs.on || again)) return false; // a key that cannot be opened here; his "off" holds without it
    put(locked ? { ...theirs, key: locked } : without(theirs));
    return true;
  };

  const get = (): KeyRecord | undefined => {
    if (o.inbox) {
      try {
        merge(fs.readFileSync(o.inbox, "utf8"));
        fs.rmSync(o.inbox, { force: true });
      } catch { /* nothing was left there, or it is tried again next time */ }
    }
    const r = current();
    if (r && r === held) try { save(r, told()); } catch { /* it holds here all the same */ }
    return r;
  };
  const next = (r: KeyRecord | undefined) => Math.max((r?.rev ?? 0) + 1, now());

  return {
    get,

    ready() {
      const r = get();
      return Boolean(r?.on && r.key);
    },

    account() {
      const r = get();
      if (!r?.on || !r.key || !r.organization) return undefined;
      const key = open(r);
      return key ? { key, organization: r.organization } : "locked";
    },

    key() {
      const r = get();
      return r?.key ? open(r) : undefined;
    },

    enter(a) {
      put({ rev: next(get()), on: true, key: lockUp(a.key), id: idOf(a.key), organization: a.organization, models: a.models });
    },

    stop(why) {
      const r = get();
      if (r?.on) put({ ...r, rev: next(r), on: false, off: why });
    },

    remove() {
      put({ rev: next(get()), on: false });
    },

    export(theirs) {
      const mine = get();
      if (!mine) return "";
      const far = theirs === undefined ? undefined : parse(theirs)?.record;
      const theirKey = unlock(far, link) !== undefined;
      if (far && !beats(mine, far) && (theirKey || !far.key || change(mine) !== change(far))) return "";
      if (!mine.key) return say(mine);
      if (theirKey && far!.id === mine.id) return say({ ...mine, key: far!.key! }); // it has the key already: nothing is opened
      if (link === o.lock) return say(mine);
      const key = open(mine);
      return key ? say({ ...mine, key: link.close(key) }) : mine.on ? "" : say(without(mine));
    },

    merge,

    tellNow(p) {
      const at = told()[p];
      if (at !== undefined && (p === "lifetime" || Math.abs(now() - at) < WEEK)) return false;
      toldHere = { ...toldHere, [p]: now() };
      const r = get();
      if (r) try { save(r, told()); } catch { /* told again after a restart */ }
      return true;
    },
  };
}
