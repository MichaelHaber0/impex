// Files that travel from Michael's PC to his phone (ADR-0181). A PC job's reply names a file by its full Windows path;
// the server asks the PC for exactly those files and puts them in the chat. Both ends use the same two rules below:
// which paths a reply names, and which files may never travel (keys, credentials, IMPEX's own state).
import fs from "node:fs";
import path from "node:path";

const EXT = "png|jpe?g|gif|webp|pdf|docx?|xlsx?|pptx?|csv|txt|md|zip|mp3|wav|m4a|ogg|mp4|html?|json|ics|log";
// A drive path may hold spaces inside its folders and file name ("C:\Users\Me\My Docs\Report final.pdf"). The last
// part stops at the first extension, so a sentence after the path is not swallowed.
const WINDOWS_PATH = new RegExp(String.raw`(?<![A-Za-z0-9])[A-Za-z]:\\(?:[^\\/:*?"<>|\r\n\x60]+\\)*[^\\/:*?"<>|\r\n\x60]+?\.(?:${EXT})(?![A-Za-z0-9])`, "gi");

/** Full Windows paths of sendable files that a PC job's reply names (at most `max`, each once). */
export function pcFilesIn(text: string, max = 3, ownDirs: readonly string[] = []): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(WINDOWS_PATH)) {
    const p = m[0].trim();
    if (!forbiddenPcFile(p, ownDirs)) found.add(p);
    if (found.size >= max) break;
  }
  return [...found];
}

const SECRET_NAME = /(?:secret|credential|password|passwd|token|private[-_ ]?key|id_rsa|id_ed25519|\.pem$|\.key$|\.pfx$|\.kdbx$|\.env(?:\.|$)|impex\.mcp\.json$|cookies?(?:\.sqlite)?$|login data$|wallet)/i;
const SECRET_DIR = /[\\/](?:\.ssh|\.aws|\.azure|\.gnupg|\.git|node_modules|appdata[\\/]+(?:local|roaming)[\\/]+(?:google|microsoft[\\/]+(?:credentials|protect|vault)|mozilla|brave)|windows[\\/]+system32[\\/]+config)[\\/]/i;
// IMPEX's own state folder: nothing in data\ travels, except the screenshots it takes for Michael.
const OWN_DATA_DIR = /[\\/]impex[^\\/]*[\\/]data[\\/](?!screenshots[\\/])/i;

/** The path without the extended-length / device prefix (`\\?\C:\x` is `C:\x`), normalised. */
const plain = (p: string) => path.win32.normalize(p).replace(/^\\\\[?.]\\/, "");

/** True when `file` lies inside `dir` (Windows rules: case and slash spelling do not matter). */
function insideDir(file: string, dir: string): boolean {
  const base = plain(dir).replace(/[\\/]+$/, "").toLowerCase();
  if (!base || base === "." || /^[a-z]:$/.test(base)) return false; // a bare drive or nothing is not IMPEX's folder
  return plain(file).toLowerCase().startsWith(base + "\\");
}

/**
 * IMPEX's data folder as configured and as the disk resolves it (a junction, a leftover OneDrive link): a report can name
 * either spelling, so both are forbidden (E-1013). An unreadable folder keeps the configured spelling.
 */
export function ownDirSpellings(dir: string, real: (d: string) => string = (d) => fs.realpathSync(d)): string[] {
  const spellings = [dir];
  try {
    const r = real(dir);
    if (r && path.win32.normalize(r).toLowerCase() !== path.win32.normalize(dir).toLowerCase()) spellings.push(r);
  } catch { /* the folder is not readable now: the configured spelling still counts */ }
  return spellings;
}

/**
 * A file that may never be sent to a phone, whatever asked (keys, credentials, browser stores, IMPEX's own state).
 * `ownDirs` are IMPEX's real state folders (IMPEX_DATA_DIR): the name rule below guesses a folder called `impex*\data`
 * and misses one that was moved (E-448 / E-1011). Screenshots IMPEX took for Michael stay sendable.
 */
export function forbiddenPcFile(file: string, ownDirs: readonly string[] = []): boolean {
  const norm = file.replace(/\//g, "\\");
  // The spellings Windows folds into one file (E-1044): `data\.\x`, `data\\x`, `.env ` and `.env.` (trailing space or dot),
  // `.env::$DATA` / `.env:stream` (alternate data stream). Judged as written and as Windows reads it.
  const folded = path.win32.normalize(norm).split("\\").map((seg, i) => (i === 0 && /^[A-Za-z]:$/.test(seg) ? seg : seg.replace(/:.*$/, "").replace(/[. ]+$/, ""))).join("\\");
  const spellings = [norm, folded];
  if (ownDirs.some((dir) => spellings.some((n) => insideDir(n, dir) && !insideDir(n, path.win32.join(dir, "screenshots"))))) return true;
  return spellings.some((n) => SECRET_NAME.test(path.win32.basename(n)) || SECRET_DIR.test(n + "\\") || OWN_DATA_DIR.test(n)) || /\.\.[\\/]/.test(norm);
}

/** The bare name a file is saved under on the server: no folders, no odd characters. */
export function savedName(file: string): string {
  const base = path.win32.basename(file).replace(/[^\w.\-]+/g, "_").slice(0, 80);
  return base || "file";
}

/** Case-insensitive, slash-insensitive key for comparing two spellings of one Windows path. */
export const pathKey = (file: string): string => path.win32.normalize(file).toLowerCase();

export interface PhoneFilesOptions {
  now?: () => number;
  /** How long a file named in a report stays fetchable. */
  ttlMs?: number;
  /** IMPEX's own state folders on this PC (its data folder): nothing inside them travels, even through a link. */
  ownDirs?: readonly string[];
  realpath?: (file: string) => Promise<string>;
  stat?: (file: string) => Promise<{ isFile(): boolean; size: number }>;
  read?: (file: string) => Promise<Buffer>;
}

export type PhoneFileAnswer = { status: 200; bytes: Buffer } | { status: 403 | 404 | 413; error: string };

/**
 * On the PC: the files a phone job's report named. Only those can be fetched (a path nobody named gets nothing, whoever
 * asks), only for a little while, never a key or a credential, never more than 10 MB.
 */
export function createPhoneFiles(o: PhoneFilesOptions = {}) {
  const now = o.now ?? Date.now;
  const own = o.ownDirs ?? [];
  const ttl = o.ttlMs ?? 30 * 60_000;
  const offered = new Map<string, number>();
  const realpath = o.realpath ?? ((file: string) => import("node:fs/promises").then((m) => m.realpath(file)));
  const stat = o.stat ?? ((file: string) => import("node:fs/promises").then((m) => m.stat(file)));
  const read = o.read ?? ((file: string) => import("node:fs/promises").then((m) => m.readFile(file)));
  return {
    /** Remember the files this report names; returns how many. */
    offer(text: string): number {
      for (const [key, until] of offered) if (until < now()) offered.delete(key);
      const names = pcFilesIn(text, 5, own);
      for (const name of names) offered.set(pathKey(name), now() + ttl);
      while (offered.size > 100) offered.delete(offered.keys().next().value!);
      return names.length;
    },
    async take(file: string): Promise<PhoneFileAnswer> {
      const until = offered.get(pathKey(file));
      if (!file || !until || until < now()) return { status: 404, error: "That file was not named in a phone job's report." };
      if (forbiddenPcFile(file, own)) return { status: 403, error: "That file is never sent." };
      try {
        const real = await realpath(file);
        if (forbiddenPcFile(real, own)) return { status: 403, error: "That file is never sent." };
        const info = await stat(real);
        if (!info.isFile()) return { status: 404, error: "That is not a file." };
        if (info.size > 10 * 1024 * 1024) return { status: 413, error: "That file is larger than 10 MB." };
        return { status: 200, bytes: await read(real) };
      } catch {
        return { status: 404, error: "That file is not there." };
      }
    },
  };
}
