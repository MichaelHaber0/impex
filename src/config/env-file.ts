import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual, parseEnv } from "node:util";
import { renameRetry } from "../shared/fs-retry.ts";
import { keepOwnersTime } from "../shared/local-time.ts";

/** How a .env file was saved, so a rewrite keeps it that way (Windows editors and PowerShell save UTF-16). */
export type EnvEncoding = "utf8" | "utf8-bom" | "utf16le" | "utf16le-bom" | "utf16be-bom";

function decodeWith(buf: Buffer): { text: string; encoding: EnvEncoding } {
  if (buf[0] === 0xff && buf[1] === 0xfe) return { text: buf.subarray(2).toString("utf16le"), encoding: "utf16le-bom" };
  if (buf[0] === 0xfe && buf[1] === 0xff) return { text: Buffer.from(buf.subarray(2)).swap16().toString("utf16le"), encoding: "utf16be-bom" };
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return { text: buf.subarray(3).toString("utf8"), encoding: "utf8-bom" };
  if (buf.length > 1 && buf[1] === 0x00) return { text: buf.toString("utf16le"), encoding: "utf16le" }; // UTF-16 LE without BOM
  return { text: buf.toString("utf8"), encoding: "utf8" };
}

/** Decode a .env file the way Windows editors actually save it: UTF-8 (with or without BOM) or UTF-16. */
function decode(buf: Buffer): string {
  return decodeWith(buf).text;
}

/**
 * What a .env text says. Node reads a name with nothing but a blank after it together with the next line: "A= " above "B=1" gave A the
 * value "B=1", and that next setting was lost without a word (E-1765). It also keeps "export" in the name of an empty one.
 */
export const parseSettings = (text: string) => parseEnv(text.replace(/^[ \t]*(?:export[ \t]+)?([A-Za-z_][\w.-]*)[ \t]*=[ \t]*$/gm, "$1="));

/** Names this process took from .env or the key store, not from its real environment: a restarted IMPEX reads those files afresh (ADR-0029). */
export const LOADED_FROM_FILES = new Set<string>();

let loadedFile: string | undefined;

/** The .env file this process took its settings from (absolute), if any: the one a setup fix may change. */
export function loadedEnvFile(): string | undefined {
  return loadedFile;
}
/** Where his settings lie: beside IMPEX's code, and where this process read them. On the server the code of each release is a folder of its own. */
export const settingsFiles = (selfRoot: string): string[] => [...new Set([path.join(path.resolve(selfRoot), ".env"), ...(loadedFile ? [loadedFile] : [])])];

/**
 * Load variables from a .env file into `env`. Variables already set (e.g. in the shell) win.
 * Returns false when the file does not exist. The first thing every IMPEX program does, so it also sets the program's clock.
 * An IMPEX that a program of IMPEX started gets none (ADR-0408): its command line would count as Michael's own words, and what the
 * program got them from may be a page.
 */
export function loadEnvFile(file: string, env: Record<string, string | undefined> = process.env): boolean {
  const found = fs.existsSync(file);
  if (found) {
    if (env === process.env && env.IMPEX_STARTED_BY) throw new Error("This IMPEX was started by a program of IMPEX, so it takes no settings and no orders. Do the work in the task that is running; Michael starts IMPEX himself.");
    const parsed = parseSettings(decode(fs.readFileSync(file)));
    if (env === process.env) loadedFile = path.resolve(file);
    for (const [key, value] of Object.entries(parsed)) {
      if (env[key] === undefined && value !== undefined) {
        env[key] = value;
        if (env === process.env) LOADED_FROM_FILES.add(key);
      }
    }
  }
  if (env === process.env) keepOwnersTime(); // IMPEX_TIMEZONE can stand in that file
  return found;
}

// Rewriting .env (S-06). The file holds keys, so every rewrite is checked before it is written: the settings it gives
// must be exactly what the change intends, judged by the same parser the loader uses (`parseSettings`), or nothing is
// written. Writes go to a temporary file beside it, then replace it in one step, in the encoding it was saved in.

/** Read a .env file and how it was saved; undefined when there is none. */
export function readEnvText(file: string): { text: string; encoding: EnvEncoding } | undefined {
  if (!fs.existsSync(file)) return undefined;
  return decodeWith(fs.readFileSync(file));
}

function encode(text: string, encoding: EnvEncoding): Buffer {
  switch (encoding) {
    case "utf8": return Buffer.from(text, "utf8");
    case "utf8-bom": return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text, "utf8")]);
    case "utf16le": return Buffer.from(text, "utf16le");
    case "utf16le-bom": return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, "utf16le")]);
    case "utf16be-bom": return Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(text, "utf16le").swap16()]);
  }
}

/** Replace `file` in one step (temporary file, then rename), keeping its encoding and its permissions. */
export function writeEnvText(file: string, text: string, encoding: EnvEncoding): void {
  let mode = 0o600;
  try { mode = fs.statSync(file).mode & 0o777; } catch { /* a new file stays private */ }
  const tmp = `${file}.tmp-${process.pid}`;
  try {
    fs.writeFileSync(tmp, encode(text, encoding), { mode });
    renameRetry(tmp, file);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

/** A dated copy beside the file (`.env.backup-20261204-195500`); git ignores `.env.*` and the file tools never open it. */
export function backupEnvFile(file: string, now: Date = new Date()): string {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
  for (let n = 0; ; n++) {
    const copy = `${file}.backup-${stamp}${n ? `-${n}` : ""}`;
    try {
      fs.copyFileSync(file, copy, fs.constants.COPYFILE_EXCL);
      fs.chmodSync(copy, 0o600);
      return copy;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST" || n > 20) throw e;
    }
  }
}

/** One setting written in the file: its name, its effective value there, and the lines it spans (0-based, inclusive). */
export interface EnvAssignment {
  name: string;
  value: string;
  start: number;
  end: number;
}

const ASSIGNMENT = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*=\s*(.*?)\r?\n?$/;

/** The file split into lines that keep their own line endings, so joining them gives the text back exactly. */
const linesOf = (text: string): string[] => (text ? text.split(/(?<=\n)/) : []);

/**
 * Every setting a .env assigns, in file order. A quoted value may run over several lines; its later lines are part of
 * it, never settings of their own. Commented-out lines are not settings.
 */
export function envAssignments(text: string): EnvAssignment[] {
  const lines = linesOf(text);
  const out: EnvAssignment[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = ASSIGNMENT.exec(lines[i]!);
    if (!m) continue;
    const [, name = "", raw = ""] = m;
    let end = i;
    const q = raw[0];
    if ((q === '"' || q === "'" || q === "`") && !raw.slice(1).includes(q)) {
      for (let j = i + 1; j < lines.length; j++) {
        if (lines[j]!.includes(q)) { end = j; break; }
      }
    }
    out.push({ name, value: parseSettings(lines.slice(i, end + 1).join(""))[name] ?? "", start: i, end });
    i = end;
  }
  return out;
}

/** A setting written on more than one line. The loader uses the last one. */
export interface DuplicateSetting {
  name: string;
  /** 1-based line numbers, in file order; the last is the one in use. */
  lines: number[];
  /** All the lines give the same value. */
  same: boolean;
  /** The line in use is empty while an earlier one has a value: removing the earlier one could lose a pasted key. */
  emptyWins: boolean;
}

export function duplicateSettings(text: string): DuplicateSetting[] {
  const byName = new Map<string, EnvAssignment[]>();
  for (const a of envAssignments(text)) byName.set(a.name, [...(byName.get(a.name) ?? []), a]);
  const out: DuplicateSetting[] = [];
  for (const [name, all] of byName) {
    if (all.length < 2) continue;
    const last = all.at(-1)!;
    out.push({
      name,
      lines: all.map((a) => a.start + 1),
      same: all.every((a) => a.value === last.value),
      emptyWins: last.value.trim() === "" && all.some((a) => a.value.trim() !== ""),
    });
  }
  return out;
}

function without(text: string, drop: EnvAssignment[]): string {
  const gone = new Set<number>();
  for (const a of drop) for (let i = a.start; i <= a.end; i++) gone.add(i);
  return linesOf(text).filter((_, i) => !gone.has(i)).join("");
}

export interface DedupeResult {
  text: string;
  /** Names whose earlier lines were removed (the last line is kept). */
  fixed: string[];
  /** Names left as they are, because the line in use is empty and an earlier one is not. */
  left: string[];
}

/**
 * Remove the earlier lines of every setting written twice, keeping the last (the one in use). What IMPEX reads from the
 * file is unchanged, and checked to be: if the parser would see anything different, it throws and nothing is written.
 */
export function withoutDuplicates(text: string): DedupeResult {
  const dups = duplicateSettings(text);
  const fixable = new Set(dups.filter((d) => !d.emptyWins).map((d) => d.name));
  const all = envAssignments(text);
  const drop = all.filter((a, i) => fixable.has(a.name) && all.slice(i + 1).some((b) => b.name === a.name));
  const next = without(text, drop);
  if (!isDeepStrictEqual(parseSettings(next), parseSettings(text))) throw new Error("Removing the repeated lines would change a setting, so .env was left as it is.");
  return { text: next, fixed: [...fixable], left: dups.filter((d) => d.emptyWins).map((d) => d.name) };
}

/** A value as one .env line that reads back exactly: bare when it can be, else in single quotes (no escapes there). */
function quoted(value: string): string {
  if (/^[^\s#"'`][^\s#]*$/.test(value)) return value;
  if (!value.includes("'") && !/[\r\n]/.test(value)) return `'${value}'`;
  throw new Error("That value cannot be written to .env safely.");
}

/**
 * Set one setting: the last line that assigns it is replaced (earlier ones go), or a line is added at the end.
 * Checked: the file then gives `name` exactly `value` and every other setting as before.
 */
export function withSetting(text: string, name: string, value: string): string {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`${name} is not a setting name.`);
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const line = `${name}=${quoted(value)}`;
  const mine = envAssignments(text).filter((a) => a.name === name);
  let next: string;
  if (mine.length) {
    const last = mine.at(-1)!;
    const lines = linesOf(text);
    const ending = /\r?\n$/.exec(lines[last.end]!)?.[0] ?? "";
    lines.splice(last.start, last.end - last.start + 1, `${line}${ending}`);
    next = without(lines.join(""), envAssignments(lines.join("")).filter((a) => a.name === name).slice(0, -1));
  } else {
    next = `${text}${text && !text.endsWith("\n") ? eol : ""}${line}${eol}`;
  }
  const before = parseSettings(text);
  const after = parseSettings(next);
  if (after[name] !== value || !isDeepStrictEqual({ ...after, [name]: undefined }, { ...before, [name]: undefined })) {
    throw new Error(`Writing ${name} would not read back as intended, so .env was left as it is.`);
  }
  return next;
}
