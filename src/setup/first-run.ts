// First run (ADR-0103): a new person must not have to edit .env, copy a template or run three setup commands.
// `ensureEnvFile` makes a usable .env when there is none, and on an older one only adds what is missing and safe.
// It never changes a value that is already there and never writes a key (provider keys are pasted in the window).
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import { parseSettings } from "../config/env-file.ts";

/** Decode a .env the way Windows editors save it, and remember how, so an append keeps the same encoding. */
export function readEnvFile(file: string): { text: string; utf16: boolean; exists: boolean } {
  if (!fs.existsSync(file)) return { text: "", utf16: false, exists: false };
  const buf = fs.readFileSync(file);
  const utf16 = (buf[0] === 0xff && buf[1] === 0xfe) || (buf.length > 1 && buf[1] === 0x00);
  return { text: (utf16 ? buf.toString("utf16le") : buf.toString("utf8")).replace(/^﻿/, ""), utf16, exists: true };
}

/** A copy with no token has never been set up: the one case where the recommended defaults are written. */
export function isFreshInstall(current: Record<string, string | undefined>): boolean {
  return !current.IMPEX_API_TOKEN?.trim();
}

/**
 * Lines a .env lacks. Existing values are never changed.
 * - the API token the chat window signs in with (fresh install only), PC control (Windows, Mac) and self-improvement, as
 *   `setup:desktop` always added them;
 * - only on a fresh install: IMPEX_AUTONOMY=auto (acts without asking, but asks again once a task has read outside text).
 *   The code's own default stays `ask`; a copy that was already set up keeps whatever it chose, even by leaving it out.
 */
export function firstRunSettings(current: Record<string, string | undefined>, newToken: () => string, o: { platform?: NodeJS.Platform } = {}): string[] {
  const lines: string[] = [];
  const fresh = isFreshInstall(current);
  if (fresh) lines.push(`IMPEX_API_TOKEN=${newToken()}`);
  const home = ["win32", "darwin"].includes(o.platform ?? process.platform); // a person's own computer: the tools drive Windows, and run commands on a Mac
  if (home && !current.IMPEX_PC_CONTROL?.trim()) lines.push("IMPEX_PC_CONTROL=on");
  if (!current.IMPEX_SELF_IMPROVE?.trim()) lines.push("IMPEX_SELF_IMPROVE=on");
  if (fresh && !current.IMPEX_AUTONOMY?.trim()) lines.push("IMPEX_AUTONOMY=auto");
  return lines;
}

export interface FirstRun {
  created: boolean;
  /** Names (never values) of the settings that were added. */
  added: string[];
}

/** Create or complete `file`. Safe to run any number of times. */
export function ensureEnvFile(file: string, o: { newToken?: () => string; platform?: NodeJS.Platform } = {}): FirstRun {
  const { text, utf16, exists } = readEnvFile(file);
  const lines = firstRunSettings(parseSettings(text), o.newToken ?? (() => randomBytes(24).toString("base64url")), { platform: o.platform });
  if (lines.length) {
    const addition = `${text.length && !text.endsWith("\n") ? "\r\n" : ""}${lines.join("\r\n")}\r\n`;
    if (exists) fs.appendFileSync(file, utf16 ? Buffer.from(addition, "utf16le") : addition);
    else fs.writeFileSync(file, `# Made by IMPEX on first start. Your keys are not here: paste them on the Models page of the window.\r\n${addition}`, { mode: 0o600 });
  }
  return { created: !exists, added: lines.map((l) => l.split("=")[0]!) };
}

/**
 * What starting the window does on its own: on a copy that was never set up (no sign-in code anywhere), make .env.
 * A copy that has been set up is left exactly as it is: starting the window never changes someone's settings.
 */
export function ensureFirstRun(file: string, env: Record<string, string | undefined> = process.env, o: { newToken?: () => string; platform?: NodeJS.Platform } = {}): FirstRun {
  const { text } = readEnvFile(file);
  if (!isFreshInstall({ ...parseSettings(text), ...(env.IMPEX_API_TOKEN?.trim() ? { IMPEX_API_TOKEN: env.IMPEX_API_TOKEN } : {}) })) return { created: false, added: [] };
  return ensureEnvFile(file, o);
}
