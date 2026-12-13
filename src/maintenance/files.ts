// What is in a delivered product's folder, by content (ADR-0273): a bounded hash manifest, the difference between two
// of them, a bounded copy of the folder (a snapshot) and putting one back, and the tail of a log file. Plain code, no
// model: the investigation and the "what the repair changed" list come from here, never from a model's account.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { renameRetry } from "../shared/fs-retry.ts";

export interface FileEntry { size: number; sha: string }
export interface Manifest {
  files: Record<string, FileEntry>;
  bytes: number;
  /** More files or bytes than the limits: the manifest is incomplete, so no snapshot is taken from it. */
  truncated?: boolean;
}
export interface Diff { added: string[]; removed: string[]; modified: string[] }
export interface Limits { maxFiles: number; maxBytes: number }

/** A product folder larger than this is watched, but not copied (no rollback) and not fully hashed. */
export const DEFAULT_LIMITS: Limits = { maxFiles: 2000, maxBytes: 20 * 1024 * 1024 };

// Never read, copied or restored: dependencies, history, secrets and IMPEX's own state.
const SKIP_DIRS = new Set(["node_modules", ".git", "data"]);
const skipped = (name: string) => name.startsWith(".") || SKIP_DIRS.has(name);

/** Every file under root (posix paths), with its size and sha256, within the limits. Symbolic links are not followed. */
export function manifestOf(root: string, limits: Limits = DEFAULT_LIMITS): Manifest {
  const files: Record<string, FileEntry> = {};
  let bytes = 0;
  let count = 0;
  let truncated = false;
  const walk = (dir: string, rel: string) => {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      if (truncated) return;
      if (skipped(e.name)) continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { walk(full, r); continue; }
      if (!e.isFile()) continue;
      let size: number;
      try { size = fs.statSync(full).size; } catch { continue; }
      if (count + 1 > limits.maxFiles || bytes + size > limits.maxBytes) { truncated = true; return; }
      let sha: string;
      try { sha = createHash("sha256").update(fs.readFileSync(full)).digest("hex"); } catch { continue; }
      files[r] = { size, sha };
      bytes += size;
      count += 1;
    }
  };
  walk(root, "");
  return { files, bytes, ...(truncated ? { truncated: true } : {}) };
}

export function diffOf(before: Manifest | undefined, after: Manifest): Diff {
  const a = before?.files ?? {};
  const b = after.files;
  const added = Object.keys(b).filter((f) => !(f in a)).sort();
  const removed = Object.keys(a).filter((f) => !(f in b)).sort();
  const modified = Object.keys(b).filter((f) => f in a && a[f]!.sha !== b[f]!.sha).sort();
  return { added, removed, modified };
}

export const emptyDiff = (d: Diff): boolean => !d.added.length && !d.removed.length && !d.modified.length;

/** "removed menu.html; changed index.html": file names only, at most `max` of them. */
export function describeDiff(d: Diff, max = 12): string {
  if (emptyDiff(d)) return "no file changed";
  const part = (label: string, list: string[]) => (list.length ? [`${label} ${list.slice(0, max).join(", ")}${list.length > max ? ` (+${list.length - max} more)` : ""}`] : []);
  return [...part("added", d.added), ...part("removed", d.removed), ...part("changed", d.modified)].join("; ");
}

/** Copy the manifest's files into `dest` (replacing what was there). False, and nothing kept, when the manifest is incomplete. */
export function takeSnapshot(root: string, dest: string, m: Manifest): boolean {
  if (m.truncated) return false;
  const tmp = `${dest}.${process.pid}.tmp`;
  fs.rmSync(tmp, { recursive: true, force: true });
  try {
    for (const rel of Object.keys(m.files)) {
      const to = path.join(tmp, ...rel.split("/"));
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(path.join(root, ...rel.split("/")), to);
    }
    fs.mkdirSync(tmp, { recursive: true });
    fs.rmSync(dest, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    renameRetry(tmp, dest);
    return true;
  } catch {
    fs.rmSync(tmp, { recursive: true, force: true });
    return false;
  }
}

/**
 * Make the folder's files what the snapshot holds: files the snapshot has are copied back when they differ, files it
 * does not have are removed. Only files a manifest sees are touched (never node_modules, .git, data or dot files).
 */
export function restoreSnapshot(root: string, src: string, snap: Manifest, current: Manifest): { restored: string[]; removed: string[] } {
  const restored: string[] = [];
  const removed: string[] = [];
  for (const rel of Object.keys(current.files)) {
    if (rel in snap.files) continue;
    const gone = path.join(root, ...rel.split("/"));
    if (!underRoot(root, path.dirname(gone))) continue;
    fs.rmSync(gone, { force: true });
    removed.push(rel);
  }
  for (const [rel, e] of Object.entries(snap.files)) {
    if (current.files[rel]?.sha === e.sha) continue;
    const to = path.join(root, ...rel.split("/"));
    // A link where a file was is removed, never written through; a folder that resolves out of the root is skipped.
    try { if (fs.lstatSync(to).isSymbolicLink()) fs.rmSync(to, { force: true }); } catch { /* not there */ }
    fs.mkdirSync(path.dirname(to), { recursive: true });
    if (!underRoot(root, path.dirname(to))) continue;
    fs.copyFileSync(path.join(src, ...rel.split("/")), to);
    restored.push(rel);
  }
  return { restored: restored.sort(), removed: removed.sort() };
}

/** Whether the real path of `p` (a link followed) is the root or inside it. */
function underRoot(root: string, p: string): boolean {
  try {
    const r = path.relative(fs.realpathSync(root), fs.realpathSync(p));
    return r === "" || (!r.startsWith("..") && !path.isAbsolute(r));
  } catch { return false; }
}

/** A path inside root, or undefined (absolute, "..", or a link out of it). */
export function inside(root: string, rel: string): string | undefined {
  if (!rel || path.isAbsolute(rel) || rel.split(/[\\/]/).includes("..")) return undefined;
  const full = path.resolve(root, rel);
  const r = path.relative(path.resolve(root), full);
  if (!r || r.startsWith("..") || path.isAbsolute(r)) return undefined;
  return underRoot(root, full) ? full : undefined;
}

/** The last lines of a log file inside the folder: at most `maxBytes` read, `maxLines` kept, each clipped. */
export function logTail(root: string, rel: string | undefined, maxBytes = 4096, maxLines = 20): string[] {
  if (!rel) return [];
  const file = inside(root, rel);
  if (!file) return [];
  let fd: number | undefined;
  try {
    const size = fs.statSync(file).size;
    const len = Math.min(size, maxBytes);
    const buf = Buffer.alloc(len);
    fd = fs.openSync(file, "r");
    fs.readSync(fd, buf, 0, len, size - len);
    const lines = buf.toString("utf8").split(/\r?\n/).filter((l) => l.trim());
    if (size > len) lines.shift(); // the first line is probably cut
    return lines.slice(-maxLines).map((l) => l.slice(0, 300));
  } catch {
    return [];
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch { /* closed */ }
  }
}
