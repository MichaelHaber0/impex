// A small model sometimes says "your alarm is set" without having done anything. On the owner's line the verifier catches
// that; here a fixed check of the finished reply does (ADR-0345): a claim about the iPhone or a background job needs the
// tool that did it to have succeeded in this turn. It adds a sentence and never rewrites the reply.
const NOT = /\b(?:not|n't|never|cannot|couldn'?t|can'?t|unable|if|once|when|would|want|should|shall|could|need|before|after you|to set|earlier|already)\b|\?/i;
/** `instead`: another tool did something like it; the person is told what it is, unless the reply (`told`) says so itself. */
const CLAIMS: { says: RegExp; needs: readonly string[]; note: string; anywhere?: true; instead?: { did: string; told: RegExp; note: string } }[] = [
  { says: /\b(?:alarm|timer)\b[^.!?\n]{0,40}\b(?:is|has been|was|are)\b[^.!?\n]{0,12}\b(?:set|started|running|on)\b|\bI(?:'ve| have)? (?:just )?(?:set|started)\b[^.!?\n]{0,30}\b(?:alarm|timer)\b/i,
    needs: ["iphone_do"], note: "To be clear: no alarm or timer was set on your iPhone.",
    instead: { did: "set_reminder", told: /\b(?:texts?|messages?|remind\w*|in this chat)\b/i, note: "It comes as a text in this chat, not as a ringing alarm." } },
  { says: /\bI(?:'ve| have)? (?:just )?(?:texted|sent (?:the|a|your) (?:text|message|sms))\b|\b(?:text|message) (?:was|has been|is) sent\b/i,
    needs: ["iphone_send_text", "email_send"], note: "To be clear: no text was sent to anyone." },
  { says: /\b(?:job|research|report)\b[^.!?\n]{0,40}\b(?:is|has)(?: been)? (?:now )?(?:started|running|scheduled)\b|\bI(?:'ve| have)? (?:just )?(?:started|scheduled)\b(?! (?:with|by|from)\b)[^.!?\n]{0,40}\b(?:job|research|report|background)\b/i,
    needs: ["start_job", "schedule_job", "list_jobs"], note: "To be clear: no background job was started." },
  { says: /\bI(?:'ve| have)? (?:just |now |also )?(?:attached|made|created|built|prepared|generated|sent)\b[^.!?\n]{0,40}\b(?:pdfs?|spreadsheets?|docx|xlsx|word (?:document|doc|file)|excel (?:file|sheet))\b|\b(?:pdf|spreadsheet|document|file|report) (?:is|has been|was) attached\b|\bhere(?:'s| is) (?:your|the) (?:[\w-]+ ){0,3}(?:pdf|spreadsheet|word (?:document|file)|excel (?:file|sheet))\b/i,
    needs: ["make_document", "make_spreadsheet"], note: "To be clear: no file was made. Text “make the file” and I'll make it.", anywhere: true },
];

const GONE = /\b(?:deleted|erased|wiped|cleared|removed|forgotten|gone)\b|^\W*(?:all )?done\b/i;
/** After a deletion that was refused, with nothing else done: does the reply say that it was done (E-1782)? */
export const claimsDeleted = (reply: string): boolean => reply.split(/(?<=[.!?])\s+|\n+/).some((s) => GONE.test(s) && !NOT.test(s) && !/\bno(?:thing)?\b/i.test(s));

const SAYS_UNSURE = new RegExp([
  "\\b(?:has|have|had|did|does|was|is|could|can)(?:n['’]?t| not)\\b[^.!?\\n]{0,30}\\b(?:confirm\\w*|answer(?:ed)?|respond(?:ed)?|replied)\\b", "\\bno (?:confirmation|answer|response|reply)\\b",
  "\\bcan(?:['’]?t| ?not) tell\\b", "\\b(?:not |un)sure\\b", "\\b(?:may|might)(?: or may not| not)? have\\b"].join("|"), "i");

/**
 * Sentences to add to `reply`, given the tools that succeeded in this turn. `line`: the account may have an iPhone and jobs.
 * `unsure`: actions that nobody confirmed, each with its own sentence (E-1780): the person reads it unless the reply says as much,
 * whatever else it says; "no text was sent" is as little known of them as that it was.
 */
export function unbackedClaims(reply: string, did: ReadonlySet<string>, line = true, unsure: ReadonlyMap<string, string> = new Map()): string[] {
  const sentences = reply.split(/(?<=[.!?])\s+|\n+/);
  return [...(SAYS_UNSURE.test(reply) ? [] : [...unsure.values()].filter((s) => !reply.includes(s))), ...CLAIMS.filter((c) => (line || c.anywhere) && !c.needs.some((n) => did.has(n) || unsure.has(n)) && sentences.some((s) => c.says.test(s) && !NOT.test(s)))
    .flatMap((c) => (c.instead && did.has(c.instead.did) ? (c.instead.told.test(reply) ? [] : [c.instead.note]) : [c.note]))];
}
