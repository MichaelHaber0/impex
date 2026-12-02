// Claude fixes IMPEX where it runs (ADR-0054): Claude Code installed next to IMPEX (on the Oracle server) and signed
// in with Michael's Claude account. When the nightly self-test fails there, IMPEX hands the failures to Claude, runs
// the tests again, and tells Michael what changed. He can also ask for it ("have Claude fix ..."): the claude_fix tool.
// Every change is saved as a patch in data/claude-fixes, so the copy on the PC can take it in before the next deploy.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import type { Tool } from "../tools/registry.ts";
import { childEnv, runProcess } from "../tools/builtin/pc.ts";

export function claudeBin(): string | undefined {
  const home = os.homedir();
  const candidates = [path.join(home, ".local", "bin", "claude"), "/usr/local/bin/claude", "/usr/bin/claude"];
  const bin = candidates.find((c) => fs.existsSync(c));
  const signedIn = Boolean(process.env.CLAUDE_CODE_OAUTH_TOKEN) || fs.existsSync(path.join(home, ".claude", ".credentials.json"));
  return bin && signedIn ? bin : undefined;
}

const RULES =
  "You are working on IMPEX, Michael's personal AI agent (Node 24, TypeScript run directly, tests with node --test). " +
  "Keep its behaviour; make the smallest correct change; change only files under src/ and test/; never touch data/, .env, node_modules or secrets. " +
  "Run `node --test test/unit/*.test.ts` and `npx tsc --noEmit -p .` until both pass. Do not commit and do not restart anything. " +
  "Finish with a short plain summary for Michael: what was wrong and what you changed (files).";

/**
 * The environment Claude Code runs with (bug B-12): the same minimal one as every other child process (no key,
 * token or secret, nothing loaded from .env), plus only Claude's own sign-in token when that is how it signs in.
 */
export function claudeEnv(env: NodeJS.ProcessEnv = process.env, fromFiles?: ReadonlySet<string>): Record<string, string> {
  return { ...childEnv(env, fromFiles), ...(env.CLAUDE_CODE_OAUTH_TOKEN ? { CLAUDE_CODE_OAUTH_TOKEN: env.CLAUDE_CODE_OAUTH_TOKEN } : {}) };
}

/**
 * Claude Code's arguments (bug B-12). Edits are allowed only under src/ and test/ (the only folders the patch,
 * the snapshot and the rollback cover); .env and data/ can be neither read nor written; no `cat` (it could print
 * .env past the Read rule). "default" permission mode in print mode refuses whatever is not allowed here, where
 * "acceptEdits" would have accepted an edit to any file in the folder.
 */
export function claudeArgs(prompt: string): string[] {
  const allowed = ["Read", "Grep", "Glob", "Edit(./src/**)", "Edit(./test/**)", "Bash(node --test:*)", "Bash(npx tsc:*)", "Bash(npm test:*)", "Bash(git diff:*)", "Bash(git status:*)", "Bash(ls:*)"];
  const denied = ["Read(./.env*)", "Read(./data/**)", "Edit(./.env*)", "Edit(./data/**)", "Edit(./node_modules/**)", "Bash(cat:*)",
    // The controls that hold IMPEX to Michael's rules are not IMPEX's to rewrite (ADR-0091).
    "Edit(./src/governor.ts)", "Edit(./src/directives/**)", "Edit(./src/business-os/policy.ts)", "Edit(./src/business-os/constitution.ts)",
    "Edit(./src/business-os/budget.ts)", "Edit(./src/business-os/stop.ts)", "Edit(./src/business-os/registry.ts)"];
  return ["-p", prompt, "--permission-mode", "default", "--allowedTools", allowed.join(","), "--disallowedTools", denied.join(","), "--output-format", "text"];
}

/** Files git sees as changed or new outside src/ and test/ (ignored files such as data/ and .env are not listed). */
function changedOutside(root: string): string[] {
  const r = spawnSync("git", ["status", "--porcelain", "--untracked-files=all"], { cwd: root, encoding: "utf8", windowsHide: true, env: { ...childEnv(), GIT_TERMINAL_PROMPT: "0" } });
  if (r.status !== 0) return [];
  return r.stdout.split("\n").map((l) => l.slice(3).trim().replace(/^"|"$/g, "")).filter((f) => f && !/^(src|test)\//.test(f));
}

export interface ClaudeRunOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  dataDir: string;
  /** Runs Claude Code and returns what it printed; tests pass a fake. */
  launch?: (args: string[], env: Record<string, string>, root: string, signal: AbortSignal | undefined, timeoutMs: number) => Promise<string>;
  /** The check a change must pass before IMPEX may restart on it (typecheck + unit tests); tests pass a fake. */
  verify?: (root: string, signal: AbortSignal | undefined) => Promise<{ ok: boolean; detail: string }>;
  /** Whether Claude Code is installed and signed in (tests skip it). */
  available?: () => boolean;
}

export interface ClaudeRun {
  ok: boolean;
  summary: string;
  patch?: string;
  /** Whether Claude changed anything under src/ or test/. */
  changed?: boolean;
  /** True only when Claude changed src/ or test/, nothing else, and the check passed: IMPEX may restart on it. */
  restart?: boolean;
}

function launchClaude(args: string[], env: Record<string, string>, root: string, signal: AbortSignal | undefined, timeoutMs: number): Promise<string> {
  return new Promise<string>((resolve) => {
    const child = spawn(claudeBin()!, args, { cwd: root, env });
    let out = "";
    const kill = setTimeout(() => child.kill(), timeoutMs);
    signal?.addEventListener("abort", () => child.kill(), { once: true });
    child.stdout.on("data", (c: Buffer) => void (out = (out + c.toString("utf8")).slice(-8000)));
    child.stderr.on("data", (c: Buffer) => void (out = (out + c.toString("utf8")).slice(-8000)));
    child.on("close", () => (clearTimeout(kill), resolve(out.trim())));
    child.on("error", (e) => (clearTimeout(kill), resolve(`Claude Code could not start: ${e.message}`)));
  });
}

/** The typecheck and the unit tests, as self_check runs them, with no key in the environment. */
async function verifyChange(root: string, signal: AbortSignal | undefined): Promise<{ ok: boolean; detail: string }> {
  const sig = signal ?? new AbortController().signal;
  const env = childEnv();
  const types = await runProcess(process.execPath, [path.join(root, "node_modules", "typescript", "bin", "tsc"), "--noEmit"], { cwd: root, signal: sig, timeoutMs: 240_000, env });
  if (types.code !== 0) return { ok: false, detail: `the typecheck failed:\n${`${types.stdout}\n${types.stderr}`.trim().slice(-1500)}` };
  const serial = process.platform === "win32" ? [] : ["--test-concurrency=1"];
  const tests = await runProcess(process.execPath, ["--import", "./test/temp-sandbox.ts", "--test", ...serial, "--test-timeout=120000", "test/unit/**/*.test.ts"], { cwd: root, signal: sig, timeoutMs: 1_200_000, env });
  if (tests.code !== 0) return { ok: false, detail: `the unit tests failed:\n${`${tests.stdout}\n${tests.stderr}`.split("\n").filter((l) => /^\s*(✖|not ok\b)/.test(l)).slice(0, 12).join("\n")}` };
  return { ok: true, detail: "typecheck and unit tests passed" };
}

/**
 * Run Claude Code on a task in IMPEX's folder; returns its summary, the patch of what it changed, and whether IMPEX
 * may restart on it. Bug B-12: Claude runs with no secret in its environment and may edit only src/ and test/;
 * afterwards IMPEX itself checks (it does not take Claude's word): a change outside src/ and test/ is reported
 * and blocks the restart, and a change that fails the typecheck or the tests is rolled back from the snapshot.
 */
export async function runClaude(root: string, task: string, opts: ClaudeRunOptions): Promise<ClaudeRun> {
  if (!(opts.available ?? (() => Boolean(claudeBin())))()) return { ok: false, summary: "Claude Code is not installed or not signed in on this computer." };
  const snap = fs.mkdtempSync(path.join(os.tmpdir(), "impex-before-"));
  for (const d of ["src", "test"]) fs.cpSync(path.join(root, d), path.join(snap, d), { recursive: true });
  const outsideBefore = new Set(changedOutside(root));
  const launch = opts.launch ?? launchClaude;
  const summary = await launch(claudeArgs(`${RULES}\n\nTask: ${task}`), claudeEnv(), root, opts.signal, opts.timeoutMs ?? 25 * 60_000);
  // What changed, as a patch Michael's PC can apply.
  const patch = await new Promise<string>((resolve) => {
    const d = spawn("diff", ["-ruN", path.join(snap, "src"), path.join(root, "src")]);
    const t = spawn("diff", ["-ruN", path.join(snap, "test"), path.join(root, "test")]);
    let out = "";
    let left = 2;
    for (const c of [d, t]) {
      c.stdout.on("data", (b: Buffer) => void (out += b.toString("utf8")));
      c.on("close", () => void (--left === 0 && resolve(out.split(snap).join("a").split(root).join("b"))));
      c.on("error", () => void (--left === 0 && resolve(out)));
    }
  });
  let saved: string | undefined;
  if (patch.trim()) {
    const dir = path.join(opts.dataDir, "claude-fixes");
    fs.mkdirSync(dir, { recursive: true });
    saved = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, "-")}.patch`);
    fs.writeFileSync(saved, patch);
  }
  const notes: string[] = [];
  const changed = ["src", "test"].some((d) => treesDiffer(path.join(snap, d), path.join(root, d)));
  let restart = changed;
  const outside = changedOutside(root).filter((f) => !outsideBefore.has(f));
  if (outside.length) {
    restart = false;
    notes.push(`Claude also changed files outside src/ and test/, which are not in the patch and not undone: ${outside.slice(0, 10).join(", ")}. IMPEX will not restart on this; Michael should look at them.`);
  }
  if (changed) {
    const check = await (opts.verify ?? verifyChange)(root, opts.signal);
    if (!check.ok) {
      restart = false;
      for (const d of ["src", "test"]) {
        fs.rmSync(path.join(root, d), { recursive: true, force: true });
        fs.cpSync(path.join(snap, d), path.join(root, d), { recursive: true });
      }
      notes.push(`IMPEX's own check failed (${check.detail.slice(0, 1500)}), so the change was rolled back${saved ? `; it is kept at ${saved}` : ""}.`);
    }
  }
  fs.rmSync(snap, { recursive: true, force: true });
  const text = [summary.slice(-3000) || "(Claude gave no summary)", ...notes].join("\n\n");
  return { ok: true, summary: text, ...(saved ? { patch: saved } : {}), changed, restart };
}

/** Whether two folders differ in any file's presence or bytes. */
function treesDiffer(a: string, b: string): boolean {
  const list = (root: string): string[] => {
    try {
      return (fs.readdirSync(root, { recursive: true, withFileTypes: true }) as fs.Dirent[]).filter((e) => e.isFile()).map((e) => path.relative(root, path.join(e.parentPath, e.name))).sort();
    } catch {
      return [];
    }
  };
  const la = list(a);
  const lb = list(b);
  if (la.length !== lb.length || la.some((f, i) => f !== lb[i])) return true;
  return la.some((f) => !fs.readFileSync(path.join(a, f)).equals(fs.readFileSync(path.join(b, f))));
}

export function claudeFixTool(o: { root: string; dataDir: string; restart: (note: string) => unknown; run?: Partial<ClaudeRunOptions> }): Tool<any> {
  const input = z.object({ task: z.string().min(5).max(4000).describe("What is broken or what to change in IMPEX, with the error text if there is one.") }).strict();
  return {
    name: "claude_fix",
    description: "Have Claude (Claude Code, Michael's Claude account) fix or change IMPEX's own code on this computer: it edits, runs the tests until they pass, then IMPEX restarts on the new code. Use for bugs you cannot fix yourself or when Michael asks Claude to fix something. Takes minutes.",
    risk: "consequential",
    group: "self",
    input,
    async run(i, ctx) {
      const r = await runClaude(o.root, i.task, { ...o.run, signal: ctx.signal, dataDir: o.dataDir });
      if (r.restart) setTimeout(() => o.restart("Restarted on Claude's fix."), 3000).unref();
      return `${r.summary}${!r.changed ? "\n\nNo files were changed." : r.restart ? `\n\nThe change${r.patch ? ` is saved at ${r.patch}; IMPEX` : " is in place; IMPEX"} restarts on it in a moment.` : "\n\nIMPEX does not restart on it."}`;
    },
  };
}

/** A report for Claude, kept in data/claude-reports: Claude Code here and Claude sessions on the PC read them. */
export function saveClaudeReport(dataDir: string, title: string, text: string, now = Date.now()): string {
  const dir = path.join(dataDir, "claude-reports");
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date(now).toISOString().replace(/[:.]/g, "-");
  // Two reports in the same millisecond must not overwrite each other: the second gets "_2", and so on. "_" sorts
  // after ".", so the names still sort in the order the reports were written.
  for (let n = 1; ; n++) {
    const file = path.join(dir, `${stamp}${n > 1 ? `_${n}` : ""}.md`);
    try {
      fs.writeFileSync(file, `# ${title}\n\n${new Date(now).toISOString()}\n\n${text}\n`, { encoding: "utf8", flag: "wx" });
      return file;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
  }
}

/**
 * "Tell Claude ..." (2026-11-19): every message is saved for Claude; a bug or a change Michael wants is also handed
 * to Claude Code on this computer right away, which fixes it, tests it, and IMPEX restarts on the fix.
 */
export function tellClaudeTool(o: { root: string; dataDir: string; restart: (note: string) => unknown; canRun: () => boolean; run?: Partial<ClaudeRunOptions> }): Tool<any> {
  const input = z.object({
    message: z.string().min(3).max(4000).describe("What Michael wants Claude to know or do, in his words, plus any error text or details you have."),
    fix: z.boolean().describe("true for a bug to fix or a change to make in IMPEX now; false for a note or feedback Claude should read."),
  }).strict();
  return {
    name: "tell_claude",
    description: "Pass something on to Claude, the AI that builds IMPEX: use it whenever Michael says 'tell Claude ...', 'report this to Claude', or there is a bug in IMPEX you cannot fix yourself. The report is saved for Claude; with fix=true Claude Code starts on it now (takes minutes) and IMPEX restarts on the fix.",
    risk: "consequential",
    group: "self",
    input,
    async run(i, ctx) {
      const file = saveClaudeReport(o.dataDir, i.fix ? "Fix request from Michael" : "Message from Michael", i.message);
      if (!i.fix) return `Saved for Claude (${path.basename(file)}). Claude reads it in its next session.`;
      if (!o.canRun()) return `Saved for Claude (${path.basename(file)}). Claude Code can't run here right now, so Claude picks it up in its next session.`;
      const r = await runClaude(o.root, i.message, { ...o.run, signal: ctx.signal, dataDir: o.dataDir });
      fs.appendFileSync(file, `\n## Claude Code's answer\n\n${r.summary}\n`);
      if (r.restart) setTimeout(() => o.restart("Restarted on Claude's fix."), 3000).unref();
      return `${r.summary}${!r.changed ? "\n\nNo files were changed." : r.restart ? "\n\nIMPEX restarts on the fix in a moment." : "\n\nIMPEX does not restart on it."}`;
    },
  };
}

/** IMPEX itself may use Claude Code only when Michael turns it on (IMPEX_CLAUDE_FIX=on): it spends his Claude
 *  usage. Off by default (2026-11-18): Claude Code on the server is then only for building IMPEX in a Claude session. */
export const claudeAllowed = (): string | undefined => (process.env.IMPEX_CLAUDE_FIX === "on" ? claudeBin() : undefined);
