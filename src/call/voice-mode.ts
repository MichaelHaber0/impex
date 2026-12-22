// "From now on answer with your voice" (ADR-0321): whether replies on the iMessage line go out as voice notes. Michael's own words,
// kept in data/voice-replies.json; off until he says so.
import { z } from "zod";
import { jsonFile } from "../shared/json-store.ts";
import { onlyVoiceWish, type VoiceWish, voiceWish } from "./words.ts";

export function createVoiceMode(file: string) {
  const store = jsonFile<{ always: boolean }>(file, { parse: (data) => z.object({ always: z.boolean() }).parse(data), empty: () => ({ always: false }), holds: "the wish for voice replies" });
  return {
    always: (): boolean => store.read().always,
    /** Reads a message for the wish: whether to speak this reply, and the fixed answer when the message was only the wish. */
    hear(text: string): { speak: boolean; wish?: VoiceWish; confirm?: string } {
      const wish = voiceWish(text);
      if (wish === "always" || wish === "never") {
        store.write({ always: wish === "always" });
        if (onlyVoiceWish(text)) return { speak: wish === "always", wish, confirm: wish === "always" ? "Done. I'll answer with voice notes from now on. Say \"text me instead\" to go back." : "Okay, back to text." };
      }
      return wish ? { speak: wish !== "never", wish } : { speak: store.read().always };
    },
  };
}
