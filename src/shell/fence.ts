// The fence around processes IMPEX starts on its server (ADR-0091, ADR-0408): every shell, script, git, browser and
// connector process is started through fence.py, where the kernel keeps it from IMPEX's state and secrets, the backups
// and keys in the home folder, and IMPEX's own API. When a fence is set, `runProcess` and the other starters use it; there is no per-command way around it.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NotAttempted } from "../tools/outcome.ts";
import { openData, workFolder, type Folders } from "./hidden.ts";

export interface FenceExtra {
  read?: string[];
  /** Also written to, and symbolic links may be made there (a browser's profile needs its lock link). */
  write?: string[];
  /** TCP ports this process may also connect to (the browser connector to IMPEX's own Chrome). */
  ports?: Array<[number, number]>;
  /** TCP ports this process may also listen on (IMPEX's own Chrome on its debugging port). */
  bind?: Array<[number, number]>;
  /**
   * "service": IMPEX's own egress proxy (HTTPS_PROXY), for the connector servers and browsers IMPEX configures.
   * Otherwise (shells, scripts, background processes: what the agent can steer) the fence proxy, IMPEX_FENCE_PROXY,
   * when one is set: a narrower allowlist, so what a fenced process can read cannot leave through any public host.
   */
  egress?: "service";
}

export interface Fence {
  wrap(file: string, args: string[], extra?: FenceExtra): { file: string; args: string[] };
}

let active: Fence | undefined;
let off: string | undefined;

/** `why`: this server needs a fence and has none. Then no program starts at all (E-2046): without it any command could read
 *  the keys, speak to IMPEX's own address and, through the way to his PC, to the PC as if it were the server. */
export function setFence(fence: Fence | undefined, why?: string): void {
  active = fence;
  off = fence ? undefined : why;
}

/** Why no program may start here, or undefined. */
export const programsOff = (): string | undefined => off;

/** Is every program IMPEX starts kept from its state by the kernel? */
export const fenceOn = (): boolean => active !== undefined;

/** The command as it must be started: through the fence when one is set. */
export function fencedPlan(file: string, args: string[], extra?: FenceExtra): { file: string; args: string[] } {
  if (off !== undefined) throw new NotAttempted(`IMPEX starts no programs on this server right now: the fence that keeps them away from his keys did not come on (${off}). Nothing was run. A restart of IMPEX tries it again; tell him so.`);
  return active ? active.wrap(file, args, extra) : { file, args };
}

/** What a browser needs beyond a shell: where it writes (links allowed: Chrome's profile lock is one), and the home settings it reads. */
export function browserNeeds(write: string[], more: Pick<FenceExtra, "ports" | "bind"> = {}): FenceExtra {
  return { write, read: [".config", ".cache", ".local", ".pki"].map((d) => path.join(os.homedir(), d)), egress: "service", ...more };
}

export interface FenceFolders extends Folders {
  env?: NodeJS.ProcessEnv;
}

export interface FenceSpec {
  list: string[];
  read: string[];
  write: string[];
  /** Written to, but no symbolic link can be made there: IMPEX's own tools work in these and must not be led out. */
  nolinks: string[];
  /** TCP ports that may be connected to, as ranges. IMPEX's own API (7700, 17700) and the local model are outside. */
  ports: Array<[number, number]>;
  /** TCP ports that may be listened on (0: a port the kernel picks). IMPEX's API and its Chrome's port are outside, so
   *  a fenced process cannot stand in for either. */
  bind: Array<[number, number]>;
  /** The proxy the process is given (fence.py sets HTTPS_PROXY and the like); null: none, every proxy variable removed. */
  proxy?: string | null;
}

const SYSTEM = ["/usr", "/bin", "/sbin", "/lib", "/lib32", "/lib64", "/etc", "/opt", "/proc", "/sys", "/dev", "/var/log", "/var/lib"];
const HOME_FILES = [".profile", ".bashrc", ".bash_logout", "impex-tools", path.join(".cache", "ms-playwright")];
// Development servers and ephemeral ports (a project's own tests keep working). Not the debugging port of IMPEX's own
// Chrome (9333), which holds Michael's sign-ins: only the browser connector's process gets it (FenceExtra.ports), and
// only that Chrome may listen there (FenceExtra.bind), so no shell can drive it or stand in for it.
const DEV_PORTS: Array<[number, number]> = [[3000, 3999], [5000, 5999], [8000, 8999], [32768, 60999]];
// Shared temporary folders take no symbolic links from a fenced process: a link swapped in after IMPEX's own tools
// checked a path (read_code /tmp/x) would lead them to its keys.
const TEMP = ["/tmp", "/var/tmp", "/dev/shm"];

function portOf(url: string | undefined): number | undefined {
  try { return url ? Number(new URL(url).port) || undefined : undefined; } catch { return undefined; }
}

/** The ranges without one port. */
function without(ranges: Array<[number, number]>, port: number | undefined): Array<[number, number]> {
  if (port === undefined) return ranges;
  return ranges.flatMap(([a, b]): Array<[number, number]> => port < a || port > b ? [[a, b]] : [...(port > a ? [[a, port - 1] as [number, number]] : []), ...(port < b ? [[port + 1, b] as [number, number]] : [])]);
}

export function fenceSpec(o: FenceFolders, extra: FenceExtra = {}): FenceSpec {
  const root = path.resolve(o.root);
  const data = path.resolve(o.dataDir), work = workFolder(o);
  let entries: string[] = [];
  try { entries = fs.readdirSync(root); } catch { /* nothing of IMPEX's is then readable */ }
  const code = entries
    .filter((name) => name !== "workspace" && !(/^\.env(\.|$)/i.test(name) && !/^\.env\.example$/i.test(name)))
    .map((name) => path.join(root, name))
    .filter((p) => p !== data && !data.startsWith(p + path.sep));
  const env = o.env ?? process.env;
  // IMPEX_FENCE_PROXY: "off" (no egress at all for what the agent can steer) or the address of a narrower proxy.
  const fenceProxy = extra.egress === "service" ? undefined : env.IMPEX_FENCE_PROXY?.trim() || undefined;
  const proxyUrl = fenceProxy === "off" ? null : fenceProxy ?? env.HTTPS_PROXY;
  const proxy = portOf(proxyUrl ?? undefined);
  const write = [work, ...TEMP, ...(extra.write ?? [])];
  // Node looks for a package.json in every folder above a program, and stops with an error at one it may not read. When the code runs
  // from a release elsewhere, the one beside data/ is such a file: no workspace program ran on the server (E-2047).
  const above: string[] = [];
  for (let d = path.dirname(data); ; d = path.dirname(d)) { above.push(path.join(d, "package.json")); if (d === path.dirname(d)) break; }
  return {
    list: [o.home, root],
    nolinks: [work, ...TEMP.filter((t) => !(extra.write ?? []).includes(t))],
    read: [...SYSTEM, ...code, ...openData(data), ...HOME_FILES.map((f) => path.join(o.home, f)), ...above, ...(extra.read ?? [])],
    // Never a folder that holds the home, IMPEX itself or its data: what is allowed there is allowed in everything below.
    write: write.filter((w) => ![o.home, root, data].some((p) => `${path.resolve(p)}${path.sep}`.startsWith(path.resolve(w) + path.sep))),
    // With a fence proxy, IMPEX's own proxy port is taken out of the development ranges too (3128 sits in 3000-3999).
    ports: [...(proxy ? [[proxy, proxy] as [number, number]] : proxyUrl === null ? [] : [[80, 80], [443, 443]] as Array<[number, number]>), ...without(DEV_PORTS, fenceProxy ? portOf(env.HTTPS_PROXY) : undefined), ...(extra.ports ?? [])],
    bind: [[0, 0], ...DEV_PORTS, ...(extra.bind ?? [])],
    ...(fenceProxy ? { proxy: proxyUrl } : {}),
  };
}

/** The real fence, proven on this computer before it is trusted, or why there is none. */
export function linuxFence(o: FenceFolders, python = "python3"): Fence | { error: string } {
  if (process.platform !== "linux") return { error: "only a Linux kernel with Landlock can fence processes" };
  // Landlock holds root too, but root keeps capabilities that step around it (CAP_SYS_PTRACE reads IMPEX's own
  // environment through /proc/$PPID/environ). Fail closed: the server runs IMPEX as an ordinary user.
  if (process.getuid?.() === 0) return { error: "the fence needs IMPEX to run as an ordinary user, not root" };
  const script = path.join(import.meta.dirname, "fence.py");
  const fence: Fence = {
    wrap: (file, args, extra) => {
      for (const dir of extra?.write ?? []) fs.mkdirSync(dir, { recursive: true }); // a rule needs the folder to exist
      return { file: python, args: ["-I", script, JSON.stringify(fenceSpec(o, extra)), "--", file, ...args] };
    },
  };
  const canary = path.join(o.dataDir, ".fence-canary");
  try {
    fs.mkdirSync(o.dataDir, { recursive: true });
    fs.writeFileSync(canary, "canary");
  } catch (e) {
    return { error: `the fence could not be tried: ${(e as Error).message}` };
  }
  const probe = fence.wrap("/bin/sh", ["-c", 'if cat "$1" >/dev/null 2>&1; then exit 9; fi', "sh", canary]);
  // A small server can be too busy at a start: only a fence that let the canary be read is final.
  let r = spawnSync(probe.file, probe.args, { encoding: "utf8", timeout: 20_000, cwd: os.tmpdir() });
  for (let again = 2; again > 0 && r.status !== 0 && r.status !== 9; again--) r = spawnSync(probe.file, probe.args, { encoding: "utf8", timeout: 20_000, cwd: os.tmpdir() });
  fs.rmSync(canary, { force: true });
  if (r.status !== 0) return { error: r.status === 9 ? "the fence did not hold" : `the fence did not start: ${(r.stderr || r.error?.message || `exit ${r.status}`).trim().slice(0, 200)}` };
  return fence;
}
