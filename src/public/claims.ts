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
    needs: ["make_document", "make_spreadsheet", "make_file", "run_program"], note: "To be clear: no file was made. Text “make the file” and I'll make it.", anywhere: true },
  { says: /(?:\bI(?:['’]ve| have)? (?:just |now |also )?(?:made|created|drawn|drew|designed|generated|attached)|\bhere(?:['’]s| is) (?:your|the))\b[^.!?\n]{0,40}?\b(?:pictures?|images?|drawings?|illustrations?|logos?|wallpapers?|qr codes?|calendar (?:files?|events?|invites?)|contact cards?)\b(?! (?:ideas?|prompts?|descriptions?|concepts?|suggestions?|you|that you|i (?:see|saw)))/i,
    needs: ["make_picture", "make_qr", "make_chart", "make_event", "make_contact", "make_file", "run_program", "iphone_do"], note: "To be clear: no such file was made. Text “make it as a file” and I'll make it.", anywhere: true },
];

/** He asks for something out in the world: an order, a booking, a payment, a call, a post, a switch. */
const ASKS_OUTSIDE = /\b(?:order|book|reserve|buy|purchase|pay|call|phone|ring|dial|post|tweet|publish|cancel|renew|sign me up|register me|send|dm|message|email|text|turn (?:on|off)|turn \w+(?: \w+){0,3} (?:on|off)|switch|unlock|lock|play|get me (?:a|an|the|some|\d+))\b/i;
const ASKS_TEXT = /\b(?:write|draft|compose|lyrics?|poems?|song|stor(?:y|ies)|script|diary|essay|letter|role ?-?play|pretend|translate)\b/i;
const I_DID = String.raw`\bI(?:['’]ve| have)? (?:(?:just|now|already|also|then|successfully|gone ahead and|went ahead and) ){0,3}`;
/** What it says was done outside, and the tools that could have done it (or have read that somebody did). */
const OUTSIDE: { says: RegExp; needs: readonly string[] }[] = [
  { says: new RegExp(`${I_DID}(?:(?:booked|reserved|bought|purchased)\\b|paid\\b(?! attention)|ordered\\b(?![^.!?\\n]{0,60}\\b(?:by|alphabetically|chronologically|from (?:the )?(?:cheapest|lowest|highest|best|worst|most|least|oldest|newest|closest|nearest|shortest|longest|first|easiest|a to z))\\b)`
    + "|(?:called|phoned|rang) (?:them|him|her|your|the (?!function|method|api|script|tool|endpoint|command)|\\w+ (?:and|at|to)\\b)|posted\\b[^.!?\\n]{0,40}\\b(?:to|on)\\b|(?:cancell?ed|renewed) your (?:\\w+ )?(?:order|subscription|membership|reservation|booking|appointment|flight|plan)|signed you up)", "i"), needs: [] },
  { says: /\b(?:your (?:[\w'’-]+ ){0,2}?(?:order|pizza|food|table|reservation|booking|appointment|tickets?|flight|ride|uber|taxi|cab|room)|the (?:order|payment|transfer))(?: (?:for|at|to|with|on) [\w:'’]+(?: [\w:'’]+){0,3}?)? (?:(?:is|are|has been|have been|was|were) (?:now |all |already |officially |successfully )?(?:booked(?! out| up)|reserved|ordered|placed|confirmed|paid|on (?:its|the|their) way)|went through)\b/i,
    needs: ["web_search", "read_page", "research", "read_file", "email_read", "email_list", "email_search", "email_thread"] },
  { says: new RegExp(`${I_DID}(?:(?:turned|switched) (?:on|off)|(?:turned|switched) [^.!?\\n]{0,30}\\b(?:on|off))\\b`, "i"), needs: ["iphone_do"] },
  { says: new RegExp(`${I_DID}(?:emailed|messaged|dm['’]?e?d)\\b`, "i"), needs: ["iphone_send_text", "email_send"] },
];
/**
 * "I've ordered your pizza": nothing here can order, book, pay, call or post. Read only after a message that asks for such a
 * thing (`said`: his messages), so a story keeps its "I called her". The sentence to add, or undefined.
 */
export function outsideClaim(reply: string, said: readonly string[], did: ReadonlySet<string>): string | undefined {
  if (!said.some((s) => ASKS_OUTSIDE.test(s) && !ASKS_TEXT.test(s))) return undefined;
  const claims = (s: string, says: RegExp) => { const m = says.exec(s); return m !== null && !NOT.test(s.slice(0, m.index + m[0].length)) && !/\?\s*$/.test(s); };
  return reply.split(/(?<=[.!?])\s+|\n+/).some((s) => OUTSIDE.some((c) => !c.needs.some((n) => did.has(n)) && claims(s, c.says)))
    ? "To be clear: I did not order, book, pay, call, post or switch anything myself." : undefined;
}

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
