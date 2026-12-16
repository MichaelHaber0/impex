// What a product's own standing grant covers during a repair (ADR-0273, E-870, E-871, E-889). A repair goal's edits and commands
// run under the grant for the job `maint-<product>`, and only while they stay inside that product's folder. The check is
// done on real paths (symlinks resolved) and fails closed: anything not provably inside the folder asks like any other call.
import fs from "node:fs";
import path from "node:path";
import type { ActionCall } from "../directives/store.ts";
import { scopeOf } from "../authz/store.ts";

const PATH_KEYS = ["path", "file", "file_path", "filename", "dest", "destination", "target", "dir", "directory", "output", "cwd"] as const;
const SAFE_COMMAND = /^[A-Za-z0-9_@%+=:,./ -]+$/;
const PROGRAMS = new Set(["npm", "npx", "pnpm", "yarn", "node", "tsc", "git", "python", "python3", "pytest", "make", "cargo", "go", "vitest", "jest"]);
/** Options that run other code, change the folder or choose the shell: never inside a covered repair command. */
const RISKY_OPTION = /^--?(?:e|p|c|r|C|eval|print|prefix|script-shell|require|import|loader|experimental-loader|exec|git-dir|work-tree|config|userconfig|globalconfig|cache|registry|workspace|workspaces|cwd|dir|directory|file|allow-fs-write|allow-fs-read|permission)(?:=|$)/;
const SECRET_SEGMENT = /^(?:\.env.*|\.git|\.ssh|\.aws|\.npmrc|node_modules|data)$/i;

/** The real path of `p`: the real path of its nearest existing ancestor plus the rest, so a new file under a symlink is seen. */
function realish(p: string): string {
  let cur = path.resolve(p);
  const rest: string[] = [];
  for (let i = 0; i < 64; i++) {
    try { return path.join(fs.realpathSync(cur), ...rest.reverse()); } catch { /* does not exist yet */ }
    const up = path.dirname(cur);
    if (up === cur) return path.resolve(p);
    rest.push(path.basename(cur));
    cur = up;
  }
  return path.resolve(p);
}

/** The path relative to the folder when it really is inside it (and, unless `self`, not the folder itself); otherwise undefined. */
function insideRel(folderReal: string, p: string, self: boolean): string | undefined {
  if (!path.isAbsolute(p)) return undefined;
  const rel = path.relative(folderReal, realish(p));
  if (rel.startsWith("..") || path.isAbsolute(rel)) return undefined;
  if (rel === "") return self ? "" : undefined;
  if (rel.split(/[\\/]/).some((seg) => SECRET_SEGMENT.test(seg))) return undefined;
  return rel;
}

/** Whether a command is a plain program run that touches nothing outside the folder. */
function plainCommand(folderReal: string, command: string): boolean {
  const c = command.trim();
  if (!c || c.length > 400 || !SAFE_COMMAND.test(c)) return false;
  const tokens = c.split(/\s+/);
  if (!PROGRAMS.has(tokens[0]!)) return false;
  for (const t of tokens.slice(1)) {
    if (RISKY_OPTION.test(t)) return false;
    const val = t.includes("=") ? t.slice(t.indexOf("=") + 1) : t;
    if (/(?:^|[\\/])\.\.(?:[\\/]|$)/.test(val) || val.startsWith("~")) return false;
    // A drive ("C:/x", "C:x"), a share ("//server/x") or a rooted path: the same on every system, so a Windows path is never
    // taken for a relative name on Linux (and "C:x" is not a plain name anywhere).
    if (/^[A-Za-z]:/.test(val) || val.startsWith("//")) return false;
    if ((val.startsWith("/") || path.isAbsolute(val)) && insideRel(folderReal, val, true) === undefined) return false;
  }
  return true;
}

/** The job subject and the call as the grant should see it (paths relative to the folder), or undefined when the call is not
 *  covered. `folder` is the product's folder. */
export function repairCover(folder: string, job: string, call: ActionCall): { job: string; call: ActionCall } | undefined {
  let folderReal: string;
  try { folderReal = fs.realpathSync(path.resolve(folder)); } catch { return undefined; }
  if (!folderReal || folderReal === path.parse(folderReal).root) return undefined;
  const input = (call.input && typeof call.input === "object" ? call.input : {}) as Record<string, unknown>;
  const command = input.command ?? input.cmd ?? input.script;
  const next: Record<string, unknown> = { ...input };
  let any = false;
  for (const key of PATH_KEYS) {
    const v = input[key];
    if (v === undefined || v === null) continue;
    if (typeof v !== "string") return undefined;
    const rel = insideRel(folderReal, v, key === "cwd" || key === "dir" || key === "directory");
    if (rel === undefined) return undefined;
    if (key === "cwd") delete next[key]; else next[key] = rel || ".";
    any = true;
  }
  if (command !== undefined) {
    // A command: it must run in the product's folder (a cwd that is really inside it) and be a plain program run.
    if (typeof command !== "string" || typeof input.cwd !== "string") return undefined;
    if (!plainCommand(folderReal, command)) return undefined;
  } else if (!any || !(typeof input.path === "string" || typeof input.file === "string" || typeof input.file_path === "string")) {
    return undefined; // an edit names its file by an absolute path inside the folder, or it is not covered
  }
  const rewritten: ActionCall = { ...call, input: next };
  const scope = scopeOf(rewritten);
  if (scope !== "edit_files" && scope !== "run_code") return undefined;
  if ((command !== undefined) !== (scope === "run_code")) return undefined;
  return { job, call: rewritten };
}
