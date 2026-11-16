import fs from "node:fs";
import { parseEnv } from "node:util";

/** Decode a .env file the way Windows editors actually save it: UTF-8 (with or without BOM) or UTF-16. */
function decode(buf: Buffer): string {
  if (buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString("utf16le");
  if (buf[0] === 0xfe && buf[1] === 0xff) return Buffer.from(buf.subarray(2)).swap16().toString("utf16le");
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return buf.subarray(3).toString("utf8");
  if (buf.length > 1 && buf[1] === 0x00) return buf.toString("utf16le"); // UTF-16 LE without BOM
  return buf.toString("utf8");
}

/** Names this process took from .env or the key store, not from its real environment: a restarted IMPEX reads those files afresh (ADR-0029). */
export const LOADED_FROM_FILES = new Set<string>();

/**
 * Load variables from a .env file into `env`. Variables already set (e.g. in the shell) win.
 * Returns false when the file does not exist.
 */
export function loadEnvFile(file: string, env: Record<string, string | undefined> = process.env): boolean {
  if (!fs.existsSync(file)) return false;
  const parsed = parseEnv(decode(fs.readFileSync(file)));
  for (const [key, value] of Object.entries(parsed)) {
    if (env[key] === undefined && value !== undefined) {
      env[key] = value;
      if (env === process.env) LOADED_FROM_FILES.add(key);
    }
  }
  return true;
}
