// Changing a photo by rule (ADR-0453), for both of IMPEX's lines: cut, turn, resize, light, colour, blur, words on it, two side by side.
// ffmpeg does the work on a temporary file (convert.ts). Nothing is painted in or taken out: that needs an image model, which is not free.
import { textWidth } from "../tools/builtin/pdf.ts";
import { convert, CONVERT_LIMITS, fits, type Target } from "./convert.ts";
import { heicParts } from "./heic.ts";
import { jpegInfo, profileOf, profileParts } from "./jpeg.ts";

export const PHOTO_LIMITS = { side: 4096, bytes: 20 * 1024 * 1024 };
/**
 * How large a photo is worked on, by the memory there is beside this service (measured 2026-12-27 on a photo of 12 megapixels): whole
 * where there is plenty, else made smaller first. In megabytes: the most ffmpeg may have, and what it really uses.
 */
const ROOMS = [{ side: PHOTO_LIMITS.side, memory: [420, 240] }, { side: 1600, memory: [170, 85] }, { side: 1200, memory: [130, 66] }] as const;
interface Room { readonly side: number; readonly memory: readonly [number, number] }

export interface PhotoWords { words: string; place?: "top" | "middle" | "bottom" | undefined; color?: string | undefined; /** Percent of the picture's height, for one line. */ size?: number | undefined }
export interface PhotoEdits {
  /** Percent to cut off at each side. */
  cut?: { left?: number | undefined; right?: number | undefined; top?: number | undefined; bottom?: number | undefined } | undefined;
  /** Width to height, cut from the middle. */
  shape?: string | undefined;
  turn?: 90 | 180 | 270 | undefined; flip?: "left-right" | "upside-down" | undefined;
  width?: number | undefined; height?: number | undefined;
  /** From -100 to 100; 0 changes nothing. */
  brightness?: number | undefined; contrast?: number | undefined; color?: number | undefined; warmth?: number | undefined;
  black_and_white?: boolean | undefined; blur?: number | undefined; sharpen?: boolean | undefined;
  text?: PhotoWords | undefined; format?: "jpg" | "png" | undefined;
  /** At most so many kilobytes. */
  max_kb?: number | undefined;
}

const TURNED = ["", "hflip", "hflip,vflip", "vflip", "transpose=0", "transpose=1", "transpose=3", "transpose=2"];
/** A JPEG as the phone was held: the note of that is read here, because ffmpeg follows it in some versions and not in others. */
const upright = (b: Buffer) => { const i = jpegInfo(b); return { before: i ? ["-noautorotate"] : [], first: i ? TURNED[i.way - 1]! : "" }; };
const chain = (...f: (string | undefined)[]) => f.filter(Boolean).join(",") || "null";
const fit = (side: number) => `scale='if(gt(iw,ih),min(${side},iw),-2)':'if(gt(iw,ih),-2,min(${side},ih))'`;
/** One thread for writing too: with one for each core a photo of 12 megapixels did not get the memory it asked for. */
const JPG = (q: number, room: Room): Target => ({ ext: "jpg", args: ["-threads", "1", "-pix_fmt", "yuvj420p", "-q:v", String(q), "-map_metadata", "-1"], memory: room.memory });

/** A picture as an upright JPEG, its longer side `side` at most. A big JPEG is opened at half its size or less, which takes a quarter of the memory. */
export function smallerPhoto(b: Buffer, side: number, run: typeof convert = convert, q = 4, room: Room = side > 1600 ? ROOMS[2] : { side, memory: CONVERT_LIMITS.picture }): Promise<Buffer | undefined> {
  const t = JPG(q, room), h = heicParts(b), i = h ?? jpegInfo(b), times = i ? Math.floor(Math.log2(Math.max(i.width, i.height) / side) + 0.01) : 0;
  const make = (bytes: Buffer, before: string[], ...filters: string[]) => run({ files: [{ bytes, before }] }, { ...t, args: ["-frames:v", "1", "-vf", chain(...filters, fit(side)), ...t.args, "-f", "image2"] });
  if (h) {
    const by = 2 ** Math.min(2, Math.max(0, times)); // its tiles are made smaller before they are put together
    return make(h.film, ["-f", "hevc"], by > 1 ? `scale=iw/${by}:ih/${by}` : "", `tile=${h.columns}x${h.rows}`, `crop=${Math.floor(h.width / by)}:${Math.floor(h.height / by)}:0:0`, h.turn);
  }
  const u = upright(b), half = Math.min(3, Math.max(0, times));
  return make(b, [...u.before, ...(half ? ["-lowres", String(half)] : [])], u.first);
}

/** Width and height of a PNG, JPEG or HEIC, held upright. */
export function sizeOf(b: Buffer): { width: number; height: number } | undefined {
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  const i = jpegInfo(b), h = i ? undefined : heicParts(b);
  if (h) return /transpose/.test(h.turn) ? { width: h.height, height: h.width } : { width: h.width, height: h.height };
  return i && (i.way > 4 ? { width: i.height, height: i.width } : { width: i.width, height: i.height });
}

const signed = (n: number | undefined) => Math.max(-100, Math.min(100, n ?? 0)) / 100;
const round = (n: number) => String(Math.round(n * 1000) / 1000);
/** The filters for all but the words and the file's size, in the order a person would do it. */
export function photoFilters(e: PhotoEdits): string[] {
  const out: string[] = [], c = e.cut;
  if (c && [c.left, c.right, c.top, c.bottom].some(Boolean)) {
    const [l, r, t, b] = [c.left, c.right, c.top, c.bottom].map((x) => Math.max(0, x ?? 0) / 100) as [number, number, number, number];
    if (l + r > 0.95 || t + b > 0.95) throw new Error("That would cut nearly everything off. The four numbers are the percent to cut off at each side.");
    out.push(`crop=w='max(2,iw*${round(1 - l - r)})':h='max(2,ih*${round(1 - t - b)})':x='iw*${round(l)}':y='ih*${round(t)}'`);
  }
  if (e.turn) out.push({ 90: "transpose=1", 180: "hflip,vflip", 270: "transpose=2" }[e.turn]);
  if (e.flip) out.push(e.flip === "left-right" ? "hflip" : "vflip");
  if (e.shape) {
    const m = /^(\d{1,4}(?:\.\d+)?)\s*[:x/]\s*(\d{1,4}(?:\.\d+)?)$/.exec(e.shape.trim()), r = /^square$/i.test(e.shape.trim()) ? 1 : m && Number(m[2]) ? Number(m[1]) / Number(m[2]) : 0;
    if (!(r >= 0.1 && r <= 10)) throw new Error("shape is width to height, like 1:1, 4:5 or 16:9.");
    out.push(`crop=w='min(iw,ih*${round(r)})':h='min(ih,iw/${round(r)})'`);
  }
  const { width: w, height: h } = e;
  if (w && h) out.push(`scale=${w}:${h}:force_original_aspect_ratio=increase`, `crop=${w}:${h}`);
  else if (w) out.push(`scale=${w}:-2`);
  else if (h) out.push(`scale=-2:${h}`);
  const [bright, contrast, colour, warm] = [signed(e.brightness), signed(e.contrast), signed(e.color), signed(e.warmth)];
  // Brightness bends the middle and leaves black black and white white, so a face gets lighter and the sky does not burn out.
  const grey = e.black_and_white === true;
  if (bright || contrast || colour || grey) out.push(`eq=gamma=${round(2 ** (bright * 1.2))}:contrast=${round(1 + contrast * (contrast > 0 ? 0.6 : 0.7))}:saturation=${grey ? 0 : round(1 + colour * (colour > 0 ? 1.2 : 1))}`);
  if (warm && !grey) out.push(`lutyuv=u=val-${round(warm * 14)}:v=val+${round(warm * 12)}`.replace("--", "+").replace("+-", "-"));
  if (e.blur) out.push(`gblur=sigma=${round(Math.max(1, Math.min(100, e.blur)) * 0.4)}`);
  if (e.sharpen) out.push("unsharp=5:5:0.9");
  return out;
}

const inXml = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const COLOUR = /^(?:#[0-9a-f]{3}(?:[0-9a-f]{3})?|[a-z]{3,20})$/i;
const DARK = /^(?:black|navy|(?:dark|midnight)\w*|purple|indigo|maroon|brown|#(?:[0-5][0-9a-f]){3}|#[0-5]{3})$/i;
/** The words as a drawing of the picture's own size, seen through where nothing stands. They are broken into lines and as large as fits. */
export function wordsSvg(t: PhotoWords, width: number, height: number): string {
  const said = t.words.replace(/\p{C}/gu, (c) => (c === "\n" ? c : " ")).trim(), colour = t.color && COLOUR.test(t.color) ? t.color : "white";
  // The widest letters a bold face on this computer may have, against the narrow ones of the PDF's Helvetica.
  const wide = (s: string, size: number) => textWidth(s, "F2", size) * 1.15 + size * 0.2, room = width * 0.92;
  let size = Math.max(10, (Math.min(40, Math.max(2, t.size ?? 9)) / 100) * height), lines: string[] = [];
  for (;; size *= 0.92) {
    lines = said.split("\n").flatMap((par) => {
      const out = [""];
      for (const w of par.trim().split(/\s+/)) { const now = out.at(-1)!, next = now ? `${now} ${w}` : w; if (now && wide(next, size) > room) out.push(w); else out[out.length - 1] = next; }
      return out;
    });
    if (size <= 8 || (lines.length * size * 1.2 <= height * 0.9 && lines.every((l) => wide(l, size) <= room))) break;
  }
  const step = size * 1.2, tall = lines.length * step, margin = height * 0.04;
  const top = t.place === "top" ? margin : t.place === "middle" ? (height - tall) / 2 : height - margin - tall;
  const line = (s: string, i: number) => `<text x="${round(width / 2)}" y="${round(top + step * i + size * 0.92)}">${inXml(s)}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><g font-family="Helvetica, Arial, Liberation Sans, DejaVu Sans, sans-serif" font-weight="bold" font-size="${round(size)}" text-anchor="middle" fill="${colour}" stroke="${DARK.test(colour) ? "white" : "black"}" stroke-width="${round(size * 0.12)}" stroke-linejoin="round" paint-order="stroke">${lines.map(line).join("")}</g></svg>`;
}

export interface Photo { bytes: Buffer; ext: "jpg" | "png"; width: number; height: number; /** It was made smaller than it came, for want of memory here. */ smaller?: true }
/**
 * The changed photo, always upright and without the place and time it was taken. `second` stands beside the first, or under it.
 * Undefined when no picture can be worked on here (ffmpeg is missing or busy, or the file is damaged).
 */
export async function editPhoto(first: Buffer, e: PhotoEdits, o: { second?: Buffer; below?: boolean; png?: boolean; run?: typeof convert; fits?: typeof fits } = {}): Promise<Photo | undefined> {
  photoFilters(e); // says what is wrong before any work
  const rooms = ROOMS.filter((r) => (o.fits ?? fits)(r.memory[1]));
  for (const room of rooms.length ? rooms : [ROOMS[2]]) {
    const made = await editIn(room, first, e, o);
    if (made) return made;
  }
  return undefined;
}

async function editIn(room: Room, first: Buffer, e: PhotoEdits, o: { second?: Buffer; below?: boolean; png?: boolean; run?: typeof convert }): Promise<Photo | undefined> {
  const run = o.run ?? convert, ext = e.format ?? (o.png && !e.max_kb ? "png" : "jpg"), filters = photoFilters(e), end = Math.max(e.width ?? 0, e.height ?? 0) > 0 ? fit(room.side) : undefined;
  const came = sizeOf(first), long = came ? Math.max(came.width, came.height) : Infinity;
  let smaller = false;
  // Anything but a JPEG or PNG is made a JPEG first.
  const ready = async (b: Buffer, side: number) => {
    const s = sizeOf(b), over = s !== undefined && Math.max(s.width, s.height) > side;
    if (s && !over && (jpegInfo(b) || b[0] === 0x89)) return b;
    if (over) smaller = true;
    return smallerPhoto(b, side, run, 2, room);
  };
  const one = await ready(first, room.side), two = o.second && await ready(o.second, room.side);
  if (!one || (o.second && !two)) return undefined;
  const a = upright(one), sources = [{ bytes: one, before: a.before }];
  const last = (q: number): Target => (ext === "png" ? { ext, args: ["-threads", "1", "-map_metadata", "-1", "-compression_level", "6"], memory: room.memory } : JPG(q, room));
  const go = (files: typeof sources, graph: string, t: Target) => run({ files }, { ...t, args: ["-filter_complex", `${graph}[out]`, "-map", "[out]", "-frames:v", "1", ...t.args, "-f", "image2"] });
  let graph = `[0:v]${chain(a.first, ...filters, end)}`;
  if (two) {
    const b = upright(two), side = Math.min(1600, room.side), each = o.below ? `scale=${side}:-2` : `scale=-2:${Math.round(side * 0.75)}`;
    sources.push({ bytes: two, before: b.before });
    graph = `[0:v]${chain(a.first, each, "setsar=1", "format=yuv420p")}[a];[1:v]${chain(b.first, each, "setsar=1", "format=yuv420p")}[b];[a][b]${o.below ? "vstack" : "hstack"},${chain(...filters, fit(room.side))}`;
  }
  let made = await go(sources, graph, last(e.text ? 2 : 3)), size = made && sizeOf(made);
  if (!made || !size) return undefined;
  if (e.text?.words.trim()) {
    const drawing = Buffer.from(wordsSvg(e.text, size.width, size.height)), t = last(3);
    made = await run({ files: [{ bytes: made }, { bytes: drawing, ext: "svg" }] }, { ...t, args: ["-filter_complex", "[0:v][1:v]overlay=0:0[out]", "-map", "[out]", "-frames:v", "1", ...t.args, "-f", "image2"] });
    if (!made) return undefined;
  }
  if (e.max_kb && ext === "jpg") {
    // Lower quality first, then a smaller picture: letters stay readable longest that way.
    for (const [q, side] of [[6, 4096], [10, 2400], [14, 1800], [18, 1200], [24, 800], [31, 480]] as const) {
      if (made.length <= e.max_kb * 1024) break;
      const next = await smallerPhoto(made, Math.min(side, room.side), run, q);
      if (next && next.length < made.length) { made = next; size = sizeOf(next)!; }
    }
  }
  const icc = heicParts(first)?.profile, colours = ext === "jpg" ? icc ? profileParts(icc) : profileOf(first) : undefined;
  if (colours) made = Buffer.concat([made.subarray(0, 2), colours, made.subarray(2)]);
  return { bytes: made, ext, ...size, ...(smaller && Math.max(size.width, size.height) < long ? { smaller: true as const } : {}) };
}
