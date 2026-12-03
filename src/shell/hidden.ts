// What is off limits to the tools that work inside IMPEX's own process on a fenced server (ADR-0091): the same places
// the kernel fence keeps processes from. Links and relative paths are resolved before the answer, and nobody's
// approval opens them: IMPEX reads its own state through its own tools, never by path.
import path from "node:path";
import { realish } from "../shared/realpath.ts";
import type { Risk } from "../tools/registry.ts";

export interface Folders {
  root: string;
  home: string;
  dataDir: string;
}

// The parts of data/ that hold no secrets and no rules: readable, never writable by path.
const OPEN_DATA = ["log.jsonl", "usage.jsonl", "tasks.jsonl", "logs", "tools", "screenshots"];
export const openData = (dataDir: string): string[] => OPEN_DATA.map((n) => path.join(dataDir, n));

const PROC = /^\/proc\/(?:\d+|self|thread-self)\/(?:environ|mem|fd|fdinfo|root|cwd|map_files|task)(?:\/|$)/;

const inside = (dir: string, p: string): boolean => {
  const rel = path.relative(dir, p);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
};

export function hiddenPath(p: string, o: Folders, write: boolean): boolean {
  if (PROC.test(p.replace(/\\/g, "/"))) return true;
  const real = realish(p);
  if (PROC.test(real.replace(/\\/g, "/"))) return true;
  const data = realish(o.dataDir);
  if (inside(data, real)) return write || !openData(data).some((open) => inside(open, real));
  const root = realish(o.root);
  const home = realish(o.home);
  const name = path.basename(real).toLowerCase();
  if (/^\.env(\.|$)/.test(name) && name !== ".env.example" && (inside(root, real) || inside(home, real))) return true;
  if (inside(root, real)) return false;
  return inside(home, real) && !inside(path.join(home, "impex-tools"), real);
}

const PATH_KEY = /(?:^|_)(?:path|paths|file|files|filename|dir|directory|folder|cwd|src|source|dest|destination|output|out|save_as|attachments?)$/i;
const MAX_DEPTH = 24;
const PATH_SHAPE = /^(?:\/|~[\\/]|\.{1,2}[\\/]|file:|[A-Za-z]:[\\/])/;

/** Why this call may not run: it names a path that is off limits. */
export function hiddenInput(input: unknown, o: Folders, risk: Risk): string | undefined {
  const write = risk !== "read_only";
  let found: string | undefined;
  // Fails closed: what cannot be checked (a path value too long or with line breaks, an input nested too deep to walk)
  // is refused. Skipping it let "./" x 500 + "../data/model-keys.json" through as a table's join file.
  const walk = (v: unknown, key: string, depth: number): void => {
    if (found) return;
    if (depth > MAX_DEPTH) { found = `an input nested more than ${MAX_DEPTH} levels deep`; return; }
    if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) walk(x, Array.isArray(v) ? key : k, depth + 1);
      return;
    }
    if (typeof v !== "string" || !v) return;
    const pathKey = PATH_KEY.test(key);
    if (pathKey && (v.length > 4096 || /[\n\r\0]/.test(v))) { found = v; return; }
    if (!pathKey && (v.length > 1000 || /[\n\r\0]/.test(v) || !PATH_SHAPE.test(v) || /\s/.test(v))) return; // text, not a path
    let p = v.replace(/^file:(?:\/\/)?/i, "");
    if (/^~(?=$|[\\/])/.test(p)) p = o.home + p.slice(1);
    const tries = path.isAbsolute(p) || p.startsWith("/") ? [p] : [path.join(o.root, p), path.join(o.root, "workspace", p)];
    if (tries.some((t) => hiddenPath(t, o, write))) found = v;
  };
  walk(input, "", 0);
  return found === undefined ? undefined : `${found.slice(0, 200)} is off limits: it holds IMPEX's rules, keys or private state. Do the job with IMPEX's own tools, without that path.`;
}
