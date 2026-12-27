// The scratch files a task made in the system's temporary folder (E-1547). Mail programs, browsers and installers put what they
// fetch in that folder, so a file there counts as somebody else's text (E-326). But a coding task puts its trial input, its
// output and its small scripts there too, and reading one back made every later step ask Michael. So this file remembers what
// a task's own command left there: the very file, by its number on the disk, its size and its dates, and for a folder the same
// of all that was in it (E-1644). As long as nothing about a file has changed it is the task's own; one that somebody else
// touched or added is not. Kept in memory only: after a restart every file there is somebody else's again. What a command
// names, and whether it is one of ours, is judged in trust.ts.
import fs from "node:fs";
import path from "node:path";
import { realish } from "../../shared/realpath.ts";

interface Thing { dir: boolean; id: string; state: string }
/** What is at a path. Undefined: a link, a device, or something that cannot be looked at. */
type Seen = Thing | "absent" | undefined;

function look(file: string): Seen {
  try {
    const st = fs.lstatSync(file);
    if (!st.isFile() && !st.isDirectory()) return undefined;
    // The time it was made too: a disk gives the number of a removed file to the next one.
    return { dir: st.isDirectory(), id: `${st.dev} ${st.ino} ${st.birthtimeMs}`, state: `${st.size} ${st.mtimeMs} ${st.ctimeMs}` };
  } catch (e) {
    return /^(?:ENOENT|ENOTDIR)$/.test((e as NodeJS.ErrnoException).code ?? "") ? "absent" : undefined;
  }
}

/** Nobody has changed it. A folder stays the same one whatever is put in it. */
const same = (a: Seen, b: Seen): boolean =>
  typeof a !== "object" || typeof b !== "object" ? a !== undefined && a === b : a.dir === b.dir && a.id === b.id && (a.dir || a.state === b.state);

const MAX_MARKS = 500;
/** In a folder with more than this nothing is known. */
const MAX_HELD = 500;
/** What a path held when it was the task's own; for a folder also what was in it, by the path from there. `beside`: see `besideOthers`. */
interface Mark { seen: Thing | "absent"; holds?: Map<string, Thing>; beside?: boolean }
const marks = new Map<string, Mark>();
/** What was somebody else's when the last command that names it started. That one may have shown it and then removed it, so that nothing is there now. */
const theirs = new Set<string>();
const fold = (p: string): string => (process.platform === "win32" ? p.toLowerCase() : p);
const keyOf = (file: string): string => fold(path.resolve(file));

/** All that is in a folder, by its path from there; undefined when it is too much. */
function inside(dir: string): Map<string, Seen> | undefined {
  const out = new Map<string, Seen>();
  const open = [""];
  for (let from = open.pop(); from !== undefined; from = open.pop()) {
    let names: string[] = [];
    try { names = fs.readdirSync(path.join(dir, from)); } catch { /* removed, or closed to IMPEX and so to its commands */ }
    for (const n of names) {
      const at = path.join(from, n);
      const seen = look(path.join(dir, at));
      out.set(at, seen);
      if (out.size > MAX_HELD) return undefined;
      if (typeof seen === "object" && seen.dir) open.push(at);
    }
  }
  return out;
}

const within = (dir: string, file: string): boolean => {
  const rel = path.relative(realish(dir), realish(file));
  return rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
};

/** It is as the task left it, by a mark of its own or by the one of a folder that it lies in. */
function held(file: string, now: Seen = look(file)): boolean {
  const own = marks.get(keyOf(file));
  if (own && same(own.seen, now)) return true;
  for (let d = path.dirname(path.resolve(file)); d !== path.dirname(d); d = path.dirname(d)) {
    const m = marks.get(keyOf(d));
    if (!m?.holds || !same(m.seen, look(d))) continue;
    if (!within(d, file)) return false; // a link that leads out
    if (now === "absent" || same(m.holds.get(fold(path.relative(d, path.resolve(file)))), now)) return true;
  }
  return false;
}

/** What somebody else has put in a folder or changed there; undefined when there is too much in it to tell. */
function strangers(dir: string): Set<string> | undefined {
  const all = inside(dir);
  return all && new Set([...all].filter(([at, seen]) => !held(path.join(dir, at), seen)).map(([at]) => at));
}

/** Made by a task's own command and unchanged since, not there at all, or in a folder that such a command made. */
export function ownScratch(file: string): boolean {
  if (!marks.size || !path.isAbsolute(file) || theirs.has(keyOf(file))) return false;
  const now = look(file);
  return held(file, now) && (typeof now !== "object" || !now.dir || strangers(file)?.size === 0);
}

/** Nothing of anybody else's is at this path: there is nothing, or it is the task's own. */
export const nobodyElses = (file: string): boolean => look(file) === "absent" || ownScratch(file);

/**
 * Somebody else's file or folder lies beside it, or did when the task first named it, whose name is this one with an ending
 * (`mail` and `mail.txt`), or this is that one with something behind it: a name that is put together may mean it.
 */
export function besideOthers(file: string): boolean {
  if (marks.get(keyOf(file))?.beside) return true;
  const name = fold(path.basename(file));
  const dir = path.dirname(file);
  let names: string[] = [];
  try { names = fs.readdirSync(dir); } catch { return false; }
  return names.some((n) => fold(n) !== name && ((fold(n).startsWith(name) && !/^[a-z]/i.test(n.slice(name.length))) || (n.length > 2 && name.startsWith(fold(n)))) && !held(path.join(dir, n)));
}

/** The mark of what is at a path now, without what is `not` the task's own in it. Undefined: it cannot have one. */
function markOf(file: string, not?: Set<string>): Mark | undefined {
  const seen = look(file);
  if (typeof seen !== "object" || !seen.dir) return seen && { seen };
  const holds = new Map<string, Thing>();
  for (const [at, thing] of inside(file) ?? []) if (typeof thing === "object" && !not?.has(at)) holds.set(fold(at), thing);
  return { seen, holds };
}

function setMark(key: string, mark: Mark | undefined): void {
  marks.delete(key);
  if (mark) marks.set(key, mark);
  while (marks.size > MAX_MARKS) marks.delete(marks.keys().next().value as string);
}

/** A file tool wrote it: `own` when all that is in it came from a task that had read nothing from outside. */
export function markScratch(file: string, own: boolean): void {
  if (own) theirs.delete(keyOf(file));
  setMark(keyOf(file), own ? markOf(file) : undefined);
}

export interface NamedFile {
  file: string;
  /** The command may wait until somebody else puts it there. */
  awaited: boolean;
}

/**
 * Looks at the files a command names before it runs; `settle` looks again after it. Its own: what was not there before, and what
 * was its own already. Somebody else's file stays theirs, whatever the command says that it does with it first: that part may
 * never have run (E-1644). `clean` judges the command with these counted as its own: when it brought outside text after all, all
 * is as it was before, and a file that it changed is no longer the one that was marked.
 */
export function watchScratch(named: readonly NamedFile[]): { settle(clean: () => boolean): void } {
  /** With the folders that have to be made for them first, as `mkdir -p` does. */
  const all = named.flatMap((n) => { const out = [n]; for (let d = path.dirname(path.resolve(n.file)); look(n.file) === "absent" && look(d) === "absent"; d = path.dirname(d)) out.push({ ...n, file: d }); return out; });
  const before = all.map((n) => ({ ...n, was: look(n.file), own: look(n.file) === "absent" || held(n.file) }));
  /** The folders of its own that it names or names something in, with what is somebody else's there. */
  const folders = new Map<string, Set<string> | undefined>();
  for (const { file } of before) for (let d = path.resolve(file); d !== path.dirname(d); d = path.dirname(d)) if (!folders.has(d) && marks.get(keyOf(d))?.holds && held(d)) folders.set(d, strangers(d));
  const looked = [...before.map((b) => b.file), ...folders.keys()], beside = new Set(looked.filter(besideOthers).map(keyOf));
  for (const file of looked) theirs.delete(keyOf(file));
  for (const file of looked.filter((f) => !nobodyElses(f))) theirs.add(keyOf(file));
  while (theirs.size > MAX_MARKS) theirs.delete(theirs.values().next().value as string);
  return {
    settle(clean) {
      const old = new Map(looked.map((f) => [keyOf(f), marks.get(keyOf(f))]));
      for (const b of before) {
        const mark = b.own && !(b.awaited && !same(b.was, look(b.file))) ? markOf(b.file) : undefined;
        if (!folders.has(path.resolve(b.file))) setMark(keyOf(b.file), mark);
      }
      for (const [d, not] of folders) if (not) setMark(keyOf(d), markOf(d, not));
      for (const k of beside) { const m = marks.get(k); if (m) m.beside = true; }
      if (!clean()) for (const [key, mark] of old) setMark(key, mark);
    },
  };
}
