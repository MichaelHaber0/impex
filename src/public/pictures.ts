// Pictures for the public number (ADR-0400, E-1849): drawn from words by the open service that needs no key. It draws one picture
// every 45 seconds for everybody on this address, so the whole line shares one queue (PictureDesk). Nothing of the person goes
// out but the words of the picture, and what is never drawn is refused here, before anything is sent.
import { z } from "zod";
import { fileNameOf } from "../shared/cards.ts";
import { neverDrawn } from "../shared/picture-words.ts";
import { PICTURE_GAP_MS, pictureUrl, pictureWait, readPicture, type OpenPicture, type PictureAsk } from "../tools/builtin/open-picture.ts";
import { NotAttempted } from "../tools/outcome.ts";
import type { Tool } from "../tools/registry.ts";
import type { TurnFiles } from "./files.ts";
import type { WebTurn } from "./web.ts";

/** The longest a person waits for their turn; the picture itself takes seconds. */
const PATIENCE_MS = 60_000;
const ASK_MS = 45_000;

export interface DeskOptions { fetch: typeof fetch; now?: () => number; pause?: (ms: number, signal: AbortSignal) => Promise<void> }

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { signal.removeEventListener("abort", stop); resolve(); }, ms);
    const stop = () => { clearTimeout(t); reject(new Error("Stopped.")); };
    signal.addEventListener("abort", stop, { once: true });
  });
}

/** One per process: it knows when the service takes the next picture and who is waiting. */
export class PictureDesk {
  private readonly o: DeskOptions;
  private readonly now: () => number;
  /** When the service takes the next one. */
  private free = 0;
  /** How many are being drawn or waiting. */
  private ahead = 0;
  private last: Promise<unknown> = Promise.resolve();

  constructor(o: DeskOptions) { this.o = o; this.now = o.now ?? Date.now; }

  async draw(ask: PictureAsk, signal: AbortSignal): Promise<OpenPicture> {
    const due = Math.max(0, this.free - this.now()) + this.ahead * PICTURE_GAP_MS;
    if (due > PATIENCE_MS) throw new NotAttempted(`The free picture service draws one picture every 45 seconds for everybody, and others are waiting. Tell the user to ask again in about ${Math.ceil(due / 60_000)} minutes.`);
    this.ahead++;
    const turn = this.last.then(() => this.ask(ask, signal)).finally(() => { this.ahead--; });
    this.last = turn.catch(() => {});
    return turn;
  }

  private async ask(ask: PictureAsk, signal: AbortSignal): Promise<OpenPicture> {
    const until = this.now() + PATIENCE_MS;
    for (;;) {
      signal.throwIfAborted();
      const due = this.free - this.now();
      if (due > 0) await (this.o.pause ?? wait)(due, signal);
      const res = await this.o.fetch(pictureUrl({ ...ask, safe: true }), { signal: AbortSignal.any([signal, AbortSignal.timeout(ASK_MS)]) });
      const again = await pictureWait(res);
      this.free = this.now() + (again ?? PICTURE_GAP_MS);
      if (again === undefined) {
        if (!res.ok) { await res.body?.cancel(); throw new Error(`The picture service did not draw this (HTTP ${res.status}). Word it more simply, without anything it may take offence at, or leave it.`); }
        return readPicture(res);
      }
      if (this.free > until) throw new Error("The free picture service is busy. Tell the user to ask again in a few minutes.");
    }
  }
}

const SIZES = { square: [768, 768], wide: [1024, 576], tall: [576, 1024] } as const;
const input = z.object({
  prompt: z.string().trim().min(3).max(600).describe("What to draw, in English: the subject, the place, the style (photo, watercolor, cartoon, logo), light and colours. Writing inside a picture mostly comes out wrong: leave it out."),
  people: z.enum(["nobody", "invented", "real"]).describe("Who is in it. real: a famous person or anybody the user knows, themselves too."),
  shape: z.enum(["square", "wide", "tall"]).default("square").describe("tall for a phone wallpaper."),
  title: z.string().trim().max(60).optional().describe("The file's name: Cat in a hat."),
}).strict();

export function pictureTool(out: TurnFiles, o: { desk: PictureDesk; web: Pick<WebTurn, "leaks">; userText: string }): Tool<z.input<typeof input>> {
  return {
    name: "make_picture",
    description: "Draw a picture from words: an illustration, logo, wallpaper, cartoon, card. It is sent with your reply. Not for real people, not a photo of something that exists, and it cannot change a picture the user sent.",
    risk: "reversible", input,
    async run({ prompt, people, shape = "square", title }, ctx) {
      if (people === "real") throw new NotAttempted("Not drawn: no pictures of real people, not of the user either. Say so, and offer one with an invented person or without people.");
      const why = neverDrawn(prompt) ?? neverDrawn(o.userText) ?? (o.web.leaks(prompt) ? "Not drawn: after reading web pages, words from the user's saved notes do not go out. Describe the picture in the user's own words." : undefined);
      if (why) throw new NotAttempted(why);
      const [width, height] = SIZES[shape];
      const p = await o.desk.draw({ prompt, width, height }, ctx.signal);
      return `${out.add({ name: fileNameOf((title || prompt.slice(0, 40)).replace(/\.(?:png|jpe?g)$/i, ""), p.ext), mime: p.mime, bytes: p.bytes, text: `A picture drawn from these words: ${prompt}` })} A free picture service drew it and you have not seen it, so do not describe details as facts.`;
    },
  };
}
