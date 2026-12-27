// "Undo that" (GitHub 213, 323; E-2232, ADR-0418): what IMPEX changed for him, kept so that it can be taken back. Two kinds of
// change, one record: a file its own tools wrote (the bytes that were there before) and an entry of its lists, notes, contacts,
// skills or reminders. The record is made where the change happens: around a tool call the stores it may touch are compared before
// and after, and the one function that writes his files says so here. Undoing is a change like any other, so it can be undone too.
// Not covered, and said so: what a command, a connected server or another program changed, and what left the computer.
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { showsKept, taskHoldsPrivate } from "../models/private-data.ts";
import { readChecked, writeChecked } from "../shell/opened.ts";
import { jsonFile, objectOf } from "../shared/json-store.ts";
import { realish } from "../shared/realpath.ts";

const DAY = 86_400_000;
const MAX_CHANGES = 500, KEEP_MS = 30 * DAY, MAX_FILE = 50 * 1024 * 1024, /** The server's updater copies the data folder at every release. */ MAX_FILES = 100 * 1024 * 1024;

/** One of IMPEX's own stores, as entries by key. */
export interface Records {
  all(): Map<string, unknown>;
  /** Puts this entry there as it was, or takes it away; throws in plain words when that cannot be. */
  put(key: string, value: unknown): void;
  /** "\"milk\" was removed from the groceries list" */
  words(before: unknown, after: unknown): string;
  /** What of an entry counts when two are compared (default: all of it). */
  same?(a: unknown, b: unknown): boolean;
  /** Why this entry, which is not there any more, went by itself and cannot be taken back: a mail that is out, a reminder that came. */
  over?(entry: unknown): string | undefined;
}

interface Side { sha: string; size: number; /** Its bytes are kept under this name. */ kept?: string }
export interface Change {
  id: string;
  at: number;
  /** Everything done for one message of his. */
  turn: string;
  session?: string;
  tool: string;
  words: string;
  private?: true;
  undone?: true;
  /** The change this one took back. */
  undoOf?: string;
  file?: { path: string; before?: Side; after?: Side; /** Why no copy was kept. */ lost?: string };
  record?: { store: string; key: string; before?: unknown; after?: unknown };
}

export interface ChangesOptions {
  dir: string;
  now: () => number;
  stores: Record<string, Records>;
  /** The stores a tool may change. */
  touches: Readonly<Record<string, readonly string[]>>;
  /** A file that is not recorded at all: IMPEX's own state and program, and scratch files. */
  skips: (file: string) => boolean;
  /** Only that it changed is recorded, never what it held. */
  secret: (file: string) => boolean;
  /** Why a file may not be written now. */
  refusal: (file: string) => string | undefined;
  warn?: (event: string, detail: string) => void;
}

interface Scope { turn: string; session?: string; tool: string; undoOf?: string; made: Change[]; /** The stores are compared around this call already. */ compares?: true }

const DROPPED = "its old version was dropped to save space";
const OFFER = ' (Kept for 30 days: "undo that" brings it back.)';
/** Tools that write his papers; the code tools change files many times a task and have git. */
const DOCUMENTS = new Set(["write_file", "write_document", "data_table"]);
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const newId = () => randomBytes(4).toString("hex");

export type Changes = ReturnType<typeof createChanges>;

export function createChanges(o: ChangesOptions) {
  const scope = new AsyncLocalStorage<Scope>();
  const blobs = path.join(o.dir, "changes");
  const disk = jsonFile<{ changes: Change[] }>(path.join(o.dir, "changes.json"), {
    holds: "record of recent changes", now: o.now, backup: false, mode: 0o600, warn: (d) => o.warn?.("changes_damaged", d),
    parse: (data) => {
      const d = objectOf(data).changes;
      if (!Array.isArray(d)) throw new Error("not a list of changes");
      return { changes: (d as Change[]).filter((c) => c && typeof c.id === "string" && typeof c.at === "number" && typeof c.words === "string" && (c.file || c.record)) };
    },
    empty: () => ({ changes: [] }),
  });
  /** By conversation: his message before this one. */
  const before = new Map<string, string>();
  /** What a bare "undo that" left as it was, for "undo it anyway". */
  const refused = new Map<string, string[]>();

  /** Undos that are running: each step keeps a copy of what it replaces, and room for it may not cost the old version that is next. */
  let undoing = 0;
  function save(changes: Change[]): void {
    if (undoing) return disk.write({ changes });
    let room = MAX_FILES;
    const held = new Map<string, string>(); // the same bytes once, so back and forth needs two copies and not one more each time
    const kept = changes.slice(-MAX_CHANGES).filter((c) => o.now() - c.at <= KEEP_MS).reverse().map((c): Change => {
      const f = c.file, b = f?.before;
      if (!f || !b || !(b.kept || f.lost === DROPPED)) return c;
      const { kept: own, ...side } = b, { lost: _l, ...file } = f, name = held.get(b.sha) ?? (own && b.size <= room ? own : undefined);
      if (!name) return { ...c, file: { ...file, before: side, lost: DROPPED } }; // the oldest go first; a small one that still fits stays
      if (!held.has(b.sha)) { held.set(b.sha, name); room -= b.size; }
      return { ...c, file: { ...file, before: { ...side, kept: name } } };
    }).reverse();
    disk.write({ changes: kept });
    const names = new Set(kept.map((c) => c.file?.before?.kept));
    for (const f of fs.existsSync(blobs) ? fs.readdirSync(blobs) : []) if (!names.has(f)) fs.rmSync(path.join(blobs, f), { force: true });
  }

  /** The change itself never fails because it could not be written down. */
  function quietly<T>(what: string, f: () => T): T | undefined {
    try { return f(); } catch (e) { o.warn?.(what, e instanceof Error ? e.message : String(e)); return undefined; }
  }

  function add(c: Pick<Change, "words" | "file" | "record">, isPrivate: boolean): void {
    const s = scope.getStore();
    const change: Change = {
      id: newId(), at: o.now(), turn: s?.turn ?? newId(), ...(s?.session ? { session: s.session } : {}), tool: s?.tool ?? "", ...c,
      ...(s?.undoOf ? { undoOf: s.undoOf } : {}), ...(isPrivate || taskHoldsPrivate() ? { private: true as const } : {}),
    };
    const all = disk.read().changes;
    // Several writes of one file for one message are one change: undoing it brings back what he had before he asked.
    const same = change.file && s && !s.undoOf ? all.findIndex((x) => x.turn === change.turn && !x.undone && x.file?.path === change.file!.path && x.file.after?.sha === change.file!.before?.sha) : -1;
    if (same >= 0) {
      const first = all[same]!, { after: _a, ...old } = first.file!;
      if (change.file!.before?.kept) fs.rmSync(path.join(blobs, change.file!.before.kept), { force: true });
      all[same] = { ...first, at: change.at, file: { ...old, ...(change.file!.after ? { after: change.file!.after } : {}) } };
      return save(all);
    }
    s?.made.push(change);
    save([...all, change]);
  }

  // --- His files ---

  const there = (file: string): fs.Stats | undefined => { try { return fs.statSync(file); } catch { return undefined; } };
  function side(file: string, keep: boolean): { side?: Side; lost?: string } {
    const st = there(file);
    if (!st) return {};
    if (st.size > MAX_FILE) return { side: { sha: "", size: st.size }, ...(keep ? { lost: "it was too large to keep a copy" } : {}) };
    const bytes = readChecked(file), s: Side = { sha: sha(bytes), size: bytes.length };
    if (!keep) return { side: s };
    fs.mkdirSync(blobs, { recursive: true, mode: 0o700 });
    const kept = newId() + newId();
    fs.writeFileSync(path.join(blobs, kept), bytes, { mode: 0o600, flag: "wx" });
    return { side: { ...s, kept } };
  }

  /** Called just before a tool writes his file; what it returns is called when that is over. */
  function writing(given: string): ((ok: boolean) => void) | undefined {
    if (!scope.getStore()) return undefined; // not on a task's behalf
    return quietly("change_not_recorded", () => {
      const file = realish(given);
      if (o.skips(file)) return undefined;
      const secret = o.secret(file), was = side(file, !secret);
      return (ok: boolean) => void quietly("change_not_recorded", () => {
        const now = side(file, false).side, b = was.side;
        if (!ok || (b && now && b.sha && b.sha === now.sha) || (!b && !now)) {
          if (b?.kept) fs.rmSync(path.join(blobs, b.kept), { force: true });
          return;
        }
        const lost = secret && b ? "it holds secrets, so no copy was kept" : was.lost;
        add({ words: `${file} was ${!b ? "created" : !now ? "removed" : "changed"}`, file: { path: file, ...(b ? { before: b } : {}), ...(now ? { after: now } : {}), ...(lost ? { lost } : {}) } }, false);
      });
    });
  }

  function putFile(f: NonNullable<Change["file"]>, force: boolean): void {
    if (f.lost) throw new Error(`${f.path} cannot be put back: ${f.lost}.`);
    const refused = o.refusal(f.path);
    if (refused) throw new Error(refused);
    const is = there(f.path) ? sha(readChecked(f.path)) : undefined;
    if (is !== f.after?.sha && !force) throw new Error(`${f.path} has changed again since then, so it was left as it is. Say "undo it anyway" to put the older version back all the same.`);
    if (!f.before) {
      if (is === undefined) return;
      const done = writing(f.path); // its bytes stay here for 30 days
      try { fs.rmSync(f.path); } catch (e) { done?.(false); throw e; }
      done?.(true);
      return;
    }
    const bytes = fs.readFileSync(path.join(blobs, f.before.kept ?? "missing"));
    if (sha(bytes) !== f.before.sha) throw new Error(`The kept copy of ${f.path} is damaged, so nothing was changed.`);
    fs.mkdirSync(path.dirname(f.path), { recursive: true });
    writeChecked(f.path, bytes);
  }

  // --- IMPEX's own records ---

  const picture = (names: readonly string[]) => names.map((n) => [n, new Map([...o.stores[n]!.all()].map(([k, v]) => [k, structuredClone(v)] as const))] as const);
  const equal = (n: string, a: unknown, b: unknown) => a === undefined || b === undefined ? a === b : (o.stores[n]!.same ?? isDeepStrictEqual)(a, b);
  function compare(was: ReturnType<typeof picture>): void {
    for (const [name, old] of was) {
      const now = o.stores[name]!.all();
      // What went is written down last and so comes back first: another entry may point to it.
      const keys = [...new Set([...old.keys(), ...now.keys()])];
      for (const key of [...keys.filter((k) => now.has(k)), ...keys.filter((k) => !now.has(k))]) {
        const a = old.get(key), b = now.get(key);
        if (equal(name, a, b)) continue;
        const held = [a, b].some((x) => (x as { private?: boolean; item?: { private?: boolean } } | undefined)?.private || (x as { item?: { private?: boolean } } | undefined)?.item?.private);
        add({ words: o.stores[name]!.words(a, b), record: { store: name, key, ...(a !== undefined ? { before: a } : {}), ...(b !== undefined ? { after: structuredClone(b) } : {}) } }, Boolean(held));
      }
    }
  }
  function putRecord(r: NonNullable<Change["record"]>, words: string, force: boolean): void {
    const s = o.stores[r.store];
    if (!s) throw new Error("That kind of record is not kept here any more.");
    const now = s.all().get(r.key), over = now === undefined && r.after !== undefined ? s.over?.(r.after) : undefined;
    if (over) throw new Error(over);
    if (equal(r.store, now, r.before)) return; // it is so already
    if (!equal(r.store, now, r.after) && !force) throw new Error(`It changed again after "${words}", so it was left as it is. Say "undo it anyway" to put the older version back all the same.`);
    s.put(r.key, r.before);
  }

  async function around<T>(tool: string, names: readonly string[], run: () => Promise<T> | T, extra: Partial<Scope> = {}, end: (out: T, made: readonly Change[]) => T = (out) => out): Promise<T> {
    const outer = scope.getStore();
    if (outer?.compares) return run(); // a tool that works through the window's own function
    const mine: Scope = { turn: outer?.turn ?? newId(), ...(outer?.session ? { session: outer.session } : {}), tool, made: [], ...(names.length ? { compares: true as const } : {}), ...extra };
    return scope.run(mine, async () => {
      const was = names.length ? quietly("change_not_recorded", () => picture(names)) : undefined;
      let out: T;
      try { out = await run(); } finally {
        if (was) quietly("change_not_recorded", () => compare(was));
        if (outer) outer.made.push(...mine.made);
      }
      return end(out, mine.made);
    });
  }

  const find = () => disk.read().changes;
  /** Takes these back, newest first. What could not be is said, and the others are taken back all the same. */
  async function undo(ids: readonly string[], how: { force?: boolean } = {}): Promise<{ done: Change[]; failed: string[] }> {
    undoing++;
    try { return await takeBack(ids, how); } finally { undoing--; quietly("change_not_recorded", () => save(find())); }
  }
  async function takeBack(ids: readonly string[], how: { force?: boolean }): Promise<{ done: Change[]; failed: string[] }> {
    const done: Change[] = [], failed: string[] = [];
    for (const c of find().filter((x) => ids.includes(x.id)).reverse()) {
      if (c.undone) { failed.push(`"${c.words}" was taken back before.`); continue; }
      const session = scope.getStore()?.session;
      try {
        await around("undo", c.record ? [c.record.store] : [], () => (c.file ? putFile(c.file, how.force === true) : putRecord(c.record!, c.words, how.force === true)), { undoOf: c.id });
      } catch (e) {
        failed.push(e instanceof Error ? e.message : String(e));
        if (session) refused.set(session, [...(refused.get(session) ?? []), c.id].slice(-40));
        continue;
      }
      // Undoing an undo makes the first change count again.
      save(find().map((x) => { if (x.id === c.id) return { ...x, undone: true as const }; if (x.id !== c.undoOf) return x; const { undone: _u, ...again } = x; return again; }));
      if (c.private) showsKept({ private: true });
      done.push(c);
    }
    return { done, failed };
  }

  return {
    writing, undo,
    /** A tool's call. When it took something of his away, its answer says how he gets it back. */
    around: <T extends string | { text: string }>(tool: string, run: () => Promise<T> | T) => around(tool, o.touches[tool] ?? [], run, {}, (out, made) => {
      if (!scope.getStore()?.session || !made.some((c) => !c.undoOf && (c.record ? c.record.before !== undefined && c.record.after === undefined : DOCUMENTS.has(tool) && c.file?.before?.kept))) return out;
      return (typeof out === "string" ? out + OFFER : { ...(out as { text: string }), text: out.text + OFFER }) as T;
    }),
    /** A button of the window. */
    fromWindow: <T>(store: string, run: () => Promise<T> | T) => around("window", o.stores[store] ? [store] : [], run),
    /** One message of his, from its arrival to the answer. */
    async inTurn<T>(session: string, run: () => Promise<T>): Promise<T> {
      const turn = newId();
      try { return await scope.run({ turn, session, tool: "", made: [] }, run); } finally {
        before.delete(session);
        before.set(session, turn);
        if (before.size > 500) before.delete(before.keys().next().value!);
      }
    },
    list: (): Change[] => find().reverse(),
    /**
     * What a bare "undo that" (or "redo") means in this conversation: all that his last message changed. After an undo, the message
     * before the one that was undone. Undefined when his last message changed nothing here: then he means something else.
     */
    meant(session: string, how: { redo?: boolean; anyway?: boolean } = {}): Change[] | undefined {
      const left = refused.get(session) ?? [], all = find(), redo = how.redo === true;
      refused.delete(session);
      if (how.anyway && left.length) return all.filter((c) => left.includes(c.id) && !c.undone);
      const last = before.get(session);
      const latest = last === undefined ? [] : all.filter((c) => c.turn === last && !c.undone);
      if (!latest.length) return undefined;
      const undid = latest.every((c) => c.undoOf !== undefined);
      if (redo || !undid) return redo === undid ? latest : undefined;
      const turn = all.findLast((c) => c.session === session && !c.undone && !c.undoOf && c.turn !== last)?.turn;
      return turn === undefined ? [] : all.filter((c) => c.turn === turn && !c.undone);
    },
  };
}
