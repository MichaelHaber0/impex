// Takes the safeword out of what IMPEX saved before it was the safeword (ADR-0404): conversations, notes, task and chat logs,
// their backup copies and the databases in its data folder. His own documents are his and stay as they are.
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setImmediate as breathe } from "node:timers/promises";
import { writeFileAtomic } from "../shared/json-store.ts";
import { MARK, spelled, weakness } from "./word.ts";

export interface Swept {
  places: number;
  files: number;
  /** A plain word he uses all the time: nothing was changed. */
  common: boolean;
}

/** Sealed (the vault), this feature's own files, sign-ins of connections, and what belongs to other people (the public line). */
const LEAVE = /^(?:vault\.json|safeword|connections\.json|public$|node_modules$|piper$|kokoro$)/;
const DATABASE = /\.(?:sqlite|db)$/i;
/** From here on a plain word is one he uses, not one he once told. */
const OFTEN = 20;
const PIECE = 4 * 1024 * 1024;
const OVERLAP = 512;

function* filesIn(dir: string): Generator<string> {
  let entries: fs.Dirent[];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (LEAVE.test(e.name)) continue;
    const at = path.join(dir, e.name);
    if (e.isDirectory()) yield* filesIn(at);
    else if (e.isFile()) yield at;
  }
}

/** Is it in there at all? Read in pieces, so that a log of many megabytes never lies in memory as a whole. */
function mentions(file: string, clue: RegExp, latin: boolean): boolean {
  const fd = fs.openSync(file, "r");
  try {
    const piece = Buffer.alloc(PIECE);
    for (let at = 0; ; at += PIECE - OVERLAP) {
      const n = fs.readSync(fd, piece, 0, PIECE, at);
      if (at === 0 && piece.subarray(0, Math.min(n, 8_000)).includes(0)) return false; // a picture, a sound, a model
      if (clue.test(piece.toString(latin ? "latin1" : "utf8", 0, n))) return true;
      if (n < PIECE) return false;
    }
  } finally { fs.closeSync(fd); }
}

const count = (text: string, word: RegExp) => [...text.matchAll(word)].length;

/** Every text in every table that holds it, counted or replaced. */
function inDatabase(file: string, word: RegExp, clue: string, replace: boolean): number {
  const db = new DatabaseSync(file, replace ? {} : { readOnly: true });
  const name = (s: string) => `"${s.replaceAll('"', '""')}"`;
  try {
    db.exec("PRAGMA busy_timeout = 2000");
    let places = 0;
    for (const { name: table } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as Array<{ name: string }>) {
      const columns = db.prepare(`PRAGMA table_info(${name(table)})`).all() as Array<{ name: string; type: string }>;
      for (const c of columns.filter((x) => /TEXT|CHAR|CLOB|JSON/i.test(x.type))) {
        const rows = db.prepare(`SELECT DISTINCT ${name(c.name)} AS text FROM ${name(table)} WHERE ${name(c.name)} LIKE ?`).all(`%${clue}%`) as Array<{ text: unknown }>;
        for (const { text } of rows) {
          if (typeof text !== "string" || !count(text, word)) continue;
          places += count(text, word) * Number((db.prepare(`SELECT COUNT(*) AS n FROM ${name(table)} WHERE ${name(c.name)} = ?`).get(text) as { n: number }).n);
          if (replace) db.prepare(`UPDATE ${name(table)} SET ${name(c.name)} = ? WHERE ${name(c.name)} = ?`).run(text.replace(word, MARK), text);
        }
      }
    }
    return places;
  } finally { db.close(); }
}

/** Gives back a text without this word, for what is packed and not a plain file here (the backups, ADR-0419). */
export function withoutWord(word: string): (text: string) => string {
  const { pattern } = spelled(word);
  return (text) => text.replace(pattern, MARK);
}

/** `since`: only files changed after that (epoch ms). One file at a time, so that IMPEX keeps answering meanwhile. */
export async function sweepWord(o: { dir: string; word: string; since?: number; warn?: (detail: string) => void }): Promise<Swept> {
  const { pattern, clue } = spelled(o.word);
  const quick = clue ? new RegExp(clue, "i") : new RegExp(pattern.source, pattern.flags.replace("g", ""));
  const found: Array<{ file: string; places: number }> = [];
  const attempt = <T>(file: string, what: () => T): T | undefined => {
    try { return what(); } catch (e) { o.warn?.(`${path.basename(file)}: ${e instanceof Error ? e.message : String(e)}`); return undefined; }
  };
  for (const file of filesIn(o.dir)) {
    const places = attempt(file, () => {
      if (o.since !== undefined && fs.statSync(file).mtimeMs <= o.since) return 0;
      if (DATABASE.test(file)) return inDatabase(file, pattern, clue, false);
      return mentions(file, quick, clue !== "") ? count(fs.readFileSync(file, "utf8"), pattern) : 0;
    });
    if (places) found.push({ file, places });
    await breathe();
  }
  const total = found.reduce((n, f) => n + f.places, 0);
  if (total > OFTEN && weakness(o.word)) return { places: total, files: found.length, common: true };
  const done: Swept = { places: 0, files: 0, common: false };
  for (const { file } of found) {
    // Read again and written back in one go: nothing this process appends in between can be lost.
    const places = attempt(file, () => {
      if (DATABASE.test(file)) return inDatabase(file, pattern, clue, true);
      const text = fs.readFileSync(file, "utf8");
      const n = count(text, pattern);
      if (n) writeFileAtomic(file, text.replace(pattern, MARK), fs.statSync(file).mode & 0o777);
      return n;
    });
    if (places) { done.places += places; done.files++; }
    await breathe();
  }
  return done;
}
