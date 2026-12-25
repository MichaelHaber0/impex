// The full conversation kept beside the sessions just before a summary replaces it (compaction). E-457 (ADR-0284): it is
// written through the record redaction every time. It used to be written raw, and the live session store skipped redaction
// when the secrets list was empty, so a key, a password in words or a URL with a login typed into the chat stayed on disk in
// plain text. Pattern redaction (key shapes, AWS ids, URL logins, "password: ...") needs no secrets list.
import fs from "node:fs";
import path from "node:path";
import type { ChatMessage } from "../models/types.ts";
import { redactValue } from "../shared/logger.ts";

/** Where they are kept, beside the conversations themselves. */
export const sessionArchiveDir = (dataDir: string): string => path.join(dataDir, "sessions", "archive");

/** Writes `<dir>/<id>-<at>.json` with every string redacted by `scrub` and returns the file's path. */
export function writeSessionArchive(dir: string, id: string, at: number, messages: unknown, scrub: (text: string) => string): string {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${id}-${at}.json`);
  fs.writeFileSync(file, JSON.stringify(redactValue({ id, messages }, scrub)), "utf8");
  return file;
}

/** What a conversation held before its summaries replaced it, oldest first; nothing when it was never summarised. A damaged file is left out. */
export function readSessionArchive(dir: string, id: string): ChatMessage[] {
  let names: string[] = [];
  try { names = fs.readdirSync(dir).filter((f) => f.startsWith(`${id}-`) && /^\d+\.json$/.test(f.slice(id.length + 1))).sort(); } catch { /* none kept yet */ }
  return names.flatMap((f) => {
    try { return (JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as { messages?: ChatMessage[] }).messages ?? []; } catch { return []; }
  });
}
