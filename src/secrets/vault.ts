// Local secret vault. Telegram can manage arbitrary credentials without putting values in model context.
// The master passphrase is never saved; contents are authenticated AES-256-GCM ciphertext.
// Two formats (ADR-0374). 1: the key is stretched from the passphrase. 2: the passphrase, stretched harder, opens the key, which stays the
// same: a file of format 1 becomes format 2 the next time its passphrase is typed, and every key sealed to a device goes on working.
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { renameRetry } from "../shared/fs-retry.ts";
import { removeOwn } from "../shared/own-files.ts";
import type { Sealer } from "./seal.ts";

/** `rev` and `updatedAt` are plain metadata for syncing the sealed file between devices (it counts the saves); the rest is ciphertext. */
interface Sealed { nonce: string; tag: string; ciphertext: string; rev?: number; updatedAt?: string }
/** How format 2 gets from the passphrase to the key. `id`: which vault this is, unchanged when it is strengthened (`vaultId`). */
interface Header2 { version: 2; id: string; kdf: { N: number; r: number; p: number; salt: string }; wrap: { nonce: string; tag: string; key: string } }
export type VaultFile = Sealed & ({ version: 1; salt: string } | Header2);

/** Which vault a file belongs to: the same before and after it was strengthened. A hash, because the old salt would allow guessing at the old price. */
export function vaultId(v: VaultFile): string {
  return v.version === 2 ? v.id : createHash("sha256").update(`impex-vault:${v.salt}`).digest("hex").slice(0, 32);
}

/** A vault file with everything its format needs (from this disk or another device), or undefined. */
export function asVaultFile(value: unknown): VaultFile | undefined {
  const v = value as VaultFile | null;
  const text = (...parts: unknown[]) => parts.every((p) => typeof p === "string" && p !== "");
  if (!v || typeof v !== "object" || !text(v.nonce, v.tag, v.ciphertext)) return undefined;
  if (v.version === 1) return text(v.salt) ? v : undefined;
  return v.version === 2 && text(v.id, v.kdf?.salt, v.wrap?.nonce, v.wrap?.tag, v.wrap?.key) && sane(v.kdf) ? v : undefined;
}

export interface SecretVault {
  state(): "uninitialized" | "locked" | "unlocked";
  create(passphrase: string): number;
  unlock(passphrase: string): number;
  lock(): void;
  list(): string[];
  get(name: string): string | undefined;
  put(name: string, value: string): void;
  remove(name: string): boolean;
  /** Whether this system can seal the key to the account (Windows only). */
  canRemember(): boolean;
  /** Whether a sealed key is kept, so the vault opens by itself when IMPEX starts. */
  remembered(): boolean;
  /** Keep the unlocked vault's key sealed to this Windows account (opt-in). Needs the vault unlocked. */
  remember(): void;
  /** After the file was replaced by a sync: read it again with the key already held. Locks the vault when that key no longer opens it. */
  reload(): void;
  /** Delete the sealed key; the vault asks for its passphrase again after a restart. */
  forget(): void;
  /** Open the vault with the sealed key, if there is one. Returns the number of secrets, or undefined when it did not open. */
  unlockRemembered(): number | undefined;
  /** Called each time the vault opens (unlock, remembered unlock or create), e.g. to reconnect what was waiting for its secrets. */
  onUnlock(listener: () => void): void;
  /**
   * Encrypt a text with the open vault's key for a file that stays on this device (ADR-0092: a sign-in that belongs to
   * one computer). The result is not a vault entry and never travels with the vault file. Needs the vault unlocked.
   */
  seal(text: string): string;
  /** The text `seal` was given, or undefined when the vault is locked, the key is another one or the data was changed. */
  unseal(sealed: string): string | undefined;
  /** The entries of another vault file (a copy a sync set aside) read with the key already held, or undefined. */
  readOther(file: string): Record<string, string> | undefined;
}

export interface VaultOptions { seal?: Sealer | undefined }

const MIN_PASSPHRASE = 12;
const DEVICE_AAD = Buffer.from("impex.device.v1");
const WRAP_AAD = Buffer.from("impex.vault.key.v2");
/** Bound to the contents of format 2, so that older code, which knows nothing of it, cannot open such a file and then save over it. */
const BODY_AAD = Buffer.from("impex.vault.body.v2");
const NAME = /^[\p{L}\p{N}][\p{L}\p{N}_.:@-]{1,79}$/u;

interface Cost { N: number; r: number; p: number }
/** What files of format 1 were made with: below today's guidance. */
const OLD: Cost = { N: 1 << 15, r: 8, p: 1 };
/** One of OWASP's equal minimums (Password Storage Cheat Sheet, read 2026-12-22), the one with 64 MiB: the server has 1 GB. About 0.3 s on a PC. */
const STRONG: Cost = { N: 1 << 16, r: 8, p: 2 };
/** Never weaker than the old cost, and never more than 256 MiB because a file says so. */
const sane = (c: Cost): boolean => typeof c.N === "number" && Number.isInteger(Math.log2(c.N)) && c.N >= OLD.N && c.N <= 1 << 18 && c.r === 8 && Number.isInteger(c.p) && c.p >= 1 && c.p <= 16;

function derive(passphrase: string, salt: Buffer, c: Cost): Buffer {
  return scryptSync(passphrase, salt, 32, { N: c.N, r: c.r, p: c.p, maxmem: 128 * c.r * (c.N + c.p + 2) + (1 << 20) });
}

function encrypt(key: Buffer, plain: Buffer, aad?: Buffer): { nonce: string; tag: string; data: string } {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  if (aad) cipher.setAAD(aad);
  const data = Buffer.concat([cipher.update(plain), cipher.final()]).toString("base64");
  return { nonce: nonce.toString("base64"), tag: cipher.getAuthTag().toString("base64"), data };
}
/** Throws when the key is another one or the data was changed. */
function decrypt(key: Buffer, s: { nonce: string; tag: string; data: string }, aad?: Buffer): Buffer {
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(s.nonce, "base64"));
  if (aad) decipher.setAAD(aad);
  decipher.setAuthTag(Buffer.from(s.tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(s.data, "base64")), decipher.final()]);
}
const contents = (key: Buffer, v: VaultFile): Record<string, string> =>
  validEntries(JSON.parse(decrypt(key, { nonce: v.nonce, tag: v.tag, data: v.ciphertext }, v.version === 2 ? BODY_AAD : undefined).toString("utf8")));

/** The key behind `passphrase` for this file; throws for a wrong passphrase only in format 2 (format 1 finds out when the contents do not open). */
function keyFor(passphrase: string, v: VaultFile): Buffer {
  if (v.version === 1) {
    const salt = Buffer.from(v.salt, "base64");
    if (salt.length !== 16) throw new Error("The vault file is invalid.");
    return derive(passphrase, salt, OLD);
  }
  const kek = derive(passphrase, Buffer.from(v.kdf.salt, "base64"), v.kdf);
  try {
    const key = decrypt(kek, { nonce: v.wrap.nonce, tag: v.wrap.tag, data: v.wrap.key }, WRAP_AAD);
    if (key.length !== 32) throw new Error("wrong length");
    return key;
  } catch { throw new Error(WRONG); } finally { kek.fill(0); }
}
const WRONG = "That passphrase did not unlock the vault (or its contents are damaged).";

function strongHeader(passphrase: string, key: Buffer, id: string): Header2 {
  const salt = randomBytes(16), kek = derive(passphrase, salt, STRONG);
  const w = encrypt(kek, key, WRAP_AAD);
  kek.fill(0);
  return { version: 2, id, kdf: { ...STRONG, salt: salt.toString("base64") }, wrap: { nonce: w.nonce, tag: w.tag, key: w.data } };
}

function validEntries(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("The vault contents are invalid.");
  const entries: Record<string, string> = {};
  for (const [name, secret] of Object.entries(value)) {
    if (!NAME.test(name) || typeof secret !== "string") throw new Error("The vault contents are invalid.");
    entries[name] = secret;
  }
  return entries;
}

export function createSecretVault(file: string, options: VaultOptions = {}): SecretVault {
  const vaultPath = path.resolve(file);
  const sealedPath = `${vaultPath}.sealed`;
  const seal = options.seal;
  let key: Buffer | undefined;
  let entries: Record<string, string> = {};
  const listeners: Array<() => void> = [];
  const notifyOpened = () => { for (const l of listeners) { try { l(); } catch { /* a listener never blocks the vault */ } } };
  // The highest save count this process has seen: a file rewritten by older code (no count) never makes it go backwards.
  let lastRev = 0;
  // The version of the file this process last read or wrote (its nonce). Another writer (a sync, the other device's
  // push) changes it; a save then starts from the file, not from what is held in memory (review F-3, 2026-12-02).
  let known: string | undefined;

  const state = (): "uninitialized" | "locked" | "unlocked" => key ? "unlocked" : fs.existsSync(vaultPath) ? "locked" : "uninitialized";
  const requireUnlocked = () => { if (!key) throw new Error("Unlock the vault first: in the IMPEX window under Settings, or with /vault unlock in Telegram."); };
  const readFile = (): VaultFile => {
    const v = asVaultFile(JSON.parse(fs.readFileSync(vaultPath, "utf8")));
    if (!v) throw new Error("The vault file format is not supported.");
    return v;
  };
  /** The only writer: the entries held now under the key held now, with `header` saying how the passphrase gets to that key. */
  const write = (header: { version: 1; salt: string } | Header2, rev: number, passphrase?: string) => {
    const body = encrypt(key!, Buffer.from(JSON.stringify(entries), "utf8"), header.version === 2 ? BODY_AAD : undefined);
    const data: VaultFile = { ...header, nonce: body.nonce, tag: body.tag, ciphertext: body.data, rev, updatedAt: new Date().toISOString() };
    fs.mkdirSync(path.dirname(vaultPath), { recursive: true });
    const tmp = `${vaultPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data), { encoding: "utf8", mode: 0o600 });
    if (passphrase !== undefined) { // a new way in replaces the old one only after it was walked: the file on disk opens with the passphrase
      const back = asVaultFile(JSON.parse(fs.readFileSync(tmp, "utf8")));
      if (!back) throw new Error("The vault file could not be written.");
      const opened = keyFor(passphrase, back);
      contents(opened, back);
      opened.fill(0);
    }
    renameRetry(tmp, vaultPath);
    known = data.nonce;
    try { fs.chmodSync(vaultPath, 0o600); } catch { /* Windows ACLs apply instead of Unix modes. */ }
  };
  const next = (previous: VaultFile) => (lastRev = Math.max(previous.rev ?? 0, lastRev) + 1);
  const save = () => {
    requireUnlocked();
    const previous = readFile();
    write(previous.version === 2 ? { version: 2, id: previous.id, kdf: previous.kdf, wrap: previous.wrap } : { version: 1, salt: previous.salt }, next(previous));
  };
  /** The passphrase was just typed and is right: a file that guesses too cheaply is written again, the key inside unchanged. */
  const strengthen = (passphrase: string, data: VaultFile) => {
    if (data.version === 2 && data.kdf.N * data.kdf.p >= STRONG.N * STRONG.p) return;
    try { write(strongHeader(passphrase, key!, vaultId(data)), next(data), passphrase); } catch { /* no room, no right to write: it stays as it was, open */ }
  };
  /** Try a key on the vault file: opens it and returns the number of secrets, or undefined when the key is wrong. */
  const open = (candidate: Buffer, data: VaultFile): number | undefined => {
    try {
      entries = contents(candidate, data);
      key = candidate;
      known = data.nonce;
      lastRev = Math.max(lastRev, data.rev ?? 0);
      return Object.keys(entries).length;
    } catch {
      candidate.fill(0);
      return undefined;
    }
  };
  /** Before a change: when another writer replaced the file since this process last saw it, start from that file. */
  const fresh = () => {
    let data: VaultFile;
    try { data = readFile(); } catch { return; } // unreadable: save() reports it
    if (data.nonce === known) return;
    const old = key!;
    if (open(Buffer.from(old), data) === undefined) {
      old.fill(0); key = undefined; entries = {};
      throw new Error("The vault file was replaced with one under another passphrase. Unlock it again; nothing was changed.");
    }
    old.fill(0);
  };

  return {
    state,
    create(passphrase) {
      if (state() !== "uninitialized") throw new Error("A vault already exists: unlock it with its passphrase.");
      removeOwn(sealedPath); // a key sealed for an earlier vault opens nothing
      if (passphrase.length < MIN_PASSPHRASE) throw new Error(`Choose a passphrase with at least ${MIN_PASSPHRASE} characters.`);
      key = randomBytes(32);
      entries = {};
      try {
        write(strongHeader(passphrase, key, randomBytes(16).toString("hex")), 1, passphrase);
      } catch (error) {
        key.fill(0);
        key = undefined;
        throw error;
      }
      notifyOpened();
      return 0;
    },
    unlock(passphrase) {
      let raw: unknown;
      try { raw = JSON.parse(fs.readFileSync(vaultPath, "utf8")); }
      catch { throw new Error("There is no readable vault yet. Make one in the IMPEX window under Settings, or with /vault create <passphrase> in Telegram."); }
      const data = asVaultFile(raw);
      if (!data) throw new Error("The vault file format is not supported.");
      if (passphrase.length < MIN_PASSPHRASE) throw new Error(`Choose a passphrase with at least ${MIN_PASSPHRASE} characters.`);
      const candidate = keyFor(passphrase, data);
      if (key) { // open already (it was remembered): the passphrase is checked, and may strengthen the file
        const right = timingSafeEqual(candidate, key);
        candidate.fill(0);
        if (!right) throw new Error(WRONG);
        if (data.nonce === known) strengthen(passphrase, data);
        return Object.keys(entries).length;
      }
      const opened = open(candidate, data);
      if (opened === undefined) throw new Error(WRONG);
      strengthen(passphrase, data);
      notifyOpened();
      return opened;
    },
    canRemember: () => seal !== undefined,
    remembered: () => seal !== undefined && fs.existsSync(sealedPath),
    remember() {
      if (!seal) throw new Error("Remembering this PC needs Windows; here the vault asks for its passphrase after every restart.");
      requireUnlocked();
      const sealed = seal.protect(key!);
      fs.mkdirSync(path.dirname(sealedPath), { recursive: true });
      const tmp = `${sealedPath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ version: 1, sealed: sealed.toString("base64") }), { encoding: "utf8", mode: 0o600 });
      renameRetry(tmp, sealedPath);
      try { fs.chmodSync(sealedPath, 0o600); } catch { /* Windows ACLs apply instead */ }
    },
    forget() {
      removeOwn(sealedPath);
    },
    reload() {
      if (!key) return;
      const old = key;
      const held = Buffer.from(old);
      try {
        const data = readFile();
        if (open(Buffer.from(held), data) === undefined) { old.fill(0); key = undefined; entries = {}; } // another passphrase now: ask again
        else old.fill(0);
      } catch { /* an unreadable file leaves the open vault as it is */ } finally { held.fill(0); }
    },
    unlockRemembered() {
      if (key) return Object.keys(entries).length;
      if (!seal || !fs.existsSync(sealedPath)) return undefined;
      if (seal.check?.(sealedPath)) return undefined; // not trusted (loose rights, other owner): the passphrase is asked for
      try {
        const data = readFile();
        const sealed = (JSON.parse(fs.readFileSync(sealedPath, "utf8")) as { sealed?: unknown }).sealed;
        if (typeof sealed !== "string") return undefined;
        const candidate = seal.unprotect(Buffer.from(sealed, "base64"));
        if (candidate.length !== 32) return undefined;
        const count = open(candidate, data);
        if (count !== undefined) notifyOpened();
        return count;
      } catch {
        return undefined; // another account, another PC, a changed vault or a damaged file: the passphrase is asked for as usual
      }
    },
    onUnlock(listener) { listeners.push(listener); },
    seal(text) {
      requireUnlocked();
      const nonce = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key!, nonce);
      cipher.setAAD(DEVICE_AAD); // never interchangeable with the vault file's own ciphertext
      const body = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
      return Buffer.concat([nonce, cipher.getAuthTag(), body]).toString("base64");
    },
    unseal(sealed) {
      if (!key) return undefined;
      try {
        const raw = Buffer.from(sealed, "base64");
        if (raw.length < 28) return undefined;
        const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
        decipher.setAAD(DEVICE_AAD);
        decipher.setAuthTag(raw.subarray(12, 28));
        return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
      } catch {
        return undefined;
      }
    },
    readOther(file) {
      if (!key) return undefined;
      try {
        const data = asVaultFile(JSON.parse(fs.readFileSync(file, "utf8")));
        return data && contents(key, data);
      } catch {
        return undefined; // another passphrase, a damaged or unreadable file
      }
    },
    lock() {
      key?.fill(0);
      key = undefined;
      entries = {};
    },
    list() { requireUnlocked(); return Object.keys(entries).sort((a, b) => a.localeCompare(b)); },
    get(name) { requireUnlocked(); return entries[name.toLowerCase()]; },
    put(name, value) {
      requireUnlocked();
      const id = name.trim().toLowerCase();
      if (!NAME.test(id)) throw new Error("Use a 2-80 character secret name with letters, numbers, . _ : @ or -.");
      if (!value || value.length > 10_000) throw new Error("A secret must contain 1-10,000 characters.");
      fresh();
      entries[id] = value;
      save();
    },
    remove(name) {
      requireUnlocked();
      const id = name.trim().toLowerCase();
      fresh();
      if (!(id in entries)) return false;
      delete entries[id];
      save();
      return true;
    },
  };
}
