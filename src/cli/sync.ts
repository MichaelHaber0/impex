// One memory for the PC and the server (ADR-0037): npm run sync, and every 15 minutes while IMPEX runs on the PC.
// Notes, skills and lessons are merged both ways over SSH: each item is kept once, the newer version wins.
// Keys, settings and conversations are not synced. Memory deletions travel with the notes.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { renameRetry } from "../shared/fs-retry.ts";
import path from "node:path";
import { memoryDeletionIds } from "../memory/store.ts";

const FILES = [
  { name: "memory.json", list: "items", key: "id" },
  { name: "skills.json", list: "skills", key: "name" },
  { name: "insights.json", list: "insights", key: "id" },
  { name: "contacts.json", list: "contacts", key: "id" }, // ADR-0069
] as const;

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

function ssh(t: SyncTarget, command: string, input?: string): string {
  const r = spawnSync("ssh", ["-i", t.keyFile, "-o", "BatchMode=yes", "-o", "ConnectTimeout=15", t.host, command], { input, encoding: "utf8", windowsHide: true, timeout: 60_000 });
  if (r.status !== 0) throw new Error((r.stderr || `ssh exit ${r.status}`).trim().slice(0, 300));
  return r.stdout;
}

/** Merge the three files both ways. Returns how many items each side now has. */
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

export function syncTarget(env: NodeJS.ProcessEnv = process.env): SyncTarget | undefined {
  const host = env.IMPEX_SYNC_HOST?.trim();
  const keyFile = env.IMPEX_SYNC_KEY?.trim();
  if (!host || !keyFile) return undefined;
  return { host, keyFile, remoteDir: env.IMPEX_SYNC_DIR?.trim() || "/home/ubuntu/impex/data" };
}

if (import.meta.main) {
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
