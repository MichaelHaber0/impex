// Local secret vault. Telegram can manage arbitrary credentials without putting values in model context.
// The master passphrase is never saved; contents are authenticated AES-256-GCM ciphertext.
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import fs from "node:fs";
import { renameRetry } from "../shared/fs-retry.ts";
import path from "node:path";

interface VaultFile { version: 1; salt: string; nonce: string; tag: string; ciphertext: string }

export interface SecretVault {
  state(): "uninitialized" | "locked" | "unlocked";
  create(passphrase: string): number;
  unlock(passphrase: string): number;
  lock(): void;
  list(): string[];
  get(name: string): string | undefined;
  put(name: string, value: string): void;
  remove(name: string): boolean;
  /** Called each time the vault opens (unlock or create), e.g. to reconnect what was waiting for its secrets. */
  onUnlock(listener: () => void): void;
}

const MIN_PASSPHRASE = 12;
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

export function createSecretVault(file: string): SecretVault {
  const vaultPath = path.resolve(file);
  let key: Buffer | undefined;
  let entries: Record<string, string> = {};
  const listeners: Array<() => void> = [];
  const opened = () => { for (const l of listeners) { try { l(); } catch { /* a listener never blocks the vault */ } } };

  const state = (): "uninitialized" | "locked" | "unlocked" => key ? "unlocked" : fs.existsSync(vaultPath) ? "locked" : "uninitialized";
  const save = () => {
    if (!key) throw new Error("Unlock the vault first with /vault unlock.");
    const previous = JSON.parse(fs.readFileSync(vaultPath, "utf8")) as VaultFile;
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, nonce);
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify(entries), "utf8"), cipher.final()]);
    const data: VaultFile = { version: 1, salt: previous.salt, nonce: nonce.toString("base64"), tag: cipher.getAuthTag().toString("base64"), ciphertext: ciphertext.toString("base64") };
    fs.mkdirSync(path.dirname(vaultPath), { recursive: true });
    const tmp = `${vaultPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data), { encoding: "utf8", mode: 0o600 });
    renameRetry(tmp, vaultPath);
    try { fs.chmodSync(vaultPath, 0o600); } catch { /* Windows ACLs apply instead of Unix modes. */ }
  };
  const requireUnlocked = () => { if (!key) throw new Error("Unlock the vault first with /vault unlock."); };

  return {
    state,
    create(passphrase) {
      if (state() !== "uninitialized") throw new Error("A vault already exists. Use /vault unlock.");
      if (passphrase.length < MIN_PASSPHRASE) throw new Error(`Choose a passphrase with at least ${MIN_PASSPHRASE} characters.`);
      const salt = randomBytes(16);
      key = derive(passphrase, salt);
      entries = {};
      fs.mkdirSync(path.dirname(vaultPath), { recursive: true });
      const nonce = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, nonce);
      const ciphertext = Buffer.concat([cipher.update("{}", "utf8"), cipher.final()]);
      const data: VaultFile = { version: 1, salt: salt.toString("base64"), nonce: nonce.toString("base64"), tag: cipher.getAuthTag().toString("base64"), ciphertext: ciphertext.toString("base64") };
      try {
        const tmp = `${vaultPath}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(data), { encoding: "utf8", mode: 0o600 });
        renameRetry(tmp, vaultPath);
      } catch (error) {
        key.fill(0);
        key = undefined;
        throw error;
      }
      opened();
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
      try {
        const decipher = createDecipheriv("aes-256-gcm", candidate, Buffer.from(data.nonce, "base64"));
        decipher.setAuthTag(Buffer.from(data.tag, "base64"));
        entries = validEntries(JSON.parse(Buffer.concat([decipher.update(Buffer.from(data.ciphertext, "base64")), decipher.final()]).toString("utf8")));
        key = candidate;
      } catch {
        candidate.fill(0);
        throw new Error("That passphrase did not unlock the vault (or its contents are damaged).");
      }
      opened();
      return Object.keys(entries).length;
    },
    lock() {
      key?.fill(0);
      key = undefined;
      entries = {};
    },
    onUnlock(listener) { listeners.push(listener); },
    list() { requireUnlocked(); return Object.keys(entries).sort((a, b) => a.localeCompare(b)); },
    get(name) { requireUnlocked(); return entries[name.toLowerCase()]; },
    put(name, value) {
      requireUnlocked();
      const id = name.trim().toLowerCase();
      if (!NAME.test(id)) throw new Error("Use a 2-80 character secret name with letters, numbers, . _ : @ or -.");
      if (!value || value.length > 10_000) throw new Error("A secret must contain 1-10,000 characters.");
      entries[id] = value;
      save();
    },
    remove(name) {
      requireUnlocked();
      const id = name.trim().toLowerCase();
      if (!(id in entries)) return false;
      delete entries[id];
      save();
      return true;
    },
  };
}
