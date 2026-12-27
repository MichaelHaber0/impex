// Moving pictures (ADR-0400, E-1857): a model writes a small program that draws every moment as SVG, the sealed box (program.ts) runs
// it, and the ffmpeg of this computer makes a GIF or a video of the drawings. It costs nothing and leaves this computer nowhere.
import { z } from "zod";
import { fileNameOf } from "../../shared/cards.ts";
import { convert, CONVERT_LIMITS } from "../../shared/convert.ts";
import { checkedSvg, framed } from "../../shared/svg-check.ts";
import { NotAttempted } from "../outcome.ts";
import type { Tool, ToolOutput } from "../registry.ts";
import { runProgram } from "./program.ts";

/** `chars`: of all drawings together. `bytes`: a chat takes no larger file. */
export const MOVING_LIMITS = { seconds: 12, pictures: 120, side: 640, chars: 3_000_000, bytes: 4 * 1024 * 1024 };
export interface MadeFile { name: string; mime: string; bytes: Buffer }
/** What the user is told about a file that was handed over. */
export type Keep = (f: MadeFile) => string | ToolOutput;
export interface StudioOptions { keep: Keep; /** False: this computer has no room for a run now. */ room?: () => boolean; /** The memory of the program. */ bytes?: number; group?: string }

const refused = (e: unknown) => new NotAttempted(e instanceof Error ? e.message : String(e));
/** The program with its function `name`, however the model wrote it: named, only the function, or only its inside. */
export function withFunction(code: string, name: string, args: string): string {
  if (new RegExp(`\\b(?:function\\s+${name}\\b|${name}\\s*=)`).test(code)) return code;
  if (/^\s*(?:function\b|\(?[\w\s,]{0,40}\)?\s*=>)/.test(code)) return `const ${name} = ${code.trim().replace(/;$/, "")};`;
  return `function ${name}(${args}) {${code}\n}`;
}

const input = z.object({
  filename: z.string().trim().min(1).max(80).describe("With .gif, or .mp4 for a video."),
  seconds: z.number().min(0.2).max(MOVING_LIMITS.seconds),
  width: z.number().int().min(50).max(MOVING_LIMITS.side).optional(), height: z.number().int().min(50).max(MOVING_LIMITS.side).optional(),
  code: z.string().min(1).max(30_000).describe("JavaScript that defines frame(t): t goes from 0 to 1, it returns the SVG elements of that moment as a string, on WIDTH x HEIGHT points (400 x 400 unless you say). Example: function frame(t) { return `<circle cx=\"200\" cy=\"${200 + 150 * Math.sin(t * 6.283)}\" r=\"25\" fill=\"red\"/>`; }"),
}).strict();

export function animationTool(o: StudioOptions): Tool<z.infer<typeof input>> {
  return {
    name: "make_animation",
    description: "Make a moving picture for the user, a GIF or a short video of drawn shapes and text, from a small program. It has no photos, films or sound.",
    risk: "reversible", contained: true, repeatSafe: true, timeoutMs: 120_000, ...(o.group ? { group: o.group } : {}), input,
    async run({ filename, seconds, width: w = 400, height: h = 400, code }, ctx) {
      const ending = /\.([a-z0-9]{2,5})$/i.exec(filename)?.[1]?.toLowerCase() ?? "gif", width = w + (w % 2), height = h + (h % 2); // a video has even sides
      if (ending !== "gif" && ending !== "mp4") throw new NotAttempted(`A moving picture is a .gif or .mp4 file here, not .${ending}.`);
      if (o.room && !o.room()) throw new Error("There is no room for a program on this server right now. Try again in a minute.");
      const perSecond = seconds * 20 <= MOVING_LIMITS.pictures ? 20 : 10, count = Math.max(2, Math.round(seconds * perSecond));
      const all = `globalThis.WIDTH = ${width}; globalThis.HEIGHT = ${height}; ${withFunction(code, "frame", "t, i")}
;(() => { const all = []; for (let i = 0; i < ${count}; i++) { const s = frame(i / ${count}, i), text = Array.isArray(s) ? s.join("") : s; if (typeof text !== "string") throw new Error("frame(" + i / ${count} + ") gave " + text + ". It must return SVG elements as a string."); all.push(text.replaceAll("\\u0001", "")); } saveFile("frames", all.join("\\u0001")); })();`;
      const r = await runProgram(all, { signal: ctx.signal, fileChars: MOVING_LIMITS.chars, ...(o.bytes ? { bytes: o.bytes } : {}) });
      if (r.error !== undefined) throw new NotAttempted(`The program stopped: ${r.error}`);
      const drawn = (r.files.find((f) => f.name === "frames")?.text ?? "").split("\u0001");
      if (drawn.length !== count) throw new NotAttempted("The program did not draw every moment. Define frame(t) and return the SVG elements as a string.");
      if (new Set(drawn).size === 1) throw new NotAttempted("Nothing moves: frame(t) gives the same drawing for every t. Use t in it.");
      let frames: string[];
      try { frames = drawn.map((f) => framed(checkedSvg(f), width, height)); } catch (e) { throw refused(e); }
      const bytes = await film(frames, perSecond, ending);
      if (!bytes) throw new Error("No moving picture can be made here right now. Offer one that moves in the browser instead (make a web page with CSS or a canvas), and say so.");
      const said = o.keep({ name: fileNameOf(filename.replace(/\.[a-z0-9]{2,5}$/i, ""), ending), mime: ending === "gif" ? "image/gif" : "video/mp4", bytes });
      const about = `${seconds} seconds, ${count} pictures of ${width} x ${height}.`;
      return typeof said === "string" ? `${said}\n${about}` : { ...said, text: `${said.text}\n${about}` };
    },
  };
}

/**
 * A GIF of many colours may be too large for a chat: then it is made smaller. Each picture has its own colours: one palette for all
 * kept every picture in memory, 245 MB for 120 of them, and the public line has 180 for everything; this way it is 60 (measured 2026-12-26).
 */
async function film(frames: string[], perSecond: number, ending: "gif" | "mp4"): Promise<Buffer | undefined> {
  for (const part of [1, 0.7, 0.5]) {
    const size = part === 1 ? "" : `scale=trunc(iw*${part}/2)*2:-2,`;
    const args = ending === "gif" ? ["-filter_complex", `${size}split[a][b];[a]palettegen=stats_mode=single[p];[b][p]paletteuse=new=1:dither=bayer:bayer_scale=4`, "-loop", "0"]
      : ["-vf", `${size}format=yuv420p`, "-c:v", "libx264", "-preset", "veryfast", "-threads", "1", "-movflags", "+faststart"];
    const bytes = await convert({ frames, perSecond }, { ext: ending, args, memory: ending === "gif" ? CONVERT_LIMITS.picture : [160, 90] });
    if (!bytes || bytes.length <= MOVING_LIMITS.bytes) return bytes;
  }
  return undefined;
}
