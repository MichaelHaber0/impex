// Local secret vault. Telegram can manage arbitrary credentials without putting values in model context.
// The master passphrase is never saved; contents are authenticated AES-256-GCM ciphertext.
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { renameRetry } from "../shared/fs-retry.ts";
import { removeOwn } from "../shared/own-files.ts";
import type { Sealer } from "./seal.ts";

/** `rev` and `updatedAt` are plain metadata for syncing the sealed file between devices (it counts the saves); the rest is ciphertext. */
export interface VaultFile { version: 1; salt: string; nonce: string; tag: string; ciphertext: string; rev?: number; updatedAt?: string }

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
const NAME = /^[\p{L}\p{N}][\p{L}\p{N}_.:@-]{1,79}$/u;

function derive(passphrase: string, salt: Buffer): Buffer {
  return scryptSync(passphrase, salt, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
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
  const save = () => {
    if (!key) throw new Error("Unlock the vault first with /vault unlock.");
    const previous = JSON.parse(fs.readFileSync(vaultPath, "utf8")) as VaultFile;
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, nonce);
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify(entries), "utf8"), cipher.final()]);
    const data: VaultFile = { version: 1, salt: previous.salt, nonce: nonce.toString("base64"), tag: cipher.getAuthTag().toString("base64"), ciphertext: ciphertext.toString("base64"), rev: (lastRev = Math.max(previous.rev ?? 0, lastRev) + 1), updatedAt: new Date().toISOString() };
    fs.mkdirSync(path.dirname(vaultPath), { recursive: true });
    const tmp = `${vaultPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data), { encoding: "utf8", mode: 0o600 });
    renameRetry(tmp, vaultPath);
    known = data.nonce;
    try { fs.chmodSync(vaultPath, 0o600); } catch { /* Windows ACLs apply instead of Unix modes. */ }
  };
  /** Try a key on the vault file: opens it and returns the number of secrets, or undefined when the key is wrong. */
  const open = (candidate: Buffer, data: VaultFile): number | undefined => {
    try {
      const decipher = createDecipheriv("aes-256-gcm", candidate, Buffer.from(data.nonce, "base64"));
      decipher.setAuthTag(Buffer.from(data.tag, "base64"));
      entries = validEntries(JSON.parse(Buffer.concat([decipher.update(Buffer.from(data.ciphertext, "base64")), decipher.final()]).toString("utf8")));
      key = candidate;
      known = data.nonce;
      lastRev = Math.max(lastRev, data.rev ?? 0);
      return Object.keys(entries).length;
    } catch {
      candidate.fill(0);
      return undefined;
    }
  };
  const requireUnlocked = () => { if (!key) throw new Error("Unlock the vault first with /vault unlock."); };
  /** Before a change: when another writer replaced the file since this process last saw it, start from that file. */
  const fresh = () => {
    let data: VaultFile;
    try { data = JSON.parse(fs.readFileSync(vaultPath, "utf8")) as VaultFile; } catch { return; } // unreadable: save() reports it
    if (!data.nonce || data.nonce === known) return;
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
      if (state() !== "uninitialized") throw new Error("A vault already exists. Use /vault unlock.");
      removeOwn(sealedPath); // a key sealed for an earlier vault opens nothing
      if (passphrase.length < MIN_PASSPHRASE) throw new Error(`Choose a passphrase with at least ${MIN_PASSPHRASE} characters.`);
      const salt = randomBytes(16);
      key = derive(passphrase, salt);
      entries = {};
      fs.mkdirSync(path.dirname(vaultPath), { recursive: true });
      const nonce = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, nonce);
      const ciphertext = Buffer.concat([cipher.update("{}", "utf8"), cipher.final()]);
      const data: VaultFile = { version: 1, salt: salt.toString("base64"), nonce: nonce.toString("base64"), tag: cipher.getAuthTag().toString("base64"), ciphertext: ciphertext.toString("base64"), rev: 1, updatedAt: new Date().toISOString() };
      try {
        const tmp = `${vaultPath}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(data), { encoding: "utf8", mode: 0o600 });
        renameRetry(tmp, vaultPath);
        known = data.nonce;
      } catch (error) {
        key.fill(0);
        key = undefined;
        throw error;
      }
      notifyOpened();
      return 0;
    },
    unlock(passphrase) {
      if (key) return Object.keys(entries).length;
      let data: VaultFile;
      try { data = JSON.parse(fs.readFileSync(vaultPath, "utf8")) as VaultFile; }
      catch { throw new Error("No readable vault exists. Use /vault create <passphrase> first."); }
      if (data.version !== 1 || !data.salt || !data.nonce || !data.tag || !data.ciphertext) throw new Error("The vault file format is not supported.");
      if (passphrase.length < MIN_PASSPHRASE) throw new Error(`Choose a passphrase with at least ${MIN_PASSPHRASE} characters.`);
      const salt = Buffer.from(data.salt, "base64");
      if (salt.length !== 16) throw new Error("The vault file is invalid.");
      const candidate = derive(passphrase, salt);
      const opened = open(candidate, data);
      if (opened === undefined) throw new Error("That passphrase did not unlock the vault (or its contents are damaged).");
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
        const data = JSON.parse(fs.readFileSync(vaultPath, "utf8")) as VaultFile;
        if (open(Buffer.from(held), data) === undefined) { old.fill(0); key = undefined; entries = {}; } // another passphrase now: ask again
        else old.fill(0);
      } catch { /* an unreadable file leaves the open vault as it is */ } finally { held.fill(0); }
    },
    unlockRemembered() {
      if (key) return Object.keys(entries).length;
      if (!seal || !fs.existsSync(sealedPath)) return undefined;
      if (seal.check?.(sealedPath)) return undefined; // not trusted (loose rights, other owner): the passphrase is asked for
      try {
        const data = JSON.parse(fs.readFileSync(vaultPath, "utf8")) as VaultFile;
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
        const data = JSON.parse(fs.readFileSync(file, "utf8")) as VaultFile;
        const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(data.nonce, "base64"));
        decipher.setAuthTag(Buffer.from(data.tag, "base64"));
        return validEntries(JSON.parse(Buffer.concat([decipher.update(Buffer.from(data.ciphertext, "base64")), decipher.final()]).toString("utf8")));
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
