// PC control (ADR-0018): commands, files anywhere on the computer, apps, windows, keyboard, mouse, screenshots.
// Off unless IMPEX_PC_CONTROL=on. Everything that changes the computer asks first (governor); the shell
// (PowerShell on Windows, bash on the Linux server) is the one way out of the process, injected as `exec` so
// unit tests never start it. On Linux only the headless part exists: commands, files, system info.
import { commandIsThirdParty, keepingScratch, thirdPartyIn, thirdPartyPlace, writingScratch } from "./trust.ts";
import { fileWriteRefusal, keepFirst, runGuarded, type ProtectedOptions } from "./protected.ts";
import { openForRead, readdirChecked, startChecked, writeChecked } from "../../shell/opened.ts";
import { namesFolder } from "../../workspace/paths.ts";
import { readStart } from "../../shared/read-start.ts";
import { starMatcher } from "../../shared/stars.ts";
import { inTurns } from "../../shared/turns.ts";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { askExits, exitsNote } from "../../shared/exit-codes.ts";
import { forPowerShell, ranAsNote } from "../../shell/for-powershell.ts";
import { outOfTime, timeLimit } from "../../shell/time-limit.ts";
import { realish } from "../../shared/realpath.ts";
import { fencedPlan } from "../../shell/fence.ts";
import type { Risk, Tool, ToolContext, ToolOutput } from "../registry.ts";
import { wholeStart } from "../../shared/ink.ts";
import { LOADED_FROM_FILES } from "../../config/env-file.ts";
import { CREDENTIAL_NAME, GIT_WALL, URL_WITH_PASSWORD } from "../../shared/child-env.ts";
import { alike, nearest } from "../../shared/typos.ts";
import { NotAttempted } from "../outcome.ts";
import { createHands, keysScript, lookFirst, type Hands } from "./hands.ts";
import { renderScreen, screenActScript, screenReadScript } from "./screen.ts";

export interface PcExecResult {
  stdout: string;
  stderr: string;
  code: number | null;
}
/** `extra`: values the script reads from its environment. */
export type PcExec = (script: string, opts: { signal: AbortSignal; timeoutMs: number; cwd?: string; extra?: Record<string, string> }) => Promise<PcExecResult>;

export const PC_GROUP = "pc";
export const PC_GROUP_DESCRIPTION = "this Windows PC: commands, files, apps, reading and operating windows, keyboard, mouse, clipboard, screenshots, speech";
export const MAC_GROUP_DESCRIPTION = "this Mac: bash commands (open also starts apps, files and web pages), files, system info";
export const SERVER_GROUP_DESCRIPTION = "this always-on Ubuntu server: bash commands, files, system info (the Windows desktop is reached through pc_do)";

export interface PcOptions {
  /** Files inside this folder are IMPEX's own: writing there is reversible, elsewhere consequential. */
  workspace: string;
  /** Where screenshots are saved. */
  shotsDir: string;
  exec?: PcExec;
  /** Which computer this is (tests inject it): Windows gets every tool, Linux only commands, files and system info. */
  platform?: NodeJS.Platform;
  now?: () => number;
  /** A model that can look at pictures is available: screenshots are then attached, not only saved. */
  canSee?: () => boolean;
  /** IMPEX's own folder and data folder: their safety code and state are never written by these tools (ADR-0281). */
  selfRoot?: string;
  dataDir?: string;
  /** Keeps a file of IMPEX's program as it was before a change made with full access open (ADR-0404). */
  keep?: ProtectedOptions["keep"];
  /** This is the server his computer writes to over ssh (ADR-0408). */
  linked?: boolean;
  /** Knows when IMPEX itself pressed a key or a button, for whoever takes messages from its window (ADR-0408). */
  hands?: Hands;
}

const MAX_CAPTURE = 200_000;

/** Node names the program when the folder to run in is missing ("spawn bash ENOENT"), and a model then looks for bash (E-1640). */
export function needFolder(dir: string): void {
  let there = true;
  try { there = fs.statSync(dir).isDirectory(); } catch (e) { there = !/^(?:ENOENT|ENOTDIR)$/.test((e as NodeJS.ErrnoException).code ?? ""); }
  if (!there) throw new NotAttempted(`No such folder: ${dir}. Nothing was run. Name a folder that exists, or leave cwd out.`);
}

/** Run a program without a shell, capturing its output. Rejects on timeout or cancellation. */
export function runProcess(
  file: string,
  args: string[],
  { signal, timeoutMs, cwd, env }: { signal: AbortSignal; timeoutMs: number; cwd?: string; env?: Record<string, string> },
): Promise<PcExecResult> {
  return new Promise((resolve, reject) => {
    if (cwd) needFolder(cwd);
    const windows = process.platform === "win32";
    // Its own process group off Windows, so a timeout can kill everything it started, not only the shell.
    const plan = fencedPlan(file, args); // on a fenced server the kernel keeps it from IMPEX's rules and keys (ADR-0091)
    // No input: nobody types here, and a program that waited for some stood still until the time limit (E-1580).
    const child = spawn(plan.file, plan.args, { windowsHide: true, detached: !windows, stdio: ["ignore", "pipe", "pipe"], ...(cwd ? { cwd } : {}), ...(env ? { env } : {}) });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      fn();
    };
    const killTree = () => {
      const pid = child.pid;
      if (pid === undefined) return;
      if (windows) {
        const tk = spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
        tk.on("error", () => child.kill());
        return;
      }
      try {
        process.kill(-pid, "SIGTERM");
      } catch {
        child.kill();
      }
      setTimeout(() => {
        try {
          process.kill(-pid, "SIGKILL");
        } catch { /* already gone */ }
      }, 3000).unref();
    };
    // Grandchildren can hold the pipes open for hours, so settle now instead of waiting for 'close'.
    const abandon = (why: string) => {
      if (settled) return;
      killTree();
      child.stdout.destroy();
      child.stderr.destroy();
      const out = `${stdout}${stderr ? `\n${stderr}` : ""}`.trim();
      finish(() => reject(new Error(out ? `${why}; last output:\n${out.slice(-2048)}` : why)));
    };
    const onAbort = () => abandon("cancelled");
    const timer = setTimeout(() => abandon(`timed out after ${Math.round(timeoutMs / 1000)}s`), timeoutMs);
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) onAbort();
    child.stdout.on("data", (c: Buffer) => { if (stdout.length < MAX_CAPTURE) stdout += c.toString("utf8"); });
    child.stderr.on("data", (c: Buffer) => { if (stderr.length < MAX_CAPTURE) stderr += c.toString("utf8"); });
    child.on("error", (e) => finish(() => reject(e)));
    child.on("close", (code) => finish(() => resolve({ stdout, stderr, code })));
  });
}

/**
 * The environment for programs IMPEX starts (ADR-0035): its own, minus every key, token, password and secret and
 * everything read from .env, so code IMPEX writes or runs cannot read or leak them.
 */
export function childEnv(env: NodeJS.ProcessEnv = process.env, fromFiles: ReadonlySet<string> = LOADED_FROM_FILES): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined || fromFiles.has(k) || /^GIT_CONFIG_/i.test(k) || /KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|AUTH|COOKIE|SESSION/i.test(k) || k.startsWith("IMPEX_")) continue;
    if (CREDENTIAL_NAME.test(k) || URL_WITH_PASSWORD.test(v)) continue; // E-443
    out[k] = v;
  }
  return Object.assign(out, GIT_WALL);
}

/** The same for what a model starts (a command, a script it wrote): with a mark, so an IMPEX that such a program starts does not take it for him (ADR-0408). */
export const programEnv = (): Record<string, string> => ({ ...childEnv(), IMPEX_STARTED_BY: "tool" });

// Two things went wrong with plain -EncodedCommand (audit B-07): errors came back as CLIXML ("#< CLIXML <Objs ...
// _x000D__x000A_"), unreadable to the model (103 of 182 failed shell steps), and output came back in the console
// code page, so accents and the euro sign were garbled. The preamble sets UTF-8; decodeClixml turns the errors back into text.
const PS_PREAMBLE = "$ProgressPreference='SilentlyContinue';try{[Console]::OutputEncoding=New-Object System.Text.UTF8Encoding($false);$OutputEncoding=[Console]::OutputEncoding}catch{};";

/** PowerShell's error stream as plain text: "#< CLIXML <Objs>...<S S=\"Error\">text_x000D__x000A_</S>...</Objs>" becomes its lines. */
export function decodeClixml(stderr: string): string {
  if (!stderr.startsWith("#< CLIXML")) return stderr;
  const lines = [...stderr.matchAll(/<S S="(?:Error|Warning|Verbose|Debug)">([\s\S]*?)<\/S>/g)].map((m) => m[1]!);
  if (!lines.length) return stderr.replace(/^#< CLIXML\s*/, "").replace(/<[^>]+>/g, "").trim();
  return lines.join("")
    .replace(/_x([0-9A-Fa-f]{4})_/g, (_m, h: string) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&")
    .replace(/\r\n/g, "\n").trim();
}

/** Windows takes 32,767 characters for a whole command line: a script may be about 12,000 long. */
export const powershellArgs = (script: string): string[] =>
  ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", Buffer.from(`${PS_PREAMBLE}${script}`, "utf16le").toString("base64")];

/** Run a PowerShell script without a shell or quoting: the script travels base64-encoded. */
export const powershell: PcExec = async (script, { extra, ...opts }) => {
  const r = await runProcess("powershell.exe", powershellArgs(script), { env: { ...programEnv(), ...extra }, ...opts });
  return { ...r, stderr: decodeClixml(r.stderr) };
};

/** Run a bash script (the Linux server): a login shell, so PATH is the one a terminal there has. */
export const bash: PcExec = (script, opts) => runProcess("bash", ["-lc", script], { env: programEnv(), ...opts });

/** The shell commands run in on this platform: PowerShell on Windows, bash anywhere else. */
export function hostExec(platform: NodeJS.Platform = process.platform): PcExec {
  return platform === "win32" ? powershell : bash;
}

/** The name of that shell, for the words the model reads. */
export function hostShell(platform: NodeJS.Platform = process.platform): "PowerShell" | "bash" {
  return platform === "win32" ? "PowerShell" : "bash";
}

/** A PowerShell single-quoted string literal. */
export function psQuote(s: string): string {
  return `'${s.replace(/'/g, "''")}'`;
}

/** Text for SendKeys with its special characters made literal. */
export function sendKeysLiteral(text: string): string {
  return text.replace(/[+^%~(){}[\]]/g, "{$&}").replace(/\r\n?|\n/g, "{ENTER}");
}

// Files whose contents are secrets: reading them sends them to the model provider, so it asks first.
const SENSITIVE = /(^|[\\/])(\.env[^\\/]*|keychains|[^\\/]*\.keychain(-db)?|\.ssh|\.aws|\.gnupg|\.kube|id_(rsa|ed25519|ecdsa)[^\\/]*|[^\\/]*\.(pem|key|pfx|p12|kdbx)|login data[^\\/]*|web data[^\\/]*|local state|logins\.json|key[34]\.db|cookies[^\\/]*|credentials[^\\/]*|[^\\/]*wallet[^\\/]*|[^\\/]*password[^\\/]*|\.npmrc|\.netrc|\.git-credentials|\.pypirc|application_default_credentials[^\\/]*|client_secret[^\\/]*|service[-_]?account[^\\/]*\.json|\.credentials[^\\/]*|oauth_creds\.json|access_tokens\.db|msal_token_cache[^\\/]*|rclone\.conf|\.(bash|zsh|sh|python|psql|mysql|node_repl)_history|consolehost_history\.txt|token\.json)([\\/]|$)|[\\/]\.docker[\\/]config\.json$|[\\/]\.codex[\\/]auth\.json$|[\\/](\.config[\\/]gh|github cli)[\\/]hosts\.yml$/i;

// IMPEX's own secret stores (keys, vault, OAuth tokens, push subscriptions, the sales mailbox login), found by name wherever the folder is.
const OWN_SECRETS = /(^|[\\/])(model-keys[^\\/]*|paid-claude[^\\/]*\.json[^\\/]*|vault[^\\/]*\.json[^\\/]*|safeword[^\\/]*\.json[^\\/]*|connections\.json[^\\/]*|push\.json[^\\/]*|impex\.mcp\.json[^\\/]*|data[\\/]business[\\/]settings\.json[^\\/]*|data[\\/](?:email|email-sent|hooks)\.json[^\\/]*)$|[\\/]data[\\/](?:sessions|account-before|backups|restore)([\\/]|$)|(^|[\\/])impex-backup-[^\\/]*\.tar(?:\.gz)?[^\\/]*$/i;

/** A secret by its name, or because a link or junction leads to one (a third-party repository can ship `notes.txt -> ~/.env`). */
export function isSensitivePath(p: string): boolean {
  const abs = path.resolve(p);
  if (SENSITIVE.test(abs) || OWN_SECRETS.test(abs)) return true;
  const real = realish(abs);
  return real !== abs && (SENSITIVE.test(real) || OWN_SECRETS.test(real));
}

export function isInside(dir: string, p: string): boolean {
  const rel = path.relative(realish(dir), realish(p)); // links resolved: a junction in the folder that leads out is not inside
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

// A file or folder that is not there (E-1538). "ENOENT: no such file or directory, open ..." says neither which part of the
// path is wrong nor what is there instead, and Michael was told a file does not exist that he had only spelled differently.
// Here the first missing part of the path is named, with the names closest to it; no tool opens one of those by itself.
const isFolder = (p: string) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const isLink = (p: string) => { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } };
const stem = (name: string) => path.parse(name).name;

/** The names closest to this one, whatever their ending ("budget.pdf" for budget.xlsx); those with the same ending first. */
function closestNames(name: string, names: readonly string[]): string[] {
  const ending = path.extname(name).toLowerCase(), rank = alike(stem(name), [...new Set(names.map(stem))]);
  const place = (n: string) => rank.indexOf(stem(n)) * 2 + Number(path.extname(n).toLowerCase() !== ending);
  return names.filter((n) => rank.includes(stem(n))).sort((a, b) => place(a) - place(b)).slice(0, 5);
}

/** Linux keeps names as bytes; one in an old encoding (from an old archive) shows with this sign and opens under no name that text can say (GitHub 295). */
const oddName = (dir: string, name: string): boolean => name.includes("\uFFFD") && !fs.existsSync(path.join(dir, name));
const ODD_NAME = "the name holds letters in an old encoding, so it does not open as written here; a command reaches it with * in place of the odd letter, for example to rename it";

/**
 * The error for a path that does not exist. `folder`: a folder was wanted. `marked`: the tool marks what it says about this
 * place as others' text where it is that; without it, names from a downloads folder or a cloned repository are left out.
 */
export function notThere(p: string, o: { folder?: boolean; marked?: boolean } = {}): NotAttempted {
  let gone = path.resolve(p), at = path.dirname(gone), folder = o.folder === true;
  while (at !== path.dirname(at) && !isFolder(at)) { gone = at; at = path.dirname(at); folder = true; }
  if (fs.existsSync(gone)) return new NotAttempted(`${gone} is a file, not a folder.`);
  let names: string[] = [];
  try {
    if (o.marked || !thirdPartyPlace(path.join(at, "x")))
      names = readdirChecked(at).slice(0, 5_000).filter((e) => e.isDirectory() === folder && !e.name.startsWith(".") && !isSensitivePath(path.join(at, e.name))).map((e) => e.name);
  } catch { /* a folder this tool may not list: only what was asked for is named */ }
  const wanted = path.basename(gone);
  if (names.includes(wanted) && oddName(at, wanted)) return new NotAttempted(`“${wanted}” is in ${at}, but ${ODD_NAME}.`);
  if (names.includes(wanted) && isLink(gone)) return new NotAttempted(`“${wanted}” in ${at} is a link, and what it leads to is not there.`);
  const near = closestNames(wanted, names);
  return new NotAttempted(`There is no ${folder ? "folder" : "file"} called “${wanted}” in ${at}.${near.length ? ` The closest names there: ${near.join(", ")}.` : ""}`);
}

/** Throws that error unless there is a folder of this name. */
export function mustBeFolder(dir: string, o: { marked?: boolean } = {}): void {
  if (!isFolder(dir)) throw notThere(dir, { ...o, folder: true });
}

/** Throws that error unless there is a file of this name; a folder is said to be one. */
export function mustBeFile(file: string, o: { marked?: boolean } = {}): void {
  if (isFolder(file)) throw new NotAttempted(`${file} is a folder, not a file.`);
  if (!fs.existsSync(file)) throw notThere(file, o);
  // Such a one has no beginning and no end; read as a file it looks empty (GitHub 238).
  const is = fs.statSync(file);
  if (is.isFIFO() || is.isSocket() || is.isCharacterDevice() || is.isBlockDevice()) throw new NotAttempted(`${file} is ${is.isFIFO() ? "a named pipe" : is.isSocket() ? "a socket" : "a device"}, not a file, so it was not read.`);
}

/** The apps in the Start menu, one a line: the name, a tab, and the id Windows opens it by. */
export const START_APPS = 'Get-StartApps | ForEach-Object { "$($_.Name)`t$($_.AppID)" }';

async function run(exec: PcExec, script: string, signal: AbortSignal, timeoutMs = 30_000, extra?: Record<string, string>): Promise<string> {
  const r = await exec(script, { signal, timeoutMs, ...(extra ? { extra } : {}) });
  if (r.code !== 0) throw new Error((r.stderr || r.stdout || `exit code ${r.code}`).trim().slice(0, 2000));
  return r.stdout.trim();
}

const MOUSE_TYPE =
  "Add-Type -Name M -Namespace Impex -MemberDefinition '[DllImport(\"user32.dll\")] public static extern bool SetCursorPos(int x,int y); " +
  "[DllImport(\"user32.dll\")] public static extern void mouse_event(uint f,uint dx,uint dy,uint d,UIntPtr e);';";
const press = (down: number, up: number) => `[Impex.M]::mouse_event(${down},0,0,0,[UIntPtr]::Zero);[Impex.M]::mouse_event(${up},0,0,0,[UIntPtr]::Zero);`;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function pcTools(opts: PcOptions): Tool<any>[] {
  const platform = opts.platform ?? process.platform;
  const desktop = platform === "win32";
  const exec = opts.exec ?? hostExec(platform);
  const now = opts.now ?? Date.now;
  const mac = platform === "darwin";
  const where = desktop ? "the PC" : mac ? "this Mac" : "this server";
  const guarded: ProtectedOptions = { selfRoot: opts.selfRoot, dataDir: opts.dataDir, linked: opts.linked, keep: opts.keep };
  /** Opening something, and hands on the keyboard and the mouse, can start a program too. */
  const starts = (ctx: ToolContext, run: () => Promise<string>): Promise<ToolOutput> =>
    runGuarded("", undefined, guarded, async () => ({ text: await run(), failed: false }), { tainted: ctx.tainted, what: "What this started" });
  const hands = opts.hands ?? createHands();
  const look = lookFirst(opts.selfRoot);

  const commandInput = z.object({
    command: z.string().min(1).max(8000).describe(`A ${hostShell(platform)} command or script.`),
    cwd: z.string().max(500).optional().describe("Folder to run in."),
    timeout_s: z.number().int().min(1).max(600).optional().describe("Default 60; 600 for a test run, a build or an install."),
  }).strict();
  const runCommand: Tool<z.infer<typeof commandInput>> = {
    name: "run_command",
    description: desktop
      ? "Run a PowerShell command on Michael's Windows PC and return its output and exit code. Use it to install, build, move files, query the system, or start programs. This is Windows PowerShell 5.1, not bash: no head, tail, grep, ls -la, find or &&; use Select-Object -First N, Select-String, Get-ChildItem, and ; to chain."
      : mac ? "Run a bash command on Michael's Mac (this computer) and return its output and exit code. Use it to install, build, move files, query the system, or open something (open -a Name, open file, open URL). It is macOS: BSD tools and an old bash, no apt, no GNU options."
      : "Run a bash command on IMPEX's own always-on Ubuntu server (this computer) and return its output and exit code. Use it to install, build, move files, query the system, or start programs. Michael's Windows PC is reached only through pc_do.",
    risk: "consequential",
    untrustedOutput: true,
    // Local output is Michael's own computer; a command that fetches from the network, or works where others' text lands, is not (trust.ts).
    untrustedFor: (i) => commandIsThirdParty(i.command, i.cwd),
    input: commandInput,
    async run({ command, cwd, timeout_s }, ctx) {
      // Safety code and permission state are never changed by a command (ADR-0281).
      return runGuarded(command, cwd, guarded, () => keepingScratch(command, cwd, ctx, async () => {
        // Models write bash whatever this tool says of itself: such a line is run as the PowerShell it means (ADR-0525).
        const meant = desktop ? forPowerShell(command) : undefined;
        const asked = askExits(meant?.script ?? command, desktop);
        const seconds = timeLimit(command, timeout_s, 60);
        const r = await exec(asked.script, { signal: ctx.signal, timeoutMs: seconds * 1000, ...(cwd ? { cwd } : {}) }).catch((e: unknown) => { throw outOfTime(e, seconds, timeout_s, 600); });
        const { stdout, exits } = asked.read(r.stdout);
        const parts = [`exit code ${r.code}${exitsNote(r.code, exits)}`];
        if (stdout.trim()) parts.push(stdout.trim());
        if (r.stderr.trim()) parts.push(`stderr:\n${r.stderr.trim()}`);
        if (meant && r.code !== 0) parts[parts.length - 1] += ranAsNote(meant);
        return { text: parts.join("\n"), failed: r.code !== 0, ...(exits ? { exits } : {}) };
      }, { platform }), { tainted: ctx.tainted });
    },
  };

  const readInput = z.object({ path: z.string().min(1).max(500), max_chars: z.number().int().min(1).max(20_000).optional() }).strict();
  const readFile: Tool<z.infer<typeof readInput>> = {
    name: "read_file",
    description: `Read a text file anywhere on ${where}. Files that hold secrets (.env, keys, browser logins) need approval.`,
    risk: "read_only",
    riskFor: (i): Risk => (isSensitivePath(i.path) ? "consequential" : "read_only"),
    untrustedOutput: true,
    untrustedFor: (i) => thirdPartyPlace(path.resolve(i.path)),
    input: readInput,
    async run({ path: p, max_chars }) {
      const file = path.resolve(p);
      mustBeFile(file, { marked: true });
      const limit = max_chars ?? 20_000;
      const fd = openForRead(file); // the file that was opened is checked, not only its path (E-11)
      try {
        const { data: buf, more } = readStart(fd, limit * 4);
        const size = Math.max(fs.fstatSync(fd).size, buf.length);
        if (buf.includes(0)) return `${file} is a binary file (${size} bytes).`;
        const text = buf.toString("utf8");
        return text.length > limit || more ? `${wholeStart(text, limit)}\n[truncated: file is ${size} bytes]` : text;
      } finally {
        fs.closeSync(fd);
      }
    },
  };

  const writeInput = z.object({ path: z.string().min(1).max(500), content: z.string().max(500_000), append: z.boolean().optional() }).strict();
  const writeFile: Tool<z.infer<typeof writeInput>> = {
    name: "write_file",
    description: `Create, overwrite or append to a text file anywhere on ${where} (folders are created). Outside IMPEX's workspace folder this needs approval.`,
    risk: "consequential",
    riskFor: (i): Risk => (isInside(opts.workspace, i.path) && !isSensitivePath(i.path) ? "reversible" : "consequential"),
    input: writeInput,
    async run({ path: p, content, append }, ctx) {
      const file = path.resolve(p);
      if (namesFolder(p)) throw new Error(`${p} names a folder: give the file a name too. Folders are made with the files in them.`);
      const refusal = fileWriteRefusal(guarded, file);
      if (refusal) throw new Error(refusal);
      keepFirst(guarded, file);
      writingScratch(file, ctx, !append, () => {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        writeChecked(file, content, { append: Boolean(append) });
      });
      return `${append ? "Appended" : "Wrote"} ${content.length} characters to ${file}.`;
    },
  };

  const dirInput = z.object({ path: z.string().min(1).max(500) }).strict();
  const listDir: Tool<z.infer<typeof dirInput>> = {
    name: "list_dir",
    description: `List a folder anywhere on ${where}: names, sizes, and which entries are folders.`,
    risk: "read_only",
    untrustedOutput: true, // file names in a download or an unpacked archive are other people's text (E-175, E-1030)
    untrustedFor: (i) => thirdPartyIn(opts.workspace, i.path),
    input: dirInput,
    async run({ path: p }) {
      const dir = path.resolve(p);
      mustBeFolder(dir, { marked: true });
      const entries = readdirChecked(dir);
      const lines = entries.slice(0, 500).map((e) => {
        if (oddName(dir, e.name)) return `${e.name}${e.isDirectory() ? "/" : ""} [${ODD_NAME}]`;
        if (e.isDirectory()) return `${e.name}/`;
        let size = "";
        try {
          size = ` (${fs.statSync(path.join(dir, e.name)).size} bytes)`;
        } catch {
          // unreadable entry: the name is still useful
        }
        return `${e.name}${size}`;
      });
      if (entries.length > 500) lines.push(`[${entries.length - 500} more entries]`);
      return lines.length ? `${dir}\n${lines.join("\n")}` : `${dir} is empty.`;
    },
  };

  const openInput = z.object({
    target: z.string().min(1).max(2000).describe('A program, file, folder or URL, e.g. "notepad", "C:\\\\Users\\\\Mikej\\\\Documents", "https://example.com".'),
    args: z.array(z.string().max(2000)).max(20).optional(),
  }).strict();
  const openApp: Tool<z.infer<typeof openInput>> = {
    name: "open_app",
    description: "Open a program, file, folder or web address on the PC, as if Michael double-clicked it.",
    risk: "reversible",
    askWhenTainted: () => true, // a URL chosen after reading untrusted text can carry data out
    input: openInput,
    run: ({ target, args }, ctx) => starts(ctx, async () => {
      if (path.isAbsolute(target) && !fs.existsSync(target)) throw notThere(target);
      const list = args?.length ? ` -ArgumentList ${args.map(psQuote).join(",")}` : "";
      // A bare name must mean the program. Without this, an extensionless file of the same name on PATH
      // (Git for Windows ships a "notepad" script) makes Windows ask what to open it with.
      const resolve =
        `$t = ${psQuote(target)}; if ($t -notmatch '[\\\\/:.]') { $c = Get-Command $t -CommandType Application -ErrorAction SilentlyContinue | ` +
        "Where-Object { $_.Extension -match '^\\.(exe|com|bat|cmd)$' } | Select-Object -First 1; if ($c) { $t = $c.Source } };";
      try {
        await run(exec, `${resolve} Start-Process -FilePath $t${list}`, ctx.signal);
        return `Opened ${target}.`;
      } catch (e) {
        if (/[\\/:]/.test(target) || ctx.signal.aborted) throw e;
        // Windows starts only programs it knows by their file's name: "Calculator", "WhatsApp" or "Word" are names in the
        // Start menu, and so is what a misspelled one was meant to be (E-1538).
        const apps = new Map((await run(exec, START_APPS, ctx.signal).catch(() => "")).split(/\r?\n/).map((l) => l.split("\t") as [string, string]).filter(([name, id]) => name && id && !/uninstall/i.test(name)));
        const words = (s: string) => s.toLowerCase().split(/\s+/), names = [...apps.keys()];
        const holding = names.filter((n) => words(target).every((w) => words(n).includes(w))); // "edge" for Microsoft Edge
        const app = nearest(target, names) ?? (holding.length === 1 ? holding[0] : undefined);
        if (app) {
          await run(exec, `Start-Process -FilePath ${psQuote(`shell:AppsFolder\\${apps.get(app)!}`)}${list}`, ctx.signal);
          return `Opened ${app}.`;
        }
        const why = (e as Error).message.split(/\r?\n/)[0]!.replace(/^Start-Process : /, "").replace(/^.*?due to the error: /, "").replace(/\.$/, "").slice(0, 200);
        const near = alike(target, names);
        throw new NotAttempted(`“${target}” did not open: ${why}. ${apps.size ? `The Start menu has no app by that name.${near.length ? ` The closest there: ${near.join(", ")}.` : ""}` : ""}`.trim());
      }
    }),
  };

  const none = z.object({}).strict();
  const listWindows: Tool<z.infer<typeof none>> = {
    name: "list_windows",
    description: "List the windows open on the PC (process id, program, title).",
    risk: "read_only",
    untrustedOutput: true, // titles come from web pages and documents
    input: none,
    async run(_i, ctx) {
      const out = await run(exec, 'Get-Process | Where-Object { $_.MainWindowTitle } | ForEach-Object { "$($_.Id)`t$($_.ProcessName)`t$($_.MainWindowTitle)" }', ctx.signal);
      return out || "No open windows.";
    },
  };

  const focusInput = z.object({ title: z.string().min(1).max(300).describe("Window title, or the start of it.") }).strict();
  const focusWindow: Tool<z.infer<typeof focusInput>> = {
    name: "focus_window",
    description: "Bring a window to the front so the keyboard tool types into it.",
    risk: "reversible",
    input: focusInput,
    async run({ title }, ctx) {
      const out = await run(exec, `(New-Object -ComObject WScript.Shell).AppActivate(${psQuote(title)})`, ctx.signal);
      if (!/true/i.test(out)) throw new Error(`no window titled "${title}"`);
      return `Focused "${title}".`;
    },
  };

  const keyInput = z.object({
    text: z.string().max(5000).optional().describe("Text to type exactly as written."),
    keys: z.string().max(500).optional().describe('Key presses in SendKeys notation: "{ENTER}", "^c" (Ctrl+C), "%{F4}" (Alt+F4), "+{TAB}" (Shift+Tab).'),
  }).strict().refine((i) => Boolean(i.text) !== Boolean(i.keys), "give either text or keys");
  const keyboard: Tool<z.infer<typeof keyInput>> = {
    name: "keyboard",
    description: "Type text or press keys in the window that has focus (use focus_window first).",
    risk: "consequential",
    input: keyInput,
    async run({ text, keys }, ctx) {
      const { script, pieces } = keysScript(text ? sendKeysLiteral(text) : keys!, { selfRoot: opts.selfRoot, settle: !text });
      return starts(ctx, () => hands.at(async () => {
        await run(exec, script, ctx.signal, 30_000 + (text ? 0 : pieces * 300));
        return text ? `Typed ${text.length} characters.` : `Pressed ${keys}.`;
      }));
    },
  };

  // The picture the model last looked at is smaller than the screen: this maps its pixels back (ADR-0023).
  let shot: { left: number; top: number; scale: number } | undefined;

  const mouseInput = z.object({
    x: z.number().int().min(0).max(20_000),
    y: z.number().int().min(0).max(20_000),
    action: z.enum(["move", "click", "double_click", "right_click"]),
    space: z.enum(["screen", "image"]).optional().describe('"screen" (default): real screen pixels, as screen_read reports them. "image": pixels of the last screenshot picture you were shown.'),
  }).strict();
  const mouse: Tool<z.infer<typeof mouseInput>> = {
    name: "mouse",
    description: "Move the mouse to a point and optionally click there. Prefer screen_act, which clicks a control by its name; use this for things that have no name.",
    risk: "consequential",
    riskFor: (i): Risk => (i.action === "move" ? "reversible" : "consequential"),
    input: mouseInput,
    run: ({ x, y, action, space }, ctx) => starts(ctx, async () => {
      if (space === "image" && !shot) throw new Error('No screenshot picture has been shown in this session; take a screenshot first or use space "screen".');
      const px = space === "image" && shot ? Math.round(shot.left + x * shot.scale) : x;
      const py = space === "image" && shot ? Math.round(shot.top + y * shot.scale) : y;
      const clicks = { move: "", click: press(2, 4), double_click: press(2, 4) + press(2, 4), right_click: press(8, 16) }[action];
      const go = `[void][Impex.M]::SetCursorPos(${px},${py});`;
      if (action === "move") await run(exec, `${DPI_AWARE}${MOUSE_TYPE}${go}`, ctx.signal);
      else await hands.at(() => run(exec, `${DPI_AWARE}${MOUSE_TYPE}${look}${go}LookAt ${px} ${py};${clicks}`, ctx.signal));
      return `${action} at (${px}, ${py}).`;
    }),
  };

  const MAX_VIEW = 1280; // widest picture sent to the model; larger screens are scaled down
  const screenshot: Tool<z.infer<typeof none>> = {
    name: "screenshot",
    description:
      "Take a picture of the whole screen. It is saved as a PNG file; when the model answering can see images you are also shown it. " +
      "To read text and find buttons, screen_read is faster and exact; use a screenshot for things that have no names (pictures, canvases, games).",
    risk: "read_only",
    untrustedOutput: true, // what is on screen includes web pages and documents
    input: none,
    async run(_i, ctx): Promise<string | ToolOutput> {
      fs.mkdirSync(opts.shotsDir, { recursive: true });
      const stamp = now();
      const file = path.join(opts.shotsDir, `screen-${stamp}.png`);
      const view = path.join(opts.shotsDir, `screen-${stamp}.jpg`);
      const see = opts.canSee?.() ?? false;
      const out = await run(
        exec,
        `${DPI_AWARE}Add-Type -AssemblyName System.Windows.Forms,System.Drawing;$b=[System.Windows.Forms.SystemInformation]::VirtualScreen;` +
          "$bmp=New-Object System.Drawing.Bitmap $b.Width,$b.Height;$g=[System.Drawing.Graphics]::FromImage($bmp);" +
          `$g.CopyFromScreen($b.Left,$b.Top,0,0,$bmp.Size);$bmp.Save(${psQuote(file)},[System.Drawing.Imaging.ImageFormat]::Png);$g.Dispose();` +
          (see
            ? `$k=[Math]::Min(1.0, ${MAX_VIEW} / $b.Width);$w=[int]($b.Width*$k);$h=[int]($b.Height*$k);$s=New-Object System.Drawing.Bitmap $bmp,$w,$h;` +
              "$enc=[System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' };" +
              "$ep=New-Object System.Drawing.Imaging.EncoderParameters 1;$ep.Param[0]=New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality, [long]70);" +
              `$s.Save(${psQuote(view)},$enc,$ep);$s.Dispose();`
            : "$w=$b.Width;$h=$b.Height;") +
          '$bmp.Dispose();"$($b.Width)x$($b.Height) $($b.Left) $($b.Top) $($w)x$($h)"',
        ctx.signal,
      );
      const [size = "", left = "0", top = "0", viewSize = ""] = out.split(/\s+/);
      if (!see || !fs.existsSync(view)) return `Saved ${file} (${size}). The model answering cannot see pictures: use screen_read to read what is on screen.`;
      const data = fs.readFileSync(view).toString("base64");
      fs.rmSync(view, { force: true });
      const screenWidth = Number(size.split("x")[0]) || 1;
      const viewWidth = Number(viewSize.split("x")[0]) || screenWidth;
      shot = { left: Number(left) || 0, top: Number(top) || 0, scale: screenWidth / viewWidth };
      return {
        text: `Saved ${file} (${size}). The attached picture is the screen at ${viewSize}. To click something you see in it, call mouse with space "image" and the picture's pixel coordinates.`,
        images: [{ mediaType: "image/jpeg", data }],
      };
    },
  };

  const readScreenInput = z.object({
    window: z.string().min(1).max(200).optional().describe("Part of the window's title (see list_windows). Default: the window in front, which is often IMPEX's own chat window."),
  }).strict();
  const MAX_CONTROLS = 150;
  const screenRead: Tool<z.infer<typeof readScreenInput>> = {
    name: "screen_read",
    description:
      "Read a window as text: its buttons, fields, links, menus and labels, each with its name, position and (for fields) current text. " +
      "This is how you see an app without a picture. Do it before acting and again afterwards to confirm the result.",
    risk: "read_only",
    untrustedOutput: true, // window contents come from web pages and documents
    input: readScreenInput,
    async run({ window }, ctx) {
      return renderScreen(await run(exec, screenReadScript(window, MAX_CONTROLS), ctx.signal, 45_000), MAX_CONTROLS);
    },
  };

  const actInput = z.object({
    window: z.string().min(1).max(200).optional().describe("Part of the window's title. Default: the window in front."),
    action: z.enum(["click", "set_text", "focus"]),
    name: z.string().min(1).max(200).describe("The control's name as screen_read shows it (or part of it)."),
    kind: z.string().regex(/^[A-Za-z]{2,20}$/).optional().describe('Only controls of this kind, e.g. "Button", "Edit", "Hyperlink", "MenuItem".'),
    nth: z.number().int().min(1).max(50).optional().describe("Which one, when several controls share the name (1 = first)."),
    text: z.string().max(5000).optional().describe("set_text: the text to put in the field (replaces what is there)."),
  }).strict().refine((i) => i.action !== "set_text" || i.text !== undefined, "set_text needs text");
  const screenAct: Tool<z.infer<typeof actInput>> = {
    name: "screen_act",
    description: "Operate one control in a window by its name: click a button, link or menu item, tick a box, or replace the text of a field. More reliable than clicking by position.",
    risk: "consequential",
    riskFor: (i): Risk => (i.action === "focus" ? "reversible" : "consequential"),
    untrustedOutput: true,
    input: actInput,
    run: (i, ctx) => {
      const long = psQuote(i.text ?? "").length > 800; // the command line is too short for it and the script
      const act = { action: i.action, name: i.name, ...(i.window ? { window: i.window } : {}), ...(i.kind ? { kind: i.kind } : {}), ...(i.nth ? { nth: i.nth } : {}), ...(i.text !== undefined ? { text: i.text } : {}), ...(long ? { textIn: "SCREEN_TEXT" } : {}) };
      return starts(ctx, () => hands.at(() => run(exec, screenActScript(act, look), ctx.signal, 45_000, long ? { SCREEN_TEXT: i.text! } : undefined)));
    },
  };

  const speakInput = z.object({ text: z.string().min(1).max(1500).describe("What to say, in plain words.") }).strict();
  const speak: Tool<z.infer<typeof speakInput>> = {
    name: "speak",
    description: "Say something out loud through the PC's speakers (for when Michael asked to be told aloud, or is not looking at the screen).",
    risk: "reversible",
    input: speakInput,
    async run({ text }, ctx) {
      await run(exec, speakScript(text), ctx.signal, 120_000);
      return `Said aloud (${text.length} characters).`;
    },
  };

  const clipInput = z.object({ action: z.enum(["read", "write"]), text: z.string().max(100_000).optional() }).strict().refine((i) => i.action !== "write" || i.text !== undefined, "write needs text");
  const clipboard: Tool<z.infer<typeof clipInput>> = {
    name: "clipboard",
    description: "Read the text on the Windows clipboard, or put text on it for Michael to paste.",
    risk: "reversible",
    untrustedOutput: true, // whatever was copied last, from anywhere
    input: clipInput,
    async run({ action, text }, ctx) {
      if (action === "write") {
        await run(exec, `Set-Clipboard -Value ${psQuote(text ?? "")}`, ctx.signal);
        return `Put ${text?.length ?? 0} characters on the clipboard.`;
      }
      const out = await run(exec, "Get-Clipboard -Raw", ctx.signal);
      return out ? out.slice(0, 20_000) : "The clipboard holds no text.";
    },
  };

  const sysInfo: Tool<z.infer<typeof none>> = {
    name: "system_info",
    description: desktop
      ? "This PC at a glance: Windows version, uptime, processor load, memory, free disk space, battery and network."
      : mac ? "This Mac at a glance: macOS version, uptime, load, processor, memory, free disk space, battery and network."
      : "This server at a glance: Linux version, uptime, processor load, memory, free disk space and network.",
    risk: "read_only",
    input: none,
    async run(_i, ctx) {
      return run(exec, desktop ? SYSTEM_INFO : mac ? MAC_SYSTEM_INFO : LINUX_SYSTEM_INFO, ctx.signal, 45_000);
    },
  };

  const findInput = z.object({
    folder: z.string().min(1).max(500).describe("Where to look (searched with its subfolders)."),
    name: z.string().max(200).optional().describe('Part of the file name, or a pattern with * (e.g. "*.pdf", "invoice").'),
    contains: z.string().min(2).max(200).optional().describe("Only text files containing these words (slower)."),
    max_results: z.number().int().min(1).max(200).optional(),
  }).strict().refine((i) => Boolean(i.name) || Boolean(i.contains), "give name or contains");
  const findFiles: Tool<z.infer<typeof findInput>> = {
    name: "find_files",
    description: `Find files on ${where} by name and, optionally, by words inside them. Returns paths with size and date, newest first.`,
    risk: "read_only",
    untrustedOutput: true, // in the places where others' text lands; Michael's own folders are his
    untrustedFor: (i) => thirdPartyPlace(path.resolve(i.folder)),
    input: findInput,
    async run({ folder, name, contains, max_results }, ctx) {
      return findFilesIn(path.resolve(folder), { ...(name ? { name } : {}), ...(contains ? { contains } : {}), max: max_results ?? 40, signal: ctx.signal, now });
    },
  };

  // Off Windows there is no desktop to operate: only the tools that work headless (ADR-0018).
  const all = desktop
    ? [runCommand, readFile, writeFile, listDir, findFiles, openApp, listWindows, focusWindow, screenRead, screenAct, keyboard, mouse, screenshot, clipboard, speak, sysInfo]
    : [runCommand, readFile, writeFile, listDir, findFiles, sysInfo];
  return all.map((t) => ({ ...t, group: PC_GROUP }));
}

/** Tools in the PC group that are harmless to run without asking. */
export const PC_GRANTED = ["speak"] as const;

const DPI_AWARE = "Add-Type -Name D -Namespace ImpexDpi -MemberDefinition '[DllImport(\"user32.dll\")] public static extern bool SetProcessDPIAware();';[void][ImpexDpi.D]::SetProcessDPIAware();";

function speakScript(text: string): string {
  const plain = text.replace(/https?:\/\/\S+/g, " link ").replace(/[*_`#>|~]/g, "").replace(/\s+/g, " ").trim();
  return `Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.Speak(${psQuote(plain)}); $s.Dispose()`;
}

const SYSTEM_INFO =
  "$os = Get-CimInstance Win32_OperatingSystem; $cpu = Get-CimInstance Win32_Processor | Select-Object -First 1;" +
  "\"Windows: $($os.Caption) $($os.Version)\"; \"Computer: $env:COMPUTERNAME, user $env:USERNAME\";" +
  "$up = (Get-Date) - $os.LastBootUpTime; \"Up for: $([int]$up.TotalDays) days $($up.Hours) hours\";" +
  "\"Processor: $($cpu.Name.Trim()), load $($cpu.LoadPercentage)%\";" +
  "\"Memory: $([math]::Round(($os.TotalVisibleMemorySize - $os.FreePhysicalMemory) / 1MB, 1)) of $([math]::Round($os.TotalVisibleMemorySize / 1MB, 1)) GB in use\";" +
  "Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object { \"Disk $($_.DeviceID) $([math]::Round($_.FreeSpace / 1GB, 1)) GB free of $([math]::Round($_.Size / 1GB, 1)) GB\" };" +
  "$bat = Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1; if ($bat) { \"Battery: $($bat.EstimatedChargeRemaining)%$(if ($bat.BatteryStatus -eq 2) { ', charging' } else { '' })\" } else { 'Battery: none (desktop PC)' };" +
  "$ip = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -notmatch '^(127|169\\.254)\\.' } | Select-Object -First 1; \"Network: $(if ($ip) { \"$($ip.InterfaceAlias) $($ip.IPAddress)\" } else { 'not connected' })\"";

const MAC_SYSTEM_INFO = [
  'echo "macOS $(sw_vers -productVersion), $(uname -m)"',
  'echo "Computer: $(scutil --get ComputerName 2>/dev/null || hostname), user $(id -un)"',
  'echo "$(uptime | sed "s/^ *//")"',
  'echo "Processor: $(sysctl -n machdep.cpu.brand_string), $(sysctl -n hw.ncpu) cores"',
  "echo \"Memory: $(($(sysctl -n hw.memsize) / 1073741824)) GB, $(memory_pressure -Q 2>/dev/null | awk '/free percentage/ { print $NF }') free\"",
  "df -h / | awk 'NR == 2 { print \"Disk: \" $4 \" free of \" $2 }'",
  "pmset -g batt | awk -F'\\t' 'NR == 2 { print \"Battery: \" $2 }'",
  'echo "Network: $(ipconfig getifaddr "$(route -n get default 2>/dev/null | awk "/interface:/ { print \\$2 }")" 2>/dev/null || echo "not connected")"',
].join("\n");

const LINUX_SYSTEM_INFO = [
  '. /etc/os-release 2>/dev/null; echo "Linux: ${PRETTY_NAME:-$(uname -s)}, kernel $(uname -r)"',
  'echo "Computer: $(hostname), user $(id -un)"',
  'echo "Up for: $(uptime -p 2>/dev/null | sed "s/^up //")"',
  'echo "Processor: $(nproc) cores, load $(cut -d" " -f1-3 /proc/loadavg)"',
  "free -m | awk '/^Mem:/ { printf \"Memory: %.1f of %.1f GB in use\\n\", $3 / 1024, $2 / 1024 }'",
  "df -h -x tmpfs -x devtmpfs -x squashfs -x overlay 2>/dev/null | awk 'NR > 1 { print \"Disk \" $6 \" \" $4 \" free of \" $2 }'",
  'echo "Network: $(hostname -I 2>/dev/null | cut -d" " -f1)"',
].join("\n");

const SKIP_DIRS = new Set(["node_modules", ".git", "$recycle.bin", "system volume information", "appdata", "windows", "programdata"]);
/** What Linux only pretends to have as files: its processes and its devices. A search from above leaves them out (E-1767); one that starts inside does not. */
export const PRETEND_FILES: ReadonlySet<string> = new Set(["/proc", "/sys"]);

/** A file-name pattern with * as a wildcard; plain text means "contains". */
function nameMatcher(pattern: string): (name: string) => boolean {
  const wanted = pattern.toLowerCase(), fits = starMatcher(wanted);
  return wanted.includes("*") ? (n) => fits(n.toLowerCase()) : (n) => n.toLowerCase().includes(wanted);
}

export async function findFilesIn(
  root: string,
  o: { name?: string; contains?: string; max: number; signal: AbortSignal; now: () => number; maxMs?: number },
): Promise<string> {
  const started = o.now();
  const matches = o.name ? nameMatcher(o.name) : () => true;
  const needle = o.contains?.toLowerCase();
  const hits: Array<{ file: string; size: number; mtime: number; line?: string }> = [];
  let scanned = 0;
  const odd: string[] = []; // the folder of each
  let stopped = "";
  const queue: Array<{ dir: string; depth: number }> = [{ dir: root, depth: 0 }];
  mustBeFolder(root, { marked: true });
  const wanted = needle || o.name?.includes("*") ? undefined : o.name; // a name in plain words: what comes closest is worth naming
  const others = new Map<string, string>();
  const turn = inTurns(o.signal);
  while (queue.length && !stopped) {
    const { dir, depth } = queue.shift()!;
    let entries: fs.Dirent[];
    try {
      entries = readdirChecked(dir); // the folder that was opened is checked: a search from above does not go into IMPEX's state (E-11)
    } catch {
      continue; // no permission, or off limits: skip the folder
    }
    for (const e of entries) {
      await turn();
      if (o.now() - started > (o.maxMs ?? 15_000)) stopped = "the time limit";
      else if (hits.length >= o.max * 5) stopped = "enough matches";
      if (stopped) break;
      const full = path.join(dir, e.name);
      if (oddName(dir, e.name)) { odd.push(dir); continue; }
      if (e.isDirectory()) {
        if (depth < 8 && !SKIP_DIRS.has(e.name.toLowerCase()) && !e.name.startsWith(".") && !PRETEND_FILES.has(full)) queue.push({ dir: full, depth: depth + 1 });
        continue;
      }
      if (!e.isFile()) continue;
      if (!matches(e.name)) { if (wanted && !hits.length && others.size < 100_000 && !others.has(e.name)) others.set(e.name, full); continue; }
      scanned++;
      let st: fs.Stats;
      try {
        st = fs.statSync(full);
      } catch {
        continue;
      }
      if (!needle) {
        hits.push({ file: full, size: st.size, mtime: st.mtimeMs });
        continue;
      }
      if (st.size > 2_000_000 || isSensitivePath(full)) continue; // big or secret files are not opened
      try {
        const { data, more } = startChecked(full, 2_000_000);
        if (more || data.includes(0)) continue; // it holds more than it says, or it is binary
        const text = data.toString("utf8");
        const at = text.toLowerCase().indexOf(needle);
        if (at < 0) continue;
        const line = text.slice(Math.max(0, text.lastIndexOf("\n", at) + 1), at + 160).split("\n")[0]!.trim().slice(0, 160);
        hits.push({ file: full, size: st.size, mtime: st.mtimeMs, line });
      } catch {
        // unreadable: skip
      }
    }
  }
  const places = [...new Set(odd)];
  const left = odd.length ? `\n[${odd.length} ${odd.length === 1 ? "entry was" : "entries were"} not looked at in ${places.slice(0, 3).join(", ")}${places.length > 3 ? ` and ${places.length - 3} more folders` : ""}: ${ODD_NAME}.]` : "";
  if (hits.length === 0) {
    const near = wanted ? closestNames(wanted, [...others.keys()]).map((n) => others.get(n)!).filter((f) => !isSensitivePath(f)) : [];
    const late = stopped === "the time limit" ? " before the time limit; try a smaller folder" : "";
    return near.length ? `Nothing is called “${wanted}” in ${root}${late}. The closest names: ${near.join(", ")}${left}` : `Nothing found in ${root}${late}.${left}`;
  }
  hits.sort((a, b) => b.mtime - a.mtime);
  const lines = hits.slice(0, o.max).map((h) => `${h.file} (${h.size} bytes, ${new Date(h.mtime).toISOString().slice(0, 10)})${h.line ? `\n   ${h.line}` : ""}`);
  const more = hits.length > o.max ? `\n[${hits.length - o.max} more matches not shown]` : "";
  return `${lines.join("\n")}${more}${stopped === "the time limit" ? "\n[stopped at the time limit: there may be more]" : ""}\n(${scanned} files checked)${left}`;
}
