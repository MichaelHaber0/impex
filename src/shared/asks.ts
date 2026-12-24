// Does a message ask to know something, or does it order something (E-1917)? "Who sent the first email?" was answered with "That is not done: nothing was
// sent", because "was sent" in an answer counted as a claim. Used on both lines. Pure code.

/** What IMPEX can be told to do besides writing: "... and send it", "..., then delete the folder". */
export const DOES = "send|e-?mail|mail|text|message|dm|forward|post|publish|share|tweet|save|store|schedule|remind|book|reserve|upload|download|submit|set|remember|order|pay|buy|call|print|deliver|delete|cancel|turn|move|rename|install|put|add";
/** "What should i text my boss", "how do i tell ron": he asks a question and wants words. */
export const HOW_TO_SAY = /\b(?:what|how) (?:should|can|could|do|would|to|shall) (?:i |we )?[^.!?\n]{0,30}\b(?:say|text|write|reply|respond|answer|word|phrase|tell)\b/i;
const ASKS_TO_KNOW = new RegExp("^\\W*(?:(?:hey|hi|hello|yo|ok|okay|so|and|but|wait|um|well|impex|please|pls|(?:can|could) (?:you|u)|quick question|question|btw)\\W+)*(?:who|whom|whose|what|when|where|why|how|which|is|are|was|were|am|does|do|did|has|have|had|any|explain|describe|define|summari[sz]e|sum up|tl;?dr|tell me|show me|read(?: me)?"
  + "|remind me (?:what|who|when|where|why|how)|check|look|find|search|i wonder|meaning of|history of|(?:what|who|how|when|where)['’]?s)\\b|[.,;:!?\\n] {0,3}(?:(?:so|and|but) )?(?:who|what|when|where|why|how|which)(?:['’]?s)?\\b(?! (?:did|have|has) (?:you|u)\\b)", "i");
const ORDERS = new RegExp(`(?:^|[.,;:!?\\n] {0,3}|\\b(?:and|then|also|please|pls|if (?:so|not|yes|no),?|(?:can|could|will|would|want|need|like) (?:you|u)(?: to)?)\\s+)(?:${DOES}|create|update|change|remove|make|edit|fix|log|record|register|merge|import|sync)\\b`, "i");
/** "Who sent the first email?", "what's the status of the invoice?", "explain crm to me": he wants to know something, and "was sent" or "was cancelled" in the answer tells him. "... and email dana" is an order. */
export function asksToKnow(said: string): boolean {
  const text = said.slice(0, 4_000);
  return ASKS_TO_KNOW.test(text) && !ORDERS.test(text) && !HOW_TO_SAY.test(text);
}
