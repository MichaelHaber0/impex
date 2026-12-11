// Old saved credentials (S-06, ISSUES E-10). Since 6ab3fd4 every record IMPEX writes goes through the redactor, but
// lines written before that (a password said in words, a key typed into a command) are still in the task history, the
// log, memory and saved conversations. This finds them with the same redactor and, on the owner's click or command,
// rewrites only the lines that hold one. No backup is kept: a backup would keep the very secret being removed. The
// owner still has to change that password: removing it from the records does not make it secret again.
import fs from "node:fs";
import path from "node:path";
import type { Config } from "../config/index.ts";
import { renameRetry } from "../shared/fs-retry.ts";

/** The records that keep what was said and done (paths inside the data folder). Others hold settings, not words. */
export const RECORD_FILES = ["tasks.jsonl", "tasks-open.jsonl", "log.jsonl", "memory.json"];
export const RECORD_DIRS = ["sessions"];

export type Redact = (text: string) => string;

/** Every secret value IMPEX is configured with, so a record that repeats one exactly is cleaned too. */
export function secretValues(config: Pick<Config, "secrets" | "freeProviders">): string[] {
  const out = new Set<string>();
  const walk = (v: unknown): void => {
    if (typeof v === "string") { if (v.length >= 8) out.add(v); }
    else if (v && typeof v === "object") for (const x of Object.values(v)) walk(x);
  };
  walk(config.secrets);
  for (const p of config.freeProviders) walk(p.apiKey);
  return [...out];
}

/** The record files under `dataDir` that exist, as absolute paths. */
export function recordFiles(dataDir: string): string[] {
  const out = RECORD_FILES.map((n) => path.join(dataDir, n)).filter((f) => fs.existsSync(f));
  const walk = (dir: string): void => {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const f = path.join(dir, e.name);
      if (e.isDirectory()) walk(f);
      else if (e.isFile() && /\.jsonl?$/.test(e.name)) out.push(f);
    }
  };
  for (const d of RECORD_DIRS) walk(path.join(dataDir, d));
  return out;
}

/** Every string inside a parsed JSON value, redacted; `hits` counts the strings that changed. */
function clean(v: unknown, redact: Redact, hits: { n: number }): unknown {
  if (typeof v === "string") {
    const r = redact(v);
    if (r !== v) hits.n += 1;
    return r;
  }
  if (Array.isArray(v)) return v.map((x) => clean(x, redact, hits));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clean(x, redact, hits)]));
  return v;
}

/**
 * One record's text with its credentials removed. JSON is parsed and every string inside it is redacted (so escaped
 * quotes and nested JSON are read the way they were meant, and the result is still valid JSON); a line that is not
 * JSON is redacted as text. Unchanged lines stay byte for byte. `changed` counts the lines (or, for a whole JSON file,
 * the strings) that held something.
 */
export async function cleanRecord(text: string, kind: "jsonl" | "json", redact: Redact): Promise<{ text: string; changed: number }> {
  if (kind === "json") {
    try {
      const hits = { n: 0 };
      const value = clean(JSON.parse(text), redact, hits);
      if (!hits.n) return { text, changed: 0 };
      const indent = /^[[{]\r?\n([ \t]+)/.exec(text)?.[1] ?? "";
      return { text: JSON.stringify(value, null, indent || undefined) + (/\n$/.test(text) ? "\n" : ""), changed: hits.n };
    } catch {
      const r = redact(text);
      return { text: r, changed: r === text ? 0 : 1 };
    }
  }
  const lines = text.split("\n");
  let changed = 0;
  for (let i = 0; i < lines.length; i++) {
    if (i % 2000 === 1999) await new Promise((resolve) => setImmediate(resolve)); // a running IMPEX keeps answering
    const line = lines[i]!;
    if (!line.trim()) continue;
    const cr = line.endsWith("\r") ? "\r" : "";
    const body = cr ? line.slice(0, -1) : line;
    let next: string;
    try {
      const hits = { n: 0 };
      const value = clean(JSON.parse(body), redact, hits);
      next = hits.n ? JSON.stringify(value) : body;
    } catch {
      next = redact(body);
    }
    if (next !== body) {
      lines[i] = next + cr;
      changed += 1;
    }
  }
  return { text: lines.join("\n"), changed };
}

export interface ScrubReport {
  /** Files (relative to the data folder) with how many lines or entries held a credential. */
  files: Array<{ file: string; changed: number }>;
  changed: number;
  /** Files that kept changing while they were cleaned, left for the next run. */
  busy: string[];
  /** Files too large to read in one piece here (an unrotated log), not checked. */
  skipped?: string[];
}

/** Larger than this, a record is not read into memory (Node cannot hold a string much over 500 MB). */
export const MAX_RECORD_BYTES = 256 * 1024 * 1024;

/**
 * Find (and with `apply`, remove) credentials in the record files. A file is replaced in one step, and only if it did
 * not change while it was read; one that keeps changing is reported as busy. Never returns what it found.
 */
export async function scrubCredentials(dataDir: string, redact: Redact, o: { apply?: boolean } = {}): Promise<ScrubReport> {
  const report: ScrubReport = { files: [], changed: 0, busy: [] };
  for (const file of recordFiles(dataDir)) {
    const rel = path.relative(dataDir, file);
    const kind = file.endsWith(".jsonl") ? "jsonl" : "json";
    for (let attempt = 0; ; attempt++) {
      let before: fs.Stats;
      let text: string;
      try {
        before = fs.statSync(file);
        if (before.size > MAX_RECORD_BYTES) {
          (report.skipped ??= []).push(rel);
          break;
        }
        text = fs.readFileSync(file, "utf8");
      } catch {
        break; // gone meanwhile
      }
      const r = await cleanRecord(text, kind, redact);
      if (!r.changed) break;
      if (!o.apply) {
        report.files.push({ file: rel, changed: r.changed });
        report.changed += r.changed;
        break;
      }
      const tmp = `${file}.tmp-scrub`;
      fs.writeFileSync(tmp, r.text, { encoding: "utf8", mode: before.mode & 0o777 });
      const now = fs.statSync(file);
      if (now.size !== before.size || now.mtimeMs !== before.mtimeMs) {
        fs.rmSync(tmp, { force: true });
        if (attempt < 3) continue;
        report.busy.push(rel);
        break;
      }
      try {
        renameRetry(tmp, file);
      } catch (e) {
        fs.rmSync(tmp, { force: true });
        throw e;
      }
      report.files.push({ file: rel, changed: r.changed });
      report.changed += r.changed;
      break;
    }
  }
  return report;
}
