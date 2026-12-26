// A small program that a model writes and IMPEX runs at once (ADR-0400, E-1847): puzzles, simulations, random picks and
// passwords, sorting, counting, converting data. It runs in a sealed box (program-box.ts): an engine of its own in a process of
// its own, without files, network or anything of this computer, ended after some seconds and some megabytes. So it is safe for
// a stranger's request too, and both of IMPEX's lines use it.
import { spawn } from "node:child_process";
import { randomBytes, randomInt } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { zoneOffsetMin } from "../../shared/local-time.ts";
import { NotAttempted } from "../outcome.ts";
import type { Tool, ToolOutput } from "../registry.ts";
import type { BoxJob, BoxResult } from "./program-box.ts";

const MB = 1024 * 1024;
const BOX = fs.realpathSync(fileURLToPath(new URL("./program-box.ts", import.meta.url)));
/** `waiting`: this many programs at most, with the one that runs. */
export const PROGRAM_LIMITS = { ms: 5_000, bytes: 32 * MB, out: 4_000, files: 3, fileChars: 300_000, code: 30_000, waiting: 5 };
export interface ProgramOptions { message?: string; zone?: string; ms?: number; /** The memory the program may use. */ bytes?: number; out?: number; /** Of all the files it saves together. */ fileChars?: number; signal?: AbortSignal; engine?: string }

/** True when a server that may use `limit` bytes in all has room for the box (at most 56 MB with 16 MB for the program; measured 2026-12-24). */
export function roomFor(limit: number): boolean {
  let own = process.memoryUsage().rss;
  // The pages of files (Node itself) are given back when others need the room; what the process wrote is not.
  try { const m = /RssAnon:\s+(\d+) kB/.exec(fs.readFileSync("/proc/self/status", "utf8")); if (m) own = Number(m[1]) * 1024; } catch { /* not Linux */ }
  return own + 60 * MB <= limit;
}

let chain: Promise<unknown> = Promise.resolve();
let waiting = 0;

/** Runs the program when it is its turn: one at a time, so that several people cannot fill a small server. */
export async function runProgram(code: string, o: ProgramOptions = {}): Promise<BoxResult> {
  if (waiting >= PROGRAM_LIMITS.waiting) throw new Error("The box for programs is busy with others right now. Try once more in a minute.");
  waiting++;
  const turn = chain.then(() => once(code, o));
  chain = turn.catch(() => undefined);
  try { return await turn; } finally { waiting--; }
}

/**
 * How the box is started: a process of its own (29 MB and 3 threads, 0.13 s to start; measured 2026-12-24). What it uses is given
 * back whole, and if it fails, it fails alone. It may read `box` and the engine's folder, nothing else, and has none of IMPEX's
 * settings. It is told where the engine is: a search from its own place would read folders it may not (a linked node_modules).
 */
export function boxProcess(box: string, engine: string): { args: string[]; env: Record<string, string> } {
  const root = process.env.SystemRoot; // Windows' own programs do not start without it
  return { env: root ? { SystemRoot: root } : {}, args: ["--permission", `--allow-fs-read=${box}`, `--allow-fs-read=${engine}${path.sep}`, "--max-old-space-size=32", "--max-semi-space-size=1", "--v8-pool-size=1", "--no-warnings", box, engine] };
}

function once(code: string, o: ProgramOptions): Promise<BoxResult> {
  const ms = o.ms ?? PROGRAM_LIMITS.ms, out = o.out ?? PROGRAM_LIMITS.out, bytes = o.bytes ?? PROGRAM_LIMITS.bytes, fileChars = o.fileChars ?? PROGRAM_LIMITS.fileChars;
  const stopped = new Error("The program was stopped."), full = `It needed more memory than there is (${bytes / MB} MB).`;
  if (o.signal?.aborted) return Promise.reject(stopped);
  let engine: string;
  try { engine = path.dirname(createRequire(import.meta.url).resolve(`${o.engine ?? "quickjs-wasi"}/quickjs.wasm`)); } catch { return Promise.reject(new Error("The engine for programs is not installed on this computer (npm ci in IMPEX's folder puts it there).")); }
  const job: BoxJob = { code, message: o.message ?? "", ms, bytes, out, files: PROGRAM_LIMITS.files, fileChars,
    west: o.zone ? -zoneOffsetMin(o.zone, Date.now()) : 0, seed: Array.from({ length: 4 }, () => randomInt(2 ** 32) | 0), random: randomBytes(4096).toString("hex") };
  return new Promise((resolve, reject) => {
    const { args, env } = boxProcess(BOX, engine);
    const child = spawn(process.execPath, args, { env, stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
    const parts: Buffer[] = [];
    let size = 0, over = false;
    const done = (end: () => void) => { if (over) return; over = true; clearTimeout(late); o.signal?.removeEventListener("abort", stop); child.kill("SIGKILL"); end(); };
    const ended = (error: string) => done(() => resolve({ out: "", cut: false, error, files: [] }));
    const stop = () => done(() => reject(stopped));
    // The engine ends a program by itself; this is for the case that it cannot. A busy small server may need seconds to start it.
    const tooLong = () => ended(`It took longer than ${ms / 1000} seconds and was ended.`);
    let late = setTimeout(tooLong, ms + 10_000);
    o.signal?.addEventListener("abort", stop, { once: true });
    if (child.pid !== undefined) {
      // IMPEX goes first: the box waits when the processor is busy, and when memory runs out the system ends the box, not IMPEX.
      try { os.setPriority(child.pid, 10); } catch { /* it runs all the same */ }
      try { fs.writeFileSync(`/proc/${child.pid}/oom_score_adj`, "1000"); } catch { /* only Linux has it */ }
    }
    child.stdout.once("data", () => { if (!over) { clearTimeout(late); late = setTimeout(tooLong, ms + 1_500); } });
    child.stdout.on("data", (d: Buffer) => { size += d.length; if (size > 16 * MB) ended(full); else parts.push(d); });
    child.stdin.on("error", () => { /* it ended before it had read the job: "close" says so */ });
    child.on("error", () => done(() => reject(new Error("The box for programs could not be started. Try once more in a minute."))));
    child.on("close", (_code, signal) => {
      let r: (Partial<BoxResult> & { failed?: string }) | undefined;
      try { r = JSON.parse(Buffer.concat(parts).toString("utf8")) as typeof r; } catch { /* it broke down before it could answer */ }
      if (r && r.failed === undefined) return done(() => resolve(checked(r, out, fileChars)));
      ended(signal === "SIGKILL" || signal === "SIGABRT" || /out of memory|allocat|grow/i.test(r?.failed ?? "") ? full : /call stack/i.test(r?.failed ?? "") ? "What it made is nested too deeply to be shown." : "The box broke down under it.");
    });
    child.stdin.end(JSON.stringify(job));
  });
}

/** What the box says about itself is only believed as far as it has the right shape and size. */
function checked(r: Partial<BoxResult>, out: number, fileChars: number): BoxResult {
  const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : undefined);
  const value = text(r.value, out), error = text(r.error, 800);
  const files = (Array.isArray(r.files) ? r.files : []).slice(0, PROGRAM_LIMITS.files).flatMap((f) => { const name = text(f?.name, 90), body = text(f?.text, fileChars); return name && body !== undefined ? [{ name, text: body }] : []; });
  return { out: text(r.out, out) ?? "", cut: r.cut === true, ...(value !== undefined ? { value } : {}), ...(error !== undefined ? { error } : {}), files };
}

const input = z.object({ code: z.string().min(1).max(PROGRAM_LIMITS.code).describe("Plain JavaScript, also when another language was asked for. No import, require, fetch or timers.") }).strict();

/** What the user is told about a file that was handed over, and on Michael's line the file as his artifact. */
type Saved = string | { text: string; artifact: { name: string; path: string } };

export function programTool(o: { message?: () => string; zone?: () => string | undefined; /** False: this computer has no room for a run now. */ room?: () => boolean; /** Hands a file over and says so; a drawing comes with its picture. */ save?: (name: string, text: string, tainted: boolean) => Saved | Promise<Saved | Saved[]>; bytes?: number; out?: number; group?: string }): Tool<z.infer<typeof input>> {
  return {
    name: "run_program",
    description: "Write and run a small program at once, for whatever needs exact work: a puzzle, a simulation, statistics, random picks and passwords, sorting, counting letters or words, dates, converting or checking data. "
      + `print(...) shows a result${o.message ? ", `message` holds the user's own message" : ""}${o.save ? ", saveFile(name, text) gives the user a file (an .svg comes with its picture)" : ""}. It has ${PROGRAM_LIMITS.ms / 1000} seconds and no network, files or modules.`,
    // Nothing leaves the box but what it shows and the files it hands over.
    risk: "reversible", riskFor: ({ code }) => (code.includes("saveFile") ? "reversible" : "read_only"), contained: true, repeatSafe: true, timeoutMs: 60_000, ...(o.group ? { group: o.group } : {}), input,
    async run({ code }, ctx): Promise<string | ToolOutput> {
      if (o.room && !o.room()) throw new Error("There is no room for a program on this server right now. Try again in a minute, or work it out without one and say that it was not run.");
      const zone = o.zone?.(), r = await runProgram(code, { signal: ctx.signal, ...(o.message ? { message: o.message() } : {}), ...(zone ? { zone } : {}), ...(o.out ? { out: o.out } : {}), ...(o.bytes ? { bytes: o.bytes } : {}) });
      const printed = [...(r.out ? [`Printed:\n${r.out}`] : []), ...(r.value !== undefined ? [`Result: ${r.value}`] : []), ...(r.cut ? ["(More than fits was printed; the rest is cut. Print less, or use saveFile.)"] : [])];
      // Its words may say anything ("timed out"): a program that stopped did nothing, whatever they are.
      if (r.error !== undefined) throw new NotAttempted([`The program stopped: ${r.error}`, ...printed].join("\n"));
      const saved: Saved[] = [];
      if (o.save) for (const f of r.files) saved.push(...[await o.save(f.name, f.text, ctx.tainted === true)].flat());
      // The files first: the record of a task keeps only the beginning of an answer.
      const text = [...saved.map((s) => (typeof s === "string" ? s : s.text)), ...printed].join("\n") || "The program ran and showed nothing. Print what the user should know.";
      const artifacts = saved.flatMap((s) => (typeof s === "string" ? [] : [s.artifact]));
      return artifacts.length ? { text, artifact: artifacts[0]!, artifacts } : text;
    },
  };
}
