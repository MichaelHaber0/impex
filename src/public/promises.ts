// "I'll remind you at 5" is true only if something waits in the account's queue for five (E-1887). A small model says it, or
// just "Will do!", without having set anything, and the person finds out when nothing comes. The words tell what is spoken of;
// whether it is so is decided by the queue and by what the tools did, never by the words.
import { zoneOffsetMin } from "../shared/local-time.ts";
import { readable, says } from "../shared/typos.ts";
import { calendarSays } from "../shared/weekdays.ts";
import { clocksIn, minutesIn, SPAN } from "./clock.ts";
import { CORRECTS, NAMES_TIME } from "./reminders.ts";

/** A reminder or a repeating job that waits: when it comes next, its own words, and whether this very message set it. */
export interface Waiting { at: number; text?: string; fresh?: boolean }

const DAY = "(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?\\b";
/** How long from now: "in 20 minutes", "in like an hour", "in 20" at the end. */
const FROM_NOW = `\\b(?:in|within) (?:(?:like|about|around|just) )?(?:${SPAN}\\b|(?:a (?:few|couple(?: of)?)|\\d+) (?:minutes?|mins?|hours?|days?|weeks?)\\b|\\d{1,3}(?=[.!,]|$))`;
const AT = "(?:\\b(?:at|by|around|before|for) ?|@ ?)(?:\\d{1,2}(?![\\d-]|\\.\\d|:\\d\\d:)|noon\\b|midnight\\b)|\\b\\d{1,2}(?::\\d\\d)? ?[ap]\\.?m\\b|\\bwhen it['’]?s (?:\\d|noon)";
const TIME = `(?:${AT}|${FROM_NOW}|\\btomorrow\\b(?!['’]?s)|\\btonight\\b(?!['’]?s)|\\blater\\b|\\bon (?:the \\d|${DAY})|\\b${DAY} (?:at|morning|afternoon|evening|night|noon)\\b|\\bthe (?:morning|afternoon|evening|night|day) (?:of|before)\\b|\\b(?:every|each|next|this) (?:\\d+ |other )?(?:hour|minute|day|morning|afternoon|evening|night|week|month|${DAY})s?|\\bdaily\\b|\\b(?:before|after) (?:my|your|the) )`;

// ---- What the person asks for

const KIND = "(?:reminder|alarm|timer)", PERIOD = "(?:min(?:ute)?|h(?:ou)?r|day|morning|afternoon|evening|night|week|month|weekday|weekend)";
const AGAIN = `(?:(?:every|each) (?:\\d+ |other |single )?(?:${PERIOD}|${DAY})s?\\b|(?:daily|hourly|weekly)\\b)`;
/**
 * Where an order to IMPEX begins: a part of the message, "can you ...", "tomorrow at 8 ...". "He said text me at 8" and "the
 * doctor will call me at 5" begin elsewhere (E-2034).
 */
const BEGINS = `(?:^|[.!?…,;:)\\]•*–—-]\\s{0,3}|(?<![\\p{L}\\p{N}'’])(?:(?<!\\b(?:when|if|did|since|because|that|time|before|after|until|unless|hope) )(?:you|u|ya|impex)(?: (?:can|could|should|must|may|will|would|please|pls|also|just|maybe|kindly|to|(?:have|need) to|gotta)){0,3}|please|pls|plz|kindly|then|and|also|instead|hey|hi|hello|yo|oh|ok|okay|k|kk|yes|yeah|no|nah|sure|thanks|thx|cool|great|perfect|alright|actually|btw|lol|bro|dude|so|but|lets|let['’]s|now|maybe|today|tonight|tomorrow|noon|midnight|\\p{L}{3,6}day|morning|evening|afternoon|night|\\d{1,2}(?::\\d\\d)? ?(?:[ap]\\.?m\\.?)?) )(?:(?:remember|be sure|make sure|do(?:n['’]?t| not) forget) to )?`;
const TO_DO = `(?!the ${PERIOD} of\\b(?![^.!?\\n]{0,80} to \\p{L}))(?:(?:to|that|2|i|i['’]?m|before|after|when it['’]?s|today|now|next|every|${DAY}(?!['’]s)|(?:an?|one|two|\\d+|half an?|a few|the) (?:(?:few|couple(?: of)?) )?${PERIOD}s? (?:before|after|prior|earlier))(?![\\p{L}\\p{N}])|(?:about|abt)\\b(?! (?:how|what|when|where|who|why|which)\\b)(?![^.!?\\n]{0,80}\\b(?:had|said|talked|discussed|yesterday|last|was|were|did|decided|agreed)\\b)|${TIME})(?! (?:what|which|whom|who|whose)\\b)`;
/** Not one to be set: an alarm clock, a reminder email, a reminder for the tenant. */
const A_THING = "(?!['’]s|s? (?:clock|system|app|sound|tone|code|function|button|section|page|sign|flyer|poster|card|text|message|e-?mail|letter|note|post|template|sticker|watch)s?\\b| to (?:my|our|the|his|her|their|your|every\\w*|all|him|them)\\b| for (?:my|our|the|his|her|their) (?:team|boss|tenants?|clients?|students?|customers?|patients?|guests?|staff|group|class)\\b| in (?:java\\w*|python|react|html|css|js|swift|excel)\\b)";
const ONE = "(?:(?:an?|the|my|that|this|another|one|more|daily|weekly|quick|new|second|extra|recurring|repeating|morning|evening|for|at|\\d+|[\\d:]+ ?[ap]m|\\p{L}+day|(?:\\d+|\\p{L}+)[ -]?(?:min(?:ute)?s?|h(?:ou)?rs?)) ){0,5}";
/** An order of their own, which stands whatever the answer says. */
const ORDER = new RegExp([
  `(?:${BEGINS}|\\bjust )remind (?:me|us)\\b(?: (?:again|also|too|please|pls|plz|then|instead)\\b)*(?:\\W*$|[\\s,:]+${TO_DO})`,
  `(?:${BEGINS}(?:set|make|create|add|put|schedule|give|send|get|move|change|push|start|need|want)(?: (?:me|us|up|in))*|\\b(?:can|could|may) (?:i|we) (?:get|have)|(?:^|\\W)(?:i|we)(?: (?:also|still|just|really))* (?:need|want)|\\b(?:i|we)['’]?d (?:like|love)) ${ONE}${KIND}s?\\b${A_THING}`,
  `^\\W*(?:(?:hey|hi|ok|okay|new|quick|an?|another|please|pls|yo|impex|and|also)\\W+)*${KIND}(?:\\W{0,3}(?:(?:at|for|in|on) )?(?=\\d|noon\\b|midnight\\b|today\\b|every\\b|${DAY}|${TIME})| to (?!self\\b|my\\b|our\\b|the\\b|all\\b|every)\\p{L}|:)`,
  `${BEGINS}(?:(?:text|message|msg|ping|nudge|buzz|hit|alert|notify|call|poke|wake|bug) (?:me|us)(?: up)?|hmu|let me know|(?:(?:shoot|send|drop|give) me|(?:i )?(?:need|want)) an? (?:wake[- ]?up )?(?:text|message|msg|ping|nudge|shout|buzz|call|heads[- ]?up)) (?:back )?(?:${AT}|${FROM_NOW}|every\\b|(?:tomorrow|tonight) (?:at|to|morning|around)\\b|(?:on |this |next )?${DAY}(?!['’]s))`,
  `${BEGINS}tell (?:me|us) (?:to|that)\\b(?=[^\\n]{0,200}${TIME})`, `${TIME}[^.!?\\n]{0,20}\\btell me to \\p{L}`, `${BEGINS}make sure (?:that )?(?:i|we)\\b(?=[^\\n]{0,200}${TIME})`,
  `${BEGINS}(?:do(?:n['’]?t| not)|never) let me (?:forget|miss|skip|oversleep)\\b`, "\\b(?:i|we)(?:['’]?d)?(?: \\p{L}+)? (?:wanna|want to|need to|like to|have to) be (?:reminded|woken)\\b",
  "(?<!\\p{L})(?:recu[eé]rda(?:me|nos)|av[ií]same|despi[eé]rtame|hazme acordar|ponme un(?:a alarma| recordatorio))(?!\\p{L})(?! (?:qu[eé]|cu[aá]l|c[oó]mo|qui[eé]n|d[oó]nde|cu[aá]ndo|el nombre)(?!\\p{L}))",
].join("|"), "iu");
const QUESTION = "[\\s,:]*(?:(?:please|pls|plz|again|quickly|real (?:quick|fast)|on(?:c)?e more(?: time)?|briefly)[\\s,:]*)*(?:(?:what|how|who|where|why)(?:['’]?(?:s|re|d))?|whose|which|when(?! it['’]?s)|if|whether|of|(?:the|an?)(?! (?:\\p{L}+ ){0,2}(?:before|earlier)\\b)|my|your|his|her|their|our|is|are|am|was|were|do|does|did|has|have|had|can|should|could|would|will)(?!\\p{L})";
/** What can be one, and is when the answer agrees to it ("Will do!"). */
const MAYBE_ORDER = new RegExp([
  ORDER.source, `(?<!(?<!\\b(?:you|u|ya|impex) )\\b(?:will|would|did|does|do|always|never|can|could|should|might|may|must|to|it|they|he|she|who|which|that|wrote|sa(?:id|ys|ying)|texted|typed|goes|called|reads)(?:n['’]?t)? |['’](?:ll|d) )\\bremind (?:me|us)\\b(?!${QUESTION})(?! about\\b(?![^\\n]{0,200}${TIME}))`,
  `(?<!\\b(?:he|she|they|it|who|we|some(?:body|one)|siri|alexa|(?:my|the|his|her|our|their|your) \\p{L}+) )\\b(?:set|make|create|add|put|schedule|need|want|give|send|get|move|change|push)\\b[^.!?\\n]{0,40}\\b${KIND}s?\\b(?:(?<!s)| (?:for|at|to|every)\\b)`,
  `${BEGINS}(?:text|send|message|msg|ping|nudge|buzz|bug|poke|call|hit|alert|notify|wake|give|tell|show|ask|quiz|update|check (?:in )?(?:on|with)) (?:me|us)\\b[^.!?\\n]{0,80}(?:\\b${AGAIN}|\\bat ?\\d{1,2}(?![\\d-])|\\bat noon\\b|\\btomorrow\\b|\\btonight\\b)`,
  `${BEGINS}remind (?!me\\b|us\\b)\\p{L}+\\b[^.!?\\n]{0,60}(?:${TIME})`, `${BEGINS}(?:text me later|wake me|bug me (?:about|at)|keep reminding me)\\b`, "\\bmake sure (?:that )?(?:i|we)(?:['’]?m (?:up|awake|on time)| (?:am (?:up|awake)|don['’]?t|do not|never|won['’]?t|wake|get up|remember))\\b", "\\b(?:do(?:n['’]?t| not)) let me (?:forget|miss|skip|oversleep)\\b",
].join("|"), "iu");
/** Asked not to ("don't text me at 3am", not "don't forget to remind me"), and what they say they did themselves: up to the next part of the sentence. */
const NOT_THAT = new RegExp([
  "(?<!\\bwhy )\\b(?:do(?:es)?(?:n['’]?t| not)|never|needn['’]?t|not|stop|quit|no (?:need|more))(?: (?:for|you|u|ever|have|need|want|remembers?|to|an?|the|any|another|more|set|send|me|us|even|bother|please|pls|be))* (?:remind|text|messag|ping|wak|call|nudg|buzz|alarm|timer)\\p{L}*", `\\bno (?:${KIND}s?|texts?|calls?)\\b`,
  `\\b(?:i|we|they|he|she|already)(?:['’]?(?:ve|d))?(?: (?:already|just|always|usually|also|even|still|never|have(?:n['’]?t)?|had(?:n['’]?t)?|did(?:n['’]?t)?))* (?:set|have|had|has|got|made|put|use)\\b[^,;.!?\\n]{0,30}\\b${KIND}s?\\b`,
].map((x) => `(?:${x})[^,;.!?\\n]*?(?=[,;.!?\\n]|\\b(?:but|instead|just)\\b|$)`).join("|"), "giu");
/** A sentence that asks about one, tells about one or takes one away. */
const NO_ORDER = new RegExp([
  `^\\W*(?:(?:so|and|but|ok|hey|wait|btw|also)\\W+)*(?:(?:what|how|who|where|why)(?:['’]?s)?|which|when (?:is|was|does|did|do|are|will)|is|are|was|were|am|do|does|did|should|shall|has)\\b[^.!?\\n]*\\b(?:remind|alarm|timer)`,
  "\\bwhy(?: (?:did|do|does|would|are|is|was)(?:n['’]?t)?) (?!n['’]?t)[^.!?\\n]{0,15}\\b(?:remind|text|message|ping|call|wake)", "\\b(?:did(?:n['’]?t)?|have(?:n['’]?t)?|had(?:n['’]?t)?) (?:you|u|ya|i|we|he|she|they|it|any\\p{L}+|no ?(?:body|one))\\b[^.!?\\n]{0,15}\\b(?:remind|text|message|ping|call|wake|set)", "\\b(?:forgot|failed) to\\b[^.!?\\n]{0,15}\\b(?:remind|text|set|call|wake)",
  `\\b(?:cancel|delete|remove|stop|turn off|clear)\\b[^.!?\\n]{0,30}\\b${KIND}s?\\b(?![^\\n]*\\bremind me\\b)`, `\\b${KIND}s?\\b[^.!?\\n]{0,60}\\b(?:but|and|n) (?:i |it |they |still |then |also |never )*(?:woke|overslept|slept|missed|went|did ?n['’]?t|was|were)\\b`,
].join("|"), "iu");
/** Words to translate, to correct or to answer: what stands after the colon is no order of theirs, and nothing between quotation marks is. */
const WORK_ON = /\b(?:translat\w*|grammar|spell\w*|proofread|re(?:write|word|phrase)|polish|shorten|correct|fix|sounds?|(?:reply|respond) to|write|draft|compose|answer (?:him|her|them)|what do you think|mean(?:s|ing)?)\b/i;
const QUOTES = /“[^”“\n]{0,600}”|"[^"\n]{0,600}"/g;
/** The parts of a message in which something can be ordered, as typed and with the mistyped words put right. */
function theirParts(text: string): string[] {
  const plain = /^\s*["“][^"“”]*["”]\s*$/.test(text) ? text.replace(/["“”]/g, " ") : text.replace(QUOTES, " "), colon = plain.search(/:(?!\d)/);
  const own = (colon >= 0 && colon <= 200 && WORK_ON.test(plain.slice(0, colon)) ? plain.slice(0, colon) : plain).replace(/\b(today|tomorrow|tonight)s\b/gi, "$1's"), read = readable(own);
  return (read === own ? [own] : [own, read]).flatMap((t) => t.split(/(?<=[.!?;])\s+|\n+/)).filter((s) => !NO_ORDER.test(s)).map((s) => s.replace(NOT_THAT, " "));
}
const AN_HOUR = new RegExp(`${TIME}|\\b\\d{1,2}:\\d\\d\\b|\\bremind (?:me|us)(?: \\p{L}+)? ${DAY}|(?<!\\p{L})(?:a las? \\d|ma[ñn]ana|esta noche|en \\d+ (?:min|hora)|cada (?:d[ií]a|semana|noche|ma[ñn]ana))`, "iu");
/** The message asks to be reminded, or to have a reminder moved. */
export const asksToBeReminded = (text: string): boolean => theirParts(text).some((s) => MAYBE_ORDER.test(s));
/** It says so in so many words, with a time. */
const ordersOne = (text: string): boolean => { const own = theirParts(text); return own.some((s) => ORDER.test(s)) && own.some((s) => AN_HOUR.test(s)); };

const WRITES = /\b(?:write|draft|compose|reword|rephrase|rewrite|translate|proofread|polish|shorten|reply to|respond to|answer (?:him|her|them)|what (?:should|do|can|could) I (?:say|write|reply|text)|(?:text|message|email|letter|note|caption|post|story|poem|script|card|invitation) (?:to|for|that says|saying))\b/i;

// ---- What an answer says

const YOU = "(?:you|u|ya)\\b", NOTE = "(?:reminders?|nudge|heads[- ]?up)\\b", A = "(?:an?|the|that|this|your|my|another)(?: [\\w:'’-]+){0,3}?";
const WILL = "\\b(?:I|we|IMPEX)(?:['’]?ll| will|(?:['’]?m| am|['’]?re| are| is) (?:going to|gonna))";
/** Between "I'll" and what comes: "I'll keep an eye on the time and remind you". */
const AND = "(?:(?!\\b(?:can|could|would|not|never|if|once|when)\\b)[^.!?\\n]){0,45}?";
const TIMED = `(?=[^.!?\\n]{0,200}${TIME})`; // these promise something to come only beside a time: "I'll text you the PDF" does not
const PROMISE = new RegExp([
  `${WILL}${AND} remind(?:ing)? ${YOU}(?! that I\\b)`, `(?:\\band will|(?:^|[,—–-]) ?reminding) (?:remind )?${YOU}${TIMED}`,
  `${WILL}${AND} (?:send|give|get|drop|shoot)(?: ${YOU})? ${A} ?${NOTE}`,
  `${WILL}${AND} (?:text|message|msg|ping|nudge|buzz|poke|alert|notify|call|ring|wake|let|hit|ask|bug|quiz|(?:check|look) (?:in )?on) ${YOU}${TIMED}`,
  `(?:${WILL}${AND} (?:send|give|text|message|show|share|tell|get|ask)|\\byou(?:['’]?ll| will)(?: \\w+)? (?:get|receive|have|hear))\\b(?:(?!\\b(?:how|ways?|what|why|that|which)\\b)[^.!?\\n]){0,80}?(?<!\\b(?:for|of) )\\b${AGAIN}`,
  `${WILL}${AND} (?:give|send|drop|shoot) ${YOU} an? (?:shout|ping|buzz|ring|call|text|message|note)\\b${TIMED}`,
  `${WILL}${AND} (?:(?:check|touch|circle|get) (?:in|back|base)|reach out|follow up|be in touch|be back)\\b${TIMED}`,
  `${WILL}${AND} (?:set|schedule|add|create|put|make) ${A} ?${KIND}s?\\b`,
  `\\bI(?: will not| won['’]?t) let ${YOU} forget\\b`, `${WILL}${AND} make sure ${YOU} (?:don['’]?t|do not|won['’]?t|never) forget\\b`,
  `\\byou(?:['’]?ll| will)(?: \\w+)? (?:get|receive|have) ${A} ?(?:${NOTE}|(?:text|message|ping)\\b(?! from (?!me\\b|IMPEX\\b))${TIMED})`,
  `\\b(?:you(?:['’]?ll| will)(?: \\w+)? hear|expect an? (?:text|message|nudge|ping|reminder)) from me\\b${TIMED}`,
  `\\byou(?:['’]?ll| will)(?: \\w+)? be reminded\\b`,
  `\\b${KIND}s?\\b(?:(?!\\b(?:not|never|no|until|if|when|once|before|was|were|comes?|can|could)\\b|n['’]?t\\b)[^.!?\\n]){0,40}?\\b(?:set|scheduled|rescheduled|saved|added|created|booked|confirmed|locked in|in place|active|moved|updated|changed|(?:is|are) on(?=\\W*$| (?:now|for|at)\\b))\\b(?! (?:an?|the|your|up|one|another|and|or)\\b)`,
  `(?:^|[—–:,-]) ?reminders? (?:at|for|on|in)\\b${TIMED}`, `\\b\\d{1,2}(?::\\d\\d)? ?[ap]\\.?m\\.? reminder:`,
  `\\bI(?:['’]ve| have)?(?: got)?(?: just| now| also)* (?:set|scheduled|rescheduled|added|created|put|saved|made|booked|moved|changed|updated)\\b[^.!?\\n]{0,30}\\b${KIND}s?\\b`,
  "(?:^|[—–:,-]) ?(?:moved|updated|changed|rescheduled|scheduled|added|created) (?:the|your|that|this|an?) (?:[\\w:’'-]+ ){0,3}reminders?\\b",
  `(?:\\bI(?:['’]?m| am)(?: just| now)?|^|[—–:,-]) ?(?:setting|scheduling|adding|creating)\\b[^.!?\\n]{0,30}\\b${KIND}s?\\b(?! (?:is|takes|needs|requires|helps)\\b)`,
].join("|"), "i");
/** What makes it an offer or a denial: a condition, something the person is to say first, "no", "can". It ends with its own part of the sentence. */
const BEFORE = new RegExp([
  "\\b(?:if|once|unless|whenever|as soon as|until|when|after|before)\\b", "\\b(?:tell|give|send|text|let|say|share|reply|confirm|name|pick|choose|type|answer|connect|paste|write|ask)\\b[^.!?\\n]*(?:,|\\band\\b|\\bthen\\b|\\bso\\b)[^.!?\\n]*$",
  "(?:\\b(?:no|none|nothing|without|not|never|any|can|could|would|should|to|like|want|need|cancel\\w*|delet\\w+|remov\\w+)\\b|n['’]?t\\b)[^,;:—–]*$",
].join("|"), "i");
const THEN = /\b(?:if|once|unless|as soon as|when|after) (?:you\b|I (?:know|have|get)\b)/i;
const NICETY = /\b(?:no (?:problem|prob|worries|sweat|biggie)|not (?:to worry|a problem)|don['’]?t worry|can do|will do|happy to help)\b/gi;
/** The answer asks for what is missing: nothing is promised yet. */
const ASKS_FIRST = /\b(?:city|town|time ?zone|where|when|what time|which|a\.?m\.? or p\.?m|morning or|what (?:should|would|do|is) (?:I|you|it)|how (?:long|many))\b/i;
const SAYS_NO = /\b(?:can(?:no|['’]?)t|can not|could ?n['’]?t|unable|not (?:able|set|possible|yet|connected|ready|available|allowed|supported|sure|working)|won['’]?t|did ?n['’]?t|have ?n['’]?t|is ?n['’]?t|no reminder|passed|need (?:your|to know|the|an?)|tell me|let me know|send me|give me|say (?:when|which)|sorry|unfortunately|no puedo|no pude|necesito|dime|lo siento)\b/i;
const GONE = /\b(?:cancel(?:l)?ed|deleted|removed|gone|scrapped|dropped|turned off)\b/i;
const sentencesOf = (reply: string) => reply.replace(QUOTES, " ").replace(NICETY, " ").split(/(?<=[.!?])\s+|\n+/);

/** What agrees to an order: a commitment stands for a promise whatever comes after it, a "sure" only when that is the whole answer. */
const COMMITS = /^(?:\W|(?:ok|okay|sure|yes|yeah|yep|alright|perfect|great|sorry|ha|haha|absolutely|of course|got it)\b)*(?:will do|consider it done|on it|(?:i['’]?m|i am) on it|noted|you can count on me|count on me|i(?:['’]?ve| have)? got you|you(?:['’]?re| are) all set|all set|(?:i )?won['’]?t let you|scheduled|done|anotado|hecho|listo)(?!\p{L})/iu;
const AGREES = /(?<!\p{L})(?:ok(?:ay|ey)?|k|sure|yes|yep|yup|yeah|got (?:it|you|u|ya)|gotcha|will do|can do|on it|done|noted|set|absolutely|definitely|certainly|of course|bet|roger|copy|understood|consider it|(?:all|sounds) good|no (?:problem|prob|worries|sweat)|perfect|great|awesome|cool|deal|count on me|scheduled|anytime|al(?:l )?right|aye|gladly|happy to|say no more|love it|let['’]?s (?:do it|go)|i (?:will|won['’]?t)|listo|claro|hecho|vale|perfecto|entendido|por supuesto|s[ií]|anotado|d['’]accord|bien s[ûu]r|erledigt|klar|gerne)(?!\p{L})|[👍👌✅✔🫡👊🤝🙌💪]/iu;
const SMALL_WORDS = new Set(("i ll ve re m s t d you u ya it its is that this one then there here for at on in by to the a an and or so but of up your my me be am are was as if when with from just now also too not no "
  + "ok okay k sure yes yep yup yeah got gotcha get will do does can on done noted note set absolutely definitely certainly course bet roger copy understood consider considered good all great perfect awesome cool deal count anytime alright right aye gladly happy say more love let lets go going won back ready have has had want wanted "
  + "scheduled sorry thing things problem prob worries sweat know anything else need help covered time pm o clock noon midnight today tomorrow tonight morning evening afternoon night day sleep well sweet dreams luck enjoy haha ha remind reminder reminders reminding alarm timer call text ping nudge "
  + "listo claro que hecho vale perfecto entendido por supuesto si sí anotado te lo la a las de y d accord bien sûr erledigt klar gerne").split(" "));
/** "Will do! 👍", "5 PM, call mom. Noted!": after an order it says as much as a promise. "Harrison Ford." does not. `refused`: a tool did, and their own words said back hide it. */
function agrees(reply: string, order: string, refused = false): boolean {
  if (reply.replace(QUOTES, " ").split(/(?<=[.!?])\s+|\n+/).some((s) => COMMITS.test(s))) return true;
  const own = new Set(order.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []), words = reply.toLowerCase().match(/\p{L}+/gu) ?? [];
  return reply.length <= 200 && (!/[\p{L}\d]/u.test(reply) || AGREES.test(reply) || (refused && !SAYS_NO.test(reply))) && words.filter((w) => !SMALL_WORDS.has(w) && !own.has(w)).length <= 1;
}

/** The sentences of an answer that say a reminder is set or will come. */
export function promisesReminder(reply: string): string[] {
  const sentences = sentencesOf(reply);
  if (sentences.some((s) => s.includes("?") && ASKS_FIRST.test(s))) return [];
  return sentences.filter((s) => {
    const at = s.includes("?") ? -1 : s.search(PROMISE);
    return at >= 0 && !BEFORE.test(s.slice(0, /[,:—–]/.test(s[at]!) ? at + 1 : at)) && !THEN.test(s.slice(at));
  });
}

// ---- What is so

const NEAR = 5 * 60_000;
/** Does a sentence name no clock time but those of an earlier one? */
export function sameTimes(said: string, then: string): boolean {
  const before = clocksIn(then).flat();
  return clocksIn(said).every((c) => c.some((x) => before.includes(x)));
}
const PLAIN = new Set("the and for you your remind reminder reminders set will please pls tomorrow today tonight every day morning afternoon evening night noon midnight that this text about with from back get don let forget wake ping again can could would send need want make sure".split(" "));
const wordsOf = (text: string) => (text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter((w) => !PLAIN.has(w) && !/^\d/.test(w));

/** The waiting reminder is the one spoken of when most of its words are, not one: "call mom" is not the reminder to call dad (E-2035). */
const isAbout = (text: string, asked: readonly string[]): boolean => { const own = wordsOf(text); return !own.length || own.filter((x) => asked.includes(x)).length >= own.length * 0.6; };
const NAMED_DAY = "(today|tonight|tomorrow|(?:sun|mon|tues|wednes|thurs|fri|satur)day)(?!['’]?s)\\b";
const DAY_OF_IT = new RegExp(`\\b(?:remind (?:you|me|us|u)|(?:set|scheduled|moved|reminder|alarm) (?:for|to)|text you|you|up) (?:on |this |next |for )?${NAMED_DAY}|\\b${NAMED_DAY}(?: (?:morning|afternoon|evening|night))?,? (?:at|around|by|@) ?(?:\\d|noon|midnight)|\\b\\d{1,2}(?::\\d\\d)? ?(?:[ap]\\.?m\\.?)?,? (?:on |this )?${NAMED_DAY}`, "gi");
/** The day a sentence sets something for, as a test of how many days from today that is. None named, or several, or every day: any day fits. */
function dayOf(said: string, now: number): (days: number) => boolean {
  const named = new Set([...said.matchAll(DAY_OF_IT)].map((m) => (m[1] ?? m[2] ?? m[3])!.toLowerCase())), day = [...named][0], today = new Date(now * 60_000);
  if (named.size !== 1 || !day || new RegExp(AGAIN, "i").test(said)) return () => true;
  if (day === "tomorrow") return (d) => d === 1 || (d === 0 && today.getUTCHours() < 4); // after midnight it can be the day that has begun
  if (day.startsWith("to")) return (d) => d === 0 || (d === 1 && day === "tonight");
  return (d) => (today.getUTCDay() + d) % 7 === ["sun", "mon", "tue", "wed", "thu", "fri", "sat"].indexOf(day.slice(0, 3));
}
const FROM_HERE = new RegExp(`\\b(?:in|within) (?:(?:like|about|around|just) )?(${SPAN})|\\b(${SPAN}) from now\\b`, "i");
const namesATime = (said: string): boolean => clocksIn(said).length > 0 || FROM_HERE.test(said);

/**
 * Does something wait that makes `said` true? Its clock time or its "in 20 minutes" and its day must fit; without a time, or
 * while nobody knows whose clock it is, anything that waits will do. `about`: the message asked for this very reminder, so
 * another one at the same hour does not count.
 */
export function standsBehind(said: string, o: { waiting: readonly Waiting[]; now: number; zone?: string; about?: string }): boolean {
  const asked = o.about ? wordsOf(o.about) : [];
  const waiting = o.waiting.filter((w) => !asked.length || !w.text || isAbout(w.text, asked));
  if (!waiting.length) return false;
  const span = FROM_HERE.exec(said);
  if (span) {
    const ms = minutesIn(span[1] ?? span[2]!) * 60_000;
    return !(ms > 0) || waiting.some((w) => Math.abs(w.at - o.now - ms) <= Math.max(NEAR, ms * 0.3));
  }
  if (!o.zone) return true;
  const here = (t: number) => Math.floor(t / 60_000 + zoneOffsetMin(o.zone!, t)), clocks = clocksIn(said).flat(), fits = dayOf(said, here(o.now));
  return waiting.some((w) => {
    const local = here(w.at) % 1_440;
    return fits(Math.floor(here(w.at) / 1_440) - Math.floor(here(o.now) / 1_440)) && (!clocks.length || clocks.some((c) => Math.min(Math.abs(local - c), 1_440 - Math.abs(local - c)) <= NEAR / 60_000));
  });
}
const ITS_DAY = `(?:(?:on |this |next )?(?:today|tonight|tomorrow|${DAY})(?: (?:morning|afternoon|evening|night))?,? )?`;
const NEXT_ONE = new RegExp(`(?<!\\bbetween [^,.!?\\n]{0,12})(?:,? and |, )(?=(?:(?:then|also|again|another|one more) )*${ITS_DAY}(?:(?:(?:at|@|around) ?)?(?:\\d{1,2}(?::\\d\\d)?(?: ?[ap]\\.?m\\b|(?= (?:to|for|that)\\b)|\\W*$)|noon\\b|midnight\\b)|(?:at|@) ?\\d))`, "i");
/** "At 5 PM to call mom and at 6 PM to feed the cat" says two things, and each must be so. After "at 5 that dinner is at 7" what follows is what it is about. */
function eachOf(said: string): string[] {
  const each: string[] = [];
  for (const part of said.split(NEXT_ONE)) {
    if (each.length && clocksIn(each.at(-1)!).length > 1) each.push(`${each.pop()} and ${part}`);
    else each.push(part);
  }
  return each;
}
const howManyTimes = (order: string): number => new Set(clocksIn(order).map((c) => c[0]! % 720)).size;

export interface ReminderFacts {
  text: string;
  /** The message before this one, and what IMPEX answered it. */
  asked?: string; answered?: string;
  /** Whether `asked` orders a reminder, where the caller keeps the answer for the turn: a very long message takes a tenth of a second to read (E-1751). */
  askedOne?: () => boolean;
  waiting: () => readonly Waiting[];
  now: number;
  /** Their own zone, once they said it. */
  zone?: string;
  /** What the tools did for this message: how many were set or moved (or tried to, unconfirmed), one on their own iPhone, one taken away, a note written, one refused. */
  ran: { set?: number; phone?: boolean; gone?: boolean; noted?: boolean; refused?: boolean };
  /** Without an order in this message: is a sentence about something the queue does not hold, such as an alarm on their own iPhone or a text to somebody else? */
  elsewhere?: (said: string) => boolean;
  /** Their own iPhone takes alarms and timers. */
  phone?: boolean;
  /** How a waiting one is said to the person. */
  say: (w: Waiting) => string;
}

const NO_CHECK = "They have not seen your reply. Do not mention this check.";
/** A question that asks nothing about the reminder. */
const ANYTHING_ELSE = /\b(?:any|some)thing else\b[^?\n]{0,60}\?|\b(?:what|how) else\b[^?\n]{0,60}\?/gi;
/** A weekday that is not its date's own goes back once as well (E-1884). */
export const fitTheDates = (day: { date: string; is: string; not: string }): string => `[IMPEX check, not from the user] A weekday in your reply does not fit its date: ${calendarSays(day)} Work out the dates again and give the whole reply again. ${NO_CHECK}`;
/** After "cancel" or "never mind": nothing else that could be meant ("cancel it", "drop the 5pm one", not "cancel my netflix"). */
const TAKE_AWAY = /\b(?:cancel|delete|remove|scrap|drop|forget|turn (?:it |that )?off|never ?mind|nvm|(?:don['’]?t|no longer) need)\b/i;
// Each sign and word can be read in one way only: a colon is a sign, "today" is one of the days. Read in two ways, 30 of them in one line are tried 2^30 times (E-2350).
const NOTHING_ELSE = /^(?:\W|(?:cancel|delete|remove|scrap|drop|forget|turn|off|never ?mind|nvm|actually|ok|okay|no|wait|hey|hi|please|pls|plz|just|oh|sorry|thanks|thx|then|now|again|so|and|you|u|can|could|will|i|i['’]?ve|i['’]?m|we|did|already|her|him|them|called|done|do|don['’]?t|no longer|need|want|it|that|this|those|these|one|ones|both|all|the|my|a|any|anymore|more|for|to|at|tomorrow|tonight|is|was|good|fine|lol|impex|\d+(?: ?[ap]m)?|\p{L}+day|reminders?|alarms?|timers?)(?![\p{L}\p{N}]))*$/iu;
const ASKS_HOW = /^\W*(?:(?:how|where|what|why|when|who)s?|is there|did|does|do i|should|can i)\b/i;
/** Is it a waiting reminder that they want gone? `before`: the talk just before was about one. */
const wantsItGone = (text: string, before: () => boolean, waiting: () => readonly Waiting[]): boolean => says(text, TAKE_AWAY) && !ASKS_HOW.test(text)
  && (/\breminders?\b/i.test(text) || (NOTHING_ELSE.test(text) && before()) || (text.length <= 80 && waiting().some((w) => w.text && wordsOf(w.text).length > 0 && isAbout(w.text, wordsOf(text)))));

/**
 * What an answer says about reminders that is not so: the word to the model, which gets one more try, and the sentence the
 * person reads if that changed nothing.
 */
export function untrueReminder(reply: string, f: ReminderFacts): { nudge: string; note: string } | undefined {
  const { text, asked = "", answered = "" } = f, short = text.trim().length <= 80, askedOne = f.askedOne ?? (() => asksToBeReminded(asked)), facts = { waiting: f.waiting(), now: f.now, ...(f.zone ? { zone: f.zone } : {}) };
  const list = (all: readonly Waiting[]) => all.slice(0, 8).map(f.say).join("; "), listed = facts.waiting.length ? `Waiting now: ${list(facts.waiting)}.` : "None is waiting.";
  if (!f.ran.gone && !f.ran.set && wantsItGone(text, () => short && (/\bremind/i.test(answered) || askedOne()), () => facts.waiting)) {
    if (!sentencesOf(reply).some((s) => GONE.test(s) && !s.includes("?") && !SAYS_NO.test(s) && !/\balready\b/i.test(s)) || !facts.waiting.length) return undefined;
    return { nudge: `[IMPEX check, not from the user] Your reply says it is cancelled, but nothing was cancelled for this message. ${listed} Call cancel_reminder for the one they mean, then answer again; if that is none of these, say so. ${NO_CHECK}`, note: `To be clear: no reminder was cancelled. ${listed.replace("Waiting now", "Still set")}` };
  }
  // An order, the answer to what IMPEX asked about one ("Chicago"), or a new time for one ("actually 30 min").
  const answersIt = short && ((answered.includes("?") && !/^\W*(?:no|nope|nah|never ?mind|nvm|thanks?|thx|ty)\b/i.test(text)) || (CORRECTS.test(text) && NAMES_TIME.test(text))) && askedOne();
  // Where the tool was called and refused, the model took it for one as well: "every morning at 8 say good morning".
  const order = asksToBeReminded(text) ? text : answersIt ? `${asked}\n${text}` : f.ran.refused && !f.ran.set ? text : undefined, said = promisesReminder(reply);
  if (f.ran.set) {
    if (f.ran.phone) return undefined;
    const fresh = facts.waiting.filter((w) => w.fresh), is = `his is what is set: ${list(fresh.length ? fresh : facts.waiting) || "nothing yet"}.`;
    // One was set, and it is known for when: an answer that names another time or one more is as wrong as one with nothing behind it (E-2035).
    if (!said.flatMap(eachOf).every((s) => standsBehind(s, facts))) return { nudge: `[IMPEX check, not from the user] Your reply says more, or another time, than what is set. ${listed} Set what is missing; if one is wrong, set the right one and cancel the wrong one. Then answer again with what is so. ${NO_CHECK}`, note: `To be clear: t${is}` };
    // "All set!" to a message with more times than were set: is the other one more, or what it is about ("at 5 that dinner is at 7")? The person sees it.
    return order && !namesATime(reply) && howManyTimes(CORRECTS.test(text) ? text : order) > f.ran.set ? { nudge: "", note: `T${is}` } : undefined;
  }
  if (!order && (says(text, WRITES) || (short && says(asked, WRITES)) || said.every((s) => f.elsewhere?.(s)))) return undefined;
  const rest = reply.replace(ANYTHING_ELSE, ""), nod = !said.length && agrees(rest, order!, f.ran.refused);
  if (!said.length && (rest.includes("?") || (nod ? f.ran.noted && !AN_HOUR.test(order!) : f.ran.noted || f.ran.refused || SAYS_NO.test(reply) || !ordersOne(answersIt ? asked : order!)))) return undefined;
  const wanted = CORRECTS.test(text) ? text : order ?? "", about = order && { about: `${order}\n${reply}` };
  if (said.length ? said.flatMap(eachOf).every((s) => standsBehind(s, { ...facts, ...about }) && (!order || namesATime(s) || standsBehind(wanted, { ...facts, ...about }))) : standsBehind(wanted, { ...facts, about: order! })) return undefined;
  const again = new RegExp(`\\b${AGAIN}`, "i").test(order ?? said.join(" "));
  return {
    nudge: `[IMPEX check, not from the user] No reminder was set for this message${said.length || nod ? ", and your reply sounds as if one were" : ", though they ask for one"}. ${listed} ${order ? `Call ${again ? "schedule_job" : f.phone ? "iphone_do for an alarm or a timer, or set_reminder," : "set_reminder"} now, then answer again.` : `If they want one, call ${again ? "schedule_job" : "set_reminder"} now; if they did not ask for one, answer again without that promise.`}${f.zone ? "" : " A clock time needs their city: if they never said it, ask for it instead."} If a time or anything else is missing, ask for that. ${NO_CHECK}`,
    note: again ? "To be clear: nothing is scheduled yet. Tell me what it's for and at what time, and I'll set it up." : "To be clear: no reminder is set yet. Tell me the time and what it's for, and I'll set it.",
  };
}

/** The sentences the person reads about what was not done, with the one about a reminder. After "no alarm was set" it goes on from there. */
export function withReminder(claims: readonly string[], note: string): string[] {
  const alarm = claims.findIndex((c) => /\balarm\b/.test(c));
  return alarm < 0 ? [...claims, note] : claims.map((c, i) => (i === alarm ? `${c} ${note.replace(/^To be clear: no reminder is set yet\./, "No reminder is set either.").replace(/^To be clear: no/, "No")}` : c));
}
