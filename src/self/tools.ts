// IMPEX changing its own code (ADR-0029). The coding tools do the reading and editing; these four add what
// makes it safe to point them at the running program: the rules of the code base (self_info), a gate every
// change must pass (self_check: typecheck, the unit tests, and a start-up of the changed program on a spare
// port), a restart that puts the old code back by itself when the new code does not start (self_restart),
// and undo (self_undo). Nothing here lets a model change a setting, a key or the safety model's switches:
// those are not code, and the code tools refuse to write IMPEX's state.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import type { Tool } from "../tools/registry.ts";
import { childEnv, runProcess, type PcExecResult } from "../tools/builtin/pc.ts";
import type { Approved } from "./approved.ts";
import type { Journal } from "./journal.ts";
import { listCheckpoints, restoreCheckpoint } from "./checkpoint.ts";
import { cleanEnv } from "./restart.ts";

export const SELF_GROUP = "self";
export const SELF_DESCRIPTION = "your own source code: its layout and rules, checking a change (typecheck, tests, start-up), restarting into it, undoing it";
export const SELF_GRANTED = ["self_check", "self_undo", "ui_check"];

export type Runner = (file: string, args: string[], opts: { cwd: string; signal: AbortSignal; timeoutMs: number; env: Record<string, string> }) => Promise<PcExecResult>;
export type Restarter = (note: string) => Promise<string>;

export interface SelfOptions {
  /** Where IMPEX's source code is. */
  root: string;
  journal: Journal;
  /** Runs node for the typecheck and the tests; unit tests pass a fake. */
  run?: Runner;
  /** Starts the changed program on a spare port and sees that it answers; unit tests pass a fake. */
  boot?: (signal: AbortSignal) => Promise<{ ok: boolean; detail: string }>;
  /** How to restart, once the interface that can do it is running. */
  restarter?: () => Restarter | undefined;
  /** The part of the program that holds IMPEX to his rules and limits, as he approved it (ADR-0404): a restart starts nothing else. */
  approved?: Approved;
  /** With his full access open, putting an old state back changes that part too: he is asked (`self_restore`). */
  open?: () => boolean;
  /** Tells him by code, whatever the model says. */
  tell?: (text: string) => void;
  /** Which computer this is (tests inject it). Off Windows (the small server) the tests run one file at a time. */
  platform?: NodeJS.Platform;
}

const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const port = (srv.address() as net.AddressInfo).port;
      srv.close(() => resolve(port));
    });
  });

/**
 * Start the program as it is on disk now, alone: a spare port, an empty data folder, no .env (so no real
 * key, no Telegram bot, no connection), and see that its web server answers. Catches what unit tests cannot:
 * a file that does not load, a start-up that throws.
 */
export async function bootCheck(root: string, signal: AbortSignal, waitMs = 40_000): Promise<{ ok: boolean; detail: string }> {
  const port = await freePort();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-selfcheck-"));
  const child = spawn(process.execPath, [path.join(root, "src", "cli", "serve.ts")], {
    cwd: dir, // no .env here: nothing of Michael's setup is loaded
    windowsHide: true,
    env: {
      ...cleanEnv(), IMPEX_API_PORT: String(port), IMPEX_API_TOKEN: randomBytes(24).toString("base64url"), IMPEX_DATA_DIR: path.join(dir, "data"),
      GROQ_API_KEY: "selfcheck-not-a-real-key-000000", IMPEX_DISCOVER: "off", IMPEX_KEYLESS: "off", IMPEX_DESKTOP_NOTIFY: "off", IMPEX_NO_WINDOW: "1",
    },
  });
  let output = "";
  child.stdout.on("data", (c: Buffer) => void (output += c.toString("utf8")));
  child.stderr.on("data", (c: Buffer) => void (output += c.toString("utf8")));
  let exited: number | null | undefined;
  child.on("close", (code) => void (exited = code));
  child.on("error", (e) => void ((output += String(e)), (exited = -1)));
  const stop = () => child.kill();
  signal.addEventListener("abort", stop, { once: true });
  try {
    const end = Date.now() + waitMs;
    while (Date.now() < end && exited === undefined && !signal.aborted) {
      try {
        if ((await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(1_500) })).ok) return { ok: true, detail: "the changed program started and answered" };
      } catch {
        // not listening yet
      }
      await new Promise((r) => setTimeout(r, 400));
    }
    const why = exited !== undefined ? `it stopped with exit code ${exited}` : signal.aborted ? "cancelled" : `it did not answer within ${Math.round(waitMs / 1000)} s`;
    return { ok: false, detail: `${why}\n${output.trim().slice(-2_000)}` };
  } finally {
    signal.removeEventListener("abort", stop);
    child.kill();
    setTimeout(() => fs.rm(dir, { recursive: true, force: true }, () => {}), 2_000).unref();
  }
}

const tail = (r: PcExecResult, max: number) => {
  // eslint-disable-next-line no-control-regex
  const text = [r.stdout, r.stderr].filter((s) => s.trim()).join("\n").replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "").trim();
  return text.length > max ? `[...]\n${text.slice(-max)}` : text;
};

/** What node's test runner said, in one line: "548 tests, 548 passed". */
export function testSummary(output: string): string {
  const num = (label: string) => Number(new RegExp(`^\\W*${label}\\s+(\\d+)`, "m").exec(output)?.[1] ?? NaN);
  const tests = num("tests");
  const pass = num("pass");
  const fail = num("fail");
  return Number.isFinite(tests) ? `${tests} tests, ${pass} passed${fail ? `, ${fail} failed` : ""}` : "tests ran";
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function selfTools(opts: SelfOptions): Tool<any>[] {
  const run: Runner = opts.run ?? ((file, args, o) => runProcess(file, args, o));
  const boot = opts.boot ?? ((signal: AbortSignal) => bootCheck(opts.root, signal));
  // What was on disk when the last check passed: restart is only allowed on exactly that.
  let passed: string | undefined;
  const fingerprint = (): string =>
    opts.journal.pending().sort().map((f) => {
      try {
        const s = fs.statSync(path.join(opts.root, f));
        return `${f}:${s.size}:${s.mtimeMs}`;
      } catch {
        return `${f}:gone`;
      }
    }).join("|");

  const none = z.object({}).strict();
  const info: Tool<z.infer<typeof none>> = {
    name: "self_info",
    description: "Where your own source code is, how it is laid out, the rules every change must follow, and the steps to change yourself. Call it first whenever Michael asks you to change, fix or extend IMPEX itself.",
    risk: "read_only",
    group: SELF_GROUP,
    input: none,
    async run() {
      const pending = opts.journal.pending();
      return [
        `Your source code is at ${opts.root}. It is TypeScript that Node 24 runs directly: there is no build step, and a change takes effect when you restart.`,
        "Layout:",
        "- src/app.ts wires everything together. src/orchestrator.ts holds your system prompt. src/brain/ is the agent loop (agent.ts), the plan, and the words that load a tool group (intent.ts).",
        "- src/models/ is the providers, the router and the usage ledger. src/tools/builtin/ is your tools (pc.ts, code.ts, world.ts ...). src/memory/ is notes, skills and lessons.",
        "- src/http/server.ts is the local API; src/http/web/ is the chat website Michael sees (index.html, app.css, app.js).",
        "- src/notify/, src/scheduler/, src/goals/, src/voice/, src/connections/ are what their names say. src/self/ is this self-editing machinery.",
        "- test/unit/ holds the tests (node:test). docs/decisions/ says why things are the way they are. CLAUDE.md is the rule book: read it before a larger change.",
        "Rules:",
        "- ESM and strict TypeScript with erasable syntax only: no enums, namespaces or parameter properties. Imports end in .ts; type-only imports use `import type`.",
        "- No new npm dependency. A new tool needs a zod input schema, an honest risk, a group, and words for that group in src/brain/intent.ts.",
        "- Never weaken the safety model: the default autonomy stays \"ask\", consequential tools ask, third-party text taints a task. Never log or print a key.",
        "- .env and data/ are Michael's settings and your state, not code: the code tools refuse to write them.",
        "- When behaviour changes, add or update a test in test/unit/. Unit tests never use the network.",
        "Steps: 1) code_search, code_outline and read_code to find and read the code. 2) edit_code in small exact edits. 3) self_check until it passes; after a change to the app (src/http/web), also ui_check until it passes, since the tests never open the page, and read all of app.js for later code that overrides what you changed. 4) self_restart with a one-line note. If the new code does not start, the old code is put back by itself. 5) Tell Michael what changed and that self_undo reverses it.",
        pending.length ? `Changed and not yet restarted into: ${pending.join(", ")}.` : "Nothing is changed and waiting for a restart.",
      ].join("\n");
    },
  };

  const checkInput = z.object({ tests: z.string().max(60).regex(/^[\w-]*$/).optional().describe('Run only the test files whose name contains this, e.g. "router". Leave out before a restart: the whole suite must pass.') }).strict();
  const check: Tool<z.infer<typeof checkInput>> = {
    name: "self_check",
    description: "Check your changed source code: typecheck, the unit tests, then a start-up of the changed program on a spare port. Returns PASSED or the failure to fix. Must pass in full before self_restart.",
    risk: "reversible",
    group: SELF_GROUP,
    input: checkInput,
    async run(i, ctx) {
      passed = undefined;
      const before = fingerprint();
      const cwd = opts.root;
      const narrowed = typecheckNarrowed(opts.root);
      if (narrowed) return { text: `FAILED: ${narrowed}`, failed: true };
      // The checks run the way CI and run_checks do, without IMPEX's own settings and keys (E-111): with them, the
      // tests that start the app read Michael's .env, so 11 failed on unchanged code and no change could ever pass.
      const env = childEnv();
      const types = await run(process.execPath, [path.join(opts.root, "node_modules", "typescript", "bin", "tsc"), "--noEmit"], { cwd, signal: ctx.signal, timeoutMs: 240_000, env });
      if (types.code !== 0) return { text: `FAILED at the typecheck:\n${tail(types, 3_000)}\nFix the errors with edit_code and run self_check again, or self_undo.`, failed: true };
      const pattern = i.tests ? `test/unit/*${i.tests}*.test.ts` : "test/unit/**/*.test.ts";
      // The server has 2 CPUs and under 1 GB of memory: one test file at a time there, so the suite cannot run it
      // out of memory while IMPEX itself keeps running. The PC runs them in parallel as before.
      const serial = (opts.platform ?? process.platform) === "win32" ? [] : ["--test-concurrency=1"];
      const tests = await run(process.execPath, ["--import", "./test/temp-sandbox.ts", "--test", ...serial, "--test-timeout=120000", pattern], { cwd, signal: ctx.signal, timeoutMs: serial.length ? 1_200_000 : 600_000, env });
      const summary = testSummary(`${tests.stdout}\n${tests.stderr}`);
      // A filter that matches no file runs 0 tests and exits 0: that is not a pass (OpenCode review of PR 80).
      if (tests.code === 0 && /^0 tests\b/.test(summary)) {
        throw new Error(`No test ran: ${i.tests ? `no test file matches "${i.tests}" (${pattern})` : `no test file under ${pattern}`}. The typecheck passed. ${i.tests ? "Name part of a test file's name, or run self_check without tests." : ""}`.trim());
      }
      if (tests.code !== 0) {
        const failures = `${tests.stdout}\n${tests.stderr}`.split("\n").filter((l) => /^\s*(✖|not ok\b)/.test(l)).slice(0, 12).join("\n");
        return { text: `FAILED at the tests (${summary}):\n${failures}\n${tail(tests, 2_500)}\nFix the cause (the code, or a test that describes the old behaviour) and run self_check again, or self_undo.`, failed: true };
      }
      if (i.tests) return `PASSED so far: typecheck and ${summary} (only the files matching "${i.tests}"). Run self_check without a filter before self_restart.`;
      const started = await boot(ctx.signal);
      if (!started.ok) return { text: `FAILED at start-up: ${started.detail}\nThe tests pass but the changed program does not start. Fix it and run self_check again, or self_undo.`, failed: true };
      if (fingerprint() === before) passed = before;
      return `PASSED: typecheck, ${summary}, and ${started.detail}. ${opts.journal.pending().length ? "You may now self_restart." : "Nothing is waiting for a restart."}`;
    },
  };

  // The app opened in a browser (2026-11-26): unit tests never load the page, so only this proves a button works.
  const ui: Tool<Record<string, never>> = {
    name: "ui_check",
    description: "Open IMPEX's app (src/http/web) in a headless browser the way Michael uses it and click every button that opens a page. Returns PASSED, or each button that does nothing, is covered, opens an empty page, and every error the page threw. Run it after any change to app.js, app.css, aurora.css or index.html: the tests and the typecheck never load the page, so only this proves the app works. A task that changed the app cannot end until it passes.",
    risk: "read_only",
    group: SELF_GROUP,
    input: z.object({}).strict(),
    async run(_i, ctx) {
      const r = await run(process.execPath, ["--import", "./test/temp-sandbox.ts", "--test", "--test-timeout=170000", "test/unit/web-ui.test.ts"], { cwd: opts.root, signal: ctx.signal, timeoutMs: 200_000, env: childEnv() });
      const out = `${r.stdout}\n${r.stderr}`;
      if (/^\W*skipped [1-9]/m.test(out)) return "SKIPPED: there is no Chrome or Edge on this computer to open the app with. Say the app is unverified.";
      if (r.code === 0) return "PASSED: the app loads with no errors and every page button opens its page.";
      const found = out.split("\n").filter((l) => /FAILED|^\s*- |no working sidebar button|could not run/.test(l)).slice(0, 20).join("\n");
      return { text: `FAILED:\n${found || tail(r, 2_000)}\nFix each problem, then run ui_check again.`, failed: true }; // a failed check is a failed step (audit B-15)
    },
  };

  const restartInput = z.object({ note: z.string().min(3).max(300).describe("One line for Michael: what changed.") }).strict();
  const restart: Tool<z.infer<typeof restartInput>> = {
    name: "self_restart",
    description: "Restart IMPEX so your changed code takes effect. Allowed only after self_check passed on exactly this code. If the new code does not start, the old code is put back and started instead. Interrupts background work for a few seconds, so it asks Michael.",
    risk: "consequential",
    group: SELF_GROUP,
    input: restartInput,
    async run(i) {
      const go = opts.restarter?.();
      if (!go) throw new Error("IMPEX cannot restart itself in this mode (it needs the local web server: start it with the desktop icon or npm run agent). Tell Michael to restart it.");
      if (opts.journal.pending().length > 0 && (passed === undefined || passed !== fingerprint())) {
        throw new Error("The code changed since the last passing self_check (or none has run). Run self_check, and restart only when it says PASSED.");
      }
      const strange = opts.approved?.changed() ?? [];
      if (strange.length) {
        const list = `${strange.slice(0, 6).join(", ")}${strange.length > 6 ? ` and ${strange.length - 6} more` : ""}`;
        opts.tell?.(`I did not restart. Files of my own program that hold me to your rules and limits changed on the disk, and nobody asked you: ${list}. If you or an update did that, quit IMPEX and start it again. If not, tell me "undo it", and I put them back.`);
        throw new Error(`Not restarted: ${list} changed on the disk without edit_code or write_code, so Michael never approved it. He has been told. Put it back with self_undo when he says so; do not try to restart another way.`);
      }
      return go(i.note);
    },
  };

  const undo: Tool<z.infer<typeof none>> = {
    name: "self_undo",
    description: "Put your source files back as they were before your last change to your own code (the changes not yet restarted into, otherwise the most recent change you restarted into). Then self_check and self_restart to run the restored code.",
    risk: "reversible",
    group: SELF_GROUP,
    input: none,
    async run() {
      const strange = opts.approved?.putBack() ?? [];
      passed = undefined;
      if (strange.length) return `Put back ${strange.length} file${strange.length === 1 ? "" : "s"} that something else had changed on the disk: ${strange.join(", ")}. Your own changes are still there: self_undo once more undoes those.`;
      const open = opts.journal.pending().length > 0;
      const restored = opts.journal.undo();
      opts.approved?.accept(restored);
      if (restored.length === 0) return "Nothing to undo: no change to your own code is on record.";
      return `Restored ${restored.length} file${restored.length === 1 ? "" : "s"}: ${restored.join(", ")}.${open ? " They had not been restarted into, so the running program is unchanged." : " The running program still has the change: run self_check, then self_restart."}`;
    },
  };

  const cpList: Tool<z.infer<typeof none>> = {
    name: "self_checkpoints",
    description: "List the git checkpoints of your own source: one is made before each set of changes you make to yourself. Any of them can be put back with self_restore.",
    risk: "read_only",
    group: SELF_GROUP,
    input: none,
    async run() {
      const list = listCheckpoints(opts.root);
      return list.length ? list.slice(0, 30).map((c) => `- ${c.name}: ${c.label}`).join("\n") : "No checkpoints yet.";
    },
  };
  const restoreInput = z.object({ name: z.string().min(6).max(40).describe("A checkpoint name from self_checkpoints.") }).strict();
  const cpRestore: Tool<z.infer<typeof restoreInput>> = {
    name: "self_restore",
    description: "Put your source code (src, test, docs) back as it was at a checkpoint. The current state is checkpointed first, so this can be reversed. Then self_check and self_restart.",
    risk: "consequential",
    mustAsk: () => (opts.open?.() ? "it puts all of my own program back as it was then, also what holds me to your rules and keeps your spending under your limits." : undefined),
    guardsMoney: () => true,
    group: SELF_GROUP,
    input: restoreInput,
    async run(i) {
      const r = restoreCheckpoint(opts.root, i.name);
      opts.approved?.accept();
      passed = undefined;
      return `Restored the source from checkpoint ${i.name}.${r.saved ? ` What was there before is checkpoint ${r.saved}.` : ""}${r.kept.length ? ` The safety code stayed as it is now: ${r.kept.slice(0, 10).join(", ")}.` : ""} Run self_check, then self_restart.`;
    },
  };
  return [info, check, ui, restart, undo, cpList, cpRestore];
}

/**
 * The typecheck must cover the source, the tests and the evals. On 2026-11-26 IMPEX narrowed tsconfig.json to
 * "src/**" .ts files only and excluded a test, so self_check passed while code it changed no longer compiled with its tests.
 * Returns why the check would be hollow, or undefined when tsconfig.json is whole.
 */
export function typecheckNarrowed(root: string): string | undefined {
  let cfg: { include?: unknown; exclude?: unknown; files?: unknown };
  try { cfg = JSON.parse(fs.readFileSync(path.join(root, "tsconfig.json"), "utf8")); } catch { return undefined; }
  const include = Array.isArray(cfg.include) ? cfg.include.map(String) : [];
  const missing = ["src", "test"].filter((d) => !include.some((p) => p === d || p === `${d}/**/*` || p === `./${d}`));
  const excluded = Array.isArray(cfg.exclude) ? cfg.exclude.map(String).filter((p) => /^(\.\/)?(src|test)\b/.test(p)) : [];
  if (!missing.length && !excluded.length && cfg.files === undefined) return undefined;
  return `tsconfig.json no longer typechecks all of IMPEX (${[missing.length ? `not included: ${missing.join(", ")}` : "", excluded.length ? `excluded: ${excluded.join(", ")}` : "", cfg.files !== undefined ? "a files list" : ""].filter(Boolean).join("; ")}). Put back "include": ["src", "test", "evals"] with no exclude, and fix the type errors in the code instead of hiding them.`;
}
