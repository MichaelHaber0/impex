// IMPEX asks him for a fact, and his next message gives it: how such a question and such an answer are told from everything else. Pure code for both lines.
import { asksMore, rejectsAnswer } from "./common-sense.ts";
import { wordsIn } from "./passages.ts";
import { isBanter } from "./small-talk.ts";

// E-2010: he ordered a file, and the short answer asks for what it is to hold: "How many guests are there?", "Please send me the contract first." Nobody could have
// made it yet, so nothing is held against the answer and no "not finished" stands under it. An answer that says the file is there, offers to make it or gives up
// asks for nothing the work needs ("Your document is ready. Any changes?"): for that the check of what was made stays as it is.
const ASK_LENGTH = 600; // longer, and it has given him something
const OFFER = /\b(?:shall|should|may|can|could) (?:I|we)\b|\b(?:would you like|do you want|want|wish|need)\b(?: (?:me|us) to\b|(?: (?:any|some|more|another|other|further))? (?:changes?|edits?|tweaks?|adjustments?|help|versions?|cop(?:y|ies))\b| (?:it|that|one)(?: (?:now|too|as well|instead|done|made))?\W*$)|\b(?:sound|look)s? (?:good|ok(?:ay)?|right)\b/i;
/** "Which file should I use?", "What name do you want on it?", "Formal or friendly?" ask for a fact, though they sound like an offer. "What else?" does not. */
const ASKS_FACT = /\b(?:which|what|who(?:se|m)?|when|where|how)\b[^.?!\n]{0,80}\b(?:should|shall|can|could|may|do|did|would) (?:I|we|you|it|this|that|they|the|your)\b|\bor\b/i;
/** A question that lost its question mark: "What color would you like for the cover." */
const ASKS_ANYWAY = /^\W*(?:which|what|who(?:se|m)?|when|where|how)\b[^.!?\n]{0,60}\b(?:should I|shall I|would you like|do you want|do you need)\b/i;
const ELSE = /\b(?:anything|something|what|who|where|how) else\b|\b(?:which|what) other\b/i;
const THING = String.raw`(?:(?:me|us|it|them|over|your|the|an?|in|here|which|what|who(?:se|m)?|when|where|that|those|these|this|both|each|all|any|some|more|whether|if|how)\b)`;
const HAND_OVER = new RegExp(String.raw`(?:^|[,:;–—-]\s*|\b(?:please|pls|just|then|and|so|first|you|kindly)\s+)(?:(?:send|give|show|tell|share|provide|attach|(?:re-?)?upload|paste|forward|type|resend|reply with|let me (?:know|have))\s+${THING}|(?:list|describe|specify|confirm|name)\s+(?:the|your|which|what|who|all|each|any)\b)`, "i");
/** What he is to do with the finished thing himself, or to say about it. */
const HIS_TO_DO = new RegExp([
  // "Tell me when it is due" asks for a fact; "tell me when you're done", "if it looks right", "how it goes" do not.
  String.raw`\b(?:tell me|let me know) (?:once|what you think|when (?:you|I|done|ready|(?:it|that|this|they|the \w+)(?:['’]s|['’]re| is| are) (?:done|ready|finished|ok(?:ay)?|good))\b|how (?:it|that|this|they|the \w+) (?:goes|go|went|looks?|turns?|turned|works?|worked|is going|did|comes?|came)\b`
    + String.raw`|how you(?:['’]d| would)? (?:like (?:it|them|that|this|to)|feel|get on|found)\b|(?:if|whether) (?:you|anything|something|any|there|we|I|(?:it|that|this|they|the \w+|an? \w+)(?:['’]s| is| are| looks?| works?| needs?| fits?| helps?| reads?| sounds?) (?:right|ok(?:ay)?|good|fine|wrong|off|missing|too|for you|you|to you|\w+ing\b))\b|(?:if|whether) (?:it|that|this|they) (?:works?|fits?|helps?)\b)`,
  String.raw`\bgive (?:it|them|this|that) a\b|\bgive me a (?:minute|moment|second|sec|shout|ping|call)\b`,
  String.raw`\b(?:send|share|forward|give) (?:it|them|this|that|(?:the|your) (?:\w+ ){0,3}?\w+) (?:to|with) (?!me\b|us\b)`,
  String.raw`\b(?:paste|type|upload|attach|copy) (?:it|them|this|that|these|those|(?:the|your) (?:\w+ ){0,3}?\w+) (?:in|into|to|on|onto) (?!(?:the |this |our )?chat\b|here\b|me\b|(?:a|your) (?:reply|next|message|answer)\b)`,
].join("|"), "gi");
const CANNOT = String.raw`\b(?:can['’]?t|cannot|can not|couldn['’]?t|unable to|not able to|n['’]?t able to)\b`;
/** "I can't make it without the name": the name is what he is asked for. "… without a paid tool" gives up. */
const WITHOUT = new RegExp(String.raw`${CANNOT}[^.!?\n]{0,80}\b(?:without|until|unless)\b(?![^.!?\n]{0,40}\b(?:tools?|software|programs?|apps?|accounts?|subscriptions?|licen[cs]e|keys?|access|connection|internet|browser|paying|paid)\b)|\b(?:can['’]?t|cannot) (?:start|begin) yet\b`, "i");
const GIVES_UP = new RegExp(String.raw`${CANNOT}[^.!?\n]{0,40}\b(?:make|create|generate|produce|build|export|write|save|output)\b|\b(?:don['’]?t|do not) have (?:an?|any|the) (?:[\w-]+ ){0,2}?(?:tools?|way|ability|options?|feature|function)\b|\bthere(?:['’]s| is) no (?:[\w-]+ ){0,2}?(?:tool|way|option)\b`, "i");
const I_NEED = new RegExp([
  String.raw`\bI(?:['’]ll| will| would|['’]d)?(?: still| just| only| also| first)* (?:need|require)\b(?! to (?!know|see|have|hear)\w)`, String.raw`(?:^|\bI(?:['’]m| am))\W*(?:still |just |only )*waiting (?:for|on) (?:your|the|an?)\b`, String.raw`\bwhat I(?:['’]ll| will)?(?: still| just)? need\b`,
  String.raw`^\W*(?:still |also |what['’]s |what is )?(?:missing|needed|required|need)\s*:`,
  String.raw`\b(?:once|when|as soon as|after|if) you(?:['’]ve| have| can)? (?:just )?(?:send|sent|share|shared|give|gave|given|tell|told|upload|uploaded|attach|attached|paste|pasted|provide|provided|reply|answer)\b`,
  String.raw`\b(?:once|when|as soon as|after) I(?:['’]ve| have)?(?: got| had| seen)? (?:have|get|know|see|the|those|these|that|your)\b`,
  String.raw`\b(?:a few|some|a couple of|two|three|one|\d) (?:quick |short |more )?questions?\b`,
].join("|"), "i");
/** He is told that the thing is there. */
const THERE_ALREADY = new RegExp([
  String.raw`\b(?:I|we)(?:['’]ve| have)?(?: just| now| already| also| successfully)* (?:made|created|built|generated|saved|exported|attached|converted|finished|completed|put together|prepared|written|wrote|designed|set up|uploaded)\b(?! (?:\w+ ){0,4}questions?\b)`,
  String.raw`(?<!\b(?:you|we) )\b(?:is|are|it['’]s|they['’]re)(?: now| all| already)* (?:ready|attached|done|finished|complete|saved|below|set|in the)\b`, String.raw`\bhere(?:['’]s| is| are) (?:your|the|an?|my|it)\b(?! (?:\w+ ){0,5}(?:questions?|need|missing)\b)`,
  String.raw`^\W*(?:done|all set|finished|ready|saved|voil[aà])\b`, String.raw`\]\(`, String.raw`\b(?:your|the) (?:\w+ ){1,3}(?:now )?has\b`,
].join("|"), "i");
const NEGATED = /\b(?:no|not|nothing|never|none|yet)\b|n['’]t\b/i;

const A_FILE = /\b(?:files?|documents?|docx?|word|pdfs?|spreadsheets?|sheets?|excel|xlsx|csv|workbooks?|tables?|presentations?|slides?|decks?|powerpoint|pptx|websites?|sites?|pages?)\b/i;

const sentences = (t: string) => t.split(/(?<=[.!?:])\s+|\n+/).filter((s) => /[\p{L}\d]/u.test(s));
const saysThere = (s: string) => THERE_ALREADY.test(s) && !NEGATED.test(s) && !/\?\W*$/.test(s);
/** The answer hands a file over: "Here is your presentation:", "The PDF is attached." */
export const handsOverFile = (answer: string): boolean => sentences(answer).some((s) => saysThere(s) && A_FILE.test(s));

/** A short answer that asks him for a fact, a file or a text the work needs. `done`: this task did change something, so "the reminder is set" may well be true. */
export function needsFromHim(answer: string, done = false): boolean {
  const t = answer.trim();
  if (!t || t.length >= ASK_LENGTH) return false;
  const parts = sentences(t);
  if (parts.some((s) => (GIVES_UP.test(s) && !WITHOUT.test(s)) || (saysThere(s) && (!done || A_FILE.test(s))))) return false;
  return parts.some((s) => {
    if (/\?\W*$/.test(s) || ASKS_ANYWAY.test(s)) return !ELSE.test(s) && (!OFFER.test(s) || ASKS_FACT.test(s) || HAND_OVER.test(s));
    return HAND_OVER.test(s.replace(HIS_TO_DO, " ")) || I_NEED.test(s) || WITHOUT.test(s);
  });
}

const LAST_WORDS = 400;
/** Where a question to him stands in an answer of any length: in its last sentences. The first piece of a cut may have lost its beginning. */
export const lastSentences = (answer: string): string[] => { const t = answer.trim(); if (t.length <= LAST_WORDS) return sentences(t); const tail = sentences(t.slice(-LAST_WORDS)); return tail.length > 1 ? tail.slice(1) : tail; }; // one long sentence is all there is (E-2748)
/** "Shall I go on?", "What should I do next?", "the menu or the levels first?": the order of the work is IMPEX's own. "If you share your budget, I can ..." is an offer. */
const GO_ON = /\b(?:I|me|we|us) (?:\w+ ){0,3}?(?:start|begin|continue|proceed|go (?:on|ahead)|carry on|move on|keep going)\b|(?<!\bthe )\b(?:next|first)\W*$|^\W*if you\b/i;
/** Not "the first one or the second?", "when does your trip start?", "when should I begin?" (E-2749). */
const ownOrder = (s: string): boolean => GO_ON.test(s) && !/\b(?:when|what (?:time|day|date))\b/i.test(s);
/**
 * The answer ends with a question that is his (E-2741). A long one has given him something, a list to choose from, so its last words count, not its
 * length: "... Which one should I book?" The question speaks of him or of IMPEX; the last one of a quiz it wrote does not.
 */
export function endsAskingHim(answer: string, done = false): boolean {
  if (answer.trim().length < ASK_LENGTH) return needsFromHim(answer, done);
  return lastSentences(answer).some((s) => (/\?\W*$/.test(s) || ASKS_ANYWAY.test(s) || HAND_OVER.test(s.replace(HIS_TO_DO, " "))) && /\b(?:I|me|we|us|you|your)\b/i.test(s) && !ownOrder(s) && needsFromHim(s, done));
}

/** A question about how a file is to look and about nothing else: IMPEX decides that itself when it has what goes in. */
const LOOKS = new RegExp(String.raw`^\W*(?:(?:please |just )?(?:tell me|let me know) )?(?:(?:how|what|which)\b(?:(?! and (?!(?:format(?:ted)?|lay|laid|arranged?|organi[sz]ed?|styled?)\b))[^,;]){0,30}?\b(?:should|would|do|shall)? ?(?:you|I)\b(?:(?! and (?!(?:format(?:ted)?|lay|laid|arranged?|organi[sz]ed?|styled?)\b))[^,;]){0,30}?\b(?:lay (?:it|them|this) out|laid out|formatted|organi[sz]ed|arranged|format it|lay it out)` +
  String.raw`|(?:what|which) (?:columns?|layout|format|style|headings?|headers?|colou?rs?)(?: and (?:columns?|layout|format|style|headings?|headers?|colou?rs?))? (?:do|would|should|shall) (?:you|I|it|the (?:sheet|file|spreadsheet))\b(?:(?! and (?!(?:format(?:ted)?|lay|laid|arranged?|organi[sz]ed?|styled?)\b))[^,;]){0,40}|(?:do|would|should|shall) (?:you|I)\b(?:(?! and (?!(?:format(?:ted)?|lay|laid|arranged?|organi[sz]ed?|styled?)\b))[^,;]){0,30}?\b(?:a total row|totals?|headings|headers))\W*$`, "i");
/** Every question in this short answer is about how the file should look (E-2018). */
export function asksOnlyLooks(answer: string): boolean {
  const asks = sentences(answer).filter((s) => needsFromHim(s));
  return asks.length > 0 && asks.every((s) => LOOKS.test(s));
}

// E-2012: his next message gives it: "Make a Word document with my prices", "Please send me the list first.", "cut 40, color 90". Read as a request of its own it
// had no tool that makes a document and no check of what was made: the list written in the chat was called done. It goes on with what he ordered.
// He writes several things in one message, so each piece is judged by itself: "I'll send the rest later" does not undo "cut 40" in front of it.
const PIECES = /(?<=[.!?;])\s+|\n+|(?:\.{3,}|…)\s*|,\s+|\s+(?=(?:but|anyway|and also)\s)/i;
const LEAD = /^(?:(?:ok(?:ay)?|k|sure|yes|yeah|yep|yup|nope|nah|no+(?=\s*[,.!;:–—-]|\s+(?:i|it|its|it['’]s|that|not|the)\b)|great|cool|perfect|fine|right|alright|thanks?|thank you|thx|sorry|well|oh|ah|ugh|uh+m?|um+|hm+|hey|hi|hello|lol|haha|huh|so|and|then|but|also|instead|actually|anyway|honestly|basically|please|pls)\b[\s,.!:;–—-]*)+/i;
const POLITE = /^(?:(?:can|could|would|will) (?:you|u)|you can) (?:(?:please|pls|just|also|maybe|even) )*/i;
/** He leaves it to IMPEX: that settles it as well as the fact would. */
const DECIDES = /^\W*(?:choose|decide|guess|invent|pick(?! up))\b|\b(?:you|u) (?:can |could )?(?:choose|decide|pick|figure|guess)\b|\byour (?:choice|call|pick)\b|\bup to (?:you|u)\b|\bwhatever\b|\bwhat['’]?s (?:usual|typical|normal)\b|\bwhenever\b|\bsurprise me\b|\bany(?:thing)?(?: one)? (?:is (?:fine|ok(?:ay)?|good)|works|will do|of them)\b|\bmake (?:\w+ ){0,2}up\b|\bfigure (?:\w+ ){0,3}out\b|\bleave (?:\w+ ){0,3}(?:blank|out|empty|open)\b|\bskip (?:it|the|that|those)\b|\bthe (?:usual|typical|standard|normal)\b|\bjust (?:do|make|guess|use|take|pick|send|find|look|search|google|check|write|put|start|go|set|remind|e?mail|text)\b/i;
/** He drops it: only the facts themselves count beside that ("nvm found them, cut 40 and color 90"). "Never mind the logo" is an answer. */
const DROPS = /\b(?:never ?mind|nvm)\b(?! (?:the|about|that|it['’]s)\b)|\b(?:forget|drop|cancel|scrap) (?:it|that|this|about (?:it|that|this))\b|^\W*skip (?:it|this)\W*$|^\W*(?:cancel|stop|leave it)\W*$|\bdon['’]?t bother\b|\bno need\b|\bmyself\b|\bby hand\b/i;
const DROPPED = /\b(?:forget|drop|cancel|scrap|skip|never ?mind)(?: about)? (?:the|my|that|this) (.+)/i;
/** Two figures, or "here they are": given, whatever else stands in the same breath. */
const PLAINLY = /\d[^\d\n]{0,40}\p{L}[^\d\n]{0,40}\d|\bhere(?:['’]?s| (?:is|are|it is|they are|you go))\b/iu;
const SPAN = /\b\d+(?:\s*(?:to|or|-|–)\s*\d+)? ?(?:min(?:ute)?s?|sec(?:ond)?s?|hours?|hrs?)\b/gi;
/** Not now, or not at all: "I'll send it tonight", "give me 5 minutes", "never mind", "I already have one". */
const PUTS_OFF = new RegExp([
  String.raw`^\W*(?:not (?:now|yet|today|tonight|right now)|maybe\W*$|(?:maybe )?(?:another|some other) time|hold (?:on|that)|hang on|wait|(?:just )?(?:one|a) (?:sec(?:ond)?|moment|minute)|brb|ttyl|gtg|g2g|will do|got it|sounds good|that['’]?s (?:all|it)|just kidding|jk)\b`,
  // "I'll take the red one", "I'll be there at 8" are answers; "I'll dig it out", "I'll be right back" are not.
  String.raw`\bI(?:['’]ll| will| have to| need to| must|['’]?m (?:going to|gonna)| gotta)\s+(?:just |first |still |probably |try to )*(?!(?:take|go with|have|be|pay|need|want|charge|use|choose|pick|start|bring|sell|offer|invite|wear|say|do \d)\b(?! (?:a look|a nap|a think|to|(?:right |straight )?back|busy|late|home)\b))\w`,
  String.raw`\bI can (?:just |still |probably )*(?:send|share|upload|attach|forward|get|give|tell|text|look|check|find|ask|scan|see|try|type|write|do (?:it|that))\b`,
  String.raw`\b(?:give me|need|back in|in) (?:an?|\d+|a few|a couple(?: of)?|one|two|five|ten) (?:(?:quick|more) )?(?:min(?:ute)?s?|sec(?:ond)?s?|hours?|bit|while)\b|\bback in \d`,
  String.raw`\b(?:later|for now|no (?:rush|worries|problem)|(?:I['’]?m|I am|too|so|really|kinda|super) busy|I already (?:have|got|made|did|bought|booked|called)|haven['’]?t (?:sent|done|had|made|written)|(?:don['’]?t|do not) (?:want|need) (?:it|this|that|them|to|any ?more|one)|(?:ask|tell|text|call|message) me (?:again|tomorrow|tonight))\b`,
].join("|"), "i");
const UNSURE = /\b(?:idk|i?dunno|no (?:idea|clue)|not sure|unsure|forgot(?! to (?:mention|say|add|tell|write))|(?:don['’]?t|do not|can['’]?t|cannot|didn['’]?t|haven['’]?t) (?:have|got|get|know|remember|find|see))\b/i;
/** Talk about the day, or about being asked. */
const CHATTER = /\b(?:(?:was|is|were|looks?|it['’]s|that['’]s) (?:wrong|broken|ugly|bad)|you(?:['’]?re| are| r)? (?:so|too|really|such)|(?:too|so) many questions|your last|last (?:\w+ )?(?:you|one) (?:made|sent|did|was)|annoying|ridiculous|stupid|useless|terrible|awful|hate|takes? forever|taking (?:too|so|forever)|too long|not paying|sore|how are you|how['’]?s it going|(?:nice|lovely|great|crazy|horrible|beautiful) (?:chat|weather|day)|weather (?:is|today))\b/i;
const NOT_NOW = /\bI['’]?m (?:\w+ ){0,2}(?:tired|bored|hungry|sick|sleepy|driving|in a meeting|on the phone|asleep|late)\b/i;
/** Not now either, unless IMPEX asked where he is. */
const AWAY = /\bI['’]?m (?:\w+ ){0,2}(?:away|out|at (?:work|school)|on the (?:bus|train))\b/i;
/** Work of another kind: "translate hello", "remind me at 5", "write a poem". "Write Dana's name on it", "make it blue" and "text: Happy birthday" are about this one. */
const OTHER_WORK = /^(?:(?:translate|explain|summari[sz]e|calculate) this\b|(?:translate|explain|tell me|show me|play|summari[sz]e|calculate|remind|e-?mail|text|message|reply|schedule|book|buy|order|research|turn (?:on|off)|call)\b(?!\W*$|\s*[:=]|\s+(?:it|them|that|this|is|are|was|address|number|time|title|name|has|should|would|will)\b)|(?:write|draft|make|create|build|design|generate|plan|set|give|list|get|bring|send|find|compose|do|read|open|check|search)\s+(?:me\s+|us\s+)?(?:an?|another|some)\b)/i;
const TIME_WORD = String.raw`(?:today|tonight|tonite|tomorrow|tmrw?w?|tmw|noon|midnight|(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:days?)?|(?:this|next|in the) (?:evening|afternoon|morning|weekend|week|month|year)|january|february|march|april|may|june|july|august|september|october|november|december)`;
const TIME = new RegExp(String.raw`\b${TIME_WORD}\b`, "i");
const ONLY_TIME = new RegExp(String.raw`^\W*(?:(?:later|maybe|probably|sometime|early|late|on|by|at|every|until|around|about|before|after|from)\s+)*(?:${TIME_WORD}|soon|in (?:an?|\d+|a few|a couple of|one|two|three) (?:minutes?|hours?|days?|weeks?|while))\W*$`, "i");
/** What a fact looks like: a number, a link or file, "here it is", "use …", "with …", "I don't want …", the first one. */
const FACT = new RegExp([
  String.raw`\d|[$€£@]|https?:|\.(?:docx?|pdf|xlsx?|csv|pptx?|txt|jpe?g|png)\b|:\s|^\(a (?:picture|file)\)`, String.raw`\b(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|hundred|thousand|half|dozen|dollars?|bucks|euros?)\b`,
  String.raw`\bhere(?:['’]s| (?:is|are|it is|they are|you go))\b|\battached\b|\b(?:called|named|call it)\b|\bthe (?:\w+ )?ones?\b|^\W*the (?:first|second|third|last|other)\W*$`, String.raw`\b(?:don['’]?t|do not) (?:want|need|put|use|add|include|make|write)\b`,
  String.raw`^\W*(?:(?:just|maybe|also) )*(?:use|take|put|add|include|call it|name it|make it|keep it|set (?:the|it)|start with|with|without|no|only|say|write)\b(?! (?:a look|care|way)\b)`,
].join("|"), "i");
const WITH_IT = /\bwhile you(?:['’]?re| are) at it\b/i;
/** "Could be 40", "is fine", "will be Friday": it left out the subject, it asks nothing. */
const TELLS = /^\W*(?:\w+\s*:|(?:could|would|will|should|might|has|is|are|was)\s+(?:be|probably|to|fine|ok(?:ay)?|good|not|about|around|like|at|on|in|from)\b)/i;
const HE_ASKS = /^\W*(?:should|shall|can|may|do|could) (?:I|we)\b|\bor (?:do|does|is|are|should|can|will) (?:I|we|you|it|there)\b[^?]*\?\W*$/i;
/** "Remind me Friday at three" names nothing else to be reminded of. */
const SAME_REMINDER = /^remind (?:me|us)\b(?!.*\b(?:to|about|that|of)\b)/i;
const OF_ORDERS = /\b(?:turn|convert|change|please|pls|sure|happy|first|send|give|tell|share|needs?|wants?|like|make|create|write|put|add|use|find|get|let|know|one|some|remind|call|text|e?mail|message)\b/gi;
const shared = (a: string, of: ReadonlySet<string>) => wordsIn(a).filter((w) => of.has(w)).length;


const READ = 2_000;
/** What a piece of his message is: facts beyond doubt, a fact, words that may be one, "I don't know", "not now", "never mind", other work, other work besides, nothing. */
type Says = "facts" | "fact" | "words" | "unsure" | "off" | "drop" | "other" | "also" | "";
interface Asked { /** What he had asked for, and its words. */ request: string; words: ReadonlySet<string>; /** The words of that and of the question, without those every order has. */ about: ReadonlySet<string>; /** The question is about a time, a place. */ when: boolean; where: boolean; ordersFile: OrdersFile }
/** Does a text order a file? Each line has its own rule for that. */
type OrdersFile = (text: string) => boolean;

function readPiece(piece: string, asked: Asked, before: readonly Says[]): Says {
  const p = piece.replace(LEAD, "").replace(POLITE, "").replace(/[?\s]+$/, "");
  const near = shared(p.replace(OF_ORDERS, " "), asked.about) > 0, asks = HE_ASKS.test(piece) || (asksMore(p) && !TELLS.test(p));
  const elsewhere = !near && (before.includes("other") || before.includes("also")); // "write a poem, 10 lines": the lines are the poem's
  if (!/[\p{L}\d]/u.test(p) || isBanter(p) || (rejectsAnswer(p) && wordsIn(p).length < 2)) return "";
  if (!asks && PLAINLY.test(p.replace(SPAN, " "))) return elsewhere ? "" : "facts";
  if (DROPS.test(p) || shared(DROPPED.exec(p)?.[1] ?? "", asked.words) > 0) return "drop";
  if (ONLY_TIME.test(p)) return asked.when && !before.includes("off") ? "fact" : "";
  if (PUTS_OFF.test(p) || NOT_NOW.test(p)) return "off";
  if (AWAY.test(p)) return asked.where ? "fact" : "off";
  if (/\binstead\b/i.test(p) && !/\b(?:it|them|that|this|use|take)\b/i.test(p)) return "other";
  if ((DECIDES.test(p) && !HE_ASKS.test(piece)) || DROPPED.test(p)) return "fact";
  if (UNSURE.test(p)) return "unsure";
  if (CHATTER.test(p)) return "";
  if (WITH_IT.test(p)) return "also";
  // "Call the dentist tomorrow" and "remind me on Friday" say the order again.
  const again = (SAME_REMINDER.test(p) && /\bremind/i.test(asked.request)) || (shared(p, asked.words) > 1 && !asked.ordersFile(p));
  if (OTHER_WORK.test(p) && !again) return /\b(?:also|too|as well)\b/i.test(piece) ? "also" : "other";
  if (asks) return "";
  if (FACT.test(p) || (asked.when && TIME.test(p)) || (near && p.split(/\s+/).length > 2)) return elsewhere ? "" : "fact";
  return "words";
}

const BARE = /^\W*(?:no+|nope|nah|yes|yeah|yep|yup|sure|skip it)(?:[\s,.!]+(?:please|pls|thanks?|thank you|thx))?\W*$/i;
/** His message as an answer to IMPEX's question, piece by piece; undefined when it asked him for nothing. */
function readMessage(text: string, reply: string, request: string, ordersFile: OrdersFile): { piece: string; says: Says }[] | undefined {
  const said = text.trim().slice(0, READ); // a pasted contract says by its beginning that it is one
  if (!said || !needsFromHim(reply, true)) return undefined;
  if (BARE.test(said)) // answers "Do you want a logo on it?", not "Which one?"
    return [{ piece: said, says: /\?\W*$/.test(reply) && !/\b(?:which|what|who|when|where|how|why)\b[^.!?\n]*\?\W*$/i.test(reply) ? "fact" : "" }];
  const wanted = request.slice(0, READ);
  const asked: Asked = { request: wanted, words: new Set(wordsIn(wanted)), ordersFile, about: new Set(wordsIn(`${wanted} ${reply}`.replace(OF_ORDERS, " "))), when: /\b(?:when|date|days?|time|due|deadline|start|until)\b/i.test(reply), where: /\bwhere\b/i.test(reply) };
  const says: Says[] = [], pieces = said.split(PIECES);
  for (const piece of pieces) says.push(readPiece(piece, asked, says));
  return pieces.map((piece, i) => ({ piece, says: says[i]! }));
}

/**
 * Does his message give what IMPEX's reply asked for, so that the work before it goes on? "maybe": words that can be the answer or something else
 * ("we clean offices at night"), or he does not know. `request`: what he had asked for.
 */
export function answersQuestion(text: string, reply: string, request: string, ordersFile: OrdersFile): "yes" | "maybe" | undefined {
  const read = readMessage(text, reply, request, ordersFile);
  if (!read || (REACHES_OUT.test(request.slice(0, READ)) && NOT_YET.test(text.slice(0, READ)))) return undefined;
  const has = (s: Says) => read.some((r) => r.says === s), count = (s: Says, of: RegExp) => read.filter((r) => r.says === s && of.test(r.piece)).length;
  const listed = count("words", /^\W*\S+(?:\s+\S+){0,2}\W*$/) + count("words", /^\W*\S+ (?:and|&) \S+\W*$/i); // "cakes, breads and offers" are three
  if (has("facts") || count("fact", /\d/) > 1 || listed > 2) return "yes"; // "cut 40, color 90"
  if (has("drop")) return undefined;
  if (has("fact") || (count("words", /./) > 2 && !has("off") && !has("other") && !has("also"))) return "yes";
  return has("also") || (!has("other") && (has("unsure") || (has("words") && !has("off")))) ? "maybe" : undefined;
}

/** Not to do it, not yet, or not decided, whatever fact stands beside it (E-2019): "1850 but hold off", "dont delete the second one", "let me check with rita first". */
const NOT_YET = new RegExp([
  String.raw`\b(?:don['’]?t|do not|never)\s+(?:\w+\s+){0,2}?(?:send|e?mail|text|message|call|book|reserve|order|buy|pay|delete|remove|erase|touch|move|cancel|post|do it|do anything|go ahead)\b`,
  String.raw`\bhold (?:on|off|it|that)\b|\b(?:on second thought|changed? my mind|scratch that|neither|none of (?:them|those)|already (?:has|have|got|did|sent|paid) (?:it|that|them)|not (?:final|sure|decided)|unsure|I might need|need to think)\b`,
  String.raw`\blet me (?:\w+ ){1,5}?first\b|\b(?:want|have|need) to (?:look|check|ask|talk|call|see|think)\b[^.!?\n]{0,40}\bfirst\b`,
  String.raw`^\W*(?:no\W+)?keep\b|\b(?:keep|leave|(?:still )?need) (?:\w+ ){0,3}?(?:both|all|them|it alone)\b|\bleave (?:\S+ ){1,4}alone\b`,
].join("|"), "i");
/** Work that cannot be taken back, or that reaches somebody: only a plain answer lets it go on. */
const REACHES_OUT = /\b(?:send|e-?mail|text|message|tell|call|book|reserve|order|buy|pay|delete|remove|erase|cancel|post|forward|move|reply)\b/i;

/** A chat, oldest message first, as his messages with what came back to each. */
export function exchanges(chat: readonly { role: string; text: string }[]): { said: string; reply: string }[] {
  const out: { said: string; reply: string }[] = [];
  for (const { role, text } of chat) {
    if (role === "user") out.push({ said: text, reply: "" });
    else if (role === "assistant" && text.trim() && out.length) out.at(-1)!.reply = text;
  }
  return out;
}

const TURNS = 4;
const TELLS_IT: readonly Says[] = ["facts", "fact", "unsure", "also"];
/**
 * What his message goes back to when IMPEX had asked him for something (E-2015): "How long is the drive to the airport?", "Which one?", "JFK", "From where?",
 * "Stamford" goes back to the first question and to "JFK". Meant for the tools and the notes those words call for, so one piece that can be the answer is
 * enough ("Denver, and tell me if I need a jacket"). Empty for a message of its own.
 */
export function goesBackTo(text: string, talk: readonly { said: string; reply: string }[], ordersFile: OrdersFile): string[] {
  const back: string[] = [];
  for (let i = talk.length - 1, now = text; i >= 0 && back.length < TURNS; i--) {
    const { said, reply } = talk[i]!, read = isBanter(said) ? undefined : readMessage(now, reply, said, ordersFile);
    const says = read?.map((r) => r.says) ?? [];
    if (says.includes("drop") || !says.some((x) => TELLS_IT.includes(x) || (x === "words" && !says.includes("off")))) break;
    back.unshift(now = said);
  }
  return back;
}
