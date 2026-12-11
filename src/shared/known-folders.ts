// The user's real Desktop, Documents and Downloads folders on Windows. They are often not under the home folder:
// OneDrive redirects them (C:\Users\X\OneDrive\Desktop), and a model that guessed C:\Users\X\Desktop delivered a finished
// program to a folder nobody looks at (benchmark finding G-02). Read from the same registry keys Explorer uses.
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";

export interface KnownFolders { desktop?: string; documents?: string; downloads?: string }

const KEYS: Array<[keyof KnownFolders, string]> = [
  ["desktop", "Desktop"],
  ["documents", "Personal"],
  ["downloads", "{374DE290-123F-4565-9164-39C4925E467B}"],
];

/** `%VAR%` references in a registry value, expanded from the environment (a missing variable leaves the text unchanged). */
export const expandEnv = (v: string, env: NodeJS.ProcessEnv = process.env): string =>
  v.replace(/%([^%]+)%/g, (all, name: string) => env[name] ?? env[name.toUpperCase()] ?? all);

/** The value of one User Shell Folders entry from `reg query` output. */
export function parseRegValue(output: string): string | undefined {
  const m = /REG_(?:EXPAND_)?SZ\s+(.+?)\s*$/m.exec(output);
  return m?.[1];
}

export function readKnownFolders(
  run: (key: string) => string = (key) => execFileSync("reg", ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders", "/v", key], { encoding: "utf8", timeout: 3000, windowsHide: true }),
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): KnownFolders {
  if (platform !== "win32") return {};
  const out: KnownFolders = {};
  for (const [name, key] of KEYS) {
    let value: string | undefined;
    try { value = parseRegValue(run(key)); } catch { /* the key may not exist */ }
    const p = value ? path.win32.normalize(expandEnv(value, env)) : undefined;
    out[name] = p && !p.includes("%") ? p : path.win32.join(env.USERPROFILE ?? os.homedir(), name === "desktop" ? "Desktop" : name === "documents" ? "Documents" : "Downloads");
  }
  return out;
}

/** One sentence for a tool description; empty when there is nothing to say. */
export function knownFoldersNote(f: KnownFolders): string {
  const parts = [f.desktop && `Desktop=${f.desktop}`, f.documents && `Documents=${f.documents}`, f.downloads && `Downloads=${f.downloads}`].filter(Boolean);
  return parts.length ? ` The user's real folders: ${parts.join(", ")} (OneDrive can redirect them: never guess one from the home folder).` : "";
}

let cached: KnownFolders | undefined;
/** `readKnownFolders` once per process: three registry reads cost about half a second on Windows. */
export const knownFolders = (): KnownFolders => (cached ??= readKnownFolders());
