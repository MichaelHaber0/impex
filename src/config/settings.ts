// Runtime settings (ADR-0020): the few things Michael changes from the chat window without editing .env
// or restarting. Stored in data/settings.json. Only the owner changes them (the token-protected local API);
// no tool gives the model a way to.
import fs from "node:fs";
import { renameRetry } from "../shared/fs-retry.ts";
import path from "node:path";
import { z } from "zod";
import { AUTONOMY_LEVELS } from "../governor.ts";
import { EXECUTION_MODES } from "../execution/placement.ts";

const schema = z
  .object({
    /** Overrides IMPEX_AUTONOMY until cleared. */
    autonomy: z.enum(AUTONOMY_LEVELS).optional(),
    /** "off": his no-guardrails setting (ADR-0478). Changed only through src/override/guardrails.ts. */
    guardrails: z.enum(["on", "off"]).optional(),
    /** Since when (ms) his other computer has not heard yet that the guardrails are back on (ADR-0478); guardrails.ts goes on telling it. */
    guardrailsOwed: z.number().optional(),
    /** Where work runs (ADR-0097): both (IMPEX picks per job), computer use only, or cloud only. Unset is both. */
    executionMode: z.enum(EXECUTION_MODES).optional(),
    /**
     * Michael's private business data (S-02): "strict" (unset) sends a request that carries mail, contacts or customer
     * records only to providers whose terms rule out training and human review; "off" lets every model have it.
     */
    privateRouting: z.enum(["strict", "off"]).optional(),
    /** Read notifications aloud on this PC when the chat window is closed. */
    speakNotifications: z.boolean().optional(),
    /** Words that wake hands-free listening in the chat window. */
    wakeWords: z.array(z.string().trim().toLowerCase().regex(/^[\p{L}\p{N} '-]{2,24}$/u)).max(8).optional(),
    /** Voice the chat window speaks with (a browser voice name), and whether it speaks replies at all. */
    voiceName: z.string().max(120).optional(),
    speakReplies: z.boolean().optional(),
    /** Listen for the wake word as soon as the window opens, so saying "IMPEX" is enough. */
    alwaysListen: z.boolean().optional(),
    /** The built-in voice character: "ship" is a calm, even, female ship's-computer voice. */
    voiceStyle: z.enum(["ship", "classic"]).optional(),
    /** Not used since 2026-11-16 (one voice: data/piper/voice.onnx); kept so that older settings files still load. */
    piperVoice: z.enum(["alan", "ryan", "northern"]).optional(),
    /** Text that arrives in the message box all at once (dictation: Wispr Flow, Windows voice typing) is sent after a short pause. */
    dictationSend: z.boolean().optional(),
    /** Response length slider (0 = very short & concise, 100 = detailed & thorough). */
    responseLength: z.number().min(0).max(100).optional(),
    /** Friendliness slider (0 = strict, professional & direct, 100 = extremely warm, friendly & enthusiastic). */
    friendliness: z.number().min(0).max(100).optional(),
    /** Custom personality instructions or persona description. */
    customPersonality: z.string().max(2000).optional(),
  })
  .strict();

export type Settings = z.infer<typeof schema>;

export interface SettingsStore {
  get(): Settings;
  /** Merge a change; `null` clears a key. Throws on an invalid value. */
  set(patch: Record<string, unknown>): Settings;
}

export function createSettings(file: string): SettingsStore {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let current: Settings = {};
  try {
    const parsed = schema.safeParse(JSON.parse(fs.readFileSync(file, "utf8")));
    if (parsed.success) current = parsed.data;
  } catch {
    // missing or unreadable: defaults
  }
  return {
    get: () => ({ ...current }),
    set(patch) {
      const merged: Record<string, unknown> = { ...current };
      for (const [k, v] of Object.entries(patch)) {
        if (v === null) delete merged[k];
        else merged[k] = v;
      }
      const parsed = schema.safeParse(merged);
      if (!parsed.success) throw new Error(parsed.error.issues.map((i) => `${i.path.join(".") || "settings"}: ${i.message}`).join("; "));
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(parsed.data, null, 2), "utf8");
      renameRetry(tmp, file);
      current = parsed.data;
      return { ...current };
    },
  };
}
