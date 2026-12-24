// "Forget that" in the chat (E-1611): the web page can delete notes, but someone who texts got "I don't have a way to delete
// saved memories". A note alone is not enough: the same words are in the stored chat, which is searched and sent again
// (E-1456), so the messages that say it go too, and the request itself is kept without the fact. How much is deleted is
// decided by the person's own words, never by a model's or a page's: everything, the chat, the thing they name, or, for
// "that", what the last exchange was about. The answer is this tool's own sentence, so it says exactly what is gone.
import { z } from "zod";
import type { Tool } from "../tools/registry.ts";
import { NotAttempted } from "../tools/outcome.ts";
import { aside } from "./closing.ts";
import { like, SHORT } from "./own-words.ts";
import type { Tenant } from "./tenant-store.ts";
import { ASKS_TO_DELETE, deletions, isHello, type Deletion } from "./told.ts";

/** How the request and the answer are kept in the chat: what was deleted must not come back through them. */
export const ASKED = "(The user asked IMPEX to forget something it knew.)", DONE = "I deleted what you asked me to forget.";
/** Of this turn: `mine` is the user's message as it is stored, `lines` say what was deleted, `says` whether a text would bring it back. */
export interface Forgot { conversation: string; mine: number | undefined; lines: string[]; says?: (text: string) => boolean }

/** Words that name nothing. */
const EMPTY = new Set(("a about an and all also am any anything are as at be been but by can chat clear conversation could data delete deleted details did do dont erase ever every everything fact facts for forget from get give had has have he her him his history how "
  + "i if im in info information is it its ive just keep kept know knew known knows me memories memory message messages mind mine my name named nah never nevermind no not note notes now nvm of off ok okay on or our out please pls plz "
  + "really remember remembered remove rid said saved say she so some something stored stuff tell that thats the their them then there these they thing things this those thx thanks to told trash u up ur us user users was we were "
  + "what whatever when where which who wipe with would you your yours youve weve youd wed").split(" "));
const named = (t: string): string[] => [...new Set((t.normalize("NFKC").toLowerCase().replace(/['’]/g, "").match(/[\p{L}\p{N}]+/gu) ?? []).map((w) => SHORT[w] ?? w))].filter((w) => !EMPTY.has(w) && (w.length > 1 || /\d/.test(w)));
/** The same with "name" in it, for "all but my name". */
const content = (t: string): string[] => [...named(t), ...(/\bname\b/i.test(t) ? ["name"] : [])];
/** How much of `a` is said in `b`, from 0 to 1. */
const within = (a: readonly string[], b: readonly string[]): number => (a.length ? a.filter((w) => b.some((x) => like(x, w))).length / a.length : 0);
const ENOUGH = 0.6;

const DELETE = "(?:forget|delete|erase|remove|wipe|clear|get rid of)", YOU = "(?:that\\s+)?(?:you|u|ya)(?:'?ve|\\s+have|\\s+already|\\s+currently)*", END = "(?:\\s+(?:please|pls|plz|now|thx|thanks))*\\s*[.!]*$";
const OF = "(?:\\s+(?:all|of|the|that|this|things?|stuff|facts?|info|data|what|everything|from|in|and|any|whole|entire|personal|old|saved))*";
/** After "my data", "the chat" or "about me" these go on with the sentence. Any other word makes it one thing (E-1885): "my data plan", "my history exam", "my messages to Ron". */
const ONE_THING = `(?:'s\\b|-\\p{L}|\\s+(?!(?:${[
  "you|u|ya|we|i|i'\\p{L}+|im|that|which|what|from|off|out|on|in|at|with|within|by|since|before|after|until|till?|up|so|as|for|about|to (?:you|u|ya|impex)|of (?:this|our|my|the) (?:chat|conversation)s?|and|or|but|if|when|once|because|cause|cuz|bc|while|y|et|und|de",
  "here|there|now|then|already|again|too|also|today|tonight|tomorrow|later|right|this (?:second|minute|instant)|forever|anymore|everywhere|anywhere|altogether|completely|entirely|permanently|immediately|fully|totally|quickly|instantly|properly|securely|really|finally|please|pls|plz|asap|thx|thanks|lol|lmao|haha",
  "saved|stored|kept|collected|except|besides|apart|aside|only|just|all",
].join("|")})(?![\\p{L}\\p{N}]))[\\p{L}\\p{N}])`, GOES_ON = `(?!${ONE_THING})`;
const ABOUT_ONE = new RegExp(`\\babout me${ONE_THING}`, "iu");
/** "About me and my ex" may be the two of them, so it is asked (E-1889); "about me and my files" is all of it. */
const ME_AND = new RegExp("\\babout me\\s*(?:and|&|\\+)\\s*(?:my|his|her|their|the|our|an?)\\s+(?!(?:(?:all|of|whole|entire|saved|personal|old|past|other)\\s+)*(?:family|messages?|chats?|conversations?|files?|data|info(?:rmation)?|notes?|records?|history|account|memor(?:y|ies)|stuff|things?|details|documents?|photos?|pictures?|images?|reminders?|jobs?)(?![\\p{L}\\p{N}]))", "iu");
/** All of it: "forget everything", "delete all you know about me", "wipe your memory". */
const WHOLE = new RegExp([
  `\\b${DELETE}\\s+(?:everything|it all|all)${END}`,
  `\\b(?:everything|anything|whatever|all|what)${OF}\\s+${YOU}\\s+(?:know|knew|have|got|saved?|stored?|remember\\w*|learned|kept|keep)\\b`,
  `\\b(?:everything|anything|all)(?:\\s+[\\p{L}']+){0,4}\\s+about me\\b${GOES_ON}`,
  `\\b${DELETE}${OF}\\s+(?:my\\s+(?:(?:personal|saved|whole)\\s+)?(?:data|info(?:rmation)?|memor(?:y|ies))|your\\s+(?:(?:whole|entire)\\s+)?(?:memor(?:y|ies)|notes))\\b${GOES_ON}`,
  "\\b(?:olvida|borra|elimina)\\p{L}*\\s+todo(?:\\s+lo que (?:sabes|tienes|guardaste))?(?:\\s+(?:de|sobre) m[ií])?\\s*[.!]*$",
  "\\b(?:oublie|efface|supprime)\\p{L}*\\s+tout(?:\\s+ce que tu sais)?(?:\\s+(?:de|sur) moi)?\\s*[.!]*$",
  "\\b(?:vergiss|l[öo]sch\\p{L}*)\\s+alles(?:,?\\s+was du(?: [üu]ber mich)? wei(?:ß|ss)t)?(?:\\s+[üu]ber mich)?\\s*[.!]*$",
].join("|"), "iu");
/** "Delete all", with no word of what: that is what was just talked about, perhaps a list of reminders (E-1782). Only "forget everything" is always IMPEX's knowledge. */
const ALL = new RegExp([
  `\\b(?:delete|erase|remove|wipe|clear|get rid of)\\s+(?:everything|it all|all)${END}`, `\\bforget\\s+(?:it all|all)${END}`,
  "\\b(?:borra|elimina)\\p{L}*\\s+todo\\s*[.!]*$", "\\b(?:efface|supprime)\\p{L}*\\s+tout\\s*[.!]*$", "\\bl[öo]sch\\p{L}*\\s+alles\\s*[.!]*$",
].join("|"), "iu");
/** The message before it asked what IMPEX knows, or IMPEX's answer named the words for all of it. */
const ABOUT_THEM = new RegExp(["\\b(?:you|u|ya)\\b[^.?!\\n]{0,20}\\b(?:know|remember|saved?|stored?|have|got|keep|kept|collect\\w*|learned)\\b[^.?!\\n]{0,30}\\b(?:about|on|of) me\\b",
  "\\b(?:known|saved|stored|kept)\\b[^.?!\\n]{0,20}\\b(?:about|on|of) me\\b", "\\bmy (?:personal )?(?:data|info(?:rmation)?|privacy)\\b", "\\byour (?:memory|memories|notes)\\b"].join("|"), "i");
const NAMED_IT = /\bforget everything\b/i;
/** These have tools of their own: "that" after a talk about one is not a note. */
const OTHERS = /\b(?:remind(?:ers?|s|ed)?|alarms?|timers?|jobs?|files?|documents?|docs?|pdfs?|spreadsheets?|e-?mails?|drafts?)\b/i;
const REMINDER_ITSELF = new RegExp(`\\b${DELETE}\\s+(?:[\\p{L}']+\\s+){0,4}?(?:reminders?|alarms?|timers?)\\b`, "iu");
/** Every chat, not only this one. */
const CHATS = new RegExp(`\\b${DELETE}${OF}\\s+(?:all|every|both)\\s+(?:of\\s+)?(?:(?:my|our|the|these|those)\\s+)?(?:chats?|conversations?)\\b${GOES_ON}`, "iu");
/** The chat, and not what is noted: "clear this chat". */
const CHAT = new RegExp(`\\b${DELETE}${OF}\\s+(?:(?:my|our|this|the|all|whole|entire)\\s+)+(?:chat\\s+)?(?:chats?|conversations?|history|messages)\\b${GOES_ON}`, "iu");
/** Something in it is named: "everything about my sister", "the messages from yesterday". */
const PART_OF_IT = /\b(?:about|regarding|except|besides|with(?!\s+(?:you|u|ya|impex)\b)|from|since|where|before|after|between|on|for|in|under)\s+(?!me\b|myself\b|us\b|here\b|file\b|record\b|(?:your|this|the|our)\s+(?:memory|notes|chat|system|servers?|database|records|conversation)\b)[\p{L}\d]|\b(?:today|yesterday|last|first|only|but)\b/iu;
/** "Never mind": nothing is deleted for it. */
const NEVER_MIND = /\bforget\s+(?:it\b|about\s+(?!me\b|my\b|myself\b)\p{L})/iu;
/** "Don't forget ...", and a question about deleting. */
const KEEP = /\b(?:do not|don'?t|never|didn'?t|did you|won'?t)\s+(?:you\s+)?(?:ever\s+)?(?:forget|delete|erase|remove)\b/i;
const ASKS_ABOUT_IT = /^\W*(?:how|is it|is there|are|do you|does|will|when|where|why|can i|could i|should i|what (?:if|happens))\b/i;
/** "Forget everything" with nothing more said. */
const BARE = /^(?:forget|vergiss|olvida\p{L}*|oublie\p{L}*)\s+(?:everything|alles|todo|tout)$/iu;
/** Much, and not said of what, or not all of it: "forget everything we talked about", "forget all I told you", "delete my notes", "clear memory", and "delete it" after a word about their data. */
const MUCH = /^(?:get rid of|\p{L}+)\s+(?:everything\b|me(?:\s+(?:from|off|out)\b.*)?$|(?:all\s+)?(?:of\s+)?my\s+records?$|all\s+(?:(?:the|of the|those)\s+(?:things?|stuff)\s+)?(?:that\s+)?(?:i|we)\b|(?:(?:all|of|my|the|these|those|saved|any)\s+)*(?:notes|memory|memories)(?:\s+(?:you|u)\b|$))/iu, IT = /^(?:get rid of|\p{L}+)\s+(?:it|this|that|them|those|these)$/iu;
/** "Clear chat"; and "delete your data on me", or "delete my data" in three more languages. */
const THIS_CHAT = /^(?:clear|delete|erase|wipe)\s+(?:chat|conversation|messages|(?:chat )?history)$/i;
const MY_DATA = /^(?:get rid of|\p{L}+)\s+(?:(?:all|any|of)\s+)*your\s+(?:data|info(?:rmation)?|records?|files?)\s+(?:on|about|of|for)\s+(?:me|us)$|^(?:borra|elimina)\p{L}*\s+(?:todos\s+)?mis\s+datos(?:\s+personales)?$|^(?:efface|supprime)\p{L}*\s+(?:toutes\s+)?mes\s+donn[ée]es(?:\s+personnelles)?$|^l[öo]sch\p{L}*\s+(?:alle\s+)?meine\s+(?:pers[öo]nlichen\s+)?daten$/iu;
/** "Your memory of my sister". */
const OF_WHAT = /\b(?:memory|memories|notes?|data|info(?:rmation)?|messages|records?)\s+of\s+(?!me\b|us\b|mine\b)\p{L}/iu;
/** Some of it is to stay: "everything else", "but not my name". What stays stands after it. */
const STAYS = /\b(?:except|besides|apart from|other than|aside from|unless|(?<!\bor )else|the rest|leave(?! (?:me|us)\b)|not my)\b|(?<!\b(?:you|u|ya) )\bkeep\b/iu, BUT = /(?<!-)\b(?:but|only|just)\b/i;
const SPARED = new RegExp(`${STAYS.source}|${BUT.source}`, "iu");
/** Not now: "at midnight", "when I say goodbye", but "tell me when it's done" is nothing to wait for. */
const LATER = /\s+(?:tomorrow|tonight|later|at (?:\d|noon\b|midnight\b)|in (?:an?|\d+|a few) (?:min|hour|day|week|month|year)|next (?:week|month|year)).*$/iu;
const ON_CONDITION = /\b(?:if|once(?! and for all)|whenever|unless|when(?! (?:(?:it|that|you|u|everything|all)(?:'?s|'?re| is| are| have| has)? )?(?:been )?(?:done|finished|completed?|gone|deleted|ready)\b))\b/i;
/** Their IMPEX account goes with STOP, and a word of it is in many a note: "my account number at the gym". */
const ACCOUNT = /\b(?:my|this|the|our)\s+(?:(?:whole|entire|impex)\s+)*account\b(?!\s+(?:number|no|name|password|pin|balance|details|manager|id)\b)/i;
const TAKEN_BACK = /\b(?:wait|nvm|never ?mind|jk|kidding|joking)\b/i, ANEW = /\b(?:nvm|never ?mind|from scratch|let'?s|(?:start(?:ing)?|begin) (?:over|again|fresh|anew|new))\b/i;
/** Words about a text: the order may stand in one that is to be written, translated or answered. */
const IN_A_TEXT = new RegExp(["\\b(?:translat\\w+|proofread|re(?:write|phrase|word)|paraphrase|summari[sz]e|grammar|lyrics?|poem|story|song|write|writing|draft|compose|(?:reply|respond|e-?mail|message|letter|text) (?:to|my|the|him|her|them)|say(?:s|ing)?|answer)\\b",
  "\\b(?:tell|ask|asking|telling) (?!me\\b|you\\b|u\\b)\\p{L}+"].join("|"), "iu");
/** The same for a text they got and show: "my ex wrote", "is this a scam", "Dear Sir, I was a customer". */
const THEY_SHOW = new RegExp(["\\b(?:wrote|written|texts?|texted|typed?|types|typing|posts?|posted|tweet\\w*|comment(?:s|ed)?|quot(?:e|es|ed|ing)|(?<!\\bi )(?:says?|said|means?)|reads?|sent|sends|fwd|forwarded|scam|spam|phishing|thoughts|meant|spell\\w*|spelling|correct|check|polish|shorten|rude|messages?|msgs?|e-?mails?|mails?|letters?|notes?|reviews?|tickets?|captions?|slogans?|headlines?|titles?|lines?|phrases?|sentences?|paragraphs?|wording|words|scripts?|prompts?|buttons?|labels?|checkbox|forms?|screenshots?|transcripts?|subject|movies?|films?|role ?play|pretend|imagine|chatbots?|siri|alexa|chatgpt)\\b",
  "\\b(?:dear|sincerely|regards|signed|customers?|clients?|users?|subscribers?|subscription|newsletter|members?|membership)\\b", "\\b(?:gave|gives?|got|gets?|received|found|saw)\\s+(?:me\\s+|us\\s+|my\\s+\\p{L}+\\s+)?(?:this|that|it|these|those)\\b", "\\blook (?:at|what)\\b", "\\b(?:this|that|it)\\b[^.!?\\n]*\\?"].join("|"), "iu");
/** IMPEX asked for the text just now: what comes is that text. */
const ASKED_FOR_IT = new RegExp(["\\b(?:paste|send|share|show|copy|forward|drop|type)\\b[^.?!\\n]{0,60}\\b(?:it|text|message|msg|e-?mail|letter|note|review|draft|them|here|over|words?|sentence)\\b",
  "\\bwhat (?:does|did|do|is|was|would|should)\\b[^.?!\\n]{0,60}\\b(?:say|says|said|write|written|wrote|translat\\w+|text|message)\\b"].join("|"), "i");
/** On the same line it is still their own order after a word of their own, and before a thanks, a reason, or the next thing IMPEX is to do. */
const THEIR_OWN = /(?<![\p{L}\p{N}'])(?:i|im|ive|i'\p{L}+|we|we're|me|my|mine|you|u|ya|your|youre|you're|impex|this is (?:(?:so|too|way|really|just|getting|kinda|a bit|all) )*(?:creepy|scary|weird|useless|annoying|wrong|enough|much|stupid|dumb|crazy|invasive|sketchy|sus|not (?:ok|okay|cool|right|for me)))(?![\p{L}\p{N}'])/iu;
const GOES_ON_WITH = new RegExp(`^[^\\p{L}\\p{N}]*(?:(?:and|then|also|so|now|ok|okay)\\s+)*(?:${[
  "i|im|ive|i'\\p{L}+|we|we'\\p{L}+|you|u|ya|you'\\p{L}+|youre|my|because|cause|cuz|bc|since|as|before|after|thanks|thank|thx|ty|bye|goodbye|have|be|no more|don't|do not|never|please|pls|plz",
  "it all|all|everything|every (?:last )?bit|tell|let|lets|let's|confirm|start|give|send|set|remind|call|show|make|delete|forget|erase|remove|wipe|clear|cancel|stop|leave|close|log|sign|find|look|search|help|answer|play|turn",
].join("|")})(?![\\p{L}\\p{N}'])`, "iu");
/** Who asks to see it first has not seen it yet. */
const FIRST = /\b(?:tell|show|give|send|list|read|export|download)\b[^.!?\n]{0,40}\b(?:(?:everything|all|what)(?: of it| that)? (?:you|u|ya)\b|(?:all )?my (?:data|info\w*|notes)\b)/i;

/** What stands after the words for all of it. */
const afterIt = (what: string): string => what.slice(Math.max(...[WHOLE, CHAT, CHATS].map((re) => { const m = re.exec(what); return m ? m.index + m[0].length : 0; })));
/** The order is one that somebody else gives, in a text they pasted or quote (E-1886). Whoever is not sure asks: one question costs less than all they ever said. */
function shown({ beside, lead, rest }: Deletion, what: string, answer: string): boolean {
  return beside || (ASKED_FOR_IT.test(answer) && !NAMED_IT.test(answer)) || THEY_SHOW.test(afterIt(what))
    || !(isHello(lead) || (THEIR_OWN.test(lead) && !THEY_SHOW.test(lead))) || !(isHello(rest) || (GOES_ON_WITH.test(rest) && !THEY_SHOW.test(rest)));
}
const SAID_BY = /(?:[:：]|\b(?:wrote|texted|said|says|sent(?: me)?(?: this| that)?|typed|posted|commented))[^\p{L}\p{N}]*$/iu;
/** In quotation marks it is somebody's, unless there is nothing else and IMPEX wrote it so itself: text “forget everything”. */
const quotes = ({ quoted, alone }: Deletion, bare: boolean, answer: string): boolean => quoted && !(alone && (bare || NAMED_IT.test(answer)));

/** A plain yes to IMPEX's own question is as good as the words themselves (E-1886). Another question beside it, or an "or", leaves open what the yes is for. */
const YES = /^[^\p{L}\p{N}]*(?:yes|yeah|yea|yep|yup|ya|sure|ok(?:ay)?|correct|exactly|definitely|absolutely|confirm(?:ed)?|do it|go ahead|please do|s[ií]|oui|ja)(?![\p{L}\p{N}])(?:[^\p{L}\p{N}]+(?:yes|please|pls|plz|do (?:it|that|so)|go ahead|i do|i'?m sure|sure|all of it|everything|delete (?:it|it all|all|everything)|thanks|thank you|thx)(?![\p{L}\p{N}]))*[^\p{L}\p{N}]*$/iu;
/** "Do you want me to", "Should I", or nothing, right before the word for it. "Should I tell you how to", "I can", "if you want me to" ask something else, or nothing. */
const SO = "(?:so|ok(?:ay)?|sure|right|alright|well|then|and|just|to be (?:sure|clear|safe)|to (?:confirm|make sure)|got it|understood|(?:please )?confirm)", ALSO = "(?:(?:really|still|now|just|please|also|then|completely|permanently|fully|go ahead and)\\s+)*";
const MAY_I = new RegExp([
  `(?:^|[^\\p{L}\\p{N}\\s']\\s*|(?<![\\p{L}\\p{N}'])${SO}\\s+)(?:(?:(?:(?:do|did|would) (?:you|u)|(?:you|u)(?:'d| would)?) )?(?:really |still )?(?:want|like|need) me to|(?:should|shall|may|can) i|i should|would it help if i|is it (?:ok(?:ay)?|fine|alright)(?: with you)? if i|are you (?:sure|certain)(?: that)? (?:you|u) want me to|are you (?:asking|telling) me to)\\s+${ALSO}$`,
  `^(?:[^\\p{L}\\p{N}]|${SO}(?![\\p{L}\\p{N}]))*${ALSO}$`,
].join("|"), "iu");
const TURNED: Record<string, string> = { i: "you", "i've": "you've", my: "your", me: "you", you: "me", your: "my" };
/** What may stand after "everything I know about you": more of what IMPEX has, or an end. Anything else (", or the dentist", "and Ron") is a question that a yes does not settle. */
const THAT_IS_ALL = new RegExp(`^(?:[^\\p{L}\\p{N}]|(?:${[
  "about|on|of|from|in|with|me|you|your|our|my|the|all|any|every|everything|this|these|that|here|too|also|and|plus|including|as well(?: as)?|along|then|is",
  "messages?|chats?|conversations?|files?|data|notes?|history|memor(?:y|ies)|info(?:rmation)?|details|documents?|photos?|pictures?|images?|records?|reminders?|jobs?|time zone",
  "saved|stored|kept|past|old|personal|whole|entire|have|sent|told|so far|ever|start(?:ing)? (?:over|again|fresh|anew|new)|yes|no|right|correct|now|please|for good|forever|once and for all|completely|permanently|entirely",
].join("|")})(?![\\p{L}\\p{N}]))*$`, "iu");
/**
 * A plain yes says the words of IMPEX's question, so these are read as the person's own order, by the rules for one they type (E-1889):
 * "everything I know about your dentist" is "everything you know about my dentist", one thing. Undefined where the yes may be for something else.
 */
export function agreed(text: string, answer = "", before?: string): string | undefined {
  if (!YES.test(text)) return undefined;
  const [asked = "", after, ...more] = answer.replace(/[’‘]/g, "'").replace(/\byes\W{1,4}or\W{1,4}no\b/gi, "").split("?");
  if (after === undefined || more.length || /\b(?:or|instead|otherwise|alternatively)\b/i.test(after)) return undefined;
  const question = asked.split(/(?<!\b(?:dr|mrs?|ms|st|prof|e\.g|i\.e))[.!](?=\s|$)|\n/i).at(-1)!.trim(), at = question.length > 600 ? -1 : question.search(ASKS_TO_DELETE);
  if (at < 0 || /\bor\b/i.test(question) || !MAY_I.test(question.slice(0, at))) return undefined;
  const order = question.slice(at).replace(/\b(?:i've|i|my|me|your|you)\b/gi, (w) => TURNED[w.toLowerCase()]!).replace(/^forget (?:it$|about\b)/i, (w) => (/it$/i.test(w) ? "forget that" : "forget what you know about"));
  const scope = scopeOf(order, [before], false, true);
  if (scope === "part" || scope === "some") return order;
  if (!["everything", "chat", "chats"].includes(scope) || !deletions(order).every((d) => THAT_IS_ALL.test(`${afterIt(d.what)} ${d.rest}`))) return undefined;
  return scope === "everything" ? "forget everything" : order;
}

type Scope = "everything" | "unclear" | "chats" | "chat" | "some" | "never mind" | "part" | "untold";
/** How much one part of the message asks to have deleted; "unclear" and "some" where the rest of it leaves that open. `ours`: the words are IMPEX's question, so nobody else's text. */
function extent(d: Deletion, before: readonly (string | undefined)[], ours: boolean): Scope {
  const { what: words, goesOn, asks, prior, next } = d;
  const what = words.replace(LATER, ""), rest = what.replace(ALL, ""), all = rest !== what, bare = BARE.test(what), whole = WHOLE.test(rest) || MY_DATA.test(what), chat = CHAT.test(what) || THIS_CHAT.test(what), chats = CHATS.test(what);
  const some = STAYS.test(what) || (PART_OF_IT.test(what) && BUT.test(what)), much = all || whole || chat || chats || MUCH.test(what) || (IT.test(what) && ABOUT_THEM.test(prior));
  if (!some && (!much || PART_OF_IT.test(what) || OF_WHAT.test(what) || ABOUT_ONE.test(what))) return NEVER_MIND.test(what) ? "never mind" : quotes(d, true, "") || (SAID_BY.test(prior) && !isHello(prior)) ? "unclear" : "part";
  if (some || STAYS.test(prior) || STAYS.test(next) || BUT.test(next.slice(0, 80))) return TAKEN_BACK.test(next) ? "unclear" : "some";
  if (asks || what !== words || TAKEN_BACK.test(next) || ON_CONDITION.test(`${what} ${next.slice(0, 80)}`) || ME_AND.test(what) || IN_A_TEXT.test(prior) || IN_A_TEXT.test(next) || FIRST.test(prior)) return "unclear";
  if (!ours && (quotes(d, bare, before[1] ?? "") || shown(d, what, before[1] ?? ""))) return "unclear";
  if (bare || all) return goesOn || ANEW.test(prior) || !(bare || ABOUT_THEM.test(before[0] ?? "") || NAMED_IT.test(before[1] ?? "")) ? "unclear" : "everything";
  return whole ? "everything" : chats ? "chats" : chat ? "chat" : "unclear";
}
/**
 * How much the person's own words tell IMPEX to delete. `before`: their message before this one and IMPEX's answer to it.
 * More than one thing goes only by a part of the message that says so to IMPEX (told.ts, E-1880). `one`: the model names one
 * thing, so of "clear this chat and forget my birthday" the birthday is meant.
 */
export function scopeOf(text: string, before: readonly (string | undefined)[] = [], one = false, ours = false): Scope {
  const all = deletions(text), told = all.filter((d) => d.who === "impex"), parts = told.length ? told : all.filter((d) => d.who === "open");
  if (!parts.length) return "untold";
  const scopes = parts.map((d) => extent(d, before, ours)), most = (["everything", "unclear", "some", "chats", "chat"] as const).find((s) => scopes.includes(s));
  if (!most) return scopes.includes("part") ? "part" : "never mind";
  if (one && most !== "everything" && parts.some((d, i) => scopes[i] === "part" && named(d.what).length)) return "part";
  return told.length ? most : "unclear";
}
const POINTS = /\b(?:that|this|those|these|them|it|all|what i|the (?:info|data|notes?|details|stuff)|last|eso|esto|[cç]a|cela|das|dies)\b/iu;
/** Nothing else in the message: the answer needs no model. */
export const onlyForgets = (text: string): boolean => text.length <= 160 && !/[?\n]|\b(?:and|then|also|but|y|et|und)\b|[,;.!]\s+\S/iu.test(text.replace("[Voice note]", "").trim());

const input = z.object({ about: z.string().trim().min(2).max(500).optional().describe("What to forget, in the user's words (\"my birthday\"). Leave it out for everything.") }).strict();
const quote = (all: readonly string[], most = 5) => `${all.slice(0, most).map((x) => `“${x.length > 140 ? `${x.slice(0, 139).trimEnd()}…` : x}”`).join(", ")}${all.length > most ? ` and ${all.length - most} more` : ""}`;
/** A text without spaces, signs and Markdown: a bubble is a piece of the message as it is stored. */
const letters = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const list = (all: readonly string[]) => (all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all.at(-1)}` : all[0] ?? "");

export function forgetTool(o: {
  tenant: Tenant; userText: string; tainted: () => boolean; forgot: Forgot; now: () => number;
  /** The user's message before this one and IMPEX's answer to it: what "that" is. */
  before: readonly (string | undefined)[];
  /** Forgets the time zone; true when there was one. */
  zone: () => boolean;
  /** What has tools of its own and stays, such as "1 reminder". */
  stays: () => string[];
  /** Told at once what was deleted, for copies kept elsewhere: whether a text says it, or stood in a message that is gone. */
  gone: (says: (text: string) => boolean) => void;
}): Tool<z.infer<typeof input>> {
  const { tenant, forgot } = o, typed = o.userText.replace(/\[Voice note\]\s*/g, ""), yes = agreed(typed, o.before[1], o.before[0]), userText = yes ?? typed;
  const no = (why: string) => new NotAttempted(`Nothing was deleted: ${why}`);
  /** The request is kept without what it names. `lost`: the messages that were deleted. */
  const done = (line: string, says: (text: string) => boolean, lost: readonly string[] = []): string => {
    const all = lost.map(letters);
    o.gone((t) => says(t) || (letters(t) !== "" && all.some((m) => m.includes(letters(t)))));
    if (forgot.mine !== undefined) tenant.erase([], [forgot.mine]);
    forgot.mine = tenant.addMessage(forgot.conversation, "user", ASKED, o.now());
    forgot.lines.push(line);
    const before = forgot.says;
    forgot.says = (t) => says(t) || Boolean(before?.(t));
    return `${line}\n${aside("the user reads this above your reply, so do not say it again and never write down what was deleted. Do what else they asked, or answer in a few words.")}`;
  };
  return {
    name: "forget_memory",
    description: "Delete what you know about the user, from your notes and from the stored chat, when they tell you to forget or delete it. Not for reminders, jobs or files, and not for what someone else is to delete.",
    risk: "consequential", input,
    async run({ about: call }) {
      // After a yes the question says which one goes, not a call that names another.
      const names = yes && !SPARED.test(yes) ? named(yes) : [], about = names.length && !named(call ?? "").some((w) => names.some((x) => like(x, w))) ? undefined : call;
      const all = deletions(userText), told = all.filter((d) => d.who === "impex"), asked = named(about ?? "");
      if (!ASKS_TO_DELETE.test(userText) || (KEEP.test(userText) && !told.length)) throw no(YES.test(typed) && ASKS_TO_DELETE.test(o.before[1] ?? "") ? "it is not clear what their yes is for. Ask one question and nothing else: “Do you want me to delete everything I know about you?”, or the same about the one thing they mean. A yes to that is enough." : "the user did not ask for that.");
      if (KEEP.test(userText)) throw no("they also say what you must not forget or delete. Ask them to write what goes in a message of its own.");
      if (ASKS_ABOUT_IT.test(userText) && !told.length) throw no("they ask about it. Tell them that they can say “forget everything”, or “forget” and what.");
      if (o.tainted()) throw no("in a message where I read web pages or files I delete nothing. Ask the user to say it again on its own.");
      const notes = tenant.allMemories(), scope = scopeOf(userText, o.before, asked.length > 0, yes !== undefined);
      if (scope === "untold") throw no("their words do not tell you to delete anything you know about them: someone else is to do that, or they say what happens. Do what they do ask for. Only if they may mean you, tell them that “forget everything” deletes all your notes, our messages and their files, and “forget” with a word of what deletes one thing.");
      if (scope === "unclear") throw no("it is not clear that they want all you know about them gone. If it is about what you two just talked about (reminders, jobs and files have tools of their own: cancel_reminder, cancel_job, forget_file) or about a text they show you or want written, do that. If they want to see it first, tell them what you know. Else ask them in one sentence: “Do you want me to delete everything I know about you?” A yes, or “forget everything”, deletes all your notes, our messages and their files.");
      const orders = (told.length ? told : all.filter((d) => d.who === "open")).map((d) => d.what), ours = orders.filter((x) => !REMINDER_ITSELF.test(x));
      if (scope === "part" && !ours.length) throw no("reminders have a tool of their own: find it with list_reminders, then cancel_reminder.");
      if (scope === "part" && ours.every((x) => ACCOUNT.test(x))) throw no("an account is not a note. If they mean the one with you: they text STOP in capitals, which disconnects them and deletes all their data here. Tell them that in one sentence.");
      if (scope === "some") {
        const kept = content(userText.slice(userText.search(SPARED))), spared = content(about ?? "").some((w) => kept.some((x) => like(x, w)));
        if (!asked.length || spared || SPARED.test(about!)) throw no(`they want some of it to stay.${notes.length ? ` My notes: ${quote(notes.map((m) => m.text), 20)}. Call once for each one that goes, with \`about\` set to its exact words, or ask them.` : " I have no notes about them."}`);
      }
      if (scope === "everything" || scope === "chat" || scope === "chats") {
        const every = scope === "everything", others = scope === "chat" && tenant.conversations().length > 1, zone = every && o.zone(), { files } = tenant.eraseAll(every, others ? forgot.conversation : undefined);
        const kept = [...(every || !notes.length ? [] : [`my ${count(notes.length, "note")} about you (say “forget everything” for that too)`]), ...(others ? ["your other chats"] : []), ...o.stays()];
        const gone = [...(every && notes.length ? [`my ${count(notes.length, "note")} about you`] : []), `my copy of our messages${others ? " in this chat" : ""}`, ...(files ? [`the text of ${count(files, "file")}`] : []), ...(zone ? ["your time zone"] : [])];
        return done(`Deleted: ${list(gone)}.${kept.length ? ` Still here: ${list(kept)}.` : ""}`, () => true);
      }
      if (scope === "never mind") throw no("they most likely mean “never mind”. If they want something deleted from your notes, ask what.");
      const messages = tenant.allMessages().filter((m) => m.id !== forgot.mine), theirs = messages.filter((m) => m.role === "user");
      const own = named(ours.join(" ")), words = asked.length ? asked : own.length ? own : named(userText);
      let hit = notes, facts: string[][] = [], gone = new Set<number>();
      if (words.length) {
        const exact = notes.filter((m) => about?.toLowerCase().includes(m.text.toLowerCase()));
        hit = exact.length ? exact : notes.filter((m) => { const n = named(m.text); return Math.max(within(words, n), within(n, words)) >= ENOUGH; });
        // One that only shares a word with what they named may be somebody else's birthday.
        if (!exact.length && hit.length > 1 && hit.some((m) => within(named(m.text), words) < ENOUGH)) throw no(`${hit.length} notes fit: ${quote(hit.map((m) => m.text))}. Call again with \`about\` set to the exact words of the one they mean.`);
        facts = hit.length ? hit.map((m) => named(m.text)) : [words];
        if (!hit.length) gone = new Set(theirs.filter((m) => within(words, named(m.text)) === 1).map((m) => m.id));
      } else if (POINTS.test(userText)) {
        if (OTHERS.test(o.before[0] ?? "")) throw no("“that” is most likely the reminder, job, file or mail they just wrote about, which have tools of their own (cancel_reminder, cancel_job, forget_file). If they mean something you know about them, call again with `about` set to it.");
        const last = named(o.before.join("\n")), meant = (t: string, least: number) => { const n = named(t); return n.length >= least && within(n, last) >= ENOUGH; };
        hit = notes.filter((m) => meant(m.text, 1));
        const lost = theirs.filter((m) => meant(m.text, 2));
        gone = new Set(lost.map((m) => m.id));
        facts = [...hit, ...lost].map((m) => named(m.text));
      } else throw no("it is not clear what they mean. Ask them what to forget, or whether they mean everything.");
      if (!hit.length && !gone.size) throw no(`I have nothing saved about that.${notes.length ? ` My notes: ${quote(notes.map((m) => m.text))}.` : ""} If they said it in this chat, call again with their words as they wrote them. If they mean all of it, “forget everything” is the word for that. Reminders, jobs and files have tools of their own.`);
      const says = (t: string) => { const n = named(t); return facts.some((f) => f.length > 0 && (within(f, n) >= ENOUGH || (n.length > 1 && within(n, f) >= ENOUGH))); };
      for (const m of messages) if (says(m.text)) gone.add(m.id);
      for (const [i, m] of messages.entries()) if (m.role === "user" && gone.has(m.id) && messages[i + 1]?.role === "assistant") gone.add(messages[i + 1]!.id); // the answer to it
      tenant.erase(hit.map((m) => m.id), [...gone]);
      return done(hit.length ? `Deleted: ${quote(hit.map((m) => m.text))}. ${hit.length > 1 ? "They are" : "It is"} gone from my notes, and so are the messages that said it.`
        : "Deleted: the messages in which you said that, and my answers to them. I had no note of it.", says, messages.filter((m) => gone.has(m.id)).map((m) => m.text));
    },
  };
}
