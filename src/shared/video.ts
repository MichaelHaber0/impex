// A video somebody sent, made into what a free model can take (ADR-0453): one picture of moments from it, evenly spread, and its sound.
// The model never sees movement, only these moments: what is said of it to the model and the person says so.
import type { spawn } from "node:child_process";
import { convert, fits, type Target } from "./convert.ts";

export interface Film { /** In seconds. */ long: number; /** Higher than wide, as it is shown. */ tall: boolean; pictures: boolean; sound: boolean; /** Pictures that stand for themselves, where the film can be entered. */ keys: number }
export const VIDEO_LIMITS = { bytes: 60 * 1024 * 1024, moments: 12, /** So many seconds are looked at and heard. */ seconds: 30 * 60 };

/** What an MP4 or MOV says of itself; undefined for anything else, or one that is cut off. */
export function filmInfo(b: Buffer): Film | undefined {
  const out: Film = { long: 0, tall: false, pictures: false, sound: false, keys: 0 };
  let found = false;
  type Track = { tall: boolean; kind: string; keys: number; frames: number };
  const walk = (from: number, to: number, depth: number, track?: Track) => {
    for (let at = from; at + 8 <= to;) {
      let size = b.readUInt32BE(at), head = 8;
      const type = b.toString("latin1", at + 4, at + 8);
      if (size === 1) { size = Number(b.readBigUInt64BE(at + 8)); head = 16; } else if (size === 0) size = to - at;
      if (size < head || at + size > to) return;
      const p = at + head, end = at + size;
      if (type === "trak") {
        const t: Track = { tall: false, kind: "", keys: 0, frames: 0 };
        walk(p, end, depth + 1, t);
        if (t.kind === "soun") out.sound = true;
        if (t.kind === "vide" && !out.pictures) { out.pictures = true; out.tall = t.tall; out.keys = t.keys || t.frames; } // without a list each picture stands for itself
      } else if (depth < 8 && /^(?:moov|mdia|minf|stbl)$/.test(type)) { if (type === "moov") found = true; walk(p, end, depth + 1, track); }
      else if (type === "mvhd") { const wide = b[p] === 1; out.long = (wide ? Number(b.readBigUInt64BE(p + 24)) : b.readUInt32BE(p + 16)) / Math.max(1, b.readUInt32BE(p + (wide ? 20 : 12))); }
      else if (type === "tkhd" && track) { const m = p + (b[p] === 1 ? 52 : 40), turned = b.readInt32BE(m) === 0, w = b.readUInt32BE(m + 36), h = b.readUInt32BE(m + 40); track.tall = turned ? w > h : h > w; }
      else if (type === "hdlr" && track && !track.kind) track.kind = b.toString("latin1", p + 8, p + 12);
      else if (type === "stss" && track) track.keys = b.readUInt32BE(p + 4);
      else if (type === "stsz" && track) track.frames = b.readUInt32BE(p + 8);
      at = end;
    }
  };
  try { walk(0, b.length, 0); } catch { return undefined; }
  return found && out.long > 0 && (out.pictures || out.sound) ? out : undefined;
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
export const lasts = (s: number) => (s < 60 ? `${Math.max(1, Math.round(s))} second${Math.round(s) > 1 ? "s" : ""}` : `${clock(s)} minutes`);
export interface Moments { picture: Buffer; /** How to read the picture, for the model. */ said: string }

/** Moments of the film as one picture. Undefined when it could not be opened here. */
export async function moments(b: Buffer, film: Film, run?: typeof spawn): Promise<Moments | undefined> {
  const long = Math.min(film.long, VIDEO_LIMITS.seconds), count = Math.min(VIDEO_LIMITS.moments, Math.max(4, Math.ceil(long * 2))), columns = film.tall ? Math.min(6, count) : 3, rows = Math.ceil(count / columns);
  const cell = film.tall ? 560 : 512;
  // Measured 2026-12-27: a film of 1080 lines takes 60 to 95 MB, one of 4K up to 230. One thread, for the memory.
  const memory = fits(240) ? [420, 240] as const : [190, 90] as const;
  const look = (keysOnly: boolean): Promise<Buffer | undefined> => {
    const target: Target = { ext: "jpg", before: ["-t", String(long), ...(keysOnly ? ["-skip_frame", "nokey"] : [])], memory,
      args: ["-an", "-vf", `setpts=PTS-STARTPTS,fps=${count}/${Math.max(0.1, long).toFixed(3)},scale='if(gt(iw,ih),${cell},-2)':'if(gt(iw,ih),-2,${cell})',setsar=1,tile=${columns}x${rows}:padding=6:color=white`, "-frames:v", "1", "-threads", "1", "-pix_fmt", "yuvj420p", "-q:v", "4", "-map_metadata", "-1", "-f", "image2"] };
    return convert(b, target, run);
  };
  // To open only the pictures that stand for themselves is ten times quicker; a film with few of them is looked at whole first.
  const quick = film.keys * 2 >= count, picture = await look(quick) ?? await look(!quick);
  if (!picture) return undefined;
  const at = Array.from({ length: count }, (_, i) => clock((i * long) / count));
  return { picture, said: `The picture shows ${count} moments of this video, ${lasts(film.long)} long${film.long > long ? ` (its first ${lasts(long)})` : ""}, in rows from left to right, then down, at ${at.join(", ")}. They are single moments: say nothing of what may have happened between them as if you had seen it.` };
}
