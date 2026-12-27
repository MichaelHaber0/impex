// A video somebody sends the public assistant (ADR-0453): moments of it as one picture for a free vision model, and what is said in it.
import { filmInfo, moments, type Film } from "../shared/video.ts";
import type { ImagePart } from "../models/types.ts";
import { toSpeechM4a, transcribe, type Speech, type TurnAttachment } from "./media.ts";

/** Undefined for any other kind of file. */
export const filmOf = (a: TurnAttachment): Film | undefined => (a.kind === "file" && (/^video\//.test(a.mime) || /\.(?:mp4|mov|m4v)$/i.test(a.name ?? "")) ? filmInfo(a.bytes) : undefined);

export interface Watched { picture?: ImagePart; /** How to read the picture: IMPEX's own words. */ how?: string; words?: string; /** For the person: what did not work. */ notes: string[] }
/** `see`, `hear`: whether that may be tried; a text is the reason why not. */
export async function watch(a: TurnAttachment, film: Film, o: { see: true | string; hear: true | string; speech: Speech | undefined; signal: AbortSignal; private: boolean; take: (seconds: number) => (() => void) | string }): Promise<Watched> {
  const out: Watched = { notes: [] };
  if (!film.pictures) out.notes.push("That video has no pictures in it, only sound.");
  else if (o.see !== true) out.notes.push(o.see);
  else {
    const m = await moments(a.bytes, film);
    if (m) { out.picture = { mediaType: "image/jpeg", data: m.picture.toString("base64") }; out.how = m.said; } else out.notes.push("I couldn't look at the pictures of that video just now.");
  }
  if (!film.sound) return out;
  if (o.hear !== true) { out.notes.push(o.hear); return out; }
  o.signal.throwIfAborted();
  const audio = await toSpeechM4a(a.bytes);
  if (!audio) { out.notes.push("I couldn't open the sound of that video."); return out; }
  const h = await transcribe({ kind: "audio", mime: "audio/mp4", bytes: audio }, o.speech, true, o.signal, undefined, o.private, o.take);
  if ("text" in h) { out.words = h.text; if (h.cut) out.notes.push("I listened to the first 5 minutes of that video."); }
  else if (!/hear any words/.test(h.error)) out.notes.push(h.spent ? h.error : "I couldn't write down what is said in that video.");
  return out;
}
