// What leaves this computer for an IMPEX account, and what never does (ADR-0424). The password is stretched here, with a salt made of the
// name, into two keys: `auth`, which shows the server that he knows it, and one that wraps the data key. The data key is random; everything
// saved is packed and encrypted with it before it is sent. So the server holds a name it has blinded, a fingerprint of `auth`, a wrapped
// key and bytes it cannot read. The recovery code is a second way to the same data key. Without both there is no way back, for anybody.
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, randomInt, scrypt } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";

/** As the vault (ADR-0374): N=2^16, r=8, p=2, one of OWASP's equal settings, 64 MB for about 0.3 s. */
const COST = { N: 2 ** 16, r: 8, p: 2, maxmem: 160 * 1024 * 1024 } as const;
export const MIN_PASSWORD = 10;
export const MAX_PASSWORD = 200;
/** What unpacks to more than this is not something IMPEX saved. */
const MAX_UNPACKED = 64 * 1024 * 1024;

/** Words that top every list of stolen passwords; digits and signs around them help nobody. */
const USUAL = new Set("password passwort passw qwerty qwertyuiop qwertz qwertzuiop asdfgh asdfghjkl zxcvbnm iloveyou letmein welcome admin administrator login football baseball basketball dragon monkey sunshine princess superman batman starwars master shadow michael jordan trustno whatever computer internet secret changeme default impex abc abcd abcde abcdef qwer qweasd qazwsx qazwsxedc test testtest passwordpassword".split(" "));
export function easyToGuess(password: string): boolean {
  const p = password.toLowerCase(), word = p.replace(/0/g, "o").replace(/[@4]/g, "a").replace(/3/g, "e").replace(/[$5]/g, "s").replace(/[^\p{L}]/gu, "");
  if (new Set(p).size < 5) return true;
  return USUAL.has(word) || USUAL.has(p.replace(/[^\p{L}]/gu, "")) || !/[^\d\s._-]/.test(p) && "0123456789012345678909876543210987654321".includes(p.replace(/\D/g, ""));
}

const NAME = /^[\p{L}\p{N}][\p{L}\p{N}._@+-]{2,63}$/u;
/** The name as it counts: "Mike@Example.com " and "mike@example.com" are one. Undefined: it cannot be a name. */
export function accountName(typed: string): string | undefined {
  const name = typed.normalize("NFKC").trim().toLowerCase();
  return NAME.test(name) ? name : undefined;
}

export interface Keys { auth: string; wrap: Buffer }

export async function keysFrom(secret: string, name: string, kind: "password" | "recovery"): Promise<Keys> {
  const salt = createHash("sha256").update(`impex-account:v1:${kind}:${name}`).digest();
  const master = await new Promise<Buffer>((ok, no) => scrypt(secret.normalize("NFKC"), salt, 32, COST, (e, key) => (e ? no(e) : ok(key))));
  const part = (what: string) => Buffer.from(hkdfSync("sha256", master, Buffer.alloc(0), `impex-account:v1:${kind}:${what}`, 32));
  return { auth: part("auth").toString("base64url"), wrap: part("wrap") };
}

function lock(key: Buffer, plain: Buffer, bound: string): Buffer {
  const nonce = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, nonce).setAAD(Buffer.from(bound));
  const body = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([nonce, c.getAuthTag(), body]);
}
function unlock(key: Buffer, bytes: Buffer, bound: string): Buffer {
  if (bytes.length < 28) throw new Error("too short");
  const d = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12)).setAAD(Buffer.from(bound));
  d.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([d.update(bytes.subarray(28)), d.final()]);
}

export const newDataKey = (): Buffer => randomBytes(32);
export const wrapKey = (wrap: Buffer, dataKey: Buffer, name: string): string => lock(wrap, dataKey, `impex-account-key:v1:${name}`).toString("base64url");
export const unwrapKey = (wrap: Buffer, wrapped: string, name: string): Buffer => unlock(wrap, Buffer.from(wrapped, "base64url"), `impex-account-key:v1:${name}`);

/** `rev` is bound in, so bytes of an older save cannot be handed out as a newer one. */
const boxOf = (name: string, rev: number) => `impex-account-box:v1:${name}:${rev}`;
export const sealBox = (dataKey: Buffer, name: string, rev: number, value: unknown): Buffer => lock(dataKey, gzipSync(JSON.stringify(value)), boxOf(name, rev));
export function openBox(dataKey: Buffer, name: string, rev: number, bytes: Buffer): unknown {
  return JSON.parse(gunzipSync(unlock(dataKey, bytes, boxOf(name, rev)), { maxOutputLength: MAX_UNPACKED }).toString("utf8"));
}

/** No I, L, O, U: nothing that is mistaken for something else when it is copied from paper. */
const LETTERS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/** 125 random bits, in five groups. */
export const newRecoveryCode = (): string => Array.from({ length: 5 }, () => Array.from({ length: 5 }, () => LETTERS[randomInt(32)]).join("")).join("-");
export function recoveryCode(typed: string): string | undefined {
  const c = typed.toUpperCase().replace(/[\s-]+/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  return c.length === 25 && [...c].every((x) => LETTERS.includes(x)) ? c.match(/.{5}/g)!.join("-") : undefined;
}
