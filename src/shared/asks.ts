// Does a message ask to know something, or does it order something (E-1917)? "Who sent the first email?" was answered with "That is not done: nothing was
// sent", because "was sent" in an answer counted as a claim. Used on both lines. Pure code.
import { ACTION_NOUN_NEXT, askedFor } from "../governor-asked.ts";

/** What IMPEX can be told to do besides writing: "... and send it", "..., then delete the folder". */
export const DOES = "send|e-?mail|mail|text|message|dm|forward|post|publish|share|tweet|save|store|schedule|remind|book|reserve|upload|download|submit|set|remember|order|pay|buy|call|print|deliver|delete|cancel|turn|move|rename|install|put|add";
/** "What should i text my boss", "how do i tell ron": he asks a question and wants words. "How do i know that my text was read" wants none. */
export const HOW_TO_SAY = /\b(?:what|how) (?:should|can|could|do|would|to|shall) (?:i |we )?[^.!?\n]{0,30}\b(?<!\b(?:my|the|an?|this|that|your|his|her|their|our) )(?:say|text|write|reply|respond|answer|word|phrase|tell)\b/i;
const ASKS_TO_KNOW = new RegExp("^\\W*(?:(?:hey|hi|hello|yo|ok|okay|so|and|but|wait|um|well|impex|please|pls|(?:can|could) (?:you|u)|quick question|question|btw)\\W+)*(?:who|whom|whose|what|when|where|why|how|which|is|are|was|were|am|does|do|did|has|have|had|any|explain|describe|define|summari[sz]e|sum up|tl;?dr|tell me|show me|read(?: me)?"
  + "|remind me (?:what|who|when|where|why|how)|check|look|find|search|i wonder|meaning of|history of|(?:what|who|how|when|where)['’]?s)\\b|[.,;:!?\\n] {0,3}(?:(?:so|and|but) )?(?:who|what|when|where|why|how|which)(?:['’]?s)?\\b(?! (?:did|have|has) (?:you|u)\\b)", "i");
/** "My flight was cancelled, can i get my money back": he tells what happened, and asks. "Dentist on friday at 3, is that ok" tells what is to be kept. */
const HAPPENED = /\b(?:was|were|got|has|have|had|did|didn['’]?t|says?|said|told|sent|paid|made|lost|left|went|came|gave|took|wrote|bought|found|forgot|broke|\w{3,}ed)\b/i;
const THEN_ASKS = /[.,;:!?\n] {0,3}(?:(?:so|and|but|or) )?(?:(?:is|are|am|was|were|does|do|did|has|have|had) (?!(?:now|not|still|going|done|gone|in|on|at|off|ok|fine|no)\b)[\w'’-]+|any (?:ideas?|tips?|thoughts|advice|suggestions?)\b)/i;
const ORDERS = new RegExp(`(?:^|[.,;:!?\\n] {0,3}|\\b(?:and|then|also|please|pls|if (?:so|not|yes|no),?|(?:can|could|will|would|want|need|like) (?:you|u)(?: to)?)\\s+)(?:(?:${DOES}|create|update|change|remove|make|edit|fix|log|record|register|merge|import|sync|notify|inform|invite|warn|ping|reply|respond|answer|resend|re-?book|restart|undo)\\b|write (?:to|back|them|him|her|an?)\\b|(?:tell|ask) (?!(?:me|us|for|about)\\b)|let (?!(?:me|us|it|this|that)\\b)[^.,!?\\n]{1,40}? know\\b)`, "i");
/** "Who sent the first email?", "what's the status of the invoice?", "explain crm to me": he wants to know something, and "was sent" or "was cancelled" in the answer tells him. "... and email dana" is an order. */
export function asksToKnow(said: string): boolean {
  const text = ends(said);
  return (ASKS_TO_KNOW.test(text) || (HAPPENED.test(text) && (THEN_ASKS.test(text) || asksIfSo(text)))) && ordersNothing(text);
}
const IS_IT_SO = /(?:^|[.,;:!?\n]\s?|\b(?:and|but|or|so|then) )(?:(?:is|are|am|was|were|does|did|has|had)(?:n['’]?t)? (?!(?:you|u)\b)|(?:do|have|can|could|will|would|should)(?:n['’]?t)? (?!(?:you|u|not)\b)[^.!?\n]{0,200}\?)/i;
const IF_SO = /\b(?:check|see|look|know|wonder|find out|figure out|verify|confirm|test|tell (?:me|us))(?: [\w'’-]+){0,2} (?:if|whether)\b/i;
/** He asks whether something is so: "is ffmpeg installed", "do the tests pass?", "run them and tell me if they pass". A command that fails can be the answer to that (E-2743). */
export const asksWhether = (said: string): boolean => { const text = theQuestion(said).replace(/\s+/g, " "); return IS_IT_SO.test(text) || IF_SO.test(ends(said).replace(/\s+/g, " ")); };
/** What sets a "no" right. Not "stop it" or "delete it": where the check says that it is not there, there is nothing left to do. */
const CURES: readonly string[] = "fix repair restart reinstall install correct resolve patch restore start enable replace renew update upgrade debug solve clean download rebuild relaunch reboot recreate reset reconnect activate configure adjust bring".split(" ");
/** What he orders for the case of a "no" may be anything: "create it if it is not there", "if not, text Dana". Without such a condition "make a list of what is slow" is no cure. */
const ON_A_NO = /\b(?:if (?:not|no|none)|otherwise|or else|until|(?:it|them|one|that|those|these) if|if (?:it|they|that|there|any|one|something)(?: \w+)?(?: (?:not|no|none|missing|broken|down|red|old|out)|n['’]t))\b/i;
const THEN_DOES: readonly string[] = [...CURES, ...DOES.split("|"), ..."make create get change write run launch switch keep email".split(" ")];
/** "... and spin it up", "and resync them": whatever he wants done with it, unless it only looks, takes away what is not there, or is no verb of an order ("or did it stop"). */
const DOES_WITH_IT = new RegExp("\\b(?!(?:check|see|test|try|verify|confirm|ping|open|read|show|list|count|compare|look|tell|explain|describe|find|watch|measure|time|leave|let|give|send|print|stop|kill|delete|remove|close|end"
  + "|did|does|has|had|have|was|were|are|can|could|will|would|should|may|might|must|with|for|from|about|after|before|behind|into|onto|over|under|like|than|that|this|what|when|where|while|since|because|once|and|but|not|only|just|all|any|both|each)\\b)([a-z]{3,}) (?:it|them|one|those)\\b", "gi");
/**
 * Beside the question he orders the cure: "check whether the tests pass and fix any that fail", "is ffmpeg there? If not, install it". Then a
 * check that says no is not the end (E-2750). Read as a request, not as a word: "don't fix anything", "is it correct?", "so I can fix
 * them" and "how do I install it?" order nothing, and what he orders for a yes ("if so, ...") is not owed on a no (E-2752).
 */
export const ordersTheCure = (said: string): boolean => {
  const text = ends(said).replace(/\bif (?:so|yes)\b[^.!?\n]*/gi, "").replace(/\b(if (?:not|no|none)|otherwise|or else)\b,? /gi, "$1, ");
  return askedFor(text, new Set([...(ON_A_NO.test(text) ? THEN_DOES : CURES), ...[...text.matchAll(DOES_WITH_IT)].map((m) => m[1]!.toLowerCase())]), ACTION_NOUN_NEXT);
};
/** He gives no order: what he says was done is his own news. */
export const ordersNothing = (said: string): boolean => { const text = ends(said); return !ORDERS.test(text) && !HOW_TO_SAY.test(text); };
/** Of a long pasted text only the beginning and the end: what he wants stands there ("... and email it to dana"). */
const ends = (said: string): string => (said.length > 5_000 ? `${said.slice(0, 4_000)}\n${said.slice(-1_000)}` : said);

/** "Can you tell me ...", "how do i ...", "i wonder ...": the way of asking, not what is asked. */
const ASKING_WAY = /^\W*(?:(?:(?:hey|hi|yo|so|ok|okay|and|but|wait|please|pls|impex|btw|quick question)\b\W*|(?:can|could|would|will) (?:you|u) (?:please |pls )?|(?:do|did) (?:you|u) know |tell (?:me|us) |i wonder |i want to know |any idea )(?:if |whether )?)+/i;
/** How something works, what a word means, how something is done: about anybody's email, not his. */
const HOW_IT_WORKS = /^\W*(?:how (?:do|does|can|could|would|should|to) |why (?:do|does) |how (?:many|much|often) (?:\w+ )?(?:are|do|does) (?!(?:i|we|you|u)\b)|what(?:['’]?s| is| are| was| were) an? |what(?:['’]?s| is| are) (?:the (?:meaning|difference|point|purpose|definition|story|history|origin)\b|\w+\W*$)|what (?:happens|does)\b|who (?:invented|discovered|came up with)\b|(?:explain|define)\b)|\bin (?:1[5-9]\d\d|20[01]\d)\b/i;
/** "I got a weird text": what somebody else sent him, and the answer speaks of that. */
const CAME_TO_HIM = /\bi (?:just )?(?:got|received|keep getting) (?:an?|this|these|some|the)\b/i;
const theQuestion = (said: string): string => ends(said).replace(ASKING_WAY, "");
export const asksInGeneral = (said: string): boolean => HOW_IT_WORKS.test(theQuestion(said)) || CAME_TO_HIM.test(theQuestion(said));
/** Him, his people, his things, and what is going on now. */
const HIS = new RegExp("\\b(?:i|im|ive|i['’](?:m|ve)|we|weve|we['’]ve|my|our|mine|ours|me|us|you|u|ur|your|it|(?:is|are) there|here|yet|already|still|today|tonight|tomorrow|yesterday|now|(?:this|last|next) (?:week|month|morning|afternoon|evening|night)|(?:mon|tues|wednes|thurs|fri|satur|sun)day|knows?|owes?|what['’]?s (?:next|left|the plan)"
  + "|any(?:one|body|thing)|every(?:one|body|thing)|some(?:one|body)|nobody|mom|mum|dad|grandma|grandpa|sister|brother|wife|husband|boss|landlord|any news|status|(?:(?:been|get|got)|(?:is|are|was|were) [\\w'’-]+) (?:told|informed|notified|invited|reminded|e-?mailed|texted)|(?:is|are) [^?\\n]{1,60} (?:booked|paid|sent|confirmed|scheduled|ordered|cancell?ed|ready)"
  + "|did [\\w'’-]+ (?:confirm|reply|respond|answer|approve|agree|sign|pay|call|get|see|read)|how(?:['’]?s| is| are| did) [^?\\n]{1,60} (?:go|going|doing|coming|looking))\\b"
  + "|\\b(?:the|that|this|those|these|which|how many) (?:(?!(?:first|last|very|original|only|most|best|worst|(?!latest\\b)\\w{2,}est)\\b)[\\w'’-]+ ){0,3}?(?:e-?mails?|mails?|messages?|texts?|invoices?|payments?|refunds?|orders?|meetings?|appointments?|reminders?|bookings?|reservations?|flights?|tasks?|files?|backups?|contacts?|deals?|newsletters?|websites?|sites?|pages?|proposals?|drafts?|reports?|contracts?|accounts?|lists?|package|trip|party|calls?|leads?|project|remodel|renovation|lease|closing|fundraiser|inspection|interview|surgery|haircut|exam|practice"
  + "|kids?|children|baby|dog|cat|nanny|(?:baby)?sitter|tenants?|clients?|customers?|guests?|team|staff|neighbou?rs?|plumber|roofer|electrician|exterminator|cleaners?|contractor|mechanic|accountant|lawyer|dentist|vet|doctor|caterer|photographers?|painter|gardener|movers|teacher|coach|florist"
  + "|house|apartment|flat|roof|kitchen|car|gym|school|camp|bakery|catering|bbq|barbecue|dinner|lunch|brunch|wedding|birthday|venue|hotel|table|tickets?|deposit|rent|quote|launch|shop|store|board|survey|membership|subscription|delivery|shipment|invit(?:e|ation)s?|rsvps?)\\b", "i");
/** A question about the world: "was sent" and "was cancelled" in the answer are facts. "Has the invoice been sent yet" asks what he or IMPEX did, and there a "yes, it was sent" needs something that shows it. */
export const asksAboutTheWorld = (said: string): boolean => asksToKnow(said) && (asksInGeneral(said) || !HIS.test(theQuestion(said)));

/** "If a payment was recorded", "once the email was sent": what may be. "After I sent it" and "after lunch the email was sent" are claims. */
const SUPPOSED = new RegExp("\\b(?:(?:if|whether|unless|in case) (?!(?:I|we)\\b)|(?:until|till|once|when|whenever|after|before|as soon as|as long as|by the time) (?!(?:I|we)\\b)(?:(?:the|an?|your|my|his|her|their|this|that|each|every|one|no|any) )?(?:(?!(?:the|an?|your|my|his|her|their|this|that)\\b)[\\w'’-]+ ){1,3}?(?:was|were|is|are|has|have|had|gets?|got)\\b)[^,;:.!?\\n]*", "gi");
const WHAT_WAS_DONE = /\b(?:sent|made|paid|moved|created|added|updated|deleted|removed|booked|logged|recorded|registered|modified|changed|merged|imported|synced|cancell?ed|rescheduled)\b/gi;
const RECORD = /\b(?:e-?mail|mail|message|text|calendar|crm|contact|lead|prospect|customer|deal|event|meeting|appointment|invoice|payment|refund)(?=s?\b)/gi;
const all = (re: RegExp, s: string): string[] => (s.match(re) ?? []).map((w) => w.toLowerCase().replace(/^e-?mail/, "mail").replace("cancelled", "canceled"));
const WRITES_OR_DOES = new RegExp(`^\\W*(?:(?:hey|hi|ok|okay|so|and|please|pls|now|then|impex|(?:can|could|would|will) (?:you|u))\\W+)*(?:write|draft|compose|make|word|phrase|give|translate|fix|correct|tell|${DOES})\\b`, "i");
/** "The email to ron was sent, right?": what he says there is what he asks. "Write to ron that it was sent, yes?" is an order. */
export const asksIfSo = (said: string): boolean => !WRITES_OR_DOES.test(said) && /(?:^|[.,;:!?\n]\s*|\b(?:and|but|or|so)\s+)(?:(?:was|were|is|are|has|have|did|does|do) (?:it|that|this|they)(?: really| actually)?|right|correct|or not|(?:is|was|did|has|does)n['’]?t (?:it|he|she|they)|(?:yes|no) ?\?)\W*$/i.test(said);
/** The parts of a message that tell something: not "was it sent", "check if it was sent", "are you sure that it was sent", "the email was sent, right?". */
function tells(said: string): string[] {
  const bits = said.split(/([,;.!?\n]+\s*|\s+(?:and|but|so|because|bc|since|after|although|though|that|when)\s+)/i), parts: string[] = [];
  if (asksIfSo(said)) return parts;
  for (let i = 0; i < bits.length; i += 2) {
    const part = bits[i]!, before = bits[i - 1] ?? "", after = bits[i + 1] ?? "";
    if (/^\W*(?:(?:hey|hi|so|ok|okay|and|but|wait|btw)\s+)*(?:was|were|is|are|am|has|have|had|did|do|does|can|could|will|would|should|who|whom|what|where|why|how|which|when|any)\b/i.test(part) || /\b(?:if|whether)\b/i.test(part)) continue;
    if (/\b(?:that|when)\b/i.test(before) && /\b(?:sure|true|certain|confirm|know|check|verify|see|find out|tell me|wonder|remember|look up)\W*$/i.test(bits[i - 2] ?? "")) continue;
    if (after.includes("?") && !/\b(?:that|when|because|since|after|although|though)\b/i.test(before)) continue; // "the invoice was sent?"
    parts.push(part);
  }
  return parts;
}
/** An answer without what it only supposes and what he told himself in the same message ("since the appointment was cancelled, ..."): neither says that IMPEX did something. */
export function withoutTheirNews(answer: string, said: string): string {
  const wrote = (part: string) => /\b(?:wrote|texted|messaged|e-?mailed)\b/i.test(part);
  const told = tells(ends(said)).map((part) => [[...all(WHAT_WAS_DONE, part), ...(wrote(part) ? ["sent"] : [])], [...all(RECORD, part), ...(wrote(part) ? ["mail", "message", "text"] : [])]] as const).filter(([done, thing]) => done.length && thing.length);
  return answer.replace(SUPPOSED, " ").split(/(?<=[.!?])\s+|\n+/).filter((s) => {
    const done = all(WHAT_WAS_DONE, s), things = all(RECORD, s);
    return !done.length || !done.every((d) => told.some(([did, thing]) => did.includes(d) && things.some((t) => thing.includes(t))));
  }).join("\n");
}
