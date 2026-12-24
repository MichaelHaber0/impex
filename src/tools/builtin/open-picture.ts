// The open picture service that draws without a key: Pollinations' Classic API (its document, terms and privacy policy, read
// 2026-12-24). Free for apps: one picture at a time and one every 45 seconds for each address, at most 768 x 768 points in area, a
// small logo in the corner. Past that it answers 402 with the seconds to wait, so it cannot bill. `safe` turns its strict filter
// on. Its terms forbid pornography and pictures of real people without their consent. It gets the words of the picture and nothing
// else, says it trains on none of them, and keeps results for up to 30 days under an address made of those words.
// Used by the public number (src/public/pictures.ts) and, without a key of his own, by the owner's generate_image.
export const PICTURE_GAP_MS = 45_000;
export const MAX_PICTURE_BYTES = 4 * 1024 * 1024;
const SERVICE = "https://image.pollinations.ai/prompt/";

export interface OpenPicture { bytes: Buffer; mime: "image/jpeg" | "image/png"; ext: "jpg" | "png" }
export interface PictureAsk { prompt: string; width: number; height: number; safe?: boolean }

/** The same words and seed give the same picture, so each ask has a seed of its own. */
export function pictureUrl(o: PictureAsk): URL {
  const url = new URL(SERVICE + encodeURIComponent(o.prompt));
  url.searchParams.set("width", String(o.width));
  url.searchParams.set("height", String(o.height));
  url.searchParams.set("nologo", "true");
  url.searchParams.set("seed", String(Math.floor(Math.random() * 1_000_000_000)));
  if (o.safe) url.searchParams.set("safe", "true");
  return url;
}

/** How long a full free tier asks to wait, in ms; undefined: this answer is something else. */
export async function pictureWait(res: Response): Promise<number | undefined> {
  if (![402, 429, 503].includes(res.status)) return undefined;
  const said = Number(res.headers.get("retry-after") ?? /Retry after (\d+)s/.exec(await res.text().catch(() => ""))?.[1]);
  return Number.isFinite(said) && said > 0 ? said * 1000 : res.status === 503 ? 6_000 : PICTURE_GAP_MS;
}

/** A JPEG without its notes (APP1, APP13, comments): the service writes the words of the picture into them. */
export function withoutNotes(jpeg: Buffer): Buffer {
  const out = [jpeg.subarray(0, 2)];
  let at = 2;
  while (at + 4 <= jpeg.length && jpeg[at] === 0xff) {
    const marker = jpeg[at + 1]!, next = at + 2 + jpeg.readUInt16BE(at + 2);
    if (marker === 0xda) return Buffer.concat([...out, jpeg.subarray(at)]);
    if (next > jpeg.length) return jpeg;
    if (![0xe1, 0xed, 0xfe].includes(marker)) out.push(jpeg.subarray(at, next));
    at = next;
  }
  return jpeg;
}

/** The picture in an answer, known by its first bytes and not by what the answer calls itself. */
export async function readPicture(res: Response): Promise<OpenPicture> {
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length > MAX_PICTURE_BYTES) throw new Error("The picture that came back is too large to send.");
  if (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return { bytes: withoutNotes(bytes), mime: "image/jpeg", ext: "jpg" };
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return { bytes, mime: "image/png", ext: "png" };
  throw new Error("The picture service sent back no picture.");
}
