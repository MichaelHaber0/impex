// Plain-word forms of the owner's operating commands (ADR-0224). Over iMessage a person types "emergency stop", not
// "/halt": the whole message must be the phrase, so a sentence that merely contains one is an ordinary request.
const HALT = /^(?:emergency stop|halt|halt everything|stop everything(?: now)?|freeze everything|freeze)\s*[!.]*$/i;
const UNHALT = /^(?:lift the emergency stop|end the emergency stop|all clear|unhalt|resume everything|you can carry on now)\s*[!.]*$/i;
const OPS = /^(?:ops|missions|my missions|what(?:'s| is) running|what do you have going(?: on)?|what are you up to|what is going on)\s*[?!.]*$/i;

/** "/halt", "/unhalt" or "/ops" for the plain words that mean them, else undefined. */
export function plainOpsCommand(text: string): "/halt" | "/unhalt" | "/ops" | undefined {
  const t = text.trim();
  if (HALT.test(t)) return "/halt";
  if (UNHALT.test(t)) return "/unhalt";
  if (OPS.test(t)) return "/ops";
  return undefined;
}

/** "stop", "cancel that": ends what is running in this conversation. */
export const STOP_WORDS = /^(?:\/stop|(?:stop|cancel)(?: (?:it|that|this|all|everything|now))?)\s*[!.]*$/i;

/** Words that only ever end something: taken from anybody, at any time. */
export const onlyStops = (text: string): boolean => STOP_WORDS.test(text.trim()) || plainOpsCommand(text) === "/halt";
