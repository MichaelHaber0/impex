// Claude fixes IMPEX where it runs (ADR-0054): Claude Code installed next to IMPEX (on the Oracle server) and signed
// in with Michael's Claude account. When the nightly self-test fails there, IMPEX hands the failures to Claude, runs
// the tests again, and tells Michael what changed. He can also ask for it ("have Claude fix ..."): the claude_fix tool.
// Every change is saved as a patch in data/claude-fixes, so the copy on the PC can take it in before the next deploy.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import type { Tool } from "../tools/registry.ts";

export function claudeBin(): string | undefined {
  const home = os.homedir();
  const candidates = [path.join(home, ".local", "bin", "claude"), "/usr/local/bin/claude", "/usr/bin/claude"];
  const bin = candidates.find((c) => fs.existsSync(c));
  const signedIn = Boolean(process.env.CLAUDE_CODE_OAUTH_TOKEN) || fs.existsSync(path.join(home, ".claude", ".credentials.json"));
  return bin && signedIn ? bin : undefined;
}

const RULES =
  "You are working on IMPEX, Michael's personal AI agent (Node 24, TypeScript run directly, tests with node --test). " +
  "Keep its behaviour; make the smallest correct change; never touch data/, .env, node_modules or secrets. " +
  "Run `node --test test/unit/*.test.ts` and `npx tsc --noEmit -p .` until both pass. Do not commit and do not restart anything. " +
  "Finish with a short plain summary for Michael: what was wrong and what you changed (files).";

/** Run Claude Code on a task in IMPEX's folder; returns its summary and the patch of what it changed. */
export async function runClaude(root: string, task: string, opts: { signal?: AbortSignal; timeoutMs?: number; dataDir: string }): Promise<{ ok: boolean; summary: string; patch?: string }> {
  const bin = claudeBin();
  if (!bin) return { ok: false, summary: "Claude Code is not installed or not signed in on this computer." };
  const snap = fs.mkdtempSync(path.join(os.tmpdir(), "impex-before-"));
  for (const d of ["src", "test"]) fs.cpSync(path.join(root, d), path.join(snap, d), { recursive: true });
  const allowed = ["Read", "Edit", "Write", "Grep", "Glob", "Bash(node --test:*)", "Bash(npx tsc:*)", "Bash(npm test:*)", "Bash(git diff:*)", "Bash(git status:*)", "Bash(ls:*)", "Bash(cat:*)"];
  const summary = await new Promise<string>((resolve) => {
    const child = spawn(bin, ["-p", `${RULES}\n\nTask: ${task}`, "--permission-mode", "acceptEdits", "--allowedTools", allowed.join(","), "--output-format", "text"], { cwd: root, env: process.env });
    let out = "";
    const kill = setTimeout(() => child.kill(), opts.timeoutMs ?? 25 * 60_000);
    opts.signal?.addEventListener("abort", () => child.kill(), { once: true });
    child.stdout.on("data", (c: Buffer) => void (out = (out + c.toString("utf8")).slice(-8000)));
    child.stderr.on("data", (c: Buffer) => void (out = (out + c.toString("utf8")).slice(-8000)));
    child.on("close", () => (clearTimeout(kill), resolve(out.trim())));
    child.on("error", (e) => (clearTimeout(kill), resolve(`Claude Code could not start: ${e.message}`)));
  });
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
  fs.rmSync(snap, { recursive: true, force: true });
  let saved: string | undefined;
  if (patch.trim()) {
    const dir = path.join(opts.dataDir, "claude-fixes");
    fs.mkdirSync(dir, { recursive: true });
    saved = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, "-")}.patch`);
    fs.writeFileSync(saved, patch);
  }
  return { ok: true, summary: summary.slice(-3000) || "(Claude gave no summary)", ...(saved ? { patch: saved } : {}) };
}

export function claudeFixTool(o: { root: string; dataDir: string; restart: (note: string) => unknown }): Tool<any> {
  const input = z.object({ task: z.string().min(5).max(4000).describe("What is broken or what to change in IMPEX, with the error text if there is one.") }).strict();
  return {
    name: "claude_fix",
    description: "Have Claude (Claude Code, Michael's Claude account) fix or change IMPEX's own code on this computer: it edits, runs the tests until they pass, then IMPEX restarts on the new code. Use for bugs you cannot fix yourself or when Michael asks Claude to fix something. Takes minutes.",
    risk: "consequential",
    group: "self",
    input,
    async run(i, ctx) {
      const r = await runClaude(o.root, i.task, { signal: ctx.signal, dataDir: o.dataDir });
      if (r.ok && r.patch) setTimeout(() => o.restart("Restarted on Claude's fix."), 3000).unref();
      return `${r.summary}${r.patch ? `\n\nThe change is saved at ${r.patch}; IMPEX restarts on it in a moment.` : "\n\nNo files were changed."}`;
    },
  };
}

/** A report for Claude, kept in data/claude-reports: Claude Code here and Claude sessions on the PC read them. */
export function saveClaudeReport(dataDir: string, title: string, text: string, now = Date.now()): string {
  const dir = path.join(dataDir, "claude-reports");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${new Date(now).toISOString().replace(/[:.]/g, "-")}.md`);
  fs.writeFileSync(file, `# ${title}\n\n${new Date(now).toISOString()}\n\n${text}\n`, "utf8");
  return file;
}

/**
 * "Tell Claude ..." (2026-11-19): every message is saved for Claude; a bug or a change Michael wants is also handed
 * to Claude Code on this computer right away, which fixes it, tests it, and IMPEX restarts on the fix.
 */
export function tellClaudeTool(o: { root: string; dataDir: string; restart: (note: string) => unknown; canRun: () => boolean }): Tool<any> {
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
      const r = await runClaude(o.root, i.message, { signal: ctx.signal, dataDir: o.dataDir });
      fs.appendFileSync(file, `\n## Claude Code's answer\n\n${r.summary}\n`);
      if (r.ok && r.patch) setTimeout(() => o.restart("Restarted on Claude's fix."), 3000).unref();
      return `${r.summary}${r.patch ? "\n\nIMPEX restarts on the fix in a moment." : "\n\nNo files were changed."}`;
    },
  };
}

/** IMPEX itself may use Claude Code only when Michael turns it on (IMPEX_CLAUDE_FIX=on): it spends his Claude
 *  usage. Off by default (2026-11-18): Claude Code on the server is then only for building IMPEX in a Claude session. */
export const claudeAllowed = (): string | undefined => (process.env.IMPEX_CLAUDE_FIX === "on" ? claudeBin() : undefined);
