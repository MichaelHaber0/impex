// The scratch files a task made in the system's temporary folder (E-1547). Mail programs, browsers and installers put what they
// fetch in that folder, so a file there counts as somebody else's text (E-326). But a coding task puts its trial input, its
// output and its small scripts there too, and reading one back made every later step ask Michael. So this file remembers what
// a task's own command left there: the very file, by its number on the disk, its size and its dates. As long as nothing
// about it has changed it is the task's own; once anybody else has touched it, it is not. Kept in memory only: after a
// restart every file there is somebody else's again. What a command names, and whether it is one of ours, is judged in trust.ts.
import fs from "node:fs";
import path from "node:path";
import { realish } from "../../shared/realpath.ts";

/** What is at a path. Undefined: a link, a device, or something that cannot be looked at. */
type Seen = { dir: boolean; id: string; state: string } | "absent" | undefined;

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
const marks = new Map<string, Exclude<Seen, undefined>>();
const keyOf = (file: string): string => (process.platform === "win32" ? path.resolve(file).toLowerCase() : path.resolve(file));

function mark(file: string, seen: Seen): void {
  const k = keyOf(file);
  marks.delete(k);
  if (seen === undefined) return;
  marks.set(k, seen);
  while (marks.size > MAX_MARKS) marks.delete(marks.keys().next().value as string);
}

const within = (dir: string, file: string): boolean => {
  const rel = path.relative(realish(dir), realish(file));
  return rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
};

/** Made by a task's own command and unchanged since, not there at all, or in a folder that such a command made. */
export function ownScratch(file: string): boolean {
  if (!marks.size || !path.isAbsolute(file)) return false;
  const known = marks.get(keyOf(file));
  if (known !== undefined && same(known, look(file))) return true;
  for (let d = path.dirname(path.resolve(file)); d !== path.dirname(d); d = path.dirname(d)) {
    const m = marks.get(keyOf(d));
    if (typeof m === "object" && m.dir && same(m, look(d))) return within(d, file); // not through a link that leads out
  }
  return false;
}

/** Nothing of anybody else's is at this path: there is nothing, or it is the task's own. */
export const nobodyElses = (file: string): boolean => look(file) === "absent" || ownScratch(file);

/** A file tool wrote it: `own` when all that is in it came from a task that had read nothing from outside. */
export const markScratch = (file: string, own: boolean): void => mark(file, own ? look(file) : undefined);

export interface NamedFile {
  file: string;
  /** The first thing the command does with it is to empty or remove it. */
  emptied: boolean;
  /** The command may wait until somebody else puts it there. */
  awaited: boolean;
}

/**
 * Looks at the files a command names before it runs; `settle` looks again after it. Its own: what was not there before, what
 * was its own already, and what it emptied first and then filled. `clean` judges the command with these counted as its own:
 * when it brought outside text after all, none of them is, and no folder is either (it may have put something in one).
 */
export function watchScratch(named: readonly NamedFile[]): { settle(clean: () => boolean): void } {
  const before = named.map((n) => ({ ...n, was: look(n.file), own: nobodyElses(n.file) }));
  return {
    settle(clean) {
      for (const b of before) {
        const now = look(b.file);
        const changed = b.was !== undefined && !same(b.was, now);
        const own = b.own ? !(b.awaited && b.was === "absent" && changed) : b.emptied && changed;
        mark(b.file, own ? now : undefined);
      }
      if (clean()) return;
      for (const b of before) marks.delete(keyOf(b.file));
      for (const [k, m] of marks) if (typeof m === "object" && m.dir) marks.delete(k);
    },
  };
}
