// Password hashing for public accounts (ADR-0096). scrypt with N=2^14, r=8, p=5: one of OWASP's equivalent scrypt
// settings (Password Storage Cheat Sheet), chosen over N=2^17 because it needs 16 MB per hash instead of 128 MB on a
// 1 GB server; the cost is in CPU (p=5) instead. At most two hashes run at once, so a burst of sign-ins cannot exhaust
// memory. The parameters are stored with each hash, so they can be raised later and old hashes still check.
import { randomBytes, scrypt, scryptSync, timingSafeEqual, type ScryptOptions } from "node:crypto";

const PARAMS = { N: 2 ** 14, r: 8, p: 5, maxmem: 64 * 1024 * 1024 } as const;
const KEYLEN = 32;
export const MIN_PASSWORD = 10;
export const MAX_PASSWORD = 200;

function derive(password: string, salt: Buffer, o: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => scrypt(password.normalize("NFKC"), salt, KEYLEN, o, (e, key) => (e ? reject(e) : resolve(key))));
}

/** Too many hashes are waiting: the caller answers "busy" instead of queueing without end. */
export class HashBusy extends Error {}

let running = 0;
const waiting: (() => void)[] = [];
const MAX_WAITING = 32;
async function limited<T>(work: () => Promise<T>): Promise<T> {
  if (running >= 2) {
    if (waiting.length >= MAX_WAITING) throw new HashBusy("Sign-in is busy. Try again in a moment.");
    await new Promise<void>((r) => waiting.push(r));
  }
  running++;
  try { return await work(); } finally { running--; waiting.shift()?.(); }
}

const encode = (salt: Buffer, key: Buffer, o: { N: number; r: number; p: number }) => `scrypt$${o.N}$${o.r}$${o.p}$${salt.toString("base64url")}$${key.toString("base64url")}`;

export function passwordProblem(password: string): string | undefined {
  if (password.length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters.`;
  if (password.length > MAX_PASSWORD) return `Use at most ${MAX_PASSWORD} characters.`;
  return undefined;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return encode(salt, await limited(() => derive(password, salt, PARAMS)), PARAMS);
}

/** For tests and scripts only; the server always uses the asynchronous, limited form. */
export function hashPasswordSync(password: string): string {
  const salt = randomBytes(16);
  return encode(salt, scryptSync(password.normalize("NFKC"), salt, KEYLEN, PARAMS), PARAMS);
}

const DUMMY = hashPasswordSync(randomBytes(16).toString("hex"));

/** Checks a password; with no stored hash it still does the same work, so the reply time does not tell whether an email exists. */
export async function verifyPassword(password: string, stored: string | undefined): Promise<boolean> {
  const parts = (stored ?? DUMMY).split("$");
  const [kind, n, r, p, salt, hash] = parts;
  if (kind !== "scrypt" || parts.length !== 6) return false;
  const o = { N: Number(n), r: Number(r), p: Number(p), maxmem: PARAMS.maxmem };
  if (!(o.N <= 2 ** 17 && o.r <= 16 && o.p <= 16)) return false;
  const want = Buffer.from(hash!, "base64url");
  const got = await limited(() => derive(password, Buffer.from(salt!, "base64url"), o));
  return stored !== undefined && want.length === got.length && timingSafeEqual(want, got);
}
