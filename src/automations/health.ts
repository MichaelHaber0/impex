// Health check (ADR-0070): once a day (08:00 local) IMPEX looks at the machine it runs on and at itself:
// - the machine: disk space, memory, load;
// - real errors in its log (not the everyday model fallbacks), failing triggers and connections, self-heal events.
// It clears its own old leftovers (screenshots, broken-code copies) by itself, and messages Michael only when
// something needs attention. `system_health` gives the same report on demand ("how's the server doing?").
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import type { App } from "../app.ts";
import { homeOf } from "../setup/installed.ts";
import { readStart } from "../shared/read-start.ts";
import type { Tool } from "../tools/registry.ts";

export interface Health { problems: string[]; fixed: string[]; lines: string[] }

const GB = 1024 ** 3;
const DAY = 86_400_000;
// Everyday noise: a free model being busy or rate-limited is handled by the router and is not a problem.
const NOISE = /^(model_fallback|model_attempt_failed|provider_cooldown|model_benched|provider_disabled|adapter_warning|schedule_quiet)$/;

function availableMemory(): number {
  try {
    const m = /MemAvailable:\s+(\d+) kB/.exec(fs.readFileSync("/proc/meminfo", "utf8"));
    if (m) return Number(m[1]) * 1024;
  } catch { /* not Linux */ }
  return os.freemem();
}

/** Old files of IMPEX's own: removed. Returns how many and how much. */
export function sweep(dir: string, olderThanMs: number, now: number, match: RegExp = /./): { files: number; bytes: number } {
  let files = 0, bytes = 0;
  let names: string[];
  try { names = fs.readdirSync(dir); } catch { return { files, bytes }; }
  for (const n of names) {
    if (!match.test(n)) continue;
    const p = path.join(dir, n);
    try {
      const st = fs.statSync(p);
      if (now - st.mtimeMs < olderThanMs) continue;
      const size = st.isDirectory() ? 0 : st.size;
      fs.rmSync(p, { recursive: true, force: true });
      files++; bytes += size;
    } catch { /* in use: next time */ }
  }
  return { files, bytes };
}

/** What the log says about the last day: real errors and warnings by kind (noise left out). */
export function logDigest(logFile: string, since: number): Map<string, number> {
  const counts = new Map<string, number>();
  let text = "";
  try {
    const st = fs.statSync(logFile);
    const fd = fs.openSync(logFile, "r");
    const len = Math.min(st.size, 8 * 1024 * 1024);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, st.size - len);
    fs.closeSync(fd);
    text = buf.toString("utf8");
  } catch { return counts; }
  for (const line of text.split("\n")) {
    if (!line.includes('"level":"error"') && !line.includes('"level":"warn"')) continue;
    try {
      const j = JSON.parse(line) as { ts?: string; level?: string; event?: string; name?: string };
      if (!j.event || NOISE.test(j.event) || Date.parse(j.ts ?? "") < since) continue;
      const k = `${j.level}:${j.event}`;
      counts.set(k, (counts.get(k) ?? 0) + 1);
      // Which connection fails, so the alert can name it (key "conn:<name>", not a log level).
      if (j.event === "connection_failed" && j.name) counts.set(`conn:${j.name}`, (counts.get(`conn:${j.name}`) ?? 0) + 1);
    } catch { /* a cut line */ }
  }
  return counts;
}

export function checkHealth(o: { dataDir: string; root: string; now: number; where: string; tidy?: boolean }): Health {
  const problems: string[] = [], fixed: string[] = [], lines: string[] = [];
  // Disk
  try {
    const s = fs.statfsSync(o.dataDir);
    const free = s.bavail * s.bsize, total = s.blocks * s.bsize;
    lines.push(`Disk: ${(free / GB).toFixed(1)} GB free of ${(total / GB).toFixed(1)} GB (${Math.round((free / total) * 100)}%).`);
    if (free < 2 * GB || free / total < 0.1) problems.push(`Disk almost full on ${o.where}: ${(free / GB).toFixed(1)} GB free.`);
  } catch { lines.push("Disk: could not be read."); }
  // Memory and load
  const avail = availableMemory(), total = os.totalmem();
  lines.push(`Memory: ${(avail / GB).toFixed(2)} GB available of ${(total / GB).toFixed(2)} GB. Load: ${os.loadavg().map((x) => x.toFixed(2)).join(" / ")} on ${os.cpus().length} CPUs. Up ${Math.round(os.uptime() / 3600)} h; IMPEX up ${Math.round(process.uptime() / 3600)} h.`);
  if (avail / total < 0.08) problems.push(`Memory is very low on ${o.where}: ${(avail / GB).toFixed(2)} GB available.`);
  // The log
  const log = logDigest(path.join(o.dataDir, "log.jsonl"), o.now - DAY);
  const errors = [...log].filter(([k]) => k.startsWith("error:")).reduce((n, [, c]) => n + c, 0);
  const top = [...log].filter(([k]) => !k.startsWith("conn:")).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, c]) => `${k.replace(/^\w+:/, "")} ×${c}`);
  lines.push(`Last 24 h: ${errors} error${errors === 1 ? "" : "s"}${top.length ? `; most common: ${top.join(", ")}` : ", nothing unusual"}.`);
  if (errors >= 20) problems.push(`${errors} errors in the last day (${top.slice(0, 3).join(", ")}).`);
  for (const [k, c] of log) {
    const ev = k.replace(/^\w+:/, "");
    if (ev === "self_healed") problems.push(`IMPEX had to roll back a code change that stopped it from starting (${c}×).`);
    if (ev === "trigger_check_failed" && c >= 6) problems.push(`A trigger failed its check ${c} times (see list_schedules).`);
    if (ev === "connection_failed" && c >= 6) {
      const names = [...log].filter(([n]) => n.startsWith("conn:")).sort((a, b) => b[1] - a[1]).map(([n, x]) => `${n.slice(5)} ×${x}`);
      problems.push(`A connected service keeps failing (${names.length ? names.join(", ") : `${c}×`}): sign in again under Connections in the IMPEX window, or remove it there if you no longer use it.`);
    }
    if (ev === "schedule_run_failed" && c >= 2) problems.push(`Scheduled tasks failed to run ${c} times.`);
  }
  // Security (ADR-0077): sign-in attempts, the secrets file's permissions, and keys left in files anyone could see.
  const fails = log.get("warn:login_failed") ?? 0;
  if (fails >= 5) problems.push(`${fails} wrong sign-in attempts on the IMPEX app in the last day: someone may be guessing the password.`);
  if (process.platform !== "win32") {
    try {
      const mode = fs.statSync(path.join(o.root, ".env")).mode & 0o077;
      if (mode) { fs.chmodSync(path.join(o.root, ".env"), 0o600); fixed.push(".env could be read by other users of this machine; it is now readable by IMPEX only."); }
    } catch { /* no .env here */ }
  }
  const leaks = findLeakedKeys([path.join(o.dataDir, "sites"), path.join(homeOf(o.root), "workspace", "downloads"), path.join(homeOf(o.root), "workspace")]);
  if (leaks.length) problems.push(`What looks like a secret key is in ${leaks.length} file${leaks.length === 1 ? "" : "s"} outside .env: ${leaks.slice(0, 3).join(", ")}${leaks.length > 3 ? " …" : ""}. Published or shared files must never hold keys.`);
  lines.push(`Security: ${fails} wrong sign-in${fails === 1 ? "" : "s"} in the last day; ${leaks.length ? `${leaks.length} file(s) with a key-like string` : "no keys found in shared files"}.`);
  // Tidy IMPEX's own leftovers (not when only looking, as self_status does).
  const swept = o.tidy === false ? { files: 0, bytes: 0 } : [
    sweep(path.join(o.dataDir, "screenshots"), 14 * DAY, o.now),
    sweep(path.join(o.dataDir, "self-heal"), 14 * DAY, o.now, /^broken-/),
    // Only what the browser server names by itself (page-2026-12-24T00-17-35-550Z.yml). A file that was saved or downloaded there under a name is
    // Michael's, backup-2026-12-24T00-17-35-550Z.json too, and so is a page printed as PDF: nothing prints one by itself (E-1940, E-1941).
    sweep(path.join(homeOf(o.root), ".playwright-mcp"), 7 * DAY, o.now, /^(?:page|element|console|result|find|request|response|network|storage-state)-\d{4}-\d\d-\d\dT[\d-]+Z\.(?!pdf$)\w+$/),
  ].reduce((a, b) => ({ files: a.files + b.files, bytes: a.bytes + b.bytes }), { files: 0, bytes: 0 });
  if (swept.files) fixed.push(`Removed ${swept.files} old screenshot/backup file${swept.files === 1 ? "" : "s"} (${(swept.bytes / 1024 ** 2).toFixed(1)} MB).`);
  return { problems, fixed, lines };
}

const KEY_LIKE = /\b(sk-ant-[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9]{32,}|gsk_[A-Za-z0-9]{30,}|ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|AIza[0-9A-Za-z_-]{35}|xox[bap]-[A-Za-z0-9-]{20,}|AKIA[0-9A-Z]{16}|-----BEGIN (RSA |OPENSSH |EC )?PRIVATE KEY-----)/;
/** Files (text, up to 2 MB, a few levels deep) that hold something shaped like an API key or a private key. */
export function findLeakedKeys(dirs: string[], maxFiles = 3000): string[] {
  const found: string[] = [];
  let seen = 0;
  const walk = (d: string, depth: number) => {
    let names: string[];
    try { names = fs.readdirSync(d); } catch { return; }
    for (const n of names) {
      if (seen > maxFiles || n === "node_modules" || n === ".git" || n === ".venv" || n === "repos") continue;
      const p = path.join(d, n);
      let st: fs.Stats;
      try { st = fs.statSync(p); } catch { continue; }
      if (st.isDirectory()) { if (depth < 4) walk(p, depth + 1); continue; }
      seen++;
      if (!st.isFile() || st.size > 2 * 1024 * 1024 || !/\.(txt|md|html?|js|mjs|ts|json|csv|env|ya?ml|ini|cfg|conf|log|py|sh|xml)$/i.test(n)) continue;
      try { if (KEY_LIKE.test(readStart(p, 2 * 1024 * 1024).data.toString("utf8"))) found.push(p); } catch { /* unreadable */ }
    }
  };
  for (const d of [...new Set(dirs)]) walk(d, 0);
  return [...new Set(found)];
}

export function healthText(h: Health, where: string): string {
  return [
    h.problems.length ? `${where}: ${h.problems.length} thing${h.problems.length === 1 ? "" : "s"} need${h.problems.length === 1 ? "s" : ""} attention:\n${h.problems.map((p) => `- ${p}`).join("\n")}` : `${where}: all good.`,
    ...h.lines,
    ...h.fixed,
  ].join("\n");
}

const where = () => (process.env.IMPEX_PUBLIC_URL?.trim() ? "The server" : "Your PC");

export function healthTool(app: Pick<App, "config">): Tool<Record<string, never>> {
  return {
    name: "system_health",
    description: "IMPEX's health on the machine it runs on: disk, memory, load, real errors in the last day, failing triggers or connections, and old leftovers it cleared. Use it for \"how's the server doing?\" or when something seems wrong.",
    risk: "read_only",
    input: z.object({}).strict(),
    async run() {
      return healthText(checkHealth({ dataDir: app.config.dataDir, root: path.resolve(import.meta.dirname, "../.."), now: Date.now(), where: where() }), where());
    },
  };
}

/** Once a day at 08:00 local: the check; a message only when something needs attention. */
export function startHealth(app: App): () => void {
  const stateFile = path.join(app.config.dataDir, "health.json");
  const run = async () => {
    const now = new Date();
    if (now.getHours() < 8) return;
    const today = now.toLocaleDateString("en-CA");
    let last = "";
    try { last = (JSON.parse(fs.readFileSync(stateFile, "utf8")) as { last?: string }).last ?? ""; } catch { /* first run */ }
    if (last === today) return;
    fs.writeFileSync(stateFile, JSON.stringify({ last: today }));
    const h = checkHealth({ dataDir: app.config.dataDir, root: path.resolve(import.meta.dirname, "../.."), now: Date.now(), where: where() });
    app.logger.info("health_check", { problems: h.problems.length, fixed: h.fixed.length });
    if (h.problems.length) await app.notifier.notify(healthText(h, where()), { title: "IMPEX health: needs attention", kind: "message" }).catch(() => {});
  };
  const timer = setInterval(() => void run().catch(() => {}), 30 * 60_000);
  timer.unref();
  setTimeout(() => void run().catch(() => {}), 60_000).unref();
  return () => clearInterval(timer);
}
