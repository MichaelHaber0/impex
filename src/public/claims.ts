// A small model sometimes says "your alarm is set" without having done anything. On the owner's line the verifier catches
// that; here a fixed check of the finished reply does (ADR-0345): a claim about the iPhone or a background job needs the
// tool that did it to have succeeded in this turn. It adds a sentence and never rewrites the reply.
import { asksAboutTheWorld, ordersNothing, withoutTheirNews } from "../shared/asks.ts";

const NOT = /\b(?:not|n't|never|cannot|couldn'?t|can'?t|unable|if|once|when|would|want|should|shall|could|need|before|after you|to set|earlier|already)\b|\?/i;
const CLAIMS: { says: RegExp; needs: readonly string[]; note: string }[] = [
  { says: /\b(?:alarm|timer)\b[^.!?\n]{0,40}\b(?:is|has been|was|are)\b[^.!?\n]{0,12}\b(?:set|started|running|on)\b|\bI(?:'ve| have)? (?:just )?(?:set|started)\b[^.!?\n]{0,30}\b(?:alarm|timer)\b/i,
    needs: ["iphone_do"], note: "To be clear: no alarm or timer was set on your iPhone." },
  { says: /\bI(?:'ve| have)? (?:just )?(?:texted|sent (?:the|a|your) (?:text|message|sms))\b|\b(?:text|message) (?:was|has been|is) sent\b/i,
    needs: ["iphone_send_text", "email_send"], note: "To be clear: no text was sent to anyone." },
  { says: /\b(?:job|research|report)\b[^.!?\n]{0,40}\b(?:is|has)(?: been)? (?:now )?(?:started|running|scheduled)\b|\bI(?:'ve| have)? (?:just )?(?:started|scheduled)\b(?! (?:with|by|from)\b)[^.!?\n]{0,40}\b(?:job|research|report|background)\b/i,
    needs: ["start_job", "schedule_job", "list_jobs"], note: "To be clear: no background job was started." },
];

const A_WORK = /\b(?:translat\w*|stor(?:y|ies)|tales?|poems?|songs?|lyrics|jokes?|riddles?|scenes?|dialogues?)\b/i;

/**
 * Sentences to add to `reply`, given the tools that succeeded in this turn. `said`: his message. "Two ticks mean the message was sent" answers a question,
 * and "The message was sent in May" is the story: there only what IMPEX says of itself or of his own things is a claim (E-1917).
 */
export function unbackedClaims(reply: string, did: ReadonlySet<string>, said = ""): string[] {
  const facts = asksAboutTheWorld(said) || A_WORK.test(said), own = reply.replace(/["“][^"“”]*["”]/g, " ");
  const sentences = (said && ordersNothing(said) ? withoutTheirNews(own, said) : own).split(/(?<=[.!?])\s+|\n+/).filter((s) => !facts || /\b(?:I|we|your)\b/i.test(s));
  return CLAIMS.filter((c) => !c.needs.some((n) => did.has(n)) && sentences.some((s) => c.says.test(s) && !NOT.test(s))).map((c) => c.note);
}
