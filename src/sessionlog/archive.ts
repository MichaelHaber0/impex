// The full conversation kept beside the sessions just before a summary replaces it (compaction). E-457 (ADR-0284): it is
// written through the record redaction every time. It used to be written raw, and the live session store skipped redaction
// when the secrets list was empty, so a key, a password in words or a URL with a login typed into the chat stayed on disk in
// plain text. Pattern redaction (key shapes, AWS ids, URL logins, "password: ...") needs no secrets list.
import fs from "node:fs";
import path from "node:path";
import { redactValue } from "../shared/logger.ts";

/** Writes `<dir>/<id>-<at>.json` with every string redacted by `scrub` and returns the file's path. */
export function writeSessionArchive(dir: string, id: string, at: number, messages: unknown, scrub: (text: string) => string): string {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${id}-${at}.json`);
  fs.writeFileSync(file, JSON.stringify(redactValue({ id, messages }, scrub)), "utf8");
  return file;
}
