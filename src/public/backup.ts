// Encrypted backups of the public accounts database (ADR-0096). A consistent copy is taken with VACUUM INTO (no
// lock on writers beyond the copy), encrypted with AES-256-GCM under a key derived from the account key, written
// next to the database and kept to a bounded count. Restore decrypts into a new file and runs integrity_check before
// anything can use it; it never overwrites the live database.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { subkey } from "./seal.ts";

const MAGIC = Buffer.from("IMPEXBK1");

export interface BackupInfo { file: string; bytes: number; at: number }

export function backup(db: DatabaseSync, master: Buffer, dir: string, o: { keep?: number; now?: number; maxBytes?: number } = {}): BackupInfo {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const at = o.now ?? Date.now();
  const plain = join(dir, `.tmp-${at}-${randomBytes(4).toString("hex")}.sqlite`);
  try {
    db.exec(`VACUUM INTO '${plain.replaceAll("'", "''")}'`);
    const data = readFileSync(plain);
    if (o.maxBytes && data.length > o.maxBytes) throw new Error(`The backup would be ${data.length} bytes, over its ${o.maxBytes}-byte limit; not written.`);
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", subkey(master, "backup"), nonce).setAAD(MAGIC);
    const body = Buffer.concat([cipher.update(data), cipher.final()]);
    const name = `accounts-${new Date(at).toISOString().replace(/[:.]/g, "-")}.impexbk`;
    const tmp = join(dir, `${name}.part`);
    writeFileSync(tmp, Buffer.concat([MAGIC, nonce, cipher.getAuthTag(), body]), { mode: 0o600 });
    renameSync(tmp, join(dir, name));
    const all = list(dir);
    for (const old of all.slice(o.keep ?? 7)) rmSync(old.file, { force: true });
    return { file: join(dir, name), bytes: statSync(join(dir, name)).size, at };
  } finally { rmSync(plain, { force: true }); }
}

/** Newest first. */
export function list(dir: string): BackupInfo[] {
  let names: string[] = [];
  try { names = readdirSync(dir).filter((n) => n.endsWith(".impexbk")); } catch { return []; }
  return names.map((n) => { const s = statSync(join(dir, n)); return { file: join(dir, n), bytes: s.size, at: s.mtimeMs }; }).sort((a, b) => b.file.localeCompare(a.file));
}

/** Decrypts a backup to `target` (which must not exist) and checks it. Throws on a wrong key, tampering or corruption. */
export function restore(file: string, master: Buffer, target: string): { tables: number } {
  const raw = readFileSync(file);
  if (!raw.subarray(0, 8).equals(MAGIC)) throw new Error("Not an IMPEX backup.");
  const decipher = createDecipheriv("aes-256-gcm", subkey(master, "backup"), raw.subarray(8, 20)).setAAD(MAGIC);
  decipher.setAuthTag(raw.subarray(20, 36));
  const data = Buffer.concat([decipher.update(raw.subarray(36)), decipher.final()]);
  writeFileSync(target, data, { flag: "wx", mode: 0o600 });
  const db = new DatabaseSync(target);
  try {
    const check = String(db.prepare("PRAGMA integrity_check").get()!.integrity_check);
    if (check !== "ok") throw new Error(`The restored database failed its integrity check: ${check}`);
    return { tables: Number(db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type = 'table'").get()!.n) };
  } finally { db.close(); }
}
