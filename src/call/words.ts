// The words of calls and voice notes on the owner's iMessage line (ADR-0320, ADR-0321). Deterministic: a phrase decides, never
// a model, so "call me" costs nothing and a name ("call me Mike") or a time ("call me at 5") is left to the model.

const TAIL = "(?: (?:please|now|right now|quick(?:ly)?|real quick|for a (?:sec|second|minute|bit)|about (?:it|this|that)|(?:so|and) (?:we|i) can (?:talk|discuss|chat)(?: (?:about|through|over) (?:it|this|that))?))*";
const CALL = new RegExp(`^(?:(?:hey|hi|ok|okay|yo)[ ,]+)?(?:impex[ ,]+)?(?:${[
  "/call",
  "(?:please )?(?:call me|give me a (?:call|ring)|ring me|phone me)(?: back)?",
  "(?:can|could|may) (?:i|we) (?:call(?: you)?|(?:talk|speak)(?: to you| with you)? (?:on the phone|live|out loud|by voice)|(?:have|do|hop on|get on|start) a (?:voice |phone |quick |live )*call)",
  "(?:can|could|will|would) you (?:please )?(?:call|ring|phone) me",
  "(?:let'?s|we should) (?:(?:have|do|hop on|get on|start) a (?:voice |phone |quick |live )*call|call|talk (?:on the phone|live|out loud|by voice))",
  "i(?:'d like| want|'d rather| would like) to (?:call(?: you)?|talk (?:to you )?(?:on the phone|live|out loud|by voice))",
  "(?:start|open) a (?:voice |phone |live )*call",
].join("|")})${TAIL}\\s*[?!.]*$`, "i");

/** The whole message asks for a live call. */
export const asksForCall = (text: string): boolean => CALL.test(text.trim().replace(/[’‘]/g, "'").replace(/\s+/g, " "));

/** Said during a job: a change to that job rather than something new. */
const AMENDS = /^(?:(?:oh|and|also|plus|actually|wait|no|nope|sorry|instead|or rather|i mean|i meant|make (?:it|that|them|sure)|change (?:it|that|the)|add|remove|take out|leave out|use|not that|don'?t|when (?:it'?s|you'?re|that'?s) (?:done|ready|finished))\b)/i;
export const amendsJob = (text: string): boolean => AMENDS.test(text.trim().replace(/[’‘]/g, "'"));

const NOTE = "(?:voice (?:note|message|memo|reply)|audio (?:note|message|summary|version|clip|reply))";
const SAY_NOW = new RegExp(`\\b(?:(?:say|read|tell me|explain|answer|repeat)\\b[^.?!]{0,60}\\b(?:out loud|aloud|(?:in|with|as) (?:an? )?(?:\\w+ )?${NOTE}|(?:in|with) your voice)|(?:send|give|make|record|leave)(?: me)? (?:an? |the )?(?:\\w+ ){0,2}${NOTE}|(?:in|as) an? (?:\\w+ )?${NOTE})\\b`, "i");
const ALWAYS = /\b(?:from now on|always|going forward|every time)\b/i;
const VOICE_ANSWER = /\b(?:(?:answer|reply|respond|talk|speak|message)(?: to)?(?: me)?\b[^.?!]{0,30}\b(?:with your voice|in (?:your )?voice|by voice|with (?:voice|audio)|(?:with|in|as) (?:voice|audio) (?:notes?|messages?|memos?)|out loud)|use (?:your voice|voice (?:notes?|messages?)))\b/i;
const TEXT_ANSWER = /\b(?:(?:stop|quit|no more)\b[^.?!]{0,30}\b(?:voice|audio)\b(?: (?:notes?|messages?|replies|answers))?|(?:answer|reply|respond)(?: to)?(?: me)?\b[^.?!]{0,20}\b(?:in|by|with) text|(?:just )?text me instead|go back to (?:text|texting))\b/i;
/** About the feature or someone else's note, not a wish to hear IMPEX. */
const NOT_A_WISH = /\b(?:don'?t|do not|never) (?:\w+ ){0,2}(?:say|read|send|answer|reply|use)\b|\b(?:to|for) (?!me\b)(?:him|her|them|mom|dad|my \w+|[A-Z][a-z]+)\b[^.?!]{0,40}\b(?:voice|audio)|\bsend (?!me\b|a\b|an\b|the\b)\w+ (?:an? )?(?:voice|audio)\b/;

export type VoiceWish = "once" | "always" | "never";
/** Whether this message asks to be answered out loud: this once, from now on, or not any more. */
export function voiceWish(raw: string): VoiceWish | undefined {
  const text = raw.replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim();
  if (text.length > 600) return undefined;
  if (TEXT_ANSWER.test(text)) return "never";
  if (NOT_A_WISH.test(text)) return undefined;
  if (ALWAYS.test(text) && (VOICE_ANSWER.test(text) || SAY_NOW.test(text))) return "always";
  return SAY_NOW.test(text) || VOICE_ANSWER.test(text) ? "once" : undefined;
}
/** The message is only the lasting wish, so a fixed confirmation answers it. */
export const onlyVoiceWish = (raw: string): boolean => raw.trim().split(/\s+/).length <= 14 && !/\band (?!answer|reply|talk|speak)\w+|[?]/i.test(raw);

/**
 * Splits a call reply at its "[text]" line: what is spoken, and what he must read or tap, which is texted instead. A line that
 * begins with a download, and the paragraph that ends in text to copy, start that part too: IMPEX adds them itself (ADR-0384).
 */
export function splitCallReply(reply: string): { say: string; text?: string } {
  const m = /(?:^|\n)(?:[ \t*_]*\[text\][ \t*_:]*\n?|(?=[ \t]*\[[^\]\n]+\]\(\/v1\/artifacts\/))|(?:^|\n\n)(?=(?:(?!```)[^\n]+\n)*```copy)/i.exec(reply);
  const say = (m ? reply.slice(0, m.index) : reply).trim();
  const text = m ? reply.slice(m.index + m[0].length).replace(/^[ \t]*\[text\][ \t:]*$/gim, "").trim() : "";
  return { say, ...(text ? { text } : {}) };
}

export const CALL_HINT =
  "This is a live voice call that Michael opened from his iMessage chat; it is the same conversation. His words were transcribed, so allow for misheard words. " +
  "Do the work as fully as you would for a typed message; only the final answer is short and spoken. " +
  "Anything he must read or tap (a link, an address, a number to copy, a list) goes at the very end, after a line that says only [text]: that part is texted to him, not spoken. " +
  "Files you make are sent to the chat by themselves. If he hangs up, your answer is texted to him, so finish the job either way.";
export const VOICE_NOTE_HINT =
  "He wants this answer as a voice note: IMPEX's own voice reads your reply out and sends it as an iMessage voice note, so write exactly the words to be spoken: plain sentences, no lists, at most 200 words. Anything he must read or tap (a link, an address, a list) goes at the very end, after a line that says only [text]: that part is texted. Never say you cannot send audio.";
