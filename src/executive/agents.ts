// Agent adapters of the IMPEX Executive Controller: GPT (executive) and Codex (auditor) through the official Codex CLI
// signed in with ChatGPT, Claude (engineer) through Claude Code's print mode, OpenCode through its CLI, and the
// ProcessSupervisor that runs them. Every process is started from a fixed argv with `shell: false`; the prompt goes
// in on stdin; nothing a model wrote is ever turned into a command. Children get an allow-listed environment, so an
// API key in the parent can never switch a subscription login to paid API billing.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Party } from "./protocol.ts";

export interface RunSpec {
  cmd: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  stdin?: string;
  timeoutMs: number;
}
export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  durationMs: number;
}
export type Runner = (spec: RunSpec, signal?: AbortSignal) => Promise<RunResult>;

// Only what a CLI needs to find its own install, its own sign-in and a temp folder. Everything else, API keys and
// IMPEX's own settings included, stays out of child processes.
const ENV_ALLOW = new Set([
  "PATH", "PATHEXT", "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC", "HOME", "USERPROFILE", "HOMEDRIVE", "HOMEPATH",
  "APPDATA", "LOCALAPPDATA", "PROGRAMDATA", "PROGRAMFILES", "PROGRAMFILES(X86)", "PROGRAMW6432", "COMMONPROGRAMFILES",
  "TEMP", "TMP", "TMPDIR", "USERNAME", "USER", "LOGNAME", "LANG", "LC_ALL", "TERM", "NUMBER_OF_PROCESSORS",
  "PROCESSOR_ARCHITECTURE", "OS", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME", "CODEX_HOME",
  "SHELL", "NODE_OPTIONS_SAFE",
]);
const ENV_NEVER = /(API_?KEY|TOKEN|SECRET|PASSWORD|PASSPHRASE|CREDENTIAL|AUTH)/i;

/** The environment a child CLI gets: allow-listed names only, never anything that looks like a secret. */
export function childEnv(base: NodeJS.ProcessEnv = process.env, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(base)) {
    if (v !== undefined && ENV_ALLOW.has(k.toUpperCase()) && !ENV_NEVER.test(k)) out[k] = v;
  }
  for (const [k, v] of Object.entries(extra)) if (!ENV_NEVER.test(k)) out[k] = v;
  return out;
}

const MAX_OUT = 2_000_000;

/** The real ProcessSupervisor: below-normal priority, a hard timeout that ends the whole process tree, capped output. */
export const spawnRunner: Runner = (spec, signal) => new Promise((resolve) => {
  const started = Date.now();
  const child = spawn(spec.cmd, spec.args, { cwd: spec.cwd, env: spec.env, shell: false, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  if (child.pid) {
    try {
      os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
    } catch {
      // Not allowed on this system; the run still goes ahead.
    }
  }
  let stdout = "";
  let stderr = "";
  let timedOut = false;
  child.stdout.on("data", (d: Buffer) => { stdout = (stdout + d.toString("utf8")).slice(-MAX_OUT); });
  child.stderr.on("data", (d: Buffer) => { stderr = (stderr + d.toString("utf8")).slice(-MAX_OUT); });
  const kill = () => {
    if (child.pid && process.platform === "win32") spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { shell: false, windowsHide: true });
    else child.kill("SIGKILL");
  };
  const timer = setTimeout(() => { timedOut = true; kill(); }, spec.timeoutMs);
  const onAbort = () => kill();
  signal?.addEventListener("abort", onAbort, { once: true });
  child.on("error", (error) => { stderr += `\n${error.message}`; });
  child.on("close", (code) => {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
    resolve({ code, stdout, stderr, timedOut, durationMs: Date.now() - started });
  });
  child.stdin.on("error", () => { /* the child closed stdin early; its output says why */ });
  child.stdin.end(spec.stdin ?? "");
});

// ------------------------------------------------------------------ results

export type AskResult =
  | { ok: true; text: string; sessionId?: string; durationMs: number }
  | { ok: false; kind: "usage_limit" | "signed_out" | "failed" | "timeout" | "unavailable" | "billing_refused"; error: string; restUntil?: Date; sessionId?: string; durationMs: number };

const LIMIT = /(usage limit|rate limit|too many requests|\b429\b|quota|limit reached|limit exceeded|out of (credits|messages)|credit_balance_exhausted|hit your [\w -]{0,24}limit|\b(\d+-hour|weekly|daily|session|opus|sonnet) limit\b|\blimit\b[^\n]{0,40}\bresets?\b)/i;

/** The CLI's own sign-in is gone (expired, logged out): only the owner can sign in again, so it is a rest, not a failure. */
export const SIGNED_OUT = /(failed to authenticate|not (logged|signed) in|(log|sign) ?in again|run `?(claude|codex) (auth )?login|login (has )?expired|session (has )?expired|reached its time limit and cannot be renewed|oauth token (has )?(expired|been revoked))/i;

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** Minutes east of UTC that `zone` is at `at` (undefined for an unknown zone). */
function zoneOffsetMin(zone: string, at: Date): number | undefined {
  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" })
      .formatToParts(at).map((p) => [p.type, p.value]));
    const asUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour) % 24, Number(parts.minute));
    return Math.round((asUtc - Math.floor(at.getTime() / 60_000) * 60_000) / 60_000);
  } catch {
    return undefined;
  }
}

/** "resets 10pm (America/New_York)", "resets Dec 7, 6:30pm (Europe/Paris)": the next such moment after `now`. */
function resetsAt(text: string, now: Date): Date | undefined {
  const m = /resets?\s+(?:at\s+|on\s+)?(?:([a-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(?:at\s+)?)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b(?:\s*\(([A-Za-z_]+(?:\/[A-Za-z_+-]+)+|UTC)\))?/i.exec(text);
  if (!m) return undefined;
  const month = m[1] ? MONTHS.indexOf(m[1].toLowerCase()) : -1;
  if (m[1] && month < 0) return undefined;
  const hour = (Number(m[3]) % 12) + (m[5]!.toLowerCase() === "pm" ? 12 : 0);
  const minute = Number(m[4] ?? 0);
  const zone = m[6];
  // Wall-clock fields of `now` in the zone (or in this machine's own zone when none is named).
  const offsetNow = zone ? zoneOffsetMin(zone, now) : -now.getTimezoneOffset();
  if (offsetNow === undefined) return undefined;
  const wall = new Date(now.getTime() + offsetNow * 60_000);
  const toUtc = (y: number, mo: number, d: number): Date => {
    const guess = Date.UTC(y, mo, d, hour, minute);
    const off = zone ? zoneOffsetMin(zone, new Date(guess - offsetNow * 60_000)) ?? offsetNow : -new Date(guess - offsetNow * 60_000).getTimezoneOffset();
    return new Date(guess - off * 60_000);
  };
  const y = wall.getUTCFullYear();
  if (month >= 0) {
    let t = toUtc(y, month, Number(m[2]));
    if (t.getTime() <= now.getTime()) t = toUtc(y + 1, month, Number(m[2]));
    return t;
  }
  let t = toUtc(y, wall.getUTCMonth(), wall.getUTCDate());
  if (t.getTime() <= now.getTime()) t = toUtc(y, wall.getUTCMonth(), wall.getUTCDate() + 1);
  return t;
}

/** "try again at 3:15 PM", "in 2 hours", "in 45 minutes": when a resting provider may be asked again. */
export function restUntil(text: string, now: Date, fallbackMin = 60): Date {
  const resets = resetsAt(text, now);
  if (resets) return resets;
  const rel = /in (\d+)\s*(second|minute|min|hour|hr|day)s?/i.exec(text);
  if (rel) {
    const n = Number(rel[1]);
    const unit = rel[2]!.toLowerCase();
    const ms = unit.startsWith("s") ? 1_000 : unit.startsWith("m") ? 60_000 : unit.startsWith("h") ? 3_600_000 : 86_400_000;
    return new Date(now.getTime() + Math.max(60_000, n * ms));
  }
  const at = /at (\d{1,2}):(\d{2})\s*(am|pm)?/i.exec(text);
  if (at) {
    let h = Number(at[1]) % 12;
    if ((at[3] ?? "").toLowerCase() === "pm") h += 12;
    else if (!at[3]) h = Number(at[1]);
    const t = new Date(now);
    t.setHours(h, Number(at[2]), 0, 0);
    if (t.getTime() <= now.getTime()) t.setDate(t.getDate() + 1);
    return t;
  }
  return new Date(now.getTime() + fallbackMin * 60_000);
}

function failure(result: RunResult, now: Date, sessionId?: string): AskResult {
  const text = `${result.stderr}\n${result.stdout}`.slice(-4000);
  if (result.timedOut) return { ok: false, kind: "timeout", error: "timed out", durationMs: result.durationMs, ...(sessionId ? { sessionId } : {}) };
  if (SIGNED_OUT.test(text)) return { ok: false, kind: "signed_out", error: lastLine(text), durationMs: result.durationMs, ...(sessionId ? { sessionId } : {}) };
  if (LIMIT.test(text)) return { ok: false, kind: "usage_limit", error: lastLine(text), restUntil: restUntil(text, now), durationMs: result.durationMs, ...(sessionId ? { sessionId } : {}) };
  if (/ENOENT|not recognized|cannot find|access is denied/i.test(text)) return { ok: false, kind: "unavailable", error: lastLine(text), durationMs: result.durationMs };
  return { ok: false, kind: "failed", error: lastLine(text), durationMs: result.durationMs, ...(sessionId ? { sessionId } : {}) };
}

function lastLine(text: string): string {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return (lines.slice(-3).join(" | ") || "no output").slice(0, 600);
}

export interface AskOptions {
  cwd: string;
  prompt: string;
  /** The answer's JSON Schema; without one the answer is plain text. */
  schema?: Record<string, unknown>;
  /** Resume this conversation instead of starting one. */
  sessionId?: string;
  timeoutMs: number;
  /** Where the call's schema and answer files go. */
  scratch: (name: string) => string;
  now: () => Date;
  signal?: AbortSignal;
  /** Claude Code only: this call's model (else the configured one). */
  model?: string;
  /** Claude Code only: this call's tool list (else the configured one), e.g. read-only tools for planning. */
  tools?: string[];
  /** Claude Code only: this call's effort (else the configured one), e.g. the lowest that works for a plan. */
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
}

/** Read-only tools for a planning call: it reads the code and git history, it never edits or runs anything else. */
export const PLAN_TOOLS = ["Read", "Grep", "Glob", "Bash(git log:*)", "Bash(git diff:*)", "Bash(git show:*)", "Bash(git status:*)"];

/** A refusal of the model itself (unknown name, no access), as opposed to a usage limit or an ordinary failure. */
export function modelRefused(error: string): boolean {
  return /\bmodel\b[^\n]{0,80}\b(not found|not available|unavailable|unknown|invalid|not supported|does not exist|no access|not allowed|not permitted)\b|\b(invalid|unknown|unsupported) model\b|access to (this|the) model/i.test(error);
}

export interface AgentPort {
  readonly party: Party;
  readonly label: string;
  /** Can it be called at $0 right now? (installed, signed in with a subscription, not an API key) */
  probe(): Promise<{ ok: boolean; detail: string }>;
  ask(options: AskOptions): Promise<AskResult>;
}

// ------------------------------------------------------------------ Codex CLI (GPT executive and Codex auditor)

export interface CodexConfig {
  /** argv prefix that starts the Codex CLI, e.g. [node, ".../@openai/codex/bin/codex.js"]. */
  command: string[];
  model?: string;
  /** read-only for the executive and the auditor: neither edits files. */
  sandbox: "read-only";
  /** A plain question and a plain answer (ADR-0356): no saved session, none of the owner's Codex settings, and none of its tools for files, commands, connected apps, memories or browsing. */
  textOnly?: boolean;
}

/**
 * Codex features switched off for a plain question. Read-only is not enough there: the sandbox may still read any file, and
 * `apps` and `memories` reach what the owner connected to ChatGPT. Checked against codex-cli 0.169.1 on 2026-12-22: asked to
 * read a file in its own folder, it answered that it cannot.
 */
export const CODEX_TEXT_ONLY_OFF = ["shell_tool", "unified_exec", "apps", "plugins", "remote_plugin", "browser_use", "browser_use_external", "computer_use", "in_app_browser", "image_generation", "multi_agent", "goals", "memories", "hooks", "view_image", "skill_search"] as const;

/** Where the official Codex CLI is on this computer (the folder the owner installed it in), as the start of a command. */
export function codexCommand(home: string = os.homedir()): string[] {
  const js = path.join(home, "impex-tools", "codex", "node_modules", "@openai", "codex", "bin", "codex.js");
  return fs.existsSync(js) ? [process.execPath, js] : [];
}

/** The thread id from `codex exec --json` output (the `thread.started` event). */
export function codexThreadId(jsonl: string): string | undefined {
  for (const line of jsonl.split(/\r?\n/)) {
    if (!line.startsWith("{")) continue;
    try {
      const event = JSON.parse(line) as { type?: string; thread_id?: string; session_id?: string };
      if (event.type === "thread.started") return event.thread_id ?? event.session_id;
    } catch {
      // Not an event line.
    }
  }
  return undefined;
}

export class CodexAgent implements AgentPort {
  readonly party: Party;
  readonly label: string;
  private readonly config: CodexConfig;
  private readonly run: Runner;
  private readonly env: NodeJS.ProcessEnv;
  constructor(party: "gpt" | "codex", config: CodexConfig, run: Runner = spawnRunner, env = childEnv()) {
    this.party = party;
    this.label = party === "gpt" ? "GPT executive (Codex CLI, ChatGPT sign-in)" : "Codex auditor (Codex CLI, ChatGPT sign-in)";
    this.config = config;
    this.run = run;
    this.env = env;
  }
  private argv(rest: string[]): { cmd: string; args: string[] } {
    const [cmd, ...pre] = this.config.command;
    if (!cmd) throw new Error("Codex CLI command is not configured");
    return { cmd, args: [...pre, ...rest] };
  }
  async probe(): Promise<{ ok: boolean; detail: string }> {
    if (!this.config.command.length) return { ok: false, detail: "Codex CLI not configured" };
    const { cmd, args } = this.argv(["login", "status"]);
    const r = await this.run({ cmd, args, cwd: os.tmpdir(), env: this.env, timeoutMs: 60_000 });
    const out = `${r.stdout}\n${r.stderr}`.trim();
    // Only a ChatGPT sign-in is covered by the plan; an API key bills the OpenAI Platform account.
    if (/api key/i.test(out)) return { ok: false, detail: "Codex is signed in with an API key (paid API billing): refused" };
    if (r.code === 0 && /chatgpt/i.test(out)) return { ok: true, detail: lastLine(out) };
    return { ok: false, detail: lastLine(out) };
  }
  async ask(o: AskOptions): Promise<AskResult> {
    const id = crypto.randomBytes(4).toString("hex");
    const schemaFile = o.scratch(`${this.party}-${id}.schema.json`);
    const outFile = o.scratch(`${this.party}-${id}.answer.json`);
    if (o.schema) fs.writeFileSync(schemaFile, JSON.stringify(o.schema));
    // Checked against codex-cli 0.169.1 `exec --help` and `exec resume --help`: the sandbox is an option of `exec`
    // itself (given before `resume`); the output options belong to whichever command runs; `-` reads the prompt from stdin.
    const flags = ["--json", "--skip-git-repo-check", ...(o.schema ? ["--output-schema", schemaFile] : []), "-o", outFile,
      ...(this.config.textOnly ? ["--ephemeral", "--ignore-user-config", "--ignore-rules", "-c", 'web_search="disabled"', ...CODEX_TEXT_ONLY_OFF.flatMap((f) => ["--disable", f])] : []), ...(this.config.model ? ["-m", this.config.model] : [])];
    const sandbox = ["--sandbox", this.config.sandbox];
    const rest = o.sessionId ? ["exec", ...sandbox, "resume", ...flags, o.sessionId, "-"] : ["exec", ...sandbox, ...flags, "-"];
    const { cmd, args } = this.argv(rest);
    const r = await this.run({ cmd, args, cwd: o.cwd, env: this.env, stdin: o.prompt, timeoutMs: o.timeoutMs }, o.signal);
    const sessionId = codexThreadId(r.stdout) ?? o.sessionId;
    const answer = fs.existsSync(outFile) ? fs.readFileSync(outFile, "utf8") : "";
    if (r.code !== 0 || !answer.trim()) return failure(r, o.now(), sessionId);
    return { ok: true, text: answer, durationMs: r.durationMs, ...(sessionId ? { sessionId } : {}) };
  }
}

// ------------------------------------------------------------------ Claude Code (engineer)

export interface ClaudeConfig {
  command: string[];
  model?: string;
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
  /** Tools Claude may use without asking, in Claude Code's own syntax. Git push, deploys and installs are not here. */
  allowedTools: string[];
}

export const DEFAULT_CLAUDE_TOOLS = [
  "Read", "Edit", "Write", "Glob", "Grep",
  "Bash(npm test:*)", "Bash(npm run typecheck)", "Bash(npm run check)", "Bash(node --import ./test/temp-sandbox.ts --test:*)",
  "Bash(git status:*)", "Bash(git diff:*)", "Bash(git log:*)", "Bash(git add:*)", "Bash(git commit:*)",
];

/** Claude Code's `--output-format json` result: the structured answer, else the text result. */
export function claudeAnswer(stdout: string): { text?: string; sessionId?: string; isError: boolean } {
  const start = stdout.indexOf("{");
  if (start < 0) return { isError: true };
  try {
    const r = JSON.parse(stdout.slice(start)) as { result?: string; structured_output?: unknown; session_id?: string; is_error?: boolean };
    const text = r.structured_output !== undefined ? JSON.stringify(r.structured_output) : r.result;
    return { ...(text !== undefined ? { text } : {}), ...(r.session_id ? { sessionId: r.session_id } : {}), isError: Boolean(r.is_error) };
  } catch {
    return { isError: true };
  }
}

export class ClaudeAgent implements AgentPort {
  readonly party: Party = "claude";
  readonly label = "Claude engineer (Claude Code, subscription sign-in)";
  private readonly config: ClaudeConfig;
  private readonly run: Runner;
  private readonly env: NodeJS.ProcessEnv;
  constructor(config: ClaudeConfig, run: Runner = spawnRunner, env = childEnv()) {
    this.config = config;
    this.run = run;
    this.env = env;
  }
  async probe(): Promise<{ ok: boolean; detail: string }> {
    const [cmd, ...pre] = this.config.command;
    if (!cmd) return { ok: false, detail: "Claude Code not configured" };
    const r = await this.run({ cmd, args: [...pre, "--version"], cwd: os.tmpdir(), env: this.env, timeoutMs: 60_000 });
    return { ok: r.code === 0, detail: lastLine(`${r.stdout}\n${r.stderr}`) };
  }
  async ask(o: AskOptions): Promise<AskResult> {
    const [cmd, ...pre] = this.config.command;
    if (!cmd) return { ok: false, kind: "unavailable", error: "Claude Code not configured", durationMs: 0 };
    const session = o.sessionId ? ["--resume", o.sessionId] : ["--session-id", crypto.randomUUID()];
    const args = [...pre, "-p", "--output-format", "json", "--json-schema", JSON.stringify(o.schema),
      // No MCP servers: the owner's own (desktop control, browsers) were started for every task, found live.
      "--strict-mcp-config", "--permission-mode", "acceptEdits", "--allowedTools", ...(o.tools ?? this.config.allowedTools), ...session,
      ...((o.model ?? this.config.model) ? ["--model", (o.model ?? this.config.model)!] : []), ...((o.effort ?? this.config.effort) ? ["--effort", (o.effort ?? this.config.effort)!] : [])];
    const r = await this.run({ cmd, args, cwd: o.cwd, env: this.env, stdin: o.prompt, timeoutMs: o.timeoutMs }, o.signal);
    const answer = claudeAnswer(r.stdout);
    const sessionId = answer.sessionId ?? (o.sessionId ?? args[args.indexOf("--session-id") + 1]);
    if (r.code !== 0 || answer.isError || !answer.text) return failure({ ...r, stdout: answer.text ?? r.stdout }, o.now(), sessionId);
    return { ok: true, text: answer.text, durationMs: r.durationMs, ...(sessionId ? { sessionId } : {}) };
  }
}

// ------------------------------------------------------------------ OpenCode (supporting reviewer)

export interface OpenCodeConfig {
  command: string[];
  /** provider/model, a free model only (docs/agents/opencode.md). */
  model: string;
}

/** OpenCode answers in plain text; the controller asks for JSON and validates it like any other model's answer. */
export class OpenCodeAgent implements AgentPort {
  readonly party: Party = "opencode";
  readonly label = "OpenCode support (free hosted model)";
  private readonly config: OpenCodeConfig;
  private readonly run: Runner;
  private readonly env: NodeJS.ProcessEnv;
  constructor(config: OpenCodeConfig, run: Runner = spawnRunner, env = childEnv()) {
    this.config = config;
    this.run = run;
    this.env = env;
  }
  async probe(): Promise<{ ok: boolean; detail: string }> {
    const [cmd, ...pre] = this.config.command;
    if (!cmd) return { ok: false, detail: "OpenCode not configured" };
    const r = await this.run({ cmd, args: [...pre, "--version"], cwd: os.tmpdir(), env: this.env, timeoutMs: 60_000 });
    return { ok: r.code === 0, detail: lastLine(`${r.stdout}\n${r.stderr}`) };
  }
  async ask(o: AskOptions): Promise<AskResult> {
    const [cmd, ...pre] = this.config.command;
    if (!cmd) return { ok: false, kind: "unavailable", error: "OpenCode not configured", durationMs: 0 };
    const prompt = `${o.prompt}\n\nAnswer with one JSON object matching this JSON Schema, and nothing else:\n${JSON.stringify(o.schema)}`;
    const args = [...pre, "run", "-m", this.config.model, "--archived", "--title", "impex-executive", prompt];
    const r = await this.run({ cmd, args, cwd: o.cwd, env: this.env, timeoutMs: o.timeoutMs }, o.signal);
    if (r.code !== 0 || !r.stdout.trim()) return failure(r, o.now());
    return { ok: true, text: extractJson(r.stdout), durationMs: r.durationMs };
  }
}

/** The last balanced {...} block in free text (OpenCode prints its answer after tool chatter). */
export function extractJson(text: string): string {
  const end = text.lastIndexOf("}");
  if (end < 0) return text;
  let depth = 0;
  for (let i = end; i >= 0; i--) {
    if (text[i] === "}") depth++;
    else if (text[i] === "{" && --depth === 0) return text.slice(i, end + 1);
  }
  return text;
}

// ------------------------------------------------------------------ verification commands

export interface CheckCommand {
  id: string;
  cmd: string;
  args: string[];
  timeoutMs: number;
}

/** npm's own JS entry next to this node, so `npm run x` starts without a shell (Node refuses .cmd files without one). */
export function npmCli(nodePath = process.execPath): string {
  const dir = path.dirname(nodePath);
  for (const candidate of [path.join(dir, "node_modules", "npm", "bin", "npm-cli.js"), path.join(dir, "..", "lib", "node_modules", "npm", "bin", "npm-cli.js")]) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return process.env.npm_execpath ?? "npm-cli.js";
}

export function defaultChecks(nodePath = process.execPath): Record<string, CheckCommand> {
  const npm = npmCli(nodePath);
  return {
    typecheck: { id: "typecheck", cmd: nodePath, args: [npm, "run", "typecheck"], timeoutMs: 10 * 60_000 },
    test: { id: "test", cmd: nodePath, args: [npm, "test"], timeoutMs: 30 * 60_000 },
    check: { id: "check", cmd: nodePath, args: [npm, "run", "check"], timeoutMs: 45 * 60_000 },
  };
}

/** `node --test` summary counts from the tail of its output, if present. */
export function testCounts(output: string): { pass: number; fail: number; skipped: number; cancelled: number } | null {
  const grab = (name: string) => {
    const all = [...output.matchAll(new RegExp(`^[#ℹ]\\s*${name}\\s+(\\d+)`, "gm"))];
    return all.length ? all.reduce((s, m) => s + Number(m[1]), 0) : undefined;
  };
  const pass = grab("pass");
  const fail = grab("fail");
  if (pass === undefined && fail === undefined) return null;
  return { pass: pass ?? 0, fail: fail ?? 0, skipped: grab("skipped") ?? 0, cancelled: grab("cancelled") ?? 0 };
}

/**
 * The command that starts this same daemon again (same node, flags, script and arguments) after a self-update, so the new
 * code runs at once instead of at the scheduler's next 30-minute tick (found live: up to 30 idle minutes per update).
 */
export function relaunchSpec(execPath: string, execArgv: readonly string[], argv: readonly string[]): { cmd: string; args: string[] } {
  return { cmd: execPath, args: [...execArgv, ...argv.slice(1)] };
}

/** Fast-forwards a checkout from its upstream (never merges, resets or prompts); returns the new short head when it moved. */
export async function fastForward(repo: string, run: Runner = spawnRunner): Promise<string | undefined> {
  const git = (args: string[]) => run({ cmd: "git", args, cwd: repo, env: childEnv(process.env, { GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" }), timeoutMs: 180_000 });
  const before = (await git(["rev-parse", "HEAD"])).stdout.trim();
  if ((await git(["pull", "--ff-only", "--quiet"])).code !== 0) return undefined;
  const after = (await git(["rev-parse", "HEAD"])).stdout.trim();
  return after && after !== before ? after.slice(0, 7) : undefined;
}
