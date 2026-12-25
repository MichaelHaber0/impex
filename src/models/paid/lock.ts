// How the key of Michael's organization lies on a disk and travels between his machines (ADR-0401): never readable. On his PC
// Windows locks it for his Windows account (DPAPI, as the vault's "remember this PC"); on the server, and on the way there, it is
// locked with the password both machines know already (the PC's own IMPEX_API_TOKEN). So whatever prints, searches, packs or sends
// the data folder does not get the key, and a copy of the folder is no use elsewhere. What is left: a program written for exactly
// this and started as the same user can open it, as IMPEX does itself. Only a small prepaid credit at Claude limits that.
import crypto from "node:crypto";
import type { Sealer } from "../../secrets/seal.ts";

export interface KeyLock {
  /** Fails when it cannot be locked: then it is not kept. */
  close(key: string): string;
  /** Undefined for what this lock did not close, and for a text that was changed. */
  open(locked: string): string | undefined;
}

export const isLocked = (s: string): boolean => /^(?:link|account):[\w-]{40,8000}$/.test(s);

/** Locked with a password (AES-256-GCM). */
export function linkLock(password: string): KeyLock {
  const secret = Buffer.from(crypto.hkdfSync("sha256", password, "", "impex: the paid claude key", 32));
  return {
    close(key) {
      const iv = crypto.randomBytes(12);
      const c = crypto.createCipheriv("aes-256-gcm", secret, iv);
      const body = Buffer.concat([c.update(key, "utf8"), c.final()]);
      return `link:${Buffer.concat([iv, c.getAuthTag(), body]).toString("base64url")}`;
    },
    open(locked) {
      if (!locked.startsWith("link:")) return undefined;
      const b = Buffer.from(locked.slice(5), "base64url");
      try {
        const d = crypto.createDecipheriv("aes-256-gcm", secret, b.subarray(0, 12), { authTagLength: 16 });
        d.setAuthTag(b.subarray(12, 28));
        return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
      } catch { return undefined; }
    },
  };
}

/** Locked by the operating system for this user account. */
export function accountLock(s: Sealer): KeyLock {
  return {
    close: (key) => `account:${s.protect(Buffer.from(key, "utf8")).toString("base64url")}`,
    open(locked) {
      if (!locked.startsWith("account:")) return undefined;
      try { return s.unprotect(Buffer.from(locked.slice(8), "base64url")).toString("utf8"); } catch { return undefined; }
    },
  };
}
