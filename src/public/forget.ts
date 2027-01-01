// "Forget that" in the chat (E-1611): the web page can delete notes, but someone who texts got "I don't have a way to delete
// saved memories". A note alone is not enough: the same words are in the stored chat, which is searched and sent again
// (E-1456), so the messages that say it go too, and the request itself is kept without the fact. How much is deleted is
// decided by the person's own words, never by a model's or a page's: everything, the chat, the thing they name, or, for
// "that", what the last exchange was about. The answer is this tool's own sentence, so it says exactly what is gone. A note
// that only sounds alike stays until the person says yes to it (E-2031), and what a model only says to have deleted is
// looked for (E-2030).
import { z } from "zod";
import type { Tool } from "../tools/registry.ts";
import { NotAttempted } from "../tools/outcome.ts";
import { aside } from "./closing.ts";
import { like, SHORT } from "./own-words.ts";
import type { Memory, StoredMessage, Tenant } from "./tenant-store.ts";
import { ASKS_TO_DELETE, deletions, isHello, type Deletion } from "./told.ts";

/** How the request and the answer are kept in the chat: what was deleted must not come back through them. */
export const ASKED = "(The user asked IMPEX to forget something it knew.)", DONE = "I deleted what you asked me to forget.";
/** Of this turn: `mine` is the user's message as it is stored, `lines` say what was deleted, `says` whether a text would bring it back, `closest` is a note that only comes near what they named, or the several that may be meant, `all` that no single thing was meant, `undone` what is ordered and still there. */
export interface Forgot { conversation: string; mine: number | undefined; lines: string[]; says?: (text: string) => boolean; closest?: string | string[]; all?: boolean; undone?: () => Undone | undefined;
  /** After "forget all of that": the notes that stayed, named by the tool itself (E-2979). `ask` ends in its one question; `told` asks nothing. */
  still?: { ask: string; told: string } }
/**
 * All of it, or these notes (none: only messages say it). `named`: how the person put it. `order`: that is what they say, no line of a text or a list.
 * `sure`: the words can mean nothing else, as "forget the peanuts" can. `clear`: no other note fits.
 */
export interface Undone { all: boolean; notes: string[]; named: string; order: boolean; sure: boolean; clear: boolean }

/** Words that name nothing. */
const EMPTY = new Set(("a about an and all also am any anything are as at be been but by can chat clear conversation could data delete deleted details did do dont erase ever every everything fact facts for forget from get give had has have he her him his history how "
  + "i if im in info information is it its ive just keep kept know knew known knows me memories memory message messages mind mine my name named nah never nevermind no not note notes now nvm of off ok okay on or our out please pls plz "
  + "really remember remembered remove rid said saved say she so some something stored stuff tell that thats the their them then there these they thing things this those thx thanks to told trash u up ur us user users was we were "
  + "what whatever when where which who wipe with would you your yours youve weve youd wed called current currently date entire whole "
  + "que mi mis el los las lo del es un una con ma mes le est je qui une mein meine meinen das dass der ich ist und").split(" "));
/** Said beside what is meant: "the address i sent you", "my birthday bro". */
const BESIDE = new Set("actually again already anymore btw bro dude earlier ever haha lmao lol man maybe mentioned omg probably sent shared still texted typed wrote".split(" "));
const WRITTEN: Record<string, string> = { ...SHORT, colour: "color", st: "street", ave: "avenue", rd: "road", apt: "apartment", jan: "january", feb: "february", mar: "march", apr: "april", jun: "june", jul: "july", aug: "august", sep: "september", sept: "september", oct: "october", nov: "november", dec: "december",
  mon: "monday", tue: "tuesday", tues: "tuesday", wed: "wednesday", thu: "thursday", thurs: "thursday", fri: "friday", sat: "saturday", sun: "sunday" };
const HOW = /\bhow (?:much|many|old|long|tall|far|often|big|heavy|early|late)\b/g;
const named = (t: string): string[] => [...new Set((t.normalize("NFKC").toLowerCase().replace(/['’]/g, "").replace(/(?<=\d),(?=\d{3}(?!\d))/g, "").replace(HOW, " ").match(/[\p{L}\p{N}]+/gu) ?? []).map((w) => WRITTEN[w] ?? w))].filter((w) => !EMPTY.has(w) && (w.length > 1 || /\d/.test(w)));
/** The same with "name" in it, for "all but my name". */
const content = (t: string): string[] => [...named(t), ...(/\bname\b/i.test(t) ? ["name"] : [])];
/** One word and its endings, or one family of words: "live" and "lives", "allergy" and "allergic". Not "ann" and "anna", nor "car" and "card". */
function same(a: string, b: string): boolean {
  if (a === b) return true;
  const [short, long] = a.length < b.length ? [a, b] : [b, a], end = (stem: string) => (long.startsWith(stem) ? long.slice(stem.length) : ""), less = short.slice(0, -1);
  if (short.length > 2 && (/^(?:s|es|ed|ing)$/.test(end(short)) || /^(?:ed|ing)$/.test(end(short + short.at(-1))) || (short.endsWith("e") && /^(?:ed|ing)$/.test(end(less))) || (short.endsWith("y") && end(less) === "ies"))) return true;
  let begins = 0;
  while (begins < short.length && short[begins] === long[begins]) begins++;
  return begins >= 6 && long.length - begins <= 2;
}
const alike = (a: string, b: string): boolean => like(a, b) || same(a, b);
type Fits = (a: string, b: string) => boolean;
/** A word and what is left without its last one to four letters: two that fit have one of these in common ("run", "running"). */
const stems = (w: string): string[] => [0, 1, 2, 3, 4].filter((n) => !n || w.length - n >= 2).map((n) => w.slice(0, w.length - n));
/** No text people write has as many words of one stem; one made to stop IMPEX has thousands. */
const OF_ONE_STEM = 100;
type Look = { all: Set<string>; by: Map<string, string[]> };
const looks = new WeakMap<readonly string[], Look>();
function lookOf(words: readonly string[]): Look {
  let look = looks.get(words);
  if (!look) {
    looks.set(words, (look = { all: new Set(words), by: new Map() }));
    for (const w of look.all) for (const k of stems(w)) { const has = look.by.get(k); if (!has) look.by.set(k, [w]); else if (has.length < OF_ONE_STEM) has.push(w); }
  }
  return look;
}
/** The words that may fit `w`, those with most in common first. */
function near(by: Look["by"], w: string): string[] {
  const out: string[] = [];
  for (const k of stems(w)) { const has = by.get(k); if (has) out.push(...has); if (out.length >= OF_ONE_STEM) break; }
  return out.slice(0, OF_ONE_STEM);
}
/** Whether one of `words` fits, without comparing each word of a long text with each of another (E-1751). */
function oneOf(words: readonly string[], fit: Fits): (w: string) => boolean {
  if (words.length < 40) return (w) => words.some((x) => fit(x, w));
  const { all, by } = lookOf(words);
  return (w) => all.has(w) || near(by, w).some((x) => fit(x, w));
}
/** How much of `a` is said in `b`, from 0 to 1. */
const within = (a: readonly string[], b: readonly string[]): number => (a.length ? a.filter(oneOf(b, alike)).length / a.length : 0);
const ENOUGH = 0.6, CLOSE = 0.5;

/** One thing the person names: its words, and how they said it. */
interface Thing { said: string; words: string[] }
const thing = (said: string): Thing => { const all = named(said), words = all.filter((w) => !BESIDE.has(w)); return { said, words: words.length ? words : all.length ? all : content(said) }; };
/** "Forget" itself, and "that I told you yesterday", say nothing of what is meant. */
const THE_ORDER = /^\P{L}*(?:get rid of|\p{L}+)(?![\p{L}\p{N}])/iu, TOLD_WHEN = /\b(told|said|mentioned|wrote|texted|gave|sent|shared|typed)((?: to)?(?: you| u| ya)?) (?:yesterday|today|earlier|before|the other day|a while ago|this (?:morning|week)|last (?:week|month|time|night))\b/gi;
/** "My birthday" is not the one in "my mom's birthday is june 5". */
const NOBODYS = /^(?:it|that|he|she|there|here|what|who|where|when|how|let|this|today|tomorrow|tonight|yesterday|year|month|week|day)'s$/;
function someoneElses(said: string, note: string): boolean {
  const plain = (t: string) => t.normalize("NFKC").toLowerCase().replace(/[’‘]/g, "'"), words = plain(note).match(/[\p{L}\p{N}']+/gu) ?? [], bare = (w: string) => w.replace(/'/g, "");
  const theirs = named(said), owner = (w: string | undefined) => w !== undefined && /\p{L}(?:'s|s')$/u.test(w) && !NOBODYS.test(w) && !theirs.some((x) => same(x, bare(w)));
  return [...plain(said).matchAll(/\b(?:my|our)\s+([\p{L}\p{N}']+)/gu)].some(([, w]) => {
    const at = words.flatMap((x, i) => (same(bare(x), bare(w!)) ? [i] : []));
    return at.length > 0 && at.every((i) => owner(words[i - 1]) || (owner(words[i - 2]) && !/^(?:my|our)$/.test(words[i - 1]!)));
  });
}
const inside = (a: readonly string[], b: readonly string[]): boolean => a.length > 0 && a.every(oneOf(b, same));
/** Every word they named is in it, and it is about the same one. */
const fits = (x: Thing, text: string): boolean => inside(x.words, content(text)) && !someoneElses(x.said, text);
/** Two things in one order: "my birthday and my locker code". */
const AND_MORE = /\s*(?:[,;&+]|\b(?:and|plus|y|et|und)\b)\s*(?=(?:my|our|the|that|where|what|when|how|who|his|her|their|mis?|mes|ma|mon|mein\p{L}*)\b)/iu;
const ALL_ABOUT = /\b(?:everything|anything|whatever|all|every|todo|tout|alles)\b/i, SAYS_FORGET = /^\P{L}*(?:forget|vergiss|olvid|oubli)|\byour (?:notes?|memor(?:y|ies))\b|\bnotes? (?:about|on|of|that|with|where)\b/iu;
/** Of their own: "forget my address", "forget that i work at a bank". "Forget the pizza" and "forget sarah" are said for "never mind" as well (E-2030). */
const OF_THEIRS = /(?<![\p{L}\p{N}])(?:my|mine|our|ours|i|i'?m|i'?ve|i'?d|me|we|you|u|notes?|memor(?:y|ies)|mis?|m[ií][oa]s?|nuestr[oa]s?|soy|tengo|mon|ma|mes|notre|nos|je|j'\p{L}+|meine?\p{L}?|unsere?\p{L}?|ich)(?![\p{L}\p{N}])/iu;
/** One order: what it names, as a whole and in its parts. */
interface Order { whole: Thing; parts: Thing[]; all: boolean; forget: boolean }
function orderOf(what: string): Order {
  const plain = what.replace(THE_ORDER, "").replace(TOLD_WHEN, "$1$2").trim(), parts = plain.split(AND_MORE).map(thing).filter((x) => x.words.length > 0);
  return { whole: thing(plain), parts: parts.length > 1 ? parts : [], all: ALL_ABOUT.test(plain), forget: SAYS_FORGET.test(what) };
}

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
const OTHERS = /\b(?:remind(?:ers?|s|ed)?|alarms?|timers?|jobs?|files?|documents?|docs?|pdfs?|spreadsheets?|short ?cuts?|e-?mails?|drafts?)\b/i;
const REMINDER_ITSELF = new RegExp(`\\b${DELETE}\\s+(?:[\\p{L}']+\\s+){0,4}?(?:reminders?|alarms?|timers?)\\b`, "iu");
/** "The chat I pasted" is a text they showed, not this one (E-2033). */
const PASTED = "(?!\\s+(?:that\\s+)?(?:i|we)(?:'ve|\\s+have)?(?:\\s+(?:just|already|also))?\\s+(?:pasted|copied|forwarded|uploaded|attached|shared|showed|shown|posted|screenshott?ed)(?![\\p{L}\\p{N}]))";
/** Every chat, not only this one. */
const CHATS = new RegExp(`\\b${DELETE}${OF}\\s+(?:all|every|both)\\s+(?:of\\s+)?(?:(?:my|our|the|these|those)\\s+)?(?:chats?|conversations?)\\b${PASTED}${GOES_ON}`, "iu");
/** The chat, and not what is noted: "clear this chat". */
const CHAT = new RegExp(`\\b${DELETE}${OF}\\s+(?:(?:my|our|this|the|all|whole|entire)\\s+)+(?:chat\\s+)?(?:chats?|conversations?|history|messages)\\b${PASTED}${GOES_ON}`, "iu");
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
const afterIt = (what: string): string => what.slice(Math.max(...[WHOLE, CHAT, CHATS].map((re) => { const m = re.exec(what); return m ? m.index + m[0].length : 0; }))).replace(/^\s+(?:about|on|of|from)\s+(?:me|us|myself)\b/i, "");
/** After a dash or an arrow it is a comment on the words before it, unless they go on: "- who talks like that", "<< make that sound nicer" (E-2033). */
function commented(tail: string): boolean {
  const sign = /^[\s.,!…]*([^\p{L}\p{N}\s.,!?…'"“”]+)\s*(?=[\p{L}\p{N}])/u.exec(tail), said = sign ? tail.slice(sign[0].length) : "";
  return sign !== null && (/[<>^=|←→↑]/u.test(sign[1]!) || !(isHello(said) || GOES_ON_WITH.test(said)));
}
/** The order is one that somebody else gives, in a text they pasted or quote (E-1886). Whoever is not sure asks: one question costs less than all they ever said. */
function shown({ beside, lead, rest }: Deletion, what: string, answer: string): boolean {
  return beside || (ASKED_FOR_IT.test(answer) && !NAMED_IT.test(answer)) || THEY_SHOW.test(afterIt(what)) || commented(afterIt(what))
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
/** A note that IMPEX's question quotes: its "or", its "my" and its "everything" are not IMPEX's own words. */
const QUOTED = /“([^“”\n]{2,500})”|"([^"\n]{2,500})"/g, HIDDEN = /“(\d+)”/g;
const ONLY_QUOTES = new RegExp(`^(?:get rid of|\\p{L}+)(?:[\\s:,]+(?:the|this|that|these|both|my|your|one|notes?|entry|entries|fact|facts|saying|says?|which|about|of))*[\\s:,]+((?:“\\d+”(?:[\\s,&]|and\\b)*)+)(?:[^\\p{L}\\p{N}“]|(?:${["from|in|out|of|my|your|our|the|notes?|memory|chats?|messages?|too|as well|now|then|permanently|completely|for good|also"].join("|")})(?![\\p{L}\\p{N}]))*$`, "iu");
/**
 * After "forget all of that" left notes, the tool names them itself and asks once (E-2979). `STILL_ASKS` finds that question in
 * IMPEX's last answer: its quotes are the exact words of one note each. `ONLY_NODS`: an answer that may only take note of it.
 */
const STILL_ASKS = /(?:^|\n)(?:One note is|\d+ notes are) still there\. Do you want me to delete “/;
const ONLY_NODS = /^[^\p{L}\p{N}]*(?:ok(?:ay)?|correct|exactly|confirm(?:ed)?)(?:[^\p{L}\p{N}]+(?:thanks|thank you|thx))*[^\p{L}\p{N}]*$/iu;
const quotedIn = (order: string | undefined): string[] => (order && /^delete “/.test(order) ? [...order.matchAll(QUOTED)].map((m) => m[1] ?? m[2]!) : []);
/**
 * A plain yes says the words of IMPEX's question, so these are read as the person's own order, by the rules for one they type (E-1889):
 * "everything I know about your dentist" is "everything you know about my dentist", one thing. Undefined where the yes may be for something else.
 * A note the question quotes is exactly that one (E-2031).
 */
export function agreed(text: string, answer = "", before?: string): string | undefined {
  if (!YES.test(text)) return undefined;
  // IMPEX's own question about the notes that stayed comes right after it says what it deleted (E-2979): "ok" and "ok thanks"
  // may be for that, and "sure?" asks back, so they are no yes to it.
  if (STILL_ASKS.test(answer) && (ONLY_NODS.test(text) || text.includes("?"))) return undefined;
  const notes: string[] = [], back = (t: string) => t.replace(HIDDEN, (_, i) => `“${notes[Number(i)]}”`);
  // One quote after the other: the full stop of a note that is hidden already does not end the sentence for the next one.
  const plain = answer.replace(/[’‘]/g, "'");
  let hidden = "", from = 0;
  for (const m of plain.matchAll(QUOTED)) {
    hidden += plain.slice(from, m.index);
    const said = m[1] ?? m[2]!;
    hidden += ASKS_TO_DELETE.test(hidden.split(/[.?!\n]/).at(-1)!) && named(said).length ? `“${notes.push(said) - 1}”` : m[0];
    from = m.index + m[0].length;
  }
  hidden += plain.slice(from);
  const [asked = "", after, ...more] = hidden.replace(/\byes\W{1,4}or\W{1,4}no\b/gi, "").split("?");
  if (after === undefined || more.length || /\b(?:or|instead|otherwise|alternatively)\b/i.test(after)) return undefined;
  const question = asked.split(/(?<!\b(?:dr|mrs?|ms|st|prof|e\.g|i\.e))[.!](?=\s|$)|\n/i).at(-1)!.trim(), at = question.length > 600 ? -1 : question.search(ASKS_TO_DELETE);
  if (at < 0 || /\bor\b/i.test(question) || !MAY_I.test(question.slice(0, at))) return undefined;
  const these = ONLY_QUOTES.exec(question.slice(at));
  if (these) return `delete ${back(these[1]!.match(HIDDEN)!.join(" and "))}`;
  const order = question.slice(at).replace(/\b(?:i've|i|my|me|your|you)\b/gi, (w) => TURNED[w.toLowerCase()]!).replace(/^forget (?:it$|about\b)/i, (w) => (/it$/i.test(w) ? "forget that" : "forget what you know about"));
  const scope = scopeOf(order, [before], false, true);
  if (scope === "part" || scope === "some") return back(order);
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

/** What goes: the notes, and `says` for the messages. `open`: what was named and is nowhere. */
/** `rest`: they pointed at a list of what IMPEX knows, and these notes were not taken (E-2979). */
interface Found { notes: Memory[]; messages: StoredMessage[]; says: (text: string) => boolean; open: Thing[]; clear: boolean; orders: Order[]; rest?: Memory[] }
/** What is said together: a short text as a whole, a longer one sentence by sentence. In a long answer the words of any note stand somewhere (E-1752). */
const TOGETHER = 40;
function together(texts: readonly string[]): string[][] {
  const whole = named(texts.join("\n"));
  if (whole.length <= TOGETHER) return whole.length ? [whole] : [];
  if (texts.length > 1) return texts.flatMap((t) => together([t]));
  return texts[0]!.split(/(?<=[.!?…])\s+|\n+/).flatMap((s) => { const n = named(s); return Array.from({ length: Math.ceil(n.length / TOGETHER) }, (_, i) => n.slice(i * TOGETHER, (i + 1) * TOGETHER)); });
}
const ITEM = /^\s*(?:[-•*·–]|\d{1,2}[.)])\s+\S/;
/**
 * Lines of a list that stand under each other say one thing together: "- Name: Gus", "- Location: Denver", "- Work: nights at
 * a hospital" are the note "im gus, i live in denver and work nights at a hospital", which no line of them is alone (E-2966,
 * seen live: "forget all of that" deleted nothing). Every run of two to six short items, so a list about two notes still
 * says each of them by its own lines.
 */
function listRuns(text: string): string[] {
  const out: string[] = [], lines = text.split(/\n+/), item = (l: string | undefined) => l !== undefined && l.length <= 120 && ITEM.test(l);
  for (let i = 0; i < lines.length && out.length < 60; i++) {
    if (!item(lines[i])) continue;
    for (let j = i + 1; j < i + 6 && item(lines[j]); j++) out.push(lines.slice(i, j + 1).join(" "));
  }
  return out;
}
/** Their message asks for what IMPEX knows of them, so its list is a list of notes. */
const KNOWS = new RegExp(`${ABOUT_THEM.source}|\\bwho (?:am i|i am)\\b|\\b(?:what|which|show|list|tell|all)\\b[^.?!\\n]{0,40}\\b(?:you|u|ya)\\b[^.?!\\n]{0,15}\\b(?:know|remember|saved?|stored?|noted?|learned)\\b(?! (?:about|of|any|a|the|how|that|if|where|who)\\b(?! (?:me|us)\\b))|\\b(?:did|have) i (?:tell|told|say|said)\\b|\\b(?:my|your) notes?\\b`, "i");
/** How the talk just before says a text: "yes", or "near" where only a part of a long sentence of IMPEX's does (E-2140). */
type Spoken = "yes" | "near" | undefined;
function spokenOf(before: readonly (string | undefined)[]): (text: string) => Spoken {
  // Their own message as a whole when it is short; IMPEX's answer sentence by sentence, also a short one: it has the words of many a note.
  const texts = before.filter((t) => t !== undefined), mine = together(texts.slice(0, 1)), answer = texts.slice(1).flatMap((t) => t.split(/(?<=[.!?…])\s+|\n+/)).flatMap((x) => together([x]));
  // Lines taken together are what IMPEX knows only where they asked for that. In a list of dinners or names the words of a note stand by chance: that is asked, not deleted.
  const runs = texts.slice(1).flatMap(listRuns).flatMap((x) => together([x])), first = mine.length + answer.length, asksKnown = KNOWS.test(before[0] ?? "");
  const last = [...mine, ...answer, ...runs], own = new Set(mine.map((x) => x.join(" "))), long = last.length > 1;
  const theirs = last.map((l) => own.has(l.join(" "))), all = [...new Set(last.flat())], look = lookOf(all), at = new Map<string, number[]>(all.map((w) => [w, []]));
  for (const [i, l] of last.entries()) for (const w of new Set(l)) at.get(w)!.push(i);
  // Which sentences have a word is looked up once for each word: comparing every sentence of a chat with each of these held everybody up (E-2141).
  const found = new Map<string, { words: Set<string>; lines: number[] }>(), known = new Map<string, Spoken>();
  const find = (w: string) => {
    let f = found.get(w);
    if (!f) {
      const words = new Set(look.all.has(w) ? [w] : []);
      for (const x of near(look.by, w)) if (!words.has(x) && alike(x, w)) words.add(x);
      found.set(w, (f = { words, lines: [...new Set([...words].flatMap((x) => at.get(x)!))] }));
    }
    return f;
  };
  const one = (x: string[]): Spoken => {
    const key = x.join(" ");
    if (known.has(key)) return known.get(key);
    const hits = x.map(find), count = new Map<number, number>();
    for (const h of hits) for (const i of h.lines) count.set(i, (count.get(i) ?? 0) + 1);
    let said: Spoken;
    for (const [i, n] of count) {
      if (n < x.length * ENOUGH) continue;
      // One word of a sentence in IMPEX's long answer does not make it about the note "i'm vegetarian"; their own message does.
      if (!long || theirs[i] || last[i]!.filter((w) => hits.some((h) => h.words.has(w))).length >= last[i]!.length * 0.5) { if (i < first || asksKnown) { said = "yes"; break; } }
      said = "near";
    }
    known.set(key, said);
    return said;
  };
  return (text) => {
    if (texts.includes(text)) return named(text).length > 0 ? "yes" : undefined;
    const parts = together([text]), size = parts.reduce((n, x) => n + x.length, 0), as = parts.map(one);
    const much = (ok: (x: Spoken) => boolean) => size > 0 && parts.reduce((n, x, i) => n + (ok(as[i]) ? x.length : 0), 0) >= size * ENOUGH;
    return much((x) => x === "yes") ? "yes" : much((x) => x !== undefined) ? "near" : undefined;
  };
}
/** Whether a message says what was in a note. One that says a note that stays, or the same of somebody else, does not. */
function saying(note: string, stay: readonly string[][]): (t: string) => boolean {
  const f = named(note);
  return (t) => { const n = named(t); return f.length > 0 && (inside(f, n) || ((within(f, n) >= ENOUGH || (n.length > 1 && within(n, f) >= ENOUGH)) && !someoneElses(note, t) && !stay.some((k) => inside(k, n)))); };
}
/** A message of theirs that has no words of its own: it points at what was said before it, or only says yes to it. */
const pointsBack = (text: string): boolean => { const t = text.replace(/\[Voice note\]\s*/g, "").trim(); return t !== ASKED && (YES.test(t) || named(t).every((w) => w === "save" || w === "store")); };
const input = z.object({ about: z.string().trim().min(2).max(500).optional().describe("What to forget, in the user's words (\"my birthday\"). Leave it out for everything.") }).strict();
const quote = (all: readonly string[], most = 5) => `${all.slice(0, most).map((x) => `“${x.length > 140 ? `${x.slice(0, 139).trimEnd()}…` : x}”`).join(", ")}${all.length > most ? ` and ${all.length - most} more` : ""}`;
/** "Remember that", "save it pls": about what was said before it, whatever IMPEX answers. */
const KEEPS_THAT = /\b(?:remember|save|store|keep|note)\s+(?:that|this|it|them|those|these)\b/i;
/** A text without spaces, signs and Markdown: a bubble is a piece of the message as it is stored. */
const letters = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
/** How the tool's own question shows a note (E-2979): on one line, without quote marks of its own, cut as `quote` cuts. */
const asQuoted = (text: string): string => { const t = text.replace(/[“”"]/g, "'").replace(/\s*\n\s*/g, " ").trim(); return t.length > 140 ? `${t.slice(0, 139).trimEnd()}…` : t; };
/** The notes that words in quotes stand for: the same letters, or the same beginning where the quote was cut. */
const quotedNotes = (notes: readonly Memory[], t: string): Memory[] => notes.filter((m) => letters(m.text) === letters(t) || (/…$/.test(t) && letters(m.text).startsWith(letters(t))));
/**
 * What is said of the notes that "forget all of that" did not take (E-2979). The question is asked only where a plain yes can
 * be carried out to the letter: at most five notes, each one the only note its quoted words stand for.
 */
function stillThere(rest: readonly Memory[]): { ask: string; told: string } {
  const texts = rest.map((m) => asQuoted(m.text)), n = rest.length === 1 ? "One note is" : `${rest.length} notes are`;
  const told = rest.length === 1 ? `One note is still there: “${texts[0]}”. Text “forget” and its words if it should go too.`
    : `${n} still there: ${quote(texts)}. Tell me which of them should go too, or text “forget everything” on its own for all I know about you.`;
  const exact = rest.length <= 5 && rest.every((m, i) => named(texts[i]!).length > 0 && texts[i]!.length >= 2 && quotedNotes(rest, texts[i]!).every((x) => x === m));
  return { told, ask: exact ? `${n} still there. Do you want me to delete ${list(texts.map((x) => `“${x}”`))} too?` : told };
}
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const list = (all: readonly string[]) => (all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all.at(-1)}` : all[0] ?? "");

/** What the model is told once when it only says that something is deleted (E-2030). */
export const callItNow = (left: Undone, listed = false): string => `[IMPEX check, not from the user] Nothing is deleted yet${left.notes.length ? `: ${quote(left.notes)} ${left.notes.length > 1 ? "are" : "is"} still in my notes` : ""}, because ${listed ? "no tool deleted it. What is in their lists goes with that list's own tool (spending, owed, habit, time_log, saved_links, journal, important_dates, keep_in_touch), a note about them with forget_memory. Call the right one now" : `forget_memory was not called. Call it now${left.all ? ", without `about`" : ""}`}. If they meant something else (${left.all ? "" : "“never mind”, a line of a text, "}a reminder, a file), answer again and do not say that anything is deleted.`;
/** What the person is told when nothing went although they asked, or the reply says so: what is there still, and the words that delete it. `asks`: the reply asks something already, so a yes would not say to what. */
export function notDeleted(left: Undone | undefined, closest?: string | string[], asks = false): string {
  if (Array.isArray(closest)) return `To be clear: nothing was deleted. I am not sure which note you mean: ${quote(closest)}. Text “forget” and which one should go.`;
  if (closest) return `To be clear: nothing was deleted. The closest note I have is ${quote([closest])}. Do you want me to delete ${quote([closest])}?`;
  if (!left) return "To be clear: nothing was deleted.";
  const { notes, named, clear } = left, what = left.all ? "nothing was deleted" : notes.length ? `${quote(notes)} ${notes.length > 1 ? "are" : "is"} still in my notes` : "nothing was deleted";
  const how = left.all ? "Text “forget everything” on its own if all of it should go." : !clear ? "Text “forget” and which one should go." : notes.length && notes.length <= 5 && !asks && !notes.some((n) => /[“”"?]/.test(n)) ? `Do you want me to delete ${quote(notes)}?` : named && named.length <= 80 && !named.includes("\n") ? `Text “forget ${named}” on its own if that should go.` : "";
  return `To be clear: ${what}.${how ? ` ${how}` : ""}`;
}

export function forgetTool(o: {
  tenant: Tenant; userText: string; tainted: () => boolean; forgot: Forgot; now: () => number;
  /** The user's message before this one and IMPEX's answer to it: what "that" is. */
  before: readonly (string | undefined)[];
  /** When IMPEX gave that answer: a yes to its question is about the notes as they were then (E-2979). */
  asked?: number | undefined;
  /** Forgets the time zone; true when there was one. */
  zone: () => boolean;
  /** What has tools of its own and stays, such as "1 reminder". */
  stays: () => string[];
  /** The notes of this very message, in the person's own words: "forget everything. call me Bob". */
  fresh?: () => Memory[];
  /** Told at once what was deleted, for copies kept elsewhere: whether a text says it, or stood in a message that is gone. */
  gone: (says: (text: string) => boolean) => void;
}): Tool<z.infer<typeof input>> {
  const { tenant, forgot } = o, typed = o.userText.replace(/\[Voice note\]\s*/g, ""), yes = agreed(typed, o.before[1], o.before[0]), userText = yes ?? typed, exactly = quotedIn(yes);
  const no = (why: string) => new NotAttempted(`Nothing was deleted: ${why}`);
  const lost: string[] = []; // the notes and the names of what went in this turn: a second call finds them gone
  /** The request is kept without what it names. `gone`: the messages that were deleted. */
  const done = (line: string, says: (text: string) => boolean, more = "", gone: readonly string[] = []): string => {
    const all = gone.map(letters);
    o.gone((t) => says(t) || (letters(t) !== "" && all.some((m) => m.includes(letters(t)))));
    if (forgot.mine !== undefined) tenant.erase([], [forgot.mine]);
    forgot.mine = tenant.addMessage(forgot.conversation, "user", ASKED, o.now());
    forgot.lines.push(line);
    const before = forgot.says;
    forgot.says = (t) => says(t) || Boolean(before?.(t));
    return `${line}\n${aside(`the user reads this above your reply, so do not say it again and never write down what was deleted. Do what else they asked, or answer in a few words.${more}`)}`;
  };
  /** What their own words order: all of it, or the notes and messages that say what they name. Throws what the model is to do instead. */
  const find = (about: string | undefined, dry: boolean): { scope: "everything" | "chat" | "chats" | "unclear" } | Found => {
    const all = deletions(userText), told = all.filter((d) => d.who === "impex"), by = thing(about ?? ""), names = named(about ?? "").length > 0;
    if (!ASKS_TO_DELETE.test(userText) || (KEEP.test(userText) && !told.length)) throw no(YES.test(typed) && ASKS_TO_DELETE.test(o.before[1] ?? "") ? "it is not clear what their yes is for. Ask one question and nothing else: “Do you want me to delete everything I know about you?”, or the same about the one thing they mean. A yes to that is enough." : "the user did not ask for that.");
    if (KEEP.test(userText)) throw no("they also say what you must not forget or delete. Ask them to write what goes in a message of its own.");
    if (ASKS_ABOUT_IT.test(userText) && !told.length) throw no("they ask about it. Tell them that they can say “forget everything”, or “forget” and what.");
    if (!dry && o.tainted()) throw no("in a message where I read web pages or files I delete nothing. Ask the user to say it again on its own.");
    const notes = tenant.allMemories(), scope = exactly.length ? "part" : scopeOf(userText, o.before, names, yes !== undefined);
    if (scope === "untold") throw no("their words do not tell you to delete anything you know about them: someone else is to do that, or they say what happens. Do what they do ask for. Only if they may mean you, tell them that “forget everything” deletes all your notes, our messages and their files, and “forget” with a word of what deletes one thing.");
    if (scope === "unclear" && dry) return { scope };
    if (scope === "unclear") throw no("it is not clear that they want all you know about them gone. If it is about what you two just talked about (reminders, jobs and files have tools of their own: cancel_reminder, cancel_job, forget_file) or about a text they show you or want written, do that. If they want to see it first, tell them what you know. Else ask them in one sentence: “Do you want me to delete everything I know about you?” A yes, or “forget everything”, deletes all your notes, our messages and their files.");
    const ours = (told.length ? told : all.filter((d) => d.who === "open")).map((d) => d.what).filter((x) => !REMINDER_ITSELF.test(x));
    if (scope === "part" && !exactly.length && !ours.length) throw no("reminders have a tool of their own: find it with list_reminders, then cancel_reminder.");
    if (scope === "part" && !exactly.length && ours.every((x) => ACCOUNT.test(x))) throw no("an account is not a note. If they mean the one with you: they text STOP in capitals, which disconnects them and deletes all their data here. Tell them that in one sentence.");
    if (scope === "some") {
      const kept = content(userText.slice(userText.search(SPARED))), spared = content(about ?? "").some((w) => kept.some((x) => like(x, w)));
      if (!names || spared || SPARED.test(about!)) throw no(`they want some of it to stay.${notes.length ? ` My notes: ${quote(notes.map((m) => m.text), 20)}. Call once for each one that goes, with \`about\` set to its exact words, or ask them.` : " I have no notes about them."}`);
    }
    if (scope === "never mind") throw no("they most likely mean “never mind”. If they want something deleted from your notes, ask what.");
    if (scope === "everything" || scope === "chat" || scope === "chats") return { scope };
    return part(about, scope === "some" ? [] : exactly.length ? exactly.map((x) => ({ ...orderOf(""), whole: thing(x), forget: true })) : ours.map(orderOf).filter((x) => x.whole.words.length > 0), notes, by, scope === "some", dry);
  };
  /** One thing or more by name. The person's own words choose the notes; `about`, the model's, only says which of several is meant, or what "that" is. */
  const part = (about: string | undefined, orders: Order[], notes: Memory[], by: Thing, some: boolean, dry: boolean): Found => {
    const messages = tenant.allMessages().filter((m) => m.id !== forgot.mine), theirs = messages.filter((m) => m.role === "user"), spoken = spokenOf(o.before);
    const word = (t: string) => quotedNotes(notes, t);
    // A yes to the tool's own question about the notes that stayed (E-2979) takes the one note each quote is the words of, as it
    // was when IMPEX asked, or none: not what only comes near, and not one that was added or changed since.
    const strict = exactly.length > 0 && STILL_ASKS.test(o.before[1] ?? "");
    const sure = (x: Thing) => {
      const same = word(x.said);
      if (strict) { const then = same.filter((m) => o.asked === undefined || m.updated <= o.asked); return then.length === 1 ? then : []; }
      return same.length ? same : notes.filter((m) => fits(x, m.text));
    };
    const quoted = notes.filter((m) => about?.toLowerCase().includes(m.text.toLowerCase())), meant = quoted.length ? quoted : by.words.length ? sure(by) : [];
    let clear = true;
    /** All of them where they say the same or all about it is to go, else the one that is meant. */
    const which = (hits: Memory[], all: boolean): Memory[] => {
      const alike = (x: Memory[]) => x.every((a) => x.every((b) => inside(content(a.text), content(b.text)) || inside(content(b.text), content(a.text)))), one = hits.filter((m) => meant.includes(m));
      if (all || alike(hits)) return hits;
      if (one.length && alike(one)) return one;
      clear = false;
      if (dry) return hits;
      throw no(`${hits.length} notes fit: ${quote(hits.map((m) => m.text))}. Call again with \`about\` set to the exact words of the one they mean.`);
    };
    const hit = new Set<Memory>(), says: ((t: string) => boolean)[] = [], open: Thing[] = [], already = (x: Thing) => lost.some((t) => t === x.said || fits(x, t));
    let listed = false; // they asked what IMPEX knows and point at its answer
    const take = (found: Memory[]) => { for (const m of found) hit.add(m); };
    if (orders.length) {
      // Each order that says "forget", and any other that the model's words are about: "remove Luna" may be about a list.
      for (const x of orders.filter((x) => x.forget || !by.words.length || x.whole.words.some((w) => by.words.some((v) => alike(v, w))))) {
        const whole = sure(x.whole);
        if (whole.length) take(which(whole, x.all));
        if (x.all) says.push((t) => fits(x.whole, t));
        if (!whole.length) for (const one of x.parts.length ? x.parts : [x.whole]) {
          const found = sure(one), said = found.length || strict ? [] : theirs.filter((m) => fits(one, m.text));
          if (found.length) take(which(found, false));
          else if (said.length) says.push((t) => fits(one, t));
          else if (!already(one)) open.push(one);
        }
      }
    } else if (by.words.length || quoted.length) {
      take(which(some ? meant : meant.filter((m) => spoken(m.text) !== undefined), false));
      if (!hit.size && !meant.length) { if (theirs.some((m) => fits(by, m.text))) says.push((t) => fits(by, t)); }
      if (!hit.size && !says.length && !already(by)) open.push(by);
    } else if (POINTS.test(userText)) {
      if (OTHERS.test(o.before[0] ?? "")) throw no("“that” is most likely the reminder, job, file or mail they just wrote about, which have tools of their own (cancel_reminder, cancel_job, forget_file). If they mean something you know about them, call again with `about` set to it.");
      take(notes.filter((m) => spoken(m.text) === "yes"));
      const near = hit.size ? [] : notes.filter((m) => spoken(m.text) === "near").map((m) => m.text);
      if (near.length) {
        if (!dry) forgot.closest = near.length > 1 ? near : near[0]!;
        throw no(near.length > 1 ? `it is not clear which of my notes they mean: ${quote(near)}. Ask them which one, or call again with \`about\` set to its exact words if what you two just said leaves no doubt.`
          : `it is not clear whether they mean my note ${quote(near)}. Ask them: “Do you want me to delete ${quote(near)}?” A yes to that is enough.`);
      }
      for (const m of theirs) if (named(m.text).length > 1 && spoken(m.text) === "yes") says.push(saying(m.text, []));
      listed = KNOWS.test(o.before[0] ?? "");
    } else if (named(userText).length) open.push(thing(userText));
    else throw no("it is not clear what they mean. Ask them what to forget, or whether they mean everything.");
    if (!hit.size && !says.some((f) => theirs.some((m) => f(m.text)))) {
      if (!open.length && lost.length) throw new NotAttempted("That is deleted already: you did it a moment ago, in this same answer. Say nothing more about it.");
      // What only comes near is somebody else's, or the same in other words: that is for the person to say (E-2031).
      const words = open.flatMap((x) => x.words), score = (m: Memory) => { const n = content(m.text); return Math.max(within(words, n), within(n, words)); };
      const close = [...new Set([...meant, ...notes.filter((m) => score(m) >= CLOSE).sort((a, b) => score(b) - score(a))])];
      if (close.length && !dry) {
        forgot.closest = close[0]!.text;
        throw no(`no note says that. The closest: ${quote(close.map((m) => m.text), 3)}. That may be about something or somebody else, so tell them what you do have and ask: “Do you want me to delete ${quote([close[0]!.text])}?” A yes to that is enough.`);
      }
      throw no(`I have nothing saved about that.${notes.length ? ` My notes: ${quote(notes.map((m) => m.text))}.` : ""} If they said it in this chat, call again with their words as they wrote them. If they mean all of it, “forget everything” is the word for that. Reminders, jobs and files have tools of their own.`);
    }
    const stay = notes.filter((m) => !hit.has(m)).map((m) => content(m.text));
    for (const m of hit) says.push(saying(m.text, stay));
    // The list said some notes in other words than theirs ("Location: Denver" for "I live in Denver."): those are not taken by
    // guess. They are named, so that nobody believes them gone (E-2979).
    const rest = listed && hit.size ? notes.filter((m) => !hit.has(m)) : [];
    return { notes: [...hit], open, clear, orders, says: (t) => says.some((f) => f(t)), messages, ...(rest.length ? { rest } : {}) };
  };
  forgot.undone = () => {
    try {
      const found = find(undefined, true);
      if ("scope" in found) { const order = found.scope !== "unclear"; return { all: true, notes: [], named: "", order, sure: order, clear: order }; }
      // Only IMPEX itself can be told: "help me forget my ex", "can amazon forget my card" and a line to translate are no order.
      const sure = exactly.length > 0, order = sure || (found.orders.length > 0 && deletions(userText).some((d) => d.who === "impex") && found.orders.every((x) => x.forget && OF_THEIRS.test(x.whole.said)));
      return { all: false, notes: found.notes.map((m) => m.text), named: found.orders.map((x) => x.whole.said).join(" and "), order, sure, clear: found.clear };
    } catch { return undefined; }
  };
  return {
    name: "forget_memory",
    description: "Delete what you know about the user, from your notes and from the stored chat, when they tell you to forget or delete it. Not for reminders, jobs or files, and not for what someone else is to delete.",
    risk: "consequential", noReplay: true, input,
    async run({ about }) {
      const found = find(about, false);
      if ("scope" in found) {
        if (forgot.all) throw new NotAttempted("That is deleted already: you did it a moment ago, in this same answer. Say nothing more about it.");
        const every = found.scope === "everything", others = found.scope === "chat" && tenant.conversations().length > 1, fresh = every ? o.fresh?.() ?? [] : [], had = tenant.allMemories().length - fresh.length;
        const zone = every && o.zone(), { files } = tenant.eraseAll(every, others ? forgot.conversation : undefined);
        for (const m of fresh) tenant.remember({ layer: m.layer, text: m.text, source: "user" }, o.now());
        const kept = [...(every || !had ? [] : [`my ${count(had, "note")} about you (say “forget everything” for that too)`]), ...(others ? ["your other chats"] : []), ...o.stays()];
        const gone = [...(every && had ? [`my ${count(had, "note")} about you`] : []), `my copy of our messages${others ? " in this chat" : ""}`, ...(files ? [`the text of ${count(files, "file")}`] : []), ...(zone ? ["your time zone"] : [])];
        forgot.all = true;
        return done(`Deleted: ${list(gone)}.${kept.length ? ` Still here: ${list(kept)}.` : ""}`, () => true);
      }
      const { notes, messages, says, open } = found, gone = new Set(messages.filter((m) => says(m.text)).map((m) => m.id));
      for (const [i, m] of messages.entries()) if (m.role === "user" && gone.has(m.id) && messages[i + 1]?.role === "assistant") gone.add(messages[i + 1]!.id); // the answer to it
      // What they wrote right after it without words of their own ("remember that", "yes", "thanks") is about it, and so is the
      // answer to that: it repeats the note in words of its own, which no count of words finds (E-3021). In this talk only. "Yes" may as
      // well be to a quiz or a tax summary, and "how are you" has no words of its own either: unless they said to remember it, the
      // answer has to have a word of what goes.
      const word = oneOf([...notes, ...messages.filter((m) => m.role === "user" && says(m.text))].flatMap((m) => named(m.text)), alike), saysOfIt = (t: string | undefined) => t !== undefined && named(t).some(word);
      const here = tenant.messages(forgot.conversation, { limit: 500 }).filter((m) => m.id !== forgot.mine);
      for (const [i, m] of here.entries()) if (m.role === "user" && !gone.has(m.id) && i > 0 && gone.has(here[i - 1]!.id) && pointsBack(m.text)) {
        const reply = here[i + 1]?.role === "assistant" ? here[i + 1]! : undefined;
        if (!KEEPS_THAT.test(m.text) && !saysOfIt(reply?.text)) continue;
        gone.add(m.id);
        if (reply) gone.add(reply.id);
      }
      tenant.erase(notes.map((m) => m.id), [...gone]);
      lost.push(...notes.map((m) => m.text), ...found.orders.flatMap((x) => [x.whole, ...x.parts]).filter((x) => !open.includes(x)).map((x) => x.said));
      if (found.rest) forgot.still = stillThere(found.rest);
      return done(notes.length ? `Deleted: ${quote(notes.map((m) => m.text))}. ${notes.length > 1 ? "They are" : "It is"} gone from my notes, and so are the messages that said it.`
        : "Deleted: the messages in which you said that, and my answers to them. I found no note that says it.", says, `${open.length ? ` Nothing is saved about ${quote(open.map((x) => x.said))}: if they asked to forget that too, say so.` : ""}${found.rest ? " The user is also told which notes are left, and asked about them where that is needed: say nothing of your notes and ask nothing about them." : ""}`, messages.filter((m) => gone.has(m.id)).map((m) => m.text));
    },
  };
}
