// Operator controls and resource protection for the public platform (ADR-0096).
// - Settings the operator changes at run time (pause signups, maintenance, AI off, provider off, suspended accounts),
//   kept in the accounts database with an append-only audit of who changed what (never content).
// - Resource levels: memory, disk and running work against thresholds (70% warn, 85% restrict non-essential work,
//   95% reject new heavy work). Measured, not assumed; the thresholds are settings.
import { readFileSync, statfsSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";

export interface PlatformSettings {
  signupsPaused: boolean;
  maintenance: boolean;
  inferenceOff: boolean;
  backgroundOff: boolean;
  disabledProviders: string[];
  thresholds: { warn: number; restrict: number; reject: number };
  userRequestsPerDay: number;
  userTokensPerDay: number;
  /** Accounts with no per-user daily allowance (the operator's own); the provider pools still limit them. */
  unlimitedAccounts: string[];
}
export const DEFAULT_SETTINGS: PlatformSettings = {
  signupsPaused: false, maintenance: false, inferenceOff: false, backgroundOff: false, disabledProviders: [],
  thresholds: { warn: 0.7, restrict: 0.85, reject: 0.95 }, userRequestsPerDay: 60, userTokensPerDay: 400_000, unlimitedAccounts: [],
};

export type Level = "normal" | "warn" | "restrict" | "reject";
export interface Reading { name: string; used: number; limit: number; share: number; level: Level }

export function level(share: number, t: PlatformSettings["thresholds"]): Level {
  return share >= t.reject ? "reject" : share >= t.restrict ? "restrict" : share >= t.warn ? "warn" : "normal";
}
const ORDER: Level[] = ["normal", "warn", "restrict", "reject"];
export const worst = (levels: Level[]): Level => ORDER[Math.max(0, ...levels.map((l) => ORDER.indexOf(l)))]!;

/** The part of the program's own files that has to stay in memory for it to run well. */
const CODE_PAGES = 32 * 1024 * 1024;
/**
 * The memory this process cannot give back (E-2275). `rss` also counts about 60 MB of Node's own file, which Linux takes back whenever the service nears
 * its limit: with it an idle web service stood at 100% of its 180 MB after a few hundred requests and refused every save from then on.
 */
export function heldMemory(status = (() => { try { return readFileSync("/proc/self/status", "utf8"); } catch { return ""; } })()): number {
  const kb = (name: string) => { const m = new RegExp(`^${name}:\\s+(\\d+) kB`, "m").exec(status); return m ? Number(m[1]) * 1024 : undefined; };
  const own = kb("RssAnon"), files = kb("RssFile");
  return own === undefined || files === undefined ? process.memoryUsage().rss : own + (kb("RssShmem") ?? 0) + Math.min(files, CODE_PAGES);
}

/** Readings of this process and its disk; memoryLimit is the service's MemoryMax (bytes). */
export function measure(o: { memoryLimit: number; dataDir: string; running: number; maxRunning: number; thresholds: PlatformSettings["thresholds"] }): Reading[] {
  const reading = (name: string, used: number, limit: number): Reading => {
    const share = limit > 0 ? used / limit : 1;
    return { name, used, limit, share, level: level(share, o.thresholds) };
  };
  const out = [reading("memory", heldMemory(), o.memoryLimit), reading("work", o.running, o.maxRunning)];
  try {
    const fs = statfsSync(o.dataDir);
    out.push(reading("disk", (fs.blocks - fs.bavail) * fs.bsize, fs.blocks * fs.bsize));
  } catch { out.push({ name: "disk", used: 0, limit: 0, share: 1, level: "reject" }); } // unknown disk: assume full, never guess free
  return out;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS platform_settings (id INTEGER PRIMARY KEY CHECK (id = 1), data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS suspended (account TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE, at INTEGER NOT NULL, reason TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS admin_audit (seq INTEGER PRIMARY KEY, at INTEGER NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, detail TEXT NOT NULL);
`;

export class Control {
  private readonly db: DatabaseSync;
  private cached?: PlatformSettings;

  constructor(db: DatabaseSync) { this.db = db; db.exec(SCHEMA); }

  settings(): PlatformSettings {
    if (this.cached) return this.cached;
    const row = this.db.prepare("SELECT data FROM platform_settings WHERE id = 1").get();
    this.cached = { ...DEFAULT_SETTINGS, ...(row ? JSON.parse(String(row.data)) as Partial<PlatformSettings> : {}) };
    return this.cached;
  }

  /** Changes settings; every change is audited. The $0 budget is not a setting and cannot be changed here. */
  update(actor: string, patch: Partial<PlatformSettings>, now = Date.now()): PlatformSettings {
    const next = { ...this.settings(), ...patch };
    const t = next.thresholds;
    if (!(t.warn > 0 && t.warn < t.restrict && t.restrict < t.reject && t.reject <= 1)) throw new Error("Thresholds must rise: warn < restrict < reject <= 1.");
    if (!(next.userRequestsPerDay >= 0 && next.userTokensPerDay >= 0)) throw new Error("Allowances cannot be negative.");
    this.db.prepare("INSERT INTO platform_settings VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data").run(JSON.stringify(next));
    this.audit(actor, "settings", JSON.stringify(patch), now);
    this.cached = next;
    return next;
  }

  suspend(actor: string, account: string, reason: string, now = Date.now()) {
    this.db.prepare("INSERT OR REPLACE INTO suspended VALUES (?, ?, ?)").run(account, now, reason.slice(0, 200));
    this.audit(actor, "suspend", account, now);
  }

  unsuspend(actor: string, account: string, now = Date.now()) {
    this.db.prepare("DELETE FROM suspended WHERE account = ?").run(account);
    this.audit(actor, "unsuspend", account, now);
  }

  isSuspended(account: string): boolean { return Boolean(this.db.prepare("SELECT 1 FROM suspended WHERE account = ?").get(account)); }

  audit(actor: string, action: string, detail: string, now = Date.now()) {
    this.db.prepare("INSERT INTO admin_audit (at, actor, action, detail) VALUES (?, ?, ?, ?)").run(now, actor.slice(0, 64), action, detail.slice(0, 500));
  }

  auditLog(limit = 100) {
    return this.db.prepare("SELECT at, actor, action, detail FROM admin_audit ORDER BY seq DESC LIMIT ?").all(Math.min(limit, 500));
  }
}
