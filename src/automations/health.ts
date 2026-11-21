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
      const j = JSON.parse(line) as { ts?: string; level?: string; event?: string };
      if (!j.event || NOISE.test(j.event) || Date.parse(j.ts ?? "") < since) continue;
      const k = `${j.level}:${j.event}`;
      counts.set(k, (counts.get(k) ?? 0) + 1);
    } catch { /* a cut line */ }
  }
  return counts;
}

export function checkHealth(o: { dataDir: string; root: string; now: number; where: string }): Health {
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
  const top = [...log].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, c]) => `${k.replace(/^\w+:/, "")} ×${c}`);
  lines.push(`Last 24 h: ${errors} error${errors === 1 ? "" : "s"}${top.length ? `; most common: ${top.join(", ")}` : ", nothing unusual"}.`);
  if (errors >= 20) problems.push(`${errors} errors in the last day (${top.slice(0, 3).join(", ")}).`);
  for (const [k, c] of log) {
    const ev = k.replace(/^\w+:/, "");
    if (ev === "self_healed") problems.push(`IMPEX had to roll back a code change that stopped it from starting (${c}×).`);
    if (ev === "trigger_check_failed" && c >= 6) problems.push(`A trigger failed its check ${c} times (see list_schedules).`);
    if (ev === "connection_failed" && c >= 6) problems.push(`A connected service keeps failing (${c}×): it may need a new sign-in.`);
    if (ev === "schedule_run_failed" && c >= 2) problems.push(`Scheduled tasks failed to run ${c} times.`);
  }
  // Tidy IMPEX's own leftovers.
  const swept = [
    sweep(path.join(o.dataDir, "screenshots"), 14 * DAY, o.now),
    sweep(path.join(o.dataDir, "self-heal"), 14 * DAY, o.now, /^broken-/),
    sweep(path.join(o.root, ".playwright-mcp"), 7 * DAY, o.now, /\.(png|jpe?g|pdf)$/i),
  ].reduce((a, b) => ({ files: a.files + b.files, bytes: a.bytes + b.bytes }), { files: 0, bytes: 0 });
  if (swept.files) fixed.push(`Removed ${swept.files} old screenshot/backup file${swept.files === 1 ? "" : "s"} (${(swept.bytes / 1024 ** 2).toFixed(1)} MB).`);
  return { problems, fixed, lines };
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
