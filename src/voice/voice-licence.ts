// May the installed local voice speak to customers? (E-1222) Piper, the program, is free; each voice carries the licence of the
// recordings it was trained on, and some of the best known ones may not be used in a business at all. The voice's own settings file
// (voice.onnx.json) names it. Licences: the model cards at huggingface.co/rhasspy/piper-voices, read 2026-12-22.
import fs from "node:fs";

export interface VoiceLicence {
  voice: string;
  licence: string;
  /** False: private use only. Undefined: IMPEX does not know this voice. */
  business?: boolean;
}

const CARDS: Readonly<Record<string, { licence: string; business: boolean }>> = {
  ryan: { licence: "CC BY-NC-SA 4.0", business: false },
  hfc_female: { licence: "CC BY-NC-SA 4.0", business: false },
  hfc_male: { licence: "CC BY-NC-SA 4.0", business: false },
  semaine: { licence: "CC BY-NC-SA 4.0", business: false },
  l2arctic: { licence: "CC BY-NC 4.0", business: false },
  alan: { licence: "all rights reserved by Mycroft AI", business: false },
  lessac: { licence: "a research licence", business: false },
  northern_english_male: { licence: "CC BY-SA 4.0", business: true },
  southern_english_female: { licence: "CC BY-SA 4.0", business: true },
  alba: { licence: "CC BY 4.0", business: true },
  vctk: { licence: "CC BY 4.0", business: true },
  libritts: { licence: "CC BY 4.0", business: true },
  libritts_r: { licence: "CC BY 4.0", business: true },
  cori: { licence: "public domain", business: true },
  john: { licence: "public domain", business: true },
  kristin: { licence: "public domain", business: true },
  norman: { licence: "public domain", business: true },
  bryce: { licence: "public domain", business: true },
  ljspeech: { licence: "public domain", business: true },
  joe: { licence: "CC0", business: true },
  kathleen: { licence: "CC0", business: true },
};

/** The voice in `model` (a Piper .onnx file) and what its licence allows; undefined when there is no such file. */
export function piperVoiceLicence(model: string): VoiceLicence | undefined {
  if (!fs.existsSync(model)) return undefined;
  let voice = "";
  try {
    const said = (JSON.parse(fs.readFileSync(`${model}.json`, "utf8")) as { dataset?: unknown }).dataset;
    if (typeof said === "string") voice = said.replace(/[^\w-]/g, "").slice(0, 40);
  } catch { /* no settings file beside it: the voice stays unknown */ }
  const card = CARDS[voice.toLowerCase()];
  return card ? { voice, ...card } : { voice: voice || "a voice without a name", licence: "not known to IMPEX" };
}
