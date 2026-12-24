// The key Michael entered for his organization, and the switch of the two paid Claude models (ADR-0401). It lies in one
// small file of its own on each of his machines (data/paid-claude.json), never in .env and never beside another key: what
// is not in this file is never used. The PC and the server hand each other the file over their SSH link; the later change
// wins on both, and of two changes made at the same moment the one that stops. Read again on every use, so a switch
// thrown in one program, or on the other machine, holds in all of them.
import fs from "node:fs";
import type { ClaudeHelper } from "../../config/paid.ts";
import { whileLocked } from "../../shared/fs-retry.ts";
import { writeFileAtomic } from "../../shared/json-store.ts";
import type { GateAlarm, PaidAccount } from "./gate.ts";
import type { LaneProblem } from "./lane.ts";

/** An API key of the Claude Console. A sign-in (sk-ant-oat) or an admin key is not one. */
export const isClaudeKey = (s: string): boolean => /^sk-ant-api[\w-]{20,400}$/.test(s);
/** A text without the keys, sign-ins and admin keys of Claude in it. One that is only an example (sk-ant-your-key-here) stays. */
export const hideClaudeKeys = (text: string): string => text.replace(/sk-ant-(?:api|admin|oat|ort)\d*-[\w-]{40,}/g, "[REDACTED]");
export const isOrganizationId = (s: string): boolean => /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(s);

export interface KeyRecord {
  /** When it was changed (ms on that machine's clock), and always later than the change before it. */
  rev: number;
  on: boolean;
  key?: string;
  organization?: string;
  /** What the key may use, as Claude said when it was entered. */
  models?: Record<ClaudeHelper, boolean>;
  /** Why it is off: his own switch, or an alarm of the gate. */
  off?: "owner" | GateAlarm;
}

export interface KeyStore {
  /** What the file says now; undefined when no key was ever entered (or the file is damaged). */
  get(): KeyRecord | undefined;
  /** The key to use; undefined when there is none or it is switched off. */
  account(): PaidAccount | undefined;
  /** A key whose organization was checked. Switches the help on. */
  enter(a: PaidAccount & { models: Record<ClaudeHelper, boolean> }): void;
  /** His own switch. */
  turn(on: boolean): void;
  /** Off until he switches it on again. Holds in this program even when it cannot be written down. */
  alarm(why: GateAlarm): void;
  /** Forget the key, on the other machine too. */
  remove(): void;
  /** What the other machine should take in; "" when it holds this change (`theirs`: its file) or there is none. */
  export(theirs?: string): string;
  /** Take in the other machine's file. True when it changed anything here. */
  merge(text: string): boolean;
  /** Whether he should be told about this problem now: once a week, and anew once he changed something. */
  tellNow(p: LaneProblem): boolean;
}

export interface KeyStoreOptions {
  file: string;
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
  v: 1, rev: r.rev, on: r.on, ...(r.off ? { off: r.off } : {}), ...(r.key ? { key: r.key, organization: r.organization } : {}),
  ...(r.key && r.models ? { models: { sonnet: r.models.sonnet, opus: r.models.opus } } : {}),
});

/** The file's content when it is one; undefined for anything else. */
function parse(text: string): { record: KeyRecord; told: Told } | undefined {
  let d: unknown;
  try { d = JSON.parse(text); } catch { return undefined; }
  if (!isObj(d) || d.v !== 1 || typeof d.rev !== "number" || !Number.isSafeInteger(d.rev) || d.rev <= 0 || typeof d.on !== "boolean") return undefined;
  const whole = typeof d.key === "string" && isClaudeKey(d.key) && typeof d.organization === "string" && isOrganizationId(d.organization);
  if (!whole && (d.on || d.key !== undefined || d.organization !== undefined)) return undefined;
  const off = (["owner", "organization", "cost", "key"] as const).find((x) => x === d.off);
  const told: Told = {};
  if (isObj(d.told)) for (const [p, at] of Object.entries(d.told)) if (typeof at === "number") told[p as LaneProblem] = at;
  return {
    record: {
      rev: d.rev, on: d.on, ...(off && !d.on ? { off } : {}),
      ...(whole ? { key: d.key as string, organization: d.organization as string } : {}),
      ...(whole && isObj(d.models) ? { models: { sonnet: d.models.sonnet === true, opus: d.models.opus === true } } : {}),
    },
    told,
  };
}

/** Which of two changes holds. */
const beats = (a: KeyRecord, b: KeyRecord): boolean => (a.rev !== b.rev ? a.rev > b.rev : a.on !== b.on ? !a.on : say(a) > say(b));

export function createKeyStore(o: KeyStoreOptions): KeyStore {
  const now = o.now ?? Date.now;
  const write = o.write ?? ((file: string, text: string) => writeFileAtomic(file, text, 0o600));
  /** The file as this program last read it, for a moment in which Windows does not let it be read. */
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
    held = undefined;
  };
  const put = (record: KeyRecord, told: Told): void => {
    if (!record.on) held = record;
    save(record, told);
  };

  const current = (): KeyRecord | undefined => {
    const disk = read()?.record;
    return held && (!disk || beats(held, disk)) ? held : disk;
  };
  const told = (): Told => ({ ...read()?.told, ...toldHere });

  const merge = (text: string): boolean => {
    const theirs = parse(text)?.record;
    const mine = current();
    if (!theirs || (mine && !beats(theirs, mine))) return false;
    const anew = theirs.on && (!mine?.on || mine.key !== theirs.key);
    if (anew) toldHere = {};
    put(theirs, anew ? {} : told());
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

    account() {
      const r = get();
      return r?.on && r.key && r.organization ? { key: r.key, organization: r.organization } : undefined;
    },

    enter(a) {
      toldHere = {};
      put({ rev: next(get()), on: true, key: a.key, organization: a.organization, models: a.models }, {});
    },

    turn(on) {
      const r = get();
      if (!r?.key || !r.organization) throw new Error("There is no key to switch on or off.");
      if (on) toldHere = {};
      const { off: _was, ...rest } = r;
      put({ ...rest, rev: next(r), on, ...(on ? {} : { off: "owner" as const }) }, on ? {} : told());
    },

    alarm(why) {
      const r = get();
      if (!r?.on) return;
      try { put({ ...r, rev: next(r), on: false, off: why }, told()); } catch { /* it holds in this program; the next start asks whose key it is again */ }
    },

    remove() {
      put({ rev: next(get()), on: false }, {});
    },

    export(theirs) {
      const mine = get();
      if (!mine) return "";
      const far = theirs === undefined ? undefined : parse(theirs)?.record;
      return far && !beats(mine, far) ? "" : say(mine);
    },

    merge,

    tellNow(p) {
      const at = told()[p];
      if (at !== undefined && Math.abs(now() - at) < WEEK) return false;
      toldHere = { ...toldHere, [p]: now() };
      const r = get();
      if (r) try { save(r, told()); } catch { /* told again after a restart */ }
      return true;
    },
  };
}
