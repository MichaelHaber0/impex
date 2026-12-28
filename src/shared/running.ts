// Is the process that wrote its number down still the one running under that number? (E-1551, 2026-12-22.) An IMPEX that
// is killed leaves data/impex.lock with its process number in it, and the computer soon gives that number to another
// program. The check looked at the number alone (on Windows; on Linux any node program counted), so IMPEX refused to
// start with "already running" while nothing ran. A process that began after the number was written down is not the one.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/** Clocks and roundings: a start within this many ms after the note still counts as before it. */
const SLACK_MS = 5_000;

/** Start times (ms since 1970) of the processes that are there, as the computer reports them. */
type ReadStarts = (pids: readonly number[]) => Map<number, number>;

/** Linux: field 22 of /proc/<pid>/stat, in hundredths of a second since the boot that /proc/stat names. */
const linuxStarts: ReadStarts = (pids) => {
  const out = new Map<number, number>();
  const boot = Number(/^btime (\d+)$/m.exec(fs.readFileSync("/proc/stat", "utf8"))?.[1]) * 1000;
  for (const pid of pids) {
    try {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
      const ticks = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19]); // the name before it may hold spaces and brackets
      out.set(pid, boot + ticks * 10);
    } catch { /* not there */ }
  }
  return out;
};

/** Windows' notation of a moment (WMI): local time and its distance from UTC in minutes, "20261222181905.123456-300". */
export function wmiMoment(text: string): number | undefined {
  const m = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)\.(\d{3})\d{3}([+-]\d{3})$/.exec(text)?.slice(1).map(Number);
  return m && Date.UTC(m[0]!, m[1]! - 1, m[2], m[3], m[4], m[5], m[6]) - m[7]! * 60_000;
}

/**
 * Windows: asked through WMI, which also answers for programs of other accounts. About a second, and only for a number in
 * use. .NET calls only, no PowerShell command (cmdlet): with a cut-down environment (no PSModulePath) the first cmdlet
 * searches for its module, which took longer than the 20 s here (measured on a Windows runner; E-53 was the same).
 */
const windowsStarts: ReadStarts = (pids) => {
  const wanted = pids.map((p) => `ProcessId=${p}`).join(" or ");
  const script = `foreach ($p in ([wmisearcher]'select ProcessId, CreationDate from Win32_Process where ${wanted}').Get()) { [Console]::Out.WriteLine("$($p.ProcessId) $($p.CreationDate)") }`;
  const text = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script], { encoding: "utf8", timeout: 20_000, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
  const out = new Map<number, number>();
  for (const [, pid, moment] of text.matchAll(/^(\d+) (\S+)\s*$/gm)) {
    const at = wmiMoment(moment!);
    if (at !== undefined) out.set(Number(pid), at);
  }
  return out;
};

/** What macOS' ps prints for "pid=,lstart=", in English and UTC: "  123 Mon Dec 28 20:12:20 2026". */
export function psStarts(text: string): Map<number, number> {
  const out = new Map<number, number>();
  for (const [, pid, month, day, time, year] of text.matchAll(/^\s*(\d+) +[A-Z][a-z]{2} +([A-Z][a-z]{2}) +(\d+) +(\d\d:\d\d:\d\d) +(\d{4})\s*$/gm)) {
    const at = Date.parse(`${day} ${month} ${year} ${time} UTC`);
    if (Number.isFinite(at)) out.set(Number(pid), at);
  }
  return out;
}
const macStarts: ReadStarts = (pids) => psStarts(execFileSync("/bin/ps", ["-o", "pid=,lstart=", "-p", pids.join(",")], { encoding: "utf8", timeout: 10_000, stdio: ["ignore", "pipe", "ignore"], env: { LC_ALL: "C", TZ: "UTC" } }));

const readers: Partial<Record<NodeJS.Platform, ReadStarts>> = { linux: linuxStarts, win32: windowsStarts, darwin: macStarts };

/**
 * When the process `pid` began, or undefined when that cannot be told. This process is read the same way: when the
 * answer for it is off (a container whose clock files belong to the machine around it), no answer is trusted.
 */
export function processStartedAt(pid: number, read: ReadStarts | undefined = readers[process.platform]): number | undefined {
  if (!read || !Number.isSafeInteger(pid) || pid <= 0) return undefined;
  try {
    const starts = read([pid, process.pid]);
    const own = starts.get(process.pid);
    if (own === undefined || !(Math.abs(own - performance.timeOrigin) < SLACK_MS)) return undefined;
    const began = starts.get(pid);
    return began !== undefined && Number.isFinite(began) ? began : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether the process that noted its number `pid` at the time `since` (ms) still runs. When its start time cannot be
 * read, a running process counts: a start too many is worse than one refused.
 */
export function stillRunning(pid: number, since?: number, o: { startedAt?: (pid: number) => number | undefined } = {}): boolean {
  try {
    process.kill(pid, 0);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EPERM") return false;
  }
  if (process.platform === "linux") {
    try { if (!/node/i.test(fs.readFileSync(`/proc/${pid}/cmdline`, "utf8"))) return false; } catch { /* not readable: go on */ }
  }
  if (since === undefined || !Number.isFinite(since)) return true;
  const began = (o.startedAt ?? processStartedAt)(pid);
  return began === undefined || began <= since + SLACK_MS;
}

/** Whether another IMPEX looks after this data folder right now (a terminal beside the app). Never for the one that held data/impex.lock when it was asked first. */
export function besideAnother(dataDir: string): () => boolean {
  const held = (): { pid: number; since: number } | undefined => {
    try {
      const d = JSON.parse(fs.readFileSync(path.join(dataDir, "impex.lock"), "utf8")) as { pid?: unknown; startedAt?: unknown };
      return { pid: Number(d.pid), since: Date.parse(String(d.startedAt)) };
    } catch { return undefined; }
  };
  if (held()?.pid === process.pid) return () => false;
  return () => { const h = held(); return h !== undefined && h.pid !== process.pid && Number.isSafeInteger(h.pid) && h.pid > 0 && stillRunning(h.pid, h.since); };
}
