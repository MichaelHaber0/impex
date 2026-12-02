// What a connection keeps on this computer only (ADR-0092), in data/connections.device.json, never synced:
// - an OAuth sign-in (the client registered for this computer's return address, and its tokens). Two computers
//   sharing one sign-in would invalidate each other's rotating refresh token, so each signs in for itself.
// - what was seen of a website sign-in in this computer's own browser profile.
// A sign-in is sealed with the vault key (vault.seal) whenever the vault is open. One saved while the vault was
// locked, or left by older code, stays readable until the vault opens and is sealed then.
import fs from "node:fs";
import path from "node:path";
import { renameRetry } from "../shared/fs-retry.ts";
import type { SecretVault } from "../secrets/vault.ts";

export interface BrowserState {
  /** A sign-in form, a code field or a robot check was showing on the site. */
  formSeenAt?: string;
  /** After that, the site showed none of them: Michael signed in. */
  signedInAt?: string;
}

interface Entry { auth?: unknown; sealed?: string; browser?: BrowserState }

// Copies in and out: a caller that changes its sign-in object in place (new tokens) must not change what is stored
// without a save, and must not see its own later edits as "nothing changed".
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export type DeviceAuth<A> = { state: "none" } | { state: "locked" } | { state: "ready"; auth: A };

export interface DeviceStore<A> {
  auth(name: string): DeviceAuth<A>;
  /** Keep (or, with undefined, forget) the sign-in. Sealed when the vault is open. A sealed one that cannot be read now is left alone. */
  setAuth(name: string, auth: A | undefined): void;
  browser(name: string): BrowserState;
  setBrowser(name: string, state: BrowserState): void;
  remove(name: string): void;
  /** Seal every sign-in still stored readable. Returns how many were sealed. Needs the vault open. */
  sealPending(): number;
  /** Whether any sign-in is stored without the vault's protection (for an honest status). */
  unsealed(): string[];
}

export function createDeviceStore<A>(file: string, vault?: SecretVault): DeviceStore<A> {
  let entries: Record<string, Entry> = {};
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf8")) as { entries?: Record<string, Entry> };
    if (data.entries && typeof data.entries === "object") entries = data.entries;
  } catch {
    // nothing kept yet
  }
  const open = () => vault?.state() === "unlocked";
  const save = () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, entries }, null, 2), { encoding: "utf8", mode: 0o600 });
    renameRetry(tmp, file);
    try { fs.chmodSync(file, 0o600); } catch { /* Windows ACLs apply instead of Unix modes */ }
  };
  const tidy = (name: string) => {
    const e = entries[name];
    if (e && e.auth === undefined && e.sealed === undefined && !e.browser) delete entries[name];
  };
  const read = (e: Entry | undefined): DeviceAuth<A> => {
    if (!e) return { state: "none" };
    if (e.sealed !== undefined) {
      const text = vault?.unseal(e.sealed);
      if (text === undefined) return { state: "locked" };
      try { return { state: "ready", auth: JSON.parse(text) as A }; } catch { return { state: "none" }; }
    }
    return e.auth !== undefined ? { state: "ready", auth: copy(e.auth) as A } : { state: "none" };
  };

  return {
    auth: (name) => read(entries[name]),
    setAuth(name, auth) {
      const e = entries[name] ?? {};
      const before = JSON.stringify(e);
      if (auth === undefined) {
        delete e.auth;
        delete e.sealed;
      } else if (open()) {
        // Sealing uses a fresh nonce each time: rewrite only when the sign-in itself changed.
        const held = read(e);
        if (!(e.sealed !== undefined && held.state === "ready" && JSON.stringify(held.auth) === JSON.stringify(auth))) {
          e.sealed = vault!.seal(JSON.stringify(auth));
          delete e.auth;
        }
      } else if (e.sealed !== undefined) {
        return; // sealed and the vault is locked: it cannot be read, so it is not replaced by a guess
      } else {
        e.auth = copy(auth);
      }
      entries[name] = e;
      tidy(name);
      if (JSON.stringify(entries[name] ?? {}) !== before) save();
    },
    browser: (name) => ({ ...(entries[name]?.browser ?? {}) }),
    setBrowser(name, state) {
      const e = entries[name] ?? {};
      if (JSON.stringify(e.browser ?? {}) === JSON.stringify(state)) return;
      if (state.formSeenAt || state.signedInAt) e.browser = state; else delete e.browser;
      entries[name] = e;
      tidy(name);
      save();
    },
    remove(name) {
      if (!(name in entries)) return;
      delete entries[name];
      save();
    },
    sealPending() {
      if (!open()) return 0;
      let sealed = 0;
      for (const e of Object.values(entries)) {
        if (e.auth === undefined) continue;
        e.sealed = vault!.seal(JSON.stringify(e.auth));
        delete e.auth;
        sealed++;
      }
      if (sealed) save();
      return sealed;
    },
    unsealed: () => Object.entries(entries).filter(([, e]) => e.auth !== undefined).map(([name]) => name),
  };
}
