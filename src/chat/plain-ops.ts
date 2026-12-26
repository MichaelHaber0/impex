// Plain-word forms of the owner's operating commands (ADR-0224). Over iMessage a person types "emergency stop", not
// "/halt": the whole message must be the phrase, so a sentence that merely contains one is an ordinary request.
import { asOrder } from "../shared/typos.ts";

const HALT = /^(?:emergency stop|halt|halt everything|stop everything(?: now)?|freeze everything|freeze)\s*[!.]*$/i;
const UNHALT = /^(?:lift the emergency stop|end the emergency stop|all clear|unhalt|resume everything|you can carry on now)\s*[!.]*$/i;
const OPS = /^(?:ops|missions|my missions|what(?:'s| is) running|what do you have going(?: on)?|what are you up to|what is going on)\s*[?!.]*$/i;

/** /reset (the word Michael uses), /restart, or "restart yourself" and nothing else. */
const RESTART = /^(?:\/(?:reset|restart)|(?:please\s+)?restart\s+(?:impex|yourself)(?:\s+now)?)\s*[!.]*$/i;
export const asksRestart = (text: string): boolean => RESTART.test(text.trim());

/** "/halt", "/unhalt" or "/ops" for the plain words that mean them, else undefined. */
export function plainOpsCommand(text: string): "/halt" | "/unhalt" | "/ops" | undefined {
  const t = text.trim();
  // Stopping is always safe, so a mistyped "emergancy stop" counts too; lifting it needs the exact words.
  if (HALT.test(t) || HALT.test(asOrder(t))) return "/halt";
  if (UNHALT.test(t)) return "/unhalt";
  if (OPS.test(t)) return "/ops";
  return undefined;
}

/** "stop", "cancel that": ends what is running in this conversation. */
export const STOP_WORDS = /^(?:\/stop|(?:stop|cancel)(?: (?:it|that|this|all|everything|now))?)\s*[!.]*$/i;

/** Words that only ever end something: taken from anybody, at any time. */
export const onlyStops = (text: string): boolean => STOP_WORDS.test(text.trim()) || plainOpsCommand(text) === "/halt";
