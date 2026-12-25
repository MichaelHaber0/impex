// The undo journal for IMPEX's changes to its own source (ADR-0029). Before a source file is changed for the
// first time in a change set, its content is copied aside (or "it did not exist" is noted). Undo puts every
// file back. A change set is closed when IMPEX has restarted into it; the last few closed sets stay undoable.
// Plain files under data/self-backups, so the restart helper can roll back without loading IMPEX itself.
import fs from "node:fs";
import { renameRetry } from "../shared/fs-retry.ts";
import { ownWork } from "../shared/own-files.ts";
import path from "node:path";

interface Manifest {
  startedAt: string;
  note?: string;
  files: Record<string, { existed: boolean }>;
}

export interface Journal {
  /** Keep the file as it is now, once per change set, before it is changed. `was`: what it held when it is changed already (null: it did not exist). */
  before(file: string, was?: Buffer | null): void;
  /** Files changed since the last restart or undo, relative to the source root. */
  pending(): string[];
  /** Put the files of the open change set back; with none open, of the newest closed one. Returns what was restored. */
  undo(): string[];
  /** IMPEX runs on these changes now: close the set (it stays undoable) and start a new one. */
  commit(note?: string): void;
  /** The folder of the open change set. */
  readonly current: string;
}

const KEEP_SETS = 3;
const rel = (root: string, file: string) => path.relative(path.resolve(root), path.resolve(file)).split(path.sep).join("/");

function readManifest(setDir: string): Manifest | undefined {
  try {
    const m = JSON.parse(fs.readFileSync(path.join(setDir, "manifest.json"), "utf8")) as Manifest;
    return m && typeof m.files === "object" ? m : undefined;
  } catch {
    return undefined;
  }
}

/** Put every file of a change set back as it was. Returns the files restored. Safe to call on an empty or missing set. */
export function restoreSet(root: string, setDir: string): string[] {
  const manifest = readManifest(setDir);
  if (!manifest) return [];
  const done: string[] = [];
  for (const [name, info] of Object.entries(manifest.files)) {
    const target = path.resolve(root, name);
    if (path.relative(path.resolve(root), target).startsWith("..")) continue; // never outside the source root
    try {
      if (info.existed) {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.copyFileSync(path.join(setDir, "files", name), target);
      } else if (fs.existsSync(target)) fs.rmSync(target);
      done.push(name);
    } catch {
      // One file that cannot be put back must not stop the others.
    }
  }
  return done;
}

export function createJournal(root: string, dir: string, now: () => number = Date.now): Journal {
  const current = path.join(dir, "current");
  const manifestFile = path.join(current, "manifest.json");
  const load = (): Manifest => readManifest(current) ?? { startedAt: new Date(now()).toISOString(), files: {} };
  const save = (m: Manifest) => {
    fs.mkdirSync(current, { recursive: true });
    fs.writeFileSync(manifestFile, JSON.stringify(m, null, 1), "utf8");
  };
  const closed = (): string[] => {
    try {
      return fs.readdirSync(dir).filter((n) => n.startsWith("set-")).sort();
    } catch {
      return [];
    }
  };
  return {
    current,
    before: (file, was) => ownWork(dir, () => {
      const name = rel(root, file);
      if (name.startsWith("..")) return;
      const m = load();
      if (m.files[name]) return;
      const existed = was === undefined ? fs.existsSync(file) : was !== null;
      if (existed) {
        const copy = path.join(current, "files", name);
        fs.mkdirSync(path.dirname(copy), { recursive: true });
        if (was) fs.writeFileSync(copy, was);
        else fs.copyFileSync(file, copy);
      }
      m.files[name] = { existed };
      save(m);
    }),
    pending: () => Object.keys(load().files),
    undo: () => ownWork(root, () => ownWork(dir, () => {
      const open = Object.keys(load().files).length > 0;
      const set = open ? current : closed().at(-1) ? path.join(dir, closed().at(-1)!) : undefined;
      if (!set) return [];
      const restored = restoreSet(root, set);
      fs.rmSync(set, { recursive: true, force: true });
      return restored;
    })),
    commit: (note) => ownWork(dir, () => {
      const m = load();
      if (Object.keys(m.files).length === 0) return;
      save({ ...m, ...(note ? { note } : {}) });
      renameRetry(current, path.join(dir, `set-${new Date(now()).toISOString().replace(/[:.]/g, "-")}`));
      for (const old of closed().slice(0, -KEEP_SETS)) fs.rmSync(path.join(dir, old), { recursive: true, force: true });
    }),
  };
}
