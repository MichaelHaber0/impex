// Encrypted backups of the public accounts database (ADR-0096). A consistent copy is taken with VACUUM INTO, then
// streamed through AES-256-GCM (constant memory, whatever the size) under a key derived from the account key, written
// next to the database and kept to a bounded count. The plain copy is deleted at once, and leftovers of an interrupted
// backup are removed on the next run. Restore decrypts into a new file and runs integrity_check before anything can use
// it; it never overwrites the live database.
// Note: VACUUM INTO runs on the event loop (node:sqlite is synchronous); on a large database schedule it off-peak.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { closeSync, createReadStream, createWriteStream, mkdirSync, openSync, readdirSync, readSync, renameSync, rmSync, statSync, writeSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pipeline } from "node:stream/promises";
import { subkey } from "./seal.ts";

const MAGIC = Buffer.from("IMPEXBK1");
const HEADER = 8 + 12 + 16; // magic, nonce, tag (written last)

export interface BackupInfo { file: string; bytes: number; at: number }

export async function backup(db: DatabaseSync, master: Buffer, dir: string, o: { keep?: number; now?: number; maxBytes?: number } = {}): Promise<BackupInfo> {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const n of readdirSync(dir)) if (n.startsWith(".tmp-") || n.endsWith(".part")) rmSync(join(dir, n), { force: true }); // an earlier run died
  const at = o.now ?? Date.now();
  const plain = join(dir, `.tmp-${at}-${randomBytes(4).toString("hex")}.sqlite`);
  const name = `accounts-${new Date(at).toISOString().replace(/[:.]/g, "-")}.impexbk`;
  const part = join(dir, `${name}.part`);
  try {
    db.exec(`VACUUM INTO '${plain.replaceAll("'", "''")}'`);
    const size = statSync(plain).size;
    if (o.maxBytes && size > o.maxBytes) throw new Error(`The backup would be ${size} bytes, over its ${o.maxBytes}-byte limit; not written.`);
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", subkey(master, "backup"), nonce).setAAD(MAGIC);
    const out = createWriteStream(part, { mode: 0o600, start: HEADER });
    await pipeline(createReadStream(plain), cipher, out);
    const fd = openSync(part, "r+");
    try { writeSync(fd, Buffer.concat([MAGIC, nonce, cipher.getAuthTag()]), 0, HEADER, 0); } finally { closeSync(fd); }
    renameSync(part, join(dir, name));
    for (const old of list(dir).slice(o.keep ?? 7)) rmSync(old.file, { force: true });
    return { file: join(dir, name), bytes: statSync(join(dir, name)).size, at };
  } finally { rmSync(plain, { force: true }); rmSync(part, { force: true }); }
}

/** Newest first. */
export function list(dir: string): BackupInfo[] {
  let names: string[] = [];
  try { names = readdirSync(dir).filter((n) => n.endsWith(".impexbk")); } catch { return []; }
  return names.map((n) => { const s = statSync(join(dir, n)); return { file: join(dir, n), bytes: s.size, at: s.mtimeMs }; }).sort((a, b) => b.file.localeCompare(a.file));
}

/** Decrypts a backup to `target` (which must not exist) and checks it. Throws on a wrong key, tampering or corruption; nothing is left behind then. */
export async function restore(file: string, master: Buffer, target: string): Promise<{ tables: number }> {
  const head = Buffer.alloc(HEADER);
  const fd = openSync(file, "r");
  try { readSync(fd, head, 0, HEADER, 0); } finally { closeSync(fd); }
  if (!head.subarray(0, 8).equals(MAGIC)) throw new Error("Not an IMPEX backup.");
  const decipher = createDecipheriv("aes-256-gcm", subkey(master, "backup"), head.subarray(8, 20)).setAAD(MAGIC);
  decipher.setAuthTag(head.subarray(20, HEADER));
  const out = createWriteStream(target, { flags: "wx", mode: 0o600 });
  try {
    await pipeline(createReadStream(file, { start: HEADER }), decipher, out);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") rmSync(target, { force: true }); // unauthenticated plaintext never stays
    throw e;
  }
  const db = new DatabaseSync(target);
  try {
    const check = String(db.prepare("PRAGMA integrity_check").get()!.integrity_check);
    if (check !== "ok") throw new Error(`The restored database failed its integrity check: ${check}`);
    return { tables: Number(db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type = 'table'").get()!.n) };
  } finally { db.close(); }
}
