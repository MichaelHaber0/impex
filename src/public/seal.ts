// Sealed values for the public platform (ADR-0096). Every stored value is AES-256-GCM with its owner and row in the
// associated data, so a row copied or moved to another account does not open: a tenant check the database cannot
// forget. SQLite has no row-level security; this, plus queries that take the account only from the session, is the
// defence in depth.
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";

export function seal(key: Buffer, value: unknown, binding: string): string {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce).setAAD(Buffer.from(binding));
  const data = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), data]).toString("base64url");
}

export function unseal<T>(key: Buffer, value: string, binding: string): T {
  const bytes = Buffer.from(value, "base64url");
  const cipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12)).setAAD(Buffer.from(binding));
  cipher.setAuthTag(bytes.subarray(12, 28));
  return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString("utf8")) as T;
}

/** A key for one purpose, derived from the master key (HMAC as a one-step KDF; the master key is 32 random bytes). */
export function subkey(master: Buffer, purpose: string): Buffer {
  return createHmac("sha256", master).update(`impex-public:${purpose}`).digest();
}
