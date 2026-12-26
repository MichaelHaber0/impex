// Workspace path rules (ADR-0093). A path the model gives is always relative to one workspace's files folder; it is
// checked as text first (no absolute paths, drive letters, `..`, alternate data streams, device names, control
// characters) and then on disk component by component with lstat, so a link or junction anywhere on the way is refused.
import fs from "node:fs";
import path from "node:path";
import { NotAttempted } from "../tools/outcome.ts";

const MAX_PATH = 400;
const MAX_DEPTH = 24;
const BAD_CHAR = /[\\<>:"|?*\p{Cc}\p{Cf}]/u;
const DEVICE = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)(?:\.|$)/iu;

/** Always said before anything was done, so a call with the right path puts it right (E-1791). */
export class WorkspacePathError extends NotAttempted {}

/** A path written as a folder ("notes/"). `cleanRelative` drops the slash, so a write to it made a file that stood in the folder's place (E-1420). */
export const namesFolder = (input: string): boolean => /[\\/]\s*$/.test(input);

/** The canonical form of a workspace-relative path (forward slashes), or an error that says why it is refused. */
export function cleanRelative(input: string): string {
  if (typeof input !== "string") throw new WorkspacePathError("A workspace path must be text.");
  const raw = input.trim().replace(/\\/g, "/").replace(/^\.\/+/, "");
  if (!raw || raw === ".") throw new WorkspacePathError("Give a file path inside the workspace.");
  if (raw.length > MAX_PATH || !raw.isWellFormed()) throw new WorkspacePathError("That path is too long or not valid text.");
  if (raw.startsWith("/") || /^[a-z]:/i.test(raw) || raw.startsWith("~")) throw new WorkspacePathError("Use a path relative to the workspace, not an absolute one.");
  const parts = raw.split("/").filter((p) => p !== "" && p !== ".");
  if (parts.length > MAX_DEPTH) throw new WorkspacePathError("That path is nested too deeply.");
  for (const part of parts) {
    if (part === "..") throw new WorkspacePathError("A workspace path cannot go up with '..'.");
    if (part.length > 120 || BAD_CHAR.test(part) || DEVICE.test(part) || /[. ]$/.test(part) || part === "__proto__") {
      throw new WorkspacePathError(`"${part}" is not an allowed file or folder name.`);
    }
  }
  return parts.join("/");
}

/** Absolute location of `rel` inside `root`, refusing links and junctions on the way (and on the target if it exists). */
export function resolveInside(root: string, rel: string): string {
  const clean = cleanRelative(rel);
  const base = path.resolve(root);
  const target = path.resolve(base, ...clean.split("/"));
  const back = path.relative(base, target);
  if (back.startsWith("..") || path.isAbsolute(back)) throw new WorkspacePathError("That path leaves the workspace.");
  let at = base;
  const parts = clean.split("/");
  for (const [i, part] of parts.entries()) {
    at = path.join(at, part);
    const info = fs.lstatSync(at, { throwIfNoEntry: false });
    if (!info) break; // the rest does not exist yet
    if (info.isSymbolicLink()) throw new WorkspacePathError("Links are not followed inside a workspace.");
    if (info.isFile() && info.nlink > 1) throw new WorkspacePathError("Hard-linked files are not used inside a workspace.");
    if (info.isFile() && i < parts.length - 1) {
      throw new WorkspacePathError(`"${parts.slice(0, i + 1).join("/")}" is a file, not a folder, so nothing can be in it. Delete it (workspace_move without "to") or use another folder name.`);
    }
  }
  return target;
}

/** Every regular file under `dir` as [relative path, size]; links are never followed (and reported). */
export function scanFiles(dir: string, limit = 50_000): { files: Array<[string, number]>; bytes: number; links: string[] } {
  const files: Array<[string, number]> = [];
  const links: string[] = [];
  let bytes = 0;
  const stack = [""];
  while (stack.length) {
    const rel = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(path.join(dir, rel), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isSymbolicLink()) { links.push(r); continue; }
      if (e.isDirectory()) { stack.push(r); continue; }
      if (!e.isFile()) continue;
      const size = fs.lstatSync(path.join(dir, r), { throwIfNoEntry: false })?.size ?? 0;
      bytes += size;
      files.push([r, size]);
      if (files.length >= limit) return { files, bytes, links };
    }
  }
  files.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return { files, bytes, links };
}
