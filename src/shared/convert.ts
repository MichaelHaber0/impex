// Pictures, sounds and moving pictures through ffmpeg, for both of IMPEX's lines: on a temporary file with fixed arguments and a
// time limit, one at a time, so a few users cannot fill the 1 GB server (ADR-0170; its own file since E-1857).
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const CONVERT_LIMITS = { convertMs: 30_000, maxPixels: 25_000_000, convertBytes: 400 * 1024 * 1024 };
/** For the part of ffmpeg that reads SVG: it maps more than 400 MB of address space and crashed there; it uses 26 MB of its own (measured 2026-12-24). */
export const SVG_SPACE = 1024 * 1024 * 1024;
/** True where a program's memory can be limited. */
export const prlimit = existsSync("/usr/bin/prlimit");

/** One file, or drawings that follow each other. */
export type Source = Buffer | { frames: readonly string[]; perSecond: number };
export interface Target { ext: string; args: string[]; /** How the file is read; stands before it. */ before?: string[]; /** The address space, when the usual one is too small. */ space?: number }

// One conversion at a time; at most 4 wait, more get "couldn't open" rather than piling up in memory.
let chain: Promise<unknown> = Promise.resolve();
let waiting = 0;
/** Runs ffmpeg with fixed arguments; undefined when it is not installed, overloaded or fails. */
export function convert(source: Source, out: Target, run: typeof spawn = spawn): Promise<Buffer | undefined> {
  if (waiting >= 5) return Promise.resolve(undefined);
  waiting++;
  const next = chain.then(() => convertNow(source, out, run)).finally(() => { waiting--; });
  chain = next.catch(() => undefined);
  return next;
}

async function convertNow(source: Source, out: Target, run: typeof spawn): Promise<Buffer | undefined> {
  const dir = mkdtempSync(join(tmpdir(), "impex-media-"));
  try {
    const one = Buffer.isBuffer(source), src = join(dir, one ? "in" : "%04d.svg"), dst = join(dir, `out.${out.ext}`);
    if (one) writeFileSync(src, source, { mode: 0o600 });
    else source.frames.forEach((f, i) => writeFileSync(join(dir, `${String(i).padStart(4, "0")}.svg`), f, { mode: 0o600 }));
    const ok = await new Promise<boolean>((resolve) => {
      // Hardened: local file input only, one thread, at most 25 megapixels decoded (a 731 KB PNG of 16000x16000 took
      // 826 MB in review), and the child's address space capped where prlimit exists, so one upload cannot fill 1 GB.
      // -filter_threads 1 too (E-278): under the address-space cap the scale filter's extra threads sometimes failed
      // to start on a busy machine ("Resource temporarily unavailable"), turning an ordinary picture into "couldn't open".
      const args = ["-nostdin", "-hide_banner", "-loglevel", "error", "-threads", "1", "-filter_threads", "1", "-protocol_whitelist", "file", "-max_pixels", String(CONVERT_LIMITS.maxPixels), ...(one ? [] : ["-framerate", String(source.perSecond)]), ...(out.before ?? []), "-i", src, ...out.args, "-y", dst];
      const p = prlimit ? run("prlimit", [`--as=${out.space ?? CONVERT_LIMITS.convertBytes}`, "--", "ffmpeg", ...args], { stdio: "ignore", timeout: CONVERT_LIMITS.convertMs }) : run("ffmpeg", args, { stdio: "ignore", timeout: CONVERT_LIMITS.convertMs });
      p.on("error", () => resolve(false));
      p.on("close", (code) => resolve(code === 0));
    });
    return ok ? readFileSync(dst) : undefined;
  } catch { return undefined; } finally { rmSync(dir, { recursive: true, force: true }); }
}

/** A drawing as a PNG: IMPEX's own chart, or one that went through svg-check.ts. Undefined where none can be made. */
export const svgPng = (svg: string, run?: typeof spawn) => convert(Buffer.from(svg, "utf8"), { ext: "png", args: ["-frames:v", "1", "-f", "image2"], space: SVG_SPACE }, run);
