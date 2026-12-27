// The file with the fingerprint of the owner's safeword (ADR-0404). What counts is what this IMPEX holds in its memory from its start on:
// whatever a command or another program writes there changes nothing, is put back, and he hears of it.
// The same file is how his two computers tell each other (src/cli/sync.ts, run by the PC). A change that travels counts when the word
// before it signed it (word.ts). Without a signature the computer that has his iMessage line decides, because only his own phone can write
// there; a forgotten word is given up when he asks for it in two places, or in one of them again a day later.
import fs from "node:fs";
import path from "node:path";
import type { KeyObject } from "node:crypto";
import { z } from "zod";
import { whileLocked } from "../shared/fs-retry.ts";
import { writeFileAtomic } from "../shared/json-store.ts";
import { signed, signs, type Print } from "./word.ts";

const Entry = z.object({
  id: z.enum(["owner", "imessage", "reset-imessage", "reset-window", "closed"]), updatedAt: z.string().max(40),
  /** The word ("owner"): its fingerprint, or that it was removed; `by`: signatures of the words before it, newest first. */
  removed: z.literal(true).optional(), salt: z.string().max(100).optional(), hash: z.string().max(100).optional(), length: z.number().optional(), spaces: z.number().optional(), digit: z.boolean().optional(), tag: z.number().optional(), by: z.string().max(1_000).optional(),
  /** A wish to reset it: when he first asked, and whether he called it off. */
  since: z.string().max(40).optional(), off: z.literal(true).optional(),
}).strip();
type Entry = z.infer<typeof Entry>;
type Id = Entry["id"];
type Entries = Map<Id, Entry>;
/** As it stands in the file. "imessage": he has an iMessage line; "closed": he closed full access on the PC, for the server. */
export interface WordDoc { words: Entry[] }

const HOUR = 3_600_000, DAY = 24 * HOUR;
const ORDER: readonly Id[] = Entry.shape.id.options;
const WISHES = ["reset-imessage", "reset-window"] as const;
/** A line he has not written in for so long decides nothing any more. */
const LINE_MS = 30 * DAY;
const WISH_MS = 7 * DAY;
/** Two clocks may differ; what is dated further ahead than this is no entry of ours. */
const AHEAD_MS = DAY;
/** He was told "tomorrow at 3:00 PM": the seconds do not count. */
const ROUNDED = 60_000;
/** A sync under way may still put back what stood in the file when it began. */
const SLOW_SYNC_MS = 5 * 60_000;
const MAX_FILE = 64 * 1024;
/** So many changes may pass before the other computer hears of the first. */
const SIGNERS = 5;

const time = (e: Entry | undefined): number => Date.parse(e?.updatedAt ?? "") || 0;
const iso = (t: number) => new Date(t).toISOString();
const isWord = (e: Entry | undefined): e is Entry & Print => Boolean(e?.hash && e.salt && e.length && !e.removed);
const same = (a: Entry | undefined, b: Entry | undefined): boolean => (isWord(a) || isWord(b) ? a?.hash === b?.hash && a?.salt === b?.salt : Boolean(a) === Boolean(b));
/** What a signature covers: everything about the word but the signatures. */
const essence = (e: Entry): string => JSON.stringify(["safeword", e.updatedAt, e.removed ?? false, e.salt ?? "", e.hash ?? "", e.length ?? 0, e.spaces ?? 0, e.digit ?? false, e.tag ?? 0]);
const signedBy = (word: Entry | undefined, e: Entry | undefined): boolean => isWord(word) && Boolean(e?.by?.split(".").slice(0, SIGNERS).some((s) => signs(word.hash, essence(e), s)));
const later = (a: Entry | undefined, b: Entry | undefined): Entry | undefined => (time(b) > time(a) ? b : a ?? b);
const hasLine = (entries: Entries, now: number): boolean => now - time(entries.get("imessage")) < LINE_MS;

/**
 * The entries of a file or a document; undefined when it is no such thing at all. `own`: the file as IMPEX finds it when it starts. What
 * was written while the clock of this computer stood wrong is brought back to today there, and left out everywhere else.
 */
function read(data: unknown, now: number, own = false): Entries | undefined {
  const list = data && typeof data === "object" ? (data as { words?: unknown }).words : undefined;
  if (!Array.isArray(list)) return undefined;
  const out: Entries = new Map();
  for (const x of list.slice(0, 20)) {
    const { data: e } = Entry.safeParse(x);
    if (!e) continue;
    if (time(e) <= now + AHEAD_MS) out.set(e.id, e);
    else if (own) { const { by: _, ...rest } = e; out.set(e.id, { ...rest, updatedAt: iso(now) }); }
  }
  return out;
}
/** Always with the fields in the same order, so that two computers with the same entries have the same text. */
const docOf = (entries: Entries): WordDoc => ({ words: ORDER.flatMap((id) => { const e = entries.get(id); return e ? [Entry.parse(e)] : []; }) });

interface Joining {
  now: number;
  /** `theirs` is what the PC fetched from the server just now; otherwise it only stands in the file here, where anybody may have written it. */
  fetched: boolean;
  /** The last word both computers had, in this run of IMPEX: from then on nothing but a signature or a reset replaces it. */
  agreed?: Entry | undefined;
  /** Since when this IMPEX knows of a wish; left out: wishes are carried on and not acted on. */
  known?: (e: Entry) => number;
}

/** Whose word counts, his here or the one that comes from elsewhere. */
function pick(mine: Entry | undefined, theirs: Entry | undefined, line: { here: boolean; there: boolean }, o: Joining): Entry | undefined {
  if (same(mine, theirs)) return mine;
  if (signedBy(mine, theirs)) return theirs;
  if (signedBy(theirs, mine)) return mine;
  if (o.fetched) {
    if (signedBy(o.agreed, theirs)) return theirs; // changed on both at once: his phone's counts
    if (isWord(mine) && isWord(o.agreed)) return mine;
    if (line.there || !mine) return theirs;
    if (!theirs || line.here) return mine;
    return time(theirs) > time(mine) && time(theirs) <= o.now + 10 * 60_000 ? theirs : mine;
  }
  // Only a first word may come with the file, and only while nobody has written in iMessage.
  return isWord(mine) || !theirs || line.here || time(theirs) <= time(mine) ? mine : theirs;
}

const active = (e: Entry | undefined, word: Entry | undefined, now: number): e is Entry => Boolean(e && !e.off && isWord(word) && time(e) > time(word) && now - time(e) < WISH_MS);
const sinceOf = (e: Entry): number => Date.parse(e.since ?? e.updatedAt) || 0;

/** Did he ask for a reset in both places, or in one of them again a day later? Then the word is gone, dated the same on both computers. */
function reset(entries: Entries, o: Joining): Entry | undefined {
  const word = entries.get("owner"), known = o.known;
  const wishes = WISHES.flatMap((id) => { const e = entries.get(id); return active(e, word, o.now) ? [e] : []; });
  if (!known || !wishes.length) return undefined;
  const again = (e: Entry) => time(e) - sinceOf(e) >= DAY - ROUNDED && o.now - known(e) >= DAY - HOUR - ROUNDED;
  if (wishes.length < 2 && !again(wishes[0]!)) return undefined;
  return { id: "owner", updatedAt: iso(Math.max(...wishes.map(time)) + 1), removed: true };
}

function join(mine: Entries, theirs: Entries, o: Joining): Entries {
  const out: Entries = new Map();
  const put = (id: Id, e: Entry | undefined) => { if (e) out.set(id, e); };
  const chat = theirs.get("reset-imessage");
  put("imessage", later(mine.get("imessage"), theirs.get("imessage")));
  put("reset-imessage", o.fetched || chat?.off ? later(mine.get("reset-imessage"), chat) : mine.get("reset-imessage"));
  put("reset-window", later(mine.get("reset-window"), theirs.get("reset-window")));
  put("closed", later(mine.get("closed"), theirs.get("closed")));
  put("owner", mine.get("owner"));
  put("owner", reset(out, o));
  const word = pick(out.get("owner"), theirs.get("owner"), { here: hasLine(mine, o.now), there: hasLine(theirs, o.now) }, o);
  if (word) out.set("owner", word); else out.delete("owner");
  put("owner", reset(out, o));
  return out;
}

/** For the sync by hand (npm run sync), when IMPEX does not run: the PC's document with the server's. */
export function joinWords(pc: unknown, server: unknown, now: number = Date.now()): WordDoc {
  return docOf(join(read(pc, now) ?? new Map(), read(server, now) ?? new Map(), { now, fetched: true }));
}

export type News =
  /** Somebody else had changed the file; it is as it was. */
  | { kind: "put_back" }
  /** The file was damaged when IMPEX started, so there is no word. */
  | { kind: "damaged" }
  /** The word changed because of his other computer. */
  | { kind: "word"; now: "set" | "changed" | "removed" | "reset" }
  /** His other computer has another word, and nothing says that he set it. */
  | { kind: "differs" }
  /** Somebody asked for a reset, on this computer (`here`) or on his other one. */
  | { kind: "wish"; where: "imessage" | "window"; here: boolean }
  /** He closed full access on the PC. */
  | { kind: "closed" };

export interface KeeperOptions {
  dataDir: string;
  now: () => number;
  news: (n: News) => void;
  warn: (detail: string) => void;
  /** Another IMPEX looks after this folder (a terminal beside the app): then a changed file is only not believed. */
  beside?: () => boolean;
}

export interface Keeper {
  print(): Print | undefined;
  /** Looks at the file: takes in what counts and puts the rest back. */
  check(): void;
  /** On the PC: takes in what the server's file says; returns what it should say from now on. */
  exchange(theirs: unknown): WordDoc;
  /** A word he chose here; `key`: of the word before it, which he has just said. */
  set(print: Print, key?: KeyObject): void;
  remove(key: KeyObject): void;
  /** He asks for a reset. Undefined: the word is gone; otherwise when he may ask here again, if he does not ask in the other place. */
  wish(where: "imessage" | "window"): number | undefined;
  /** He still has it: nobody gets a reset. False when nobody had asked. */
  callOff(): boolean;
  /** He has written in his iMessage chat, or his phone is paired. */
  line(): void;
  hasLine(): boolean;
  /** He closed full access here: the server should hear. */
  closed(): void;
  /** When the word was set, changed or removed: whether two computers have the same one. */
  version(): string | undefined;
}

export function createKeeper(o: KeeperOptions): Keeper {
  const { now } = o;
  const file = path.join(o.dataDir, "safeword.json");
  let state: Entries = new Map();
  /** The file as it stands when nobody else touches it; undefined while there is nothing to keep. */
  let text: string | undefined;
  /** Another text of it that was looked at and could not be replaced. */
  let judged: string | undefined;
  let agreed: Entry | undefined;
  /** What the server was last told to keep. */
  let offered: Entry | undefined;
  let news: News[] = [];
  let alarmed = -Infinity, warned = -Infinity;
  let toldDiffers: string | undefined;
  const signers: KeyObject[] = [];
  /** Words this file held before, and until when a slow sync may bring them back. */
  const former = new Map<string, number>();
  /** Since when this IMPEX knows of a wish: what the file says about it anybody could have written. */
  const seen = new Map<Id, { since: number; at: number }>();
  const known = (e: Entry): number => {
    const have = seen.get(e.id);
    if (have?.since === sinceOf(e)) return have.at;
    seen.set(e.id, { since: sinceOf(e), at: now() });
    return now();
  };
  const keyOf = (e: Entry | undefined) => (e ? essence(e) : "");
  const textOf = () => (state.size ? JSON.stringify(docOf(state), null, 2) : undefined);

  /** What the file says; `null` when it could not be read this time (on Windows another program may hold it for a moment). */
  const load = (own = false): { found?: string; entries?: Entries | undefined } | null => {
    let found: string;
    try {
      if (fs.statSync(file).size > MAX_FILE) return { found: "" };
      found = own ? whileLocked(() => fs.readFileSync(file, "utf8")) : fs.readFileSync(file, "utf8");
    } catch (e) { return (e as NodeJS.ErrnoException).code === "ENOENT" ? {} : null; }
    if (found === text || found === judged) return { found };
    try { return { found, entries: read(JSON.parse(found), now(), own) }; } catch { return { found }; }
  };
  const write = (): boolean => {
    const want = textOf();
    if (want === undefined) return true;
    try { writeFileAtomic(file, want, 0o600); text = want; judged = undefined; return true; } catch (e) {
      if (now() - warned >= HOUR) { warned = now(); o.warn(`safeword.json could not be written (${e instanceof Error ? e.message : String(e)}); it is tried again`); }
      return false;
    }
  };
  /** What changed goes into memory first; whoever is told about it finds it done. */
  const take = (next: Entries, mine = false) => {
    const was = state;
    state = next;
    const a = was.get("owner"), b = next.get("owner");
    if (keyOf(a) !== keyOf(b)) former.set(keyOf(a), now() + SLOW_SYNC_MS);
    for (const id of WISHES) {
      const e = next.get(id), old = was.get(id);
      if (!e) continue;
      known(e);
      // Once, and again when he is still asking six hours later.
      if (active(e, b, now()) && time(e) > time(old) && (!active(old, b, now()) || time(e) - time(old) >= 6 * HOUR)) news.push({ kind: "wish", where: id === "reset-window" ? "window" : "imessage", here: mine });
    }
    if (mine) return;
    if (!same(a, b) && (isWord(a) || isWord(b))) {
      const asked = !b?.by && WISHES.some((id) => time(next.get(id)) > time(a) && !next.get(id)!.off);
      news.push({ kind: "word", now: isWord(b) ? (isWord(a) ? "changed" : "set") : asked ? "reset" : "removed" });
    }
    if (time(next.get("closed")) > time(was.get("closed"))) news.push({ kind: "closed" });
  };
  const tell = () => { for (const n of news.splice(0)) o.news(n); };

  const check = (): void => {
    const is = load();
    if (is && is.found !== text && (is.found === undefined || is.found !== judged)) {
      const before = state.get("owner"), theirs = is.entries, word = theirs?.get("owner");
      if (theirs) take(join(state, theirs, { now: now(), fetched: false, known }));
      const want = textOf();
      // It is his word that he must hear of; the other entries are only brought up to date.
      const harmless = Boolean(theirs) && (keyOf(word) === keyOf(before) || keyOf(word) === keyOf(state.get("owner")) || (former.get(keyOf(word)) ?? 0) > now());
      if (is.found === want) text = want;
      else if (want !== undefined && (o.beside?.() || !write())) judged = is.found;
      else if (want !== undefined && !harmless && now() - alarmed >= HOUR) { alarmed = now(); news.push({ kind: "put_back" }); }
    }
    tell();
  };

  /** The next date for an entry: always later than the one before it, whatever the clock says. */
  const next = (id: Id, after = 0) => iso(Math.max(now(), time(state.get(id)) + 1, after + 1));
  const replace = (e: Entry) => { const s = new Map(state); s.set(e.id, e); take(s, true); };
  const change = (e: Entry, key?: KeyObject) => {
    if (key) { signers.unshift(key); signers.length = Math.min(signers.length, SIGNERS); }
    else agreed = undefined;
    if (signers.length) e.by = signers.map((k) => signed(k, essence(e))).join(".");
    replace(e);
    write();
  };

  const start = load(true);
  if (start?.entries) {
    state = start.entries;
    text = start.found;
    for (const id of WISHES) { const e = state.get(id); if (e) seen.set(id, { since: sinceOf(e), at: sinceOf(e) }); }
  } else if (!start || start.found !== undefined) news.push({ kind: "damaged" });

  return {
    print() {
      const e = state.get("owner");
      return isWord(e) ? { salt: e.salt, hash: e.hash, length: e.length, spaces: e.spaces ?? 0, digit: e.digit ?? false, tag: e.tag ?? 0 } : undefined;
    },
    check,
    exchange(raw) {
      check();
      const theirs = read(raw, now()) ?? new Map<Id, Entry>(), word = theirs.get("owner");
      if (same(offered, word)) agreed = word;
      take(join(state, theirs, { now: now(), fetched: true, agreed, known }));
      const mine = state.get("owner");
      if (same(mine, word)) agreed = mine;
      if (textOf() !== text) write();
      // The server keeps its own word unless it would take this one from its file.
      const lines = { here: hasLine(theirs, now()), there: hasLine(state, now()) };
      const given = pick(word, mine, lines, { now: now(), fetched: false });
      if (isWord(mine) && isWord(word) && given === word && !same(mine, word) && toldDiffers !== keyOf(word)) { toldDiffers = keyOf(word); news.push({ kind: "differs" }); }
      const back: Entries = new Map(state);
      if (given) back.set("owner", given); else back.delete("owner");
      offered = given;
      tell();
      return docOf(back);
    },
    set: (print, key) => change({ id: "owner", updatedAt: next("owner"), ...print }, key),
    remove: (key) => change({ id: "owner", updatedAt: next("owner"), removed: true }, key),
    wish(where) {
      const id = `reset-${where}` as const, old = state.get(id), word = state.get("owner");
      const updatedAt = next(id, time(word));
      const e: Entry = { id, updatedAt, since: active(old, word, now()) ? old.since ?? old.updatedAt : updatedAt };
      const first = known(e);
      replace(e);
      const gone = reset(state, { now: now(), fetched: false, known });
      if (gone) { replace(gone); agreed = undefined; news = news.filter((n) => n.kind !== "wish"); }
      write();
      tell();
      return gone ? undefined : Math.max(sinceOf(e) + DAY, first + DAY - HOUR);
    },
    callOff() {
      const word = state.get("owner"), asked = WISHES.filter((id) => active(state.get(id), word, now()));
      for (const id of asked) replace({ ...state.get(id)!, updatedAt: next(id), off: true });
      if (asked.length) write();
      return asked.length > 0;
    },
    line() {
      if (now() - time(state.get("imessage")) < DAY) return;
      replace({ id: "imessage", updatedAt: iso(now()) });
      write();
    },
    hasLine: () => hasLine(state, now()),
    closed() { replace({ id: "closed", updatedAt: next("closed") }); write(); },
    version: () => state.get("owner")?.updatedAt,
  };
}
