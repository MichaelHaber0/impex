// One memory for the PC and the server (ADR-0037): npm run sync, and every 15 minutes while IMPEX runs on the PC.
// Notes, skills and lessons are merged both ways over SSH: each item is kept once, the newer version wins.
// Keys, settings and conversations are not synced. Memory deletions travel with the notes.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { renameRetry } from "../shared/fs-retry.ts";
import path from "node:path";
import type { App } from "../app.ts";
import { memoryDeletionIds } from "../memory/store.ts";
import type { SecretVault, VaultFile } from "../secrets/vault.ts";
import { isEntryPoint } from "../shared/entry.ts";

const FILES = [
  { name: "memory.json", list: "items", key: "id" },
  { name: "skills.json", list: "skills", key: "name" },
  { name: "insights.json", list: "insights", key: "id" },
  { name: "contacts.json", list: "contacts", key: "id" }, // ADR-0069
  // Michael's standing rules (ADR-0090): a rule set on one computer holds on the other; a lift is newer, so it wins.
  { name: "directives.json", list: "directives", key: "id" },
  // Muted alerts (ADR-0107): a mute set in the window on the PC holds for the email watch on the server; a lift is newer, so it wins.
  { name: "alert-mutes.json", list: "mutes", key: "id" },
  // The list of connections (ADR-0092): settings only, removals as tombstones. Keys travel in the vault; sign-ins
  // never travel (per computer). A copy written by older code still holds sign-ins (`auth`): then it is not synced.
  { name: "connections.json", list: "connections", key: "name", skipWhenItemHas: "auth" },
  // His safeword (ADR-0404): only its fingerprint, in a file nobody else on the computer may read. The newer one wins, a removal too.
  { name: "safeword.json", list: "words", key: "id", onlyHis: true },
] as const satisfies ReadonlyArray<{ name: string; list: string; key: string; skipWhenItemHas?: string; onlyHis?: true }>;

export interface SyncTarget {
  host: string; // user@address
  keyFile: string;
  remoteDir: string; // the server's data folder
}

type Doc = Record<string, unknown>;
const when = (x: Record<string, unknown>) => String(x.updatedAt ?? x.createdAt ?? "");

/** Both sides' items, each once; for the same key the newer one. Other fields: the local file's. */
export function mergeDocs(local: Doc | undefined, remote: Doc | undefined, list: string, key: string): Doc {
  const byKey = new Map<string, Record<string, unknown>>();
  for (const doc of [remote, local]) {
    for (const item of (doc?.[list] as Array<Record<string, unknown>> | undefined) ?? []) {
      const k = String(item[key]);
      const have = byKey.get(k);
      if (!have || when(item) >= when(have)) byKey.set(k, item);
    }
  }
  const seeded = Math.max(Number(local?.seeded) || 0, Number(remote?.seeded) || 0);
  const deletedIds = list === "items" && key === "id"
    ? [...new Set([...memoryDeletionIds(local?.deletedIds), ...memoryDeletionIds(remote?.deletedIds)])].sort()
    : [];
  for (const id of deletedIds) byKey.delete(id);
  return { ...(remote ?? {}), ...(local ?? {}), ...(seeded ? { seeded } : {}), ...(deletedIds.length ? { deletedIds } : {}), [list]: [...byKey.values()] };
}

/** Why a file must not be merged this time, or undefined. connections.json: a copy by older code still holds sign-ins. */
export function skipReason(name: string, local: Doc | undefined, remote: Doc | undefined): string | undefined {
  const f = FILES.find((x) => x.name === name);
  const guard = f && "skipWhenItemHas" in f ? f.skipWhenItemHas : undefined;
  if (!f || !guard) return undefined;
  const holds = (d: Doc | undefined) => ((d?.[f.list] as Array<Record<string, unknown>> | undefined) ?? []).some((x) => Boolean(x) && typeof x === "object" && guard in x);
  return holds(local) || holds(remote) ? "a copy written by older IMPEX still holds sign-ins" : undefined;
}

export function ssh(t: SyncTarget, command: string, input?: string): string {
  const r = spawnSync("ssh", ["-i", t.keyFile, "-o", "BatchMode=yes", "-o", "ConnectTimeout=15", t.host, command], { input, encoding: "utf8", windowsHide: true, timeout: 60_000 });
  if (r.status !== 0) throw new Error((r.stderr || `ssh exit ${r.status}`).trim().slice(0, 300));
  return r.stdout;
}

/** Merge the files both ways. Returns how many items each side now has. */
export function syncMemory(localDir: string, t: SyncTarget): string[] {
  const report: string[] = [];
  for (const f of FILES) {
    const localFile = path.join(localDir, f.name);
    const remoteFile = `${t.remoteDir.replace(/\/+$/, "")}/${f.name}`;
    let local: Doc | undefined;
    let remote: Doc | undefined;
    try {
      local = JSON.parse(fs.readFileSync(localFile, "utf8")) as Doc;
    } catch {
      // nothing here yet
    }
    const raw = ssh(t, `cat '${remoteFile}' 2>/dev/null || true`);
    try {
      remote = raw.trim() ? (JSON.parse(raw) as Doc) : undefined;
    } catch {
      throw new Error(`The server's ${f.name} is not valid JSON; nothing was changed.`);
    }
    const skip = skipReason(f.name, local, remote);
    if (skip) { report.push(`${f.name}: skipped (${skip})`); continue; }
    const merged = mergeDocs(local, remote, f.list, f.key);
    const text = JSON.stringify(merged, null, 2);
    if (JSON.stringify(local) !== JSON.stringify(merged)) {
      fs.writeFileSync(`${localFile}.tmp`, text, { encoding: "utf8", ...("onlyHis" in f ? { mode: 0o600 } : {}) });
      renameRetry(`${localFile}.tmp`, localFile);
    }
    if (JSON.stringify(remote) !== JSON.stringify(merged)) ssh(t, `${"onlyHis" in f ? "umask 077 && " : ""}cat > '${remoteFile}.tmp' && mv '${remoteFile}.tmp' '${remoteFile}'`, text);
    report.push(`${f.name}: ${(merged[f.list] as unknown[]).length}`);
  }
  return report;
}

/** A rule or a safeword he sets here reaches the other computer within seconds, not 15 minutes (ADR-0090, ADR-0404). */
export function syncSoon(a: Pick<App, "directives" | "safeword">, run: () => void, afterMs = 5_000): void {
  let soon: NodeJS.Timeout | undefined;
  const again = () => { clearTimeout(soon); soon = setTimeout(run, afterMs); soon.unref(); };
  a.directives.onChange(again);
  a.safeword.onChange(again);
}

export function syncTarget(env: NodeJS.ProcessEnv = process.env): SyncTarget | undefined {
  const host = env.IMPEX_SYNC_HOST?.trim();
  const keyFile = env.IMPEX_SYNC_KEY?.trim();
  if (!host || !keyFile) return undefined;
  return { host, keyFile, remoteDir: env.IMPEX_SYNC_DIR?.trim() || "/home/ubuntu/impex/data" };
}

if (isEntryPoint(import.meta.url)) {
  const { loadEnvFile } = await import("../config/env-file.ts");
  process.chdir(path.resolve(import.meta.dirname, "../.."));
  loadEnvFile(".env");
  const t = syncTarget();
  if (!t) {
    console.error("Set IMPEX_SYNC_HOST (e.g. ubuntu@1.2.3.4) and IMPEX_SYNC_KEY (the SSH key file) in .env.");
    process.exitCode = 1;
  } else {
    try {
      console.log(`Synced with ${t.host}: ${syncMemory(path.resolve(process.env.IMPEX_DATA_DIR?.trim() || "data"), t).join(", ")}`);
    } catch (e) {
      console.error(`Sync failed: ${e instanceof Error ? e.message : String(e)}`);
      process.exitCode = 1;
    }
  }
}

// ---------- the vault, tied to the account and the same on every device ----------
// The vault file is already end-to-end encrypted: AES-256-GCM under a key derived from the passphrase, which is never
// saved and never leaves a device. Syncing it moves that sealed file only, so the server stores and hands on bytes it
// cannot read. Every device that signs in to the same IMPEX server (the SSH link above) gets the same vault and opens
// it with the same passphrase, typed once per device. Which copy wins is decided by the version both sides last agreed on (vault.sync.json, ADR-0084 amendment), not by the save count.

export interface VaultTransport { read(): string | undefined; write(text: string): void }

export function sshVaultTransport(t: SyncTarget): VaultTransport {
  const remoteFile = `${t.remoteDir.replace(/\/+$/, "")}/vault.json`;
  return {
    read: () => ssh(t, `cat '${remoteFile}' 2>/dev/null || true`).trim() || undefined,
    write: (text) => void ssh(t, `cat > '${remoteFile}.tmp' && chmod 600 '${remoteFile}.tmp' && mv '${remoteFile}.tmp' '${remoteFile}'`, text),
  };
}

const parseVault = (text: string | undefined, what: string): VaultFile | undefined => {
  if (!text) return undefined;
  try {
    const v = JSON.parse(text) as VaultFile;
    if (v.version === 1 && v.salt && v.nonce && v.tag && v.ciphertext) return v;
  } catch { /* reported below */ }
  throw new Error(`The ${what} vault file is not a valid vault; nothing was changed.`);
};

/** One version of the sealed file: its nonce and ciphertext (a new nonce on every save). */
const versionOf = (v: VaultFile) => createHash("sha256").update(`${v.nonce}.${v.ciphertext}`).digest("hex");

/**
 * Make this device's vault file and the server's the same. Returns what happened. The caller reloads the open vault
 * after "pulled" or "conflict-resolved".
 * The version both sides last agreed on is kept in vault.sync.json. The server's file replaces this device's only when
 * this device has not changed its file since then, and the other way round. When both changed (or there is no agreed
 * version yet), the newer file is kept and the other is put aside as vault.json.conflict-<time>, still sealed, so
 * nothing is lost. Counting saves ("the higher revision wins") lost a sign-in on 2026-12-02: the local count had fallen
 * behind while the local file held the newer secret. Two separately made vaults are left alone.
 */
export function syncVault(localDir: string, transport: VaultTransport, now: () => number = Date.now): "same" | "pushed" | "pulled" | "conflict-resolved" | "different-vault" {
  const localFile = path.join(localDir, "vault.json");
  const baseFile = path.join(localDir, "vault.sync.json");
  const localText = fs.existsSync(localFile) ? fs.readFileSync(localFile, "utf8") : undefined;
  const remoteText = transport.read();
  const local = parseVault(localText, "local");
  const remote = parseVault(remoteText, "server's");
  const base = (() => {
    try { return (JSON.parse(fs.readFileSync(baseFile, "utf8")) as { version?: unknown }).version as string | undefined; } catch { return undefined; }
  })();
  const agree = (v: VaultFile) => fs.writeFileSync(baseFile, JSON.stringify({ version: versionOf(v) }), { encoding: "utf8", mode: 0o600 });
  const take = () => {
    fs.mkdirSync(localDir, { recursive: true });
    fs.writeFileSync(`${localFile}.tmp`, remoteText!, { encoding: "utf8", mode: 0o600 });
    fs.renameSync(`${localFile}.tmp`, localFile);
    agree(remote!);
  };
  const push = () => { transport.write(localText!); agree(local!); };
  if (!local && !remote) return "same";
  if (!remote) { push(); return "pushed"; }
  if (!local) { take(); return "pulled"; }
  if (local.salt !== remote.salt) return "different-vault"; // two vaults made separately: neither is overwritten
  if (versionOf(local) === versionOf(remote)) { agree(local); return "same"; }
  const localChanged = base === undefined || versionOf(local) !== base;
  const remoteChanged = base === undefined || versionOf(remote) !== base;
  if (!localChanged) { take(); return "pulled"; }
  if (!remoteChanged) { push(); return "pushed"; }
  // Both changed since the last agreed version, or no version was agreed yet: keep the newer, set the other aside.
  const newer = (local.updatedAt ?? "") >= (remote.updatedAt ?? "");
  fs.writeFileSync(`${localFile}.conflict-${now()}`, newer ? remoteText! : localText!, { encoding: "utf8", mode: 0o600 });
  if (newer) push(); else take();
  return "conflict-resolved";
}

/**
 * F-7: put the secrets of the vault copies a sync set aside back into the open vault, so a conflict never loses one
 * and Michael is not asked. Only names the open vault lacks are added; where both hold a name the open (newer) value
 * stays. A copy is removed once everything in it is in the vault; a copy with a different value, or one another
 * passphrase sealed, is kept. Undefined while the vault is locked: it runs again after unlock.
 */
export function mergeVaultConflicts(localDir: string, vault: Pick<SecretVault, "state" | "readOther" | "get" | "put">): { merged: number; files: number; kept: number } | undefined {
  if (vault.state() !== "unlocked") return undefined;
  let names: string[] = [];
  try { names = fs.readdirSync(localDir).filter((n) => /^vault\.json\.conflict-\d+$/.test(n)).sort(); } catch { return { merged: 0, files: 0, kept: 0 }; }
  let merged = 0;
  let kept = 0;
  for (const name of names) {
    const file = path.join(localDir, name);
    const entries = vault.readOther(file);
    if (!entries) { kept++; continue; }
    let differs = false;
    for (const [k, v] of Object.entries(entries)) {
      const have = vault.get(k);
      if (have === undefined) { vault.put(k, v); merged++; } else if (have !== v) differs = true;
    }
    if (differs) kept++;
    else fs.rmSync(file, { force: true });
  }
  return { merged, files: names.length, kept };
}
