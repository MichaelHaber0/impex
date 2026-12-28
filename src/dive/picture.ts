// The picture IMPEX Dive draws after (ADR-0444, part two): made by the free picture service that IMPEX uses elsewhere, from the few words of
// what to draw. Only those words leave the computer.
import { textMayCarryOut } from "../tools/builtin/exfil.ts";
import { pictureUrl, pictureWait, readPicture } from "../tools/builtin/open-picture.ts";

/** The service allows one picture every 45 seconds for each address. */
const TRIES = 4, LONGEST_WAIT_MS = 60_000;
/** The most points its free tier gives. */
const AREA = 768 * 768;

export type PictureMaker = (words: string, shape: { w: number; h: number }, signal: AbortSignal) => Promise<Buffer>;

export function createPictureMaker(o: { fetch: typeof globalThis.fetch; sleep?: (ms: number, signal: AbortSignal) => Promise<void> }): PictureMaker {
  const sleep = o.sleep ?? ((ms, signal) => new Promise<void>((resolve, reject) => {
    const stop = () => { clearTimeout(t); reject(new Error("Stopped.")); };
    const t = setTimeout(() => { signal.removeEventListener("abort", stop); resolve(); }, ms);
    signal.addEventListener("abort", stop, { once: true });
  }));
  return async (words, shape, signal) => {
    if (textMayCarryOut(words)) throw new Error("Describe what to draw in a few plain words, without addresses, numbers or names of real people.");
    const k = Math.sqrt(AREA / (shape.w * shape.h)), side = (v: number) => Math.max(256, Math.floor((v * k) / 32) * 32);
    const url = pictureUrl({ prompt: `${words}, realistic black and white photograph, soft side light, strong shadows, plain white background, nothing else in the picture`, width: side(shape.w), height: side(shape.h), safe: true });
    for (let i = 1; ; i++) {
      const res = await o.fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]) });
      const wait = await pictureWait(res);
      if (wait === undefined) {
        if (!res.ok) throw new Error(`The free picture service did not answer (${res.status}).`);
        return (await readPicture(res)).bytes;
      }
      if (i >= TRIES) throw new Error("The free picture service is busy right now. Try again in a few minutes, or draw it with lines of your own.");
      await sleep(Math.min(LONGEST_WAIT_MS, wait + 1500), signal);
    }
  };
}
