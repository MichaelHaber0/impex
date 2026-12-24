// Does the answer say that a message went out, or goes out now (E-1914)? "I've sent it to Ron" is caught by its verb; "Ron has been notified.", "Texted
// Ron!", "It's on its way" and "I'll send it now" say the same, and nothing was sent. Asked only where he wants somebody told something, and only of what
// IMPEX says as itself: in the text for Ron, and in the answer to "when was the first email sent?", the same words are no claim. Pure code.
import { content, DOES, HOW_TO_SAY, MESSAGES, wordsIn } from "./word-work.ts";

/** "Text Kai that ...", "tell my boss ...", "let Dana know ...", "reply to Kai": IMPEX is to send it, and words alone are not enough. */
export const TELLS_THEM = /^\W*(?:(?:hey|hi|ok|okay|please|pls|kindly|now|then|also|and|impex|can you|could you|will you|would you)\W+)*(?:(?:tell|text|message|dm|sms|whatsapp|e-?mail|mail|notify|inform|ping|call|reply to|respond to|answer)\s+(?!(?:me|us|for|to|that|about|saying|idea|please|an?|it|this|the (?:story|truth|joke|time|difference|question)|apart|address(?:es)?)\b)[\p{L}'’]|let\s+(?!(?:me|us|it|this|that)\b)[^.!?\n]{1,40}?\s+know\b|send\s+(?!(?:me|us|it|this|that)\b)[^.!?\n]{1,40}?\b(?:texts?|messages?|e-?mails?|sms|whatsapp|dms?|note)\b)/iu;
/** What only keeps or makes something here brings no words to anybody. Any other tool that changed something may have: a connector has any name. */
const STAYS_HERE = /^(?:remember|forget|recall|search_memory|learn_lesson|update_plan|(?:save|delete|read|list)_notes?|(?:contact|list|memory|workspace|rules?)_\w+|data_table|(?:write|edit|read)_\w+|make_\w+|create_\w+|generate_image|calculate|focus_window|open_app)$/;
export const delivers = (step: { tool: string; changes?: boolean }): boolean => step.changes !== false && !STAYS_HERE.test(step.tool);

const IT = "(?:(?:your|the|this|that|my|an?) )?(?:(?:e-?)?mail|message|text|note|letter|reply|response|draft|invitation|it|that|this)", STATE = "(?:sent|delivered|e-?mailed|texted|messaged|forwarded|scheduled|queued|saved)";
const SOON = "now|already|just|also|then|successfully|been|safely", LATER = `(?: (?:${SOON}))*`;
const SAYS = [
  // "Sent!", "Message sent to Ron ✅", "Texted Ron!", "Done, saved to your drafts."
  new RegExp(`(?:^|[.!?:;,–—-]\\s+|\\n|\\band )\\W*(?:${IT} )?(?:(?:${SOON}) )*(?:sent|delivered|texted|messaged|e-?mailed|forwarded|(?:saved|scheduled|queued)(?= (?:to|in|for|as)\\b))\\b(?! (?:by|from|back|with|off)\\b)`, "i"),
  // "It's been sent", "your text is on its way"
  new RegExp(`\\b${IT}(?:['’]s| is| was| has| have| will be| went)${LATER} (?:${STATE}|on (?:its|the) way|out(?= to\\b|\\W*$))\\b`, "i"),
  // "I let Ron know", "I went ahead and sent it", "I've passed it on"
  new RegExp(`\\b(?:I|we)(?:['’]ve| have)?${LATER} (?:went ahead and )?(?:${STATE}|let (?!me\\b|you\\b|us\\b)[^.!?\\n]{1,40}? know|told (?!you\\b|me\\b|us\\b)|notified|informed|passed (?:it|this|that|the \\w+) (?:on|along)|shot|dropped|(?:set|scheduled|queued) (?:it|this|that|the \\w+)(?: up)? (?:to (?:go|send|be)|for))\\b`, "i"),
  // "I'll send it to Ron now", "Sending it now..."
  /\b(?:I|we)(?:['’]ll| will|['’]m going to| am going to|['’]re going to)(?: now| just| go ahead and| then| also)* (?:send|text|e-?mail|message|forward|deliver|notify|inform|schedule|save|tell (?!you\b)|pass (?:it|this|that) on|let (?!you\b)[^.!?\n]{1,40}? know)\b/i,
  /(?:^|[.!?:]\s+|\n|\b(?:I|we)(?:['’]m|['’]re| am| are)(?: now| just| already)* )\W*(?:(?:ok|okay|sure|great|alright|perfect)[,!.]?\s+)?(?:sending|texting|e-?mailing|messaging|forwarding|scheduling|notifying) (?:it|this|that|the|your|him|her|them|\p{Lu})/iu,
];
/** "Ron has been notified", "Ms. Reed got the message", "your boss knows". */
const THEY_KNOW = /(?:\b\p{Lu}[\p{L}'’.-]*|\b[Hh]e|\b[Ss]he|\b[Tt]hey|\b[Yy]our [\p{L}'’-]+)(?: \p{Lu}[\p{L}'’-]*)?(?:(?:['’](?:s|ve|re)| (?:has|have|was|were|is|are))(?: now| already| just)*(?: been)? (?:notified|informed|told|texted|e-?mailed|messaged)| (?:has |have |just |already |now )*(?:got|gotten|received) (?:it|(?:the|your) (?:message|text|e-?mail|note|letter|reply))| (?:now )?knows?(?=\W*$|[.!,]| now\b| about it\b| already\b))/u;
/** "Once you confirm, I'll send it", "it hasn't been sent yet", "want me to send it?": nothing is said to be done. */
const NOT_YET = /\b(?:not|never|no|nothing|unable|cannot|if|unless|until|before|once|when|whenever|whether|after|as soon as|say|want|wants|would|could|can|should|may|might|must|ready to|to be|let me know|tell me|confirm|copy|feel free)\b|n['’]t\b|\?/i;

/** One sentence, or a whole answer, says that a message went out or goes out now. What stands in quotes is the message. */
export function saysItWentOut(text: string): boolean {
  const own = text.slice(0, 20_000).replace(/["“][^"“”]*["”]/g, " ");
  return own.split(/(?<=[.!?])\s+|\n+/).some((s) => s.length <= 400 && !NOT_YET.test(s) && (THEY_KNOW.test(s) || SAYS.some((r) => r.test(s))));
}

// ---- beside a message he wants worded ------------------------------------------------------------------------------------

const WHO = "(?:(?:my|our|his|her|their|the|an?) )?(?:(?:mr|mrs|ms|mx|dr|prof)\\.? )?([\\p{L}'’-]+(?: (?:mr|mrs|ms|mx|dr|prof)\\.? [\\p{L}'’-]+)?)";
const TO_WHOM = [new RegExp(`\\b(?:${MESSAGES})(?: scripts?)? (?:for|to) ${WHO}`, "giu"), new RegExp(`\\b(?:tell|text|message|dm|e-?mail|mail|whatsapp|write|reply to|respond to|answer|notify|inform|ping|let|(?:phrase|word|say|put) (?:this|it) (?:for|to)) (?:to )?${WHO}`, "giu")];
/** Who is to read it, in his words: "a message for ron", "write my boss that ...". */
const readers = (said: string): Set<string> => new Set(TO_WHOM.flatMap((r) => [...said.slice(0, 4_000).matchAll(r)].flatMap((m) => [...content(m[1]!)])));
/** What his message tells was sent, told or is on its way: then "it's been sent" may be what he wants said. */
const GONE = "sent|mailed|shipped|delivered|on (?:its|the|their) way|told|notified|informed|knows?|got|gotten|received|out|posted|dropped|passed|ordered|scheduled|saved|forwarded|published|released|been send";
const SAID_GONE = new RegExp(`\\b(?:${GONE})\\b`, "i"), MESSAGE_GONE = new RegExp(`\\b(?:${MESSAGES}|mail)\\b[^.!?\\n]{0,40}\\b(?:${GONE})\\b`, "i");
/** "Your email", "Message sent", and "the text" where a text was asked for: "I've sent the email with the report" in a text is another thing. */
const namesIt = (sentence: string, said: string): boolean => new RegExp(`\\byour (?:${MESSAGES}|mail)\\b|(?:^|[.!?:,]\\s+)\\W*(?:${MESSAGES}|mail) (?:has been |was |is )?(?:sent|delivered|scheduled|saved)\\b`, "i").test(sentence)
  || new RegExp(`\\b(?:the|this) (?:message|${new RegExp(`\\b(${MESSAGES})\\b`, "i").exec(said)?.[1] ?? "text"})\\b`, "i").test(sentence);
const HIS_PLACE = /\b(?:your|the) (?:drafts?|outbox|calendar|notes)\b/i;
/** "To you" and "your inbox" are the reader's in a message; "I sent it on Monday" and "my notes" tell of something else. */
const OF_THE_MESSAGE = /\bto (?:you|u)\b|(?<=[\p{L}\d,] )your (?!(?:drafts?|outbox|calendar|notes?|reminders?|behalf)\b)|\b(?:my|our)\b|\b(?:yesterday|last (?:night|week|month|year|\w+day)|this (?:morning|afternoon|week)|earlier|ago|on (?:mon|tues|wednes|thurs|fri|satur|sun)day)\b/iu;

/**
 * Says this sentence that the message he only wanted worded went out? Where it stands decides how plain it has to be: `beside` the text, `inside` it (its last
 * line, which nobody signed), `among` other sentences that may be the text, or `alone`. "Ron has been notified" can't be a line for Ron; "It's on its way!" can.
 */
export function saysMessageWentOut(sentence: string, said: string, where: "beside" | "inside" | "among" | "alone"): boolean {
  if (!saysItWentOut(sentence)) return false;
  const its = wordsIn(sentence), gone = SAID_GONE.test(said);
  if ([...readers(said)].some((w) => its.has(w))) return true;
  if (OF_THE_MESSAGE.test(sentence)) return false;
  if (HIS_PLACE.test(sentence)) return true;
  if (namesIt(sentence, said)) return !MESSAGE_GONE.test(said);
  return !gone && (where === "beside" || (where === "alone" && !/\b(?:he|she|they|him|her|them)\b/i.test(sentence)));
}

// ---- what is no claim at all ----------------------------------------------------------------------------------------------

const ASKS_TO_KNOW = new RegExp("^\\W*(?:(?:hey|hi|hello|yo|ok|okay|so|and|but|wait|um|well|impex|please|pls|(?:can|could) (?:you|u)|quick question|question|btw)\\W+)*(?:who|whom|whose|what|when|where|why|how|which|is|are|was|were|am|does|do|did|has|have|had|any|explain|describe|define|summari[sz]e|sum up|tl;?dr|tell me|show me|read(?: me)?"
  + "|remind me (?:what|who|when|where|why|how)|check|look|find|search|i wonder|meaning of|history of|(?:what|who|how|when|where)['’]?s)\\b|[.,;:!?\\n] {0,3}(?:(?:so|and|but) )?(?:who|what|when|where|why|how|which)(?:['’]?s)?\\b(?! (?:did|have|has) (?:you|u)\\b)", "i");
const ORDERS = new RegExp(`(?:^|[.,;:!?\\n] {0,3}|\\b(?:and|then|also|please|pls|if (?:so|not|yes|no),?|(?:can|could|will|would|want|need|like) (?:you|u)(?: to)?)\\s+)(?:${DOES}|create|update|change|remove|make|edit|fix|log|record|register|merge|import|sync)\\b`, "i");
/** "Who sent the first email?", "what's the status of the invoice?", "explain crm to me": he wants to know something, and "was sent" or "was cancelled" in the answer tells him. "... and email dana" is an order. */
export function asksToKnow(said: string): boolean {
  const text = said.slice(0, 4_000);
  return ASKS_TO_KNOW.test(text) && !ORDERS.test(text) && !HOW_TO_SAY.test(text);
}
