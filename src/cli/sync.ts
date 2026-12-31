// One memory for the PC and the server (ADR-0037): npm run sync, and every 15 minutes while IMPEX runs on the PC.
// Notes, skills and lessons are merged both ways over SSH: each item is kept once, the newer version wins.
// Keys, settings and conversations are not synced. Memory deletions travel with the notes.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { renameRetry } from "../shared/fs-retry.ts";
import path from "node:path";
import type { App } from "../app.ts";
import { memoryDeletionIds } from "../memory/store.ts";
import { joinWords, type WordDoc } from "../override/keeper.ts";
import type { Safeword } from "../override/safeword.ts";
import { asVaultFile, type SecretVault, vaultId, type VaultFile } from "../secrets/vault.ts";
import { isEntryPoint } from "../shared/entry.ts";
import { writeFileAtomic } from "../shared/json-store.ts";

const FILES = [
  { name: "memory.json", list: "items", key: "id" },
  { name: "skills.json", list: "skills", key: "name" },
  { name: "insights.json", list: "insights", key: "id" },
  // What IMPEX and Dive studied (ADR-0509): learned on one computer, known on the other. A removed note may come back from the other side.
  { name: "knowledge.json", list: "items", key: "id" },
  { name: "contacts.json", list: "contacts", key: "id" }, // ADR-0069
  // Michael's standing rules (ADR-0090): a rule set on one computer holds on the other; a lift is newer, so it wins.
  { name: "directives.json", list: "directives", key: "id" },
  // Muted alerts (ADR-0107): a mute set in the window on the PC holds for the email watch on the server; a lift is newer, so it wins.
  { name: "alert-mutes.json", list: "mutes", key: "id" },
  // The list of connections (ADR-0092): settings only, removals as tombstones. Keys travel in the vault; sign-ins
  // never travel (per computer). A copy written by older code still holds sign-ins (`auth`): then it is not synced.
  { name: "connections.json", list: "connections", key: "name", skipWhenItemHas: "auth" },
  // His safeword (ADR-0404): only its fingerprint. Not merged by date like the rest: src/override/keeper.ts says whose counts.
  { name: "safeword.json", list: "words", key: "id" },
] as const satisfies ReadonlyArray<{ name: string; list: string; key: string; skipWhenItemHas?: string }>;
const WORD_FILE = "safeword.json";

export interface SyncTarget {
  host: string; // user@address
  keyFile: string;
  remoteDir: string; // the server's data folder
}

type Doc = Record<string, unknown>;
const when = (x: Record<string, unknown>) => String(x.updatedAt ?? x.createdAt ?? "");

/** Both sides' items, each once; for the same key the newer one. Other fields: the local file's. */
export function mergeDocs(local: Doc | undefined, remote: Doc | undefined, list: string, key: string): Doc {
  if (list === "words") return { ...joinWords(local, remote) };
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
  // Built-in skills he deleted on either machine (GitHub 324).
  const names = (d: Doc | undefined) => (list === "skills" && Array.isArray(d?.removed) ? d.removed.filter((n): n is string => typeof n === "string") : []);
  const removed = [...new Set([...names(local), ...names(remote)])].sort();
  return { ...(remote ?? {}), ...(local ?? {}), ...(seeded ? { seeded } : {}), ...(deletedIds.length ? { deletedIds } : {}), ...(removed.length ? { removed } : {}), [list]: [...byKey.values()] };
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
  const r = spawnSync("ssh", ["-i", t.keyFile, "-o", "BatchMode=yes", "-o", "ConnectTimeout=15", t.host, command], { input, encoding: "utf8", windowsHide: true, timeout: 60_000, maxBuffer: 64 * 1024 * 1024 }); // Node's own limit is 1 MB: a longer file ended every sync
  if (r.status !== 0) throw new Error((r.stderr || `ssh exit ${r.status}`).trim().slice(0, 300));
  return r.stdout;
}

const there = (t: SyncTarget, name: string) => `${t.remoteDir.replace(/\/+$/, "")}/${name}`;
const read = (t: SyncTarget, name: string) => `cat '${there(t, name)}' 2>/dev/null || true`;

/** What the server's file about his safeword should say, when it says something else. A damaged one counts as none: the server mends its own. */
function wordFor(raw: string, join: (theirs: unknown) => WordDoc): { count: number; text?: string } {
  let theirs: unknown;
  try { theirs = JSON.parse(raw); } catch { /* none yet, or damaged */ }
  const doc = join(theirs), text = JSON.stringify(doc, null, 2);
  return { count: doc.words.length, ...((theirs ? JSON.stringify(theirs, null, 2) !== text : doc.words.length) ? { text } : {}) };
}
/** Only he may read that file. */
const writeWord = (t: SyncTarget) => `umask 077 && cat > '${there(t, WORD_FILE)}.tmp' && mv '${there(t, WORD_FILE)}.tmp' '${there(t, WORD_FILE)}'`;

/** For the sync by hand, when no IMPEX runs that would look after the file here. */
const wordByHand = (localDir: string) => (theirs: unknown): WordDoc => {
  const file = path.join(localDir, WORD_FILE);
  let mine: unknown;
  try { mine = JSON.parse(fs.readFileSync(file, "utf8")); } catch { /* none yet, or damaged */ }
  const doc = joinWords(mine, theirs);
  if (doc.words.length && JSON.stringify(mine) !== JSON.stringify(doc)) writeFileAtomic(file, JSON.stringify(doc, null, 2), 0o600);
  return doc;
};

/** Merge the files both ways. Returns how many items each side now has. `safeword`: of the IMPEX that runs here; without it the file is read. */
export function syncMemory(localDir: string, t: SyncTarget, safeword?: Pick<Safeword, "exchange">): string[] {
  const report: string[] = [];
  for (const f of FILES) {
    if (f.name === WORD_FILE) {
      const { count, text } = wordFor(ssh(t, read(t, WORD_FILE)), safeword ? (theirs) => safeword.exchange(theirs) : wordByHand(localDir));
      if (text) ssh(t, writeWord(t), text);
      report.push(`${f.name}: ${count}`);
      continue;
    }
    const localFile = path.join(localDir, f.name);
    const remoteFile = there(t, f.name);
    let local: Doc | undefined;
    let remote: Doc | undefined;
    try {
      local = JSON.parse(fs.readFileSync(localFile, "utf8")) as Doc;
    } catch {
      // nothing here yet
    }
    const raw = ssh(t, read(t, f.name));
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
      fs.writeFileSync(`${localFile}.tmp`, text, "utf8");
      renameRetry(`${localFile}.tmp`, localFile);
    }
    if (JSON.stringify(remote) !== JSON.stringify(merged)) ssh(t, `cat > '${remoteFile}.tmp' && mv '${remoteFile}.tmp' '${remoteFile}'`, text);
    report.push(`${f.name}: ${(merged[f.list] as unknown[]).length}`);
  }
  return report;
}

/** A rule he sets here reaches the other computer within seconds, not 15 minutes (ADR-0090). */
export function syncSoon(a: Pick<App, "directives">, run: () => void, afterMs = 5_000): void {
  let soon: NodeJS.Timeout | undefined;
  a.directives.onChange(() => { clearTimeout(soon); soon = setTimeout(run, afterMs); soon.unref(); });
}

/** Like `ssh`, without holding up everything else while it waits. */
const sshLater = (t: SyncTarget, command: string, input = ""): Promise<string> => new Promise((resolve, reject) => {
  const child = spawn("ssh", ["-i", t.keyFile, "-o", "BatchMode=yes", "-o", "ConnectTimeout=15", t.host, command], { windowsHide: true, timeout: 60_000 });
  let out = "", err = "";
  child.stdout.setEncoding("utf8").on("data", (s: string) => { out += s; });
  child.stderr.setEncoding("utf8").on("data", (s: string) => { err += s; });
  child.stdin.on("error", () => { /* its exit says why */ });
  child.on("error", reject);
  child.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error((err || `ssh exit ${code}`).trim().slice(0, 300)))));
  child.stdin.end(input);
});

/**
 * His safeword reaches the server at once (ADR-0404): a new one, a removal, a wish to reset it, and that he closed full access on this PC.
 * When the server cannot be reached it is tried again for a quarter of an hour; after that the ordinary sync has it.
 */
export function syncWordSoon(safeword: Pick<Safeword, "exchange" | "onChange" | "fetchedBy">, t: SyncTarget, o: { failed?: (detail: string) => void; firstWaitMs?: number } = {}): () => void {
  let more = false, busy = false, stopped = false;
  const run = async () => {
    if (busy) return;
    busy = true;
    const since = Date.now();
    for (let wait = o.firstWaitMs ?? 1_000; more && !stopped;) {
      more = false;
      try {
        const { text } = wordFor(await sshLater(t, read(t, WORD_FILE)), (theirs) => safeword.exchange(theirs));
        if (text) await sshLater(t, writeWord(t), text);
      } catch (e) {
        if (Date.now() - since > 15 * 60_000) { o.failed?.(e instanceof Error ? e.message : String(e)); break; }
        more = true;
        await new Promise((r) => setTimeout(r, wait).unref());
        wait = Math.min(wait * 2, 60_000);
      }
    }
    busy = false;
  };
  const soon = () => { more = true; setImmediate(() => void run()); }; // the answer to him goes first
  safeword.onChange(soon);
  safeword.fetchedBy(soon);
  return () => { stopped = true; };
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
    const v = asVaultFile(JSON.parse(text));
    if (v) return v;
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
    renameRetry(`${localFile}.tmp`, localFile);
    agree(remote!);
  };
  const push = () => { transport.write(localText!); agree(local!); };
  if (!local && !remote) return "same";
  if (!remote) { push(); return "pushed"; }
  if (!local) { take(); return "pulled"; }
  if (vaultId(local) !== vaultId(remote)) return "different-vault"; // two vaults made separately: neither is overwritten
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
