// Programs that open a stranger's file or draw one, for both of IMPEX's lines: ffmpeg for pictures, sounds and moving pictures,
// pdftotext and pdftoppm for PDFs. On a temporary file with fixed arguments, a time limit and a memory limit, one at a time, so a few users
// cannot fill the 1 GB server (ADR-0170, E-1501; its own file since E-1857).
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { freeBeside, roomBeside } from "./room.ts";

export const CONVERT_LIMITS = { convertMs: 30_000, maxPixels: 25_000_000,
  /** Megabytes for a program that opens a stranger's file: the most it may have, as prlimit counts it (ffmpeg's libraries alone are 53), and what an ordinary file really uses (measured 2026-12-22).
   *  A PDF's program gets no more than is free (E-2244). */
  pdf: [24, 12], voice: [80, 14], picture: [96, 58] } as const;
const [prlimit, choom] = ["prlimit", "choom"].map((name) => existsSync(`/usr/bin/${name}`));

// One program at a time, whether for a picture, a voice note or a PDF (E-1501): two would not fit beside the line in its 180 MB. As
// many wait as messages are answered at once (12, ADR-0305): each holds its file anyway, and turning them away at four waiting left 7 of 25
// scans unread (E-2244). More get "couldn't open".
const AT_ONCE = 12;
/** Each file in the queue also holds one of the twelve places in which messages are answered. Once a file has taken this long, only `FEW` may be in it until
 *  one is quick again: slow files must not keep everybody's texts waiting. */
export const SLOW_FILE = { ms: 10_000 };
const FEW = 5;
let chain: Promise<unknown> = Promise.resolve();
let waiting = 0, slow = false;
/** Those whose turn has not come; calling one sends it away. */
const line: (() => void)[] = [];
export function inTurn<T>(work: () => Promise<T | undefined>): Promise<T | undefined> {
  if (waiting >= (slow ? FEW : AT_ONCE)) return Promise.resolve(undefined);
  waiting++;
  return new Promise<T | undefined>((resolve, reject) => {
    let gone = false;
    const leave = () => { gone = true; waiting--; resolve(undefined); };
    line.push(leave);
    chain = chain.then(async () => {
      if (gone) return;
      line.splice(line.indexOf(leave), 1);
      let quick = true;
      const timer = setTimeout(() => { quick = false; slow = true; for (const l of line.splice(FEW - 1)) l(); }, SLOW_FILE.ms);
      try { resolve(await work()); } catch (e) { reject(e as Error); } finally { clearTimeout(timer); waiting--; if (quick) slow = false; }
    });
  });
}

/**
 * Whether something that takes `mb` fits beside this service in the memory both may have together (systemd's MemoryMax); true where
 * that is not known. When it runs out, the kernel ends a program or the line itself, and systemd may stop the service for either (E-1502).
 */
export function fits(mb: number): boolean {
  const may = limit();
  return !may || roomBeside(mb * 1024 * 1024, may);
}
const limit = () => process.platform === "linux" ? process.constrainedMemory() : 0;

/** How long a file waits for room: the messages being answered at the moment go, and what they held with them (E-2244). */
export const ROOM_WAIT = { ms: 6_000, look: 500 };
async function room(mb: number, ms: number): Promise<boolean> {
  for (const until = Date.now() + Math.min(ROOM_WAIT.ms, ms); ; await sleep(ROOM_WAIT.look)) {
    if (fits(mb)) return true;
    if (Date.now() + ROOM_WAIT.look > until) return false;
  }
}

/**
 * Runs a program that opens a stranger's file (E-1501). It has the memory ordinary files need and no more (a prepared PDF of 74 KB
 * took 380 MB and ended the line for everybody); should memory run out all the same, it goes and the line stays; it is ended
 * for good when its time is over; and it is told nothing of this service's environment, which holds keys. Gives back its exit code,
 * -1 for a crash, undefined when it did not run or was ended.
 */
export async function runOnFile(program: "ffmpeg" | "pdftotext" | "pdftoppm", args: string[], [data, used]: readonly [number, number], run: typeof spawn, ms: number = CONVERT_LIMITS.convertMs): Promise<number | undefined> {
  if (!(await room(used, ms))) return undefined;
  // pdftotext touches nearly all it may have, so what is free now is its limit; ffmpeg counts 53 MB of libraries it does not touch.
  const free = limit() && program === "pdftotext" ? Math.floor(freeBeside(limit()) / 1024 / 1024) : data;
  const most = Math.max(used, Math.min(data, free));
  // --data counts what the program writes to; --as, used before, also counted what its threads only reserve, so an ordinary file
  // could fail on a busy machine. Small stacks: each thread's counts in full. --fsize: a small file can unpack to more than the disk has.
  const command = [...(choom ? ["choom", "-n", "1000", "--"] : []), ...(prlimit ? ["prlimit", `--data=${most * 1024 * 1024}`, "--stack=1048576", "--fsize=16777216", "--"] : []), program, ...args];
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(?:PATH|TMPDIR|TMP|TEMP|LANG|LC_\w+|SYSTEMROOT|PATHEXT)$/i.test(k)));
  return await new Promise((resolve) => {
    const p = run(command[0]!, command.slice(1), { stdio: "ignore", timeout: ms, killSignal: "SIGKILL", env });
    p.on("error", () => resolve(undefined));
    p.on("close", (code, signal) => resolve(code ?? (signal === "SIGKILL" ? undefined : -1)));
  });
}

/** One file, several that are worked on together, or drawings that follow each other. */
export type Source = Buffer | { frames: readonly string[]; perSecond: number } | { files: readonly { bytes: Buffer; before?: readonly string[]; /** Its ending, where ffmpeg goes by that: a drawing. */ ext?: "svg" }[] };
export interface Target { ext: string; args: string[]; /** How the file is read; stands before it. */ before?: string[]; /** Megabytes, like `picture` above, where neither that nor `voice` fits. */ memory?: readonly [number, number] }

/** Runs ffmpeg with fixed arguments; undefined when it is not installed, overloaded or fails. */
export function convert(source: Source, out: Target, run: typeof spawn = spawn): Promise<Buffer | undefined> {
  return inTurn(async () => {
    const dir = mkdtempSync(join(tmpdir(), "impex-media-"));
    try {
      const src = join(dir, Buffer.isBuffer(source) ? "in" : "%04d.svg"), dst = join(dir, `out.${out.ext}`), one = !("frames" in source);
      const given = Buffer.isBuffer(source) ? [src] : "files" in source ? source.files.map((f, i) => join(dir, `in${i}${f.ext ? `.${f.ext}` : ""}`)) : [src];
      if (Buffer.isBuffer(source)) writeFileSync(src, source, { mode: 0o600 });
      else if ("files" in source) source.files.forEach((f, i) => writeFileSync(given[i]!, f.bytes, { mode: 0o600 }));
      else source.frames.forEach((f, i) => writeFileSync(join(dir, `${String(i).padStart(4, "0")}.svg`), f, { mode: 0o600 }));
      // Hardened: local file input only, one thread, at most 25 megapixels decoded (a 731 KB PNG of 16000x16000 took 826 MB in review).
      // -filter_threads 1 too (E-278): under a memory cap the scale filter's extra threads sometimes failed to start on a
      // busy machine ("Resource temporarily unavailable"), turning an ordinary picture into "couldn't open".
      const args = ["-nostdin", "-hide_banner", "-loglevel", "error", "-threads", "1", "-filter_threads", "1", "-protocol_whitelist", "file", "-max_pixels", String(CONVERT_LIMITS.maxPixels), ...(one ? [] : ["-framerate", String((source as { perSecond: number }).perSecond)]), ...(out.before ?? []), ...given.flatMap((file, i) => [...("files" in source ? source.files[i]!.before ?? [] : []), "-i", file]), ...out.args, "-y", dst];
      return await runOnFile("ffmpeg", args, out.memory ?? (/^(?:jpg|png)$/.test(out.ext) ? CONVERT_LIMITS.picture : CONVERT_LIMITS.voice), run) === 0 ? readFileSync(dst) : undefined;
    } catch { return undefined; } finally { rmSync(dir, { recursive: true, force: true }); }
  });
}

/** A drawing as a PNG: IMPEX's own chart, or one that went through svg-check.ts. Undefined where none can be made. */
export const svgPng = (svg: string, run?: typeof spawn) => convert(Buffer.from(svg, "utf8"), { ext: "png", args: ["-frames:v", "1", "-f", "image2"] }, run);
