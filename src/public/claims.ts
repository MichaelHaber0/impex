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

/** Sentences to add to `reply`, given the tools that succeeded in this turn. `line`: the account may have an iPhone and jobs. */
export function unbackedClaims(reply: string, did: ReadonlySet<string>, line = true): string[] {
  const sentences = reply.split(/(?<=[.!?])\s+|\n+/);
  return CLAIMS.filter((c) => (line || c.anywhere) && !c.needs.some((n) => did.has(n)) && sentences.some((s) => c.says.test(s) && !NOT.test(s)))
    .flatMap((c) => (c.instead && did.has(c.instead.did) ? (c.instead.told.test(reply) ? [] : [c.instead.note]) : [c.note]));
}
