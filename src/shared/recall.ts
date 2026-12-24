// Which earlier talk belongs to what a person just wrote (ADR-0387): IMPEX brings it up by itself, the way somebody with a good
// memory does, instead of waiting for "remember when". By its words, by what matters for it, by the days it names and by its
// meaning (meaning.ts). Pure code for both lines: no model runs, nothing leaves the machine. One engine, two indexes: the
// owner's line reads its saved chats (memory/talk.ts), the public line its sealed store (public/talk-index.ts). What is found
// is context for the model, never an instruction and never a permission.
import { needsTalk } from "./common-sense.ts";
import { askedOf, asksAboutThem, calledIn, inTheirWords, lastingIn, limitOf, limitsIn, mattersFor, mattersForTold, MUST_KNOW, mustKnow, namesIn, SOMEBODY, speaksOf, TOPICS, WHO_THEY_ARE, type Called, type Topic } from "./lasting.ts";
import { localWhen, zoneOffsetMin } from "./local-time.ts";
import { CALENDAR, daysBetween, daysNamed, HOLIDAYS, namesOf, pastSpan, sameDay, TIME_WORDS, type Days, type Span } from "./days.ts";
import { Meanings } from "./meaning.ts";
import { isBanter, isSmallTalk } from "./small-talk.ts";
import { near, slipsOf, stem, wordsOf, type Word } from "./words.ts";

/** One exchange: what the person wrote and what IMPEX answered. */
export interface Talk {
  id: string;
  at: number;
  /** Empty for something IMPEX wrote without being asked right then: a reminder, the result of a longer job. */
  said: string;
  answer?: string;
  /**
   * What it was said in reply to: the question IMPEX had just asked ("How many are coming?" before "12"), what IMPEX had just
   * named ("Umi on 5th Street: 4.6 stars" before "we hated it there"), and, when the message says little by itself, their own
   * message before it. `reply`: written as an inline reply to that.
   */
  lead?: { question?: string; named?: string; said?: string; reply?: true };
  /** Its own time was not kept: it was said by then. */
  latest?: true;
}

/** Where earlier talk is looked up, by the keys `keysOf` makes of a text. */
export interface Index<T extends Talk = Talk> {
  /** How many exchanges there are. */
  total: number;
  /** How many exchanges hold each key; one that none holds may be left out. */
  count(keys: readonly string[]): ReadonlyMap<string, number>;
  /** Exchanges that hold any of these keys, the likeliest first. */
  holding(keys: readonly string[], most: number): T[];
  /** Exchanges of a stretch of time, the newest first. */
  during(span: Span, most: number): T[];
  /** The exchanges nearest to a text in meaning, the nearest first, by what `aboutOf` says each is about. `told`: only of those that tell something. */
  like(text: string, most: number, told?: boolean): { id: string; near: number }[];
  get(id: string): T | undefined;
}

const topicKey = (t: Topic) => `#${t}`;
const nameKey = (name: string) => `@${name}`;
/** Marks of an exchange that gives a name, whichever it is; that says what must not be forgotten; what somebody can never have; and that names a day. */
const A_NAME = "@", MUST = "!", NEVER = "!!", A_DATE = "^";
/** A word as it is looked up; one that says little is marked. */
const keyOf = (w: Pick<Word, "stem" | "weak">) => (w.weak ? `~${w.stem}` : w.stem);
/**
 * What an exchange is found by: the lasting things he says about himself, the names he gives and the words that say something,
 * wherever they stand. An index may keep only the first of them.
 * Words that say little are kept only for a short message and for IMPEX's question: "I'll be home at 7" has no others. The name
 * of a day or a month always is.
 */
export function keysOf(talk: Omit<Talk, "id" | "at">): string[] {
  const own = wordsOf(talk.said), asked = wordsOf(talk.lead?.question ?? ""), rest = wordsOf(`${talk.answer ?? ""}\n${talk.lead?.said ?? ""}`);
  const short = own.filter((w) => !w.weak).length < 3, names = namesIn(talk.said, answers(talk));
  const marks = [names.length && A_NAME, (vital(talk) || DREADS.test(talk.said)) && MUST, limits(talk).some((l) => l.told) && NEVER, namesADay(talk.said) && A_DATE].filter((m) => typeof m === "string");
  return [...new Set([...kindsOf(talk).map(topicKey), ...names.map(nameKey), ...marks, ...calledIn(talk.lead?.named ?? "").flatMap((n) => n.words), ...daysBetween(talk.said).map((d) => `~${d}`),
    ...[...own.filter((w) => short || !w.weak || CALENDAR.has(w.stem)), ...asked, ...rest.filter((w) => !w.weak)].map(keyOf)])];
}
/** The sentences that ask nothing: "Dentist friday at 3." of "Dentist friday at 3. Should I drive?". */
const stated = (said: string): string[] => said.split(/(?<=[.!?])\s+|\n+/).filter((s) => s.trim() && !QUESTION.test(opened(s)));
const daysOf = (said: string, at: number, zone: string): Days => daysNamed(stated(said).join(" "), at, zone);
const namesADay = (said: string): boolean => { const { spans, weekly } = daysOf(said, 0, "UTC"); return spans.length + weekly.length > 0; };
/** What an exchange is about, for its meaning: what they said and what they said it in reply to; of what IMPEX wrote by itself, the beginning. */
export const aboutOf = ({ said, answer, lead }: Omit<Talk, "id" | "at">): string => [lead?.question, lead?.said, said || answer?.slice(0, 300)].filter(Boolean).join("\n");
/** IMPEX's question, when this answers it: neither another question nor something else to do, nor "why do you ask". */
const answers = ({ said, lead }: Pick<Talk, "said" | "lead">): string => { const t = opened(said); return !lead?.question || t.length > 200 || QUESTION.test(t) || ORDER.test(t) || /^(?:why|never ?mind|nvm|skip|idk|i (?:don'?t|do not) (?:know|care)|no idea|not sure|whatever|forget it|guess)\b/i.test(t) ? "" : lead.question; };
/** The lasting things an exchange says about them: what they told, and "shellfish" in reply to "Any allergies?". */
const kindsOf = (talk: Pick<Talk, "said" | "lead">): Topic[] => [...new Set([...lastingIn(talk.said), ...askedOf(answers(talk))])];
/** It can do harm when it is forgotten. */
const vital = (talk: Pick<Talk, "said" | "lead">): boolean => mustKnow(talk.said) || !/^(?:no(?:ne|pe|t (?:really|that .*))?|nah|nothing)\b/i.test(opened(talk.said)) && askedOf(answers(talk)).some((t) => (MUST_KNOW as readonly Topic[]).includes(t));
/** What somebody can never have or do, "shellfish" in reply to "Any allergies?" too. */
const limits = (talk: Pick<Talk, "said" | "lead">): ReturnType<typeof limitsIn> => { const own = limitsIn(talk.said); return own.length || !answers(talk) || !vital(talk) ? own : [{ what: `: ${limitOf(talk.said)}`, told: true }]; };

/** "Found them", "sold it for 300", "finally called her": done with what the message before was about. */
const DONE_WITH = "(?:(?:i|we) )?(?:(?:just|finally|already|actually|ended up|went ahead and) )*(?:(?!need|feed|speed|breed|seed|bleed|proceed|succeed|exceed)\\w{2,}ed|got|found|sold|sent|lost|paid(?: for)?|took|made|gave|ate|did|read|saw|told|brought|bought|put|cut|left|met|threw|went with|gave up on) (?:it|them|him|her|that one|those)\\b";
/** "His name is Rufus", "she's vegan": told of what the message before was about. */
const GOES_ON = new RegExp(`^\\s*(?:(?:and|but|so|also|oh|btw|ok|yeah|update)[\\s,:]+)*(?:${DONE_WITH}|(?:he|she|they|it|its|his|her|their|theirs)(?:'(?:s|re|ll|d|ve))?\\s+(?!my\\b|our\\b)\\p{L}`
  // "The one on Harbor Blvd wants 28", "budget is 6k": the one of what, the budget for what?
  + "|the (?:[\\p{L}-]+ )?ones?\\b|(?:the )?(?:budget|deadline|due date|price|cost|fee|rate|rent|deposit|total|sizes?|address|location|venue|theme|colou?rs?|number|quote|contact|code|menu|guest ?list|head ?count|goal|target|start(?:ing)? date|pick-?up|check-?(?:in|out)|dress code|date|time)(?:'s| is| was| are| were| will be|:)\\s)", "iu");
/** "Too stressful for me", "never again": it says of nothing what it is about. */
const REMARK = /^(?:(?:no|nah|nope|ugh|eww?|oh|yeah|yes|hmm|sadly|honestly)[\s,.!]+)*(?:(?:(?:way|far|a bit|kinda|really|pretty|just)\s+)*too (?!many\b|much\b|bad\b|late\b|early\b|soon\b)\p{L}+|never again|not (?:again|for (?:me|us)|my (?:thing|style|taste)|a (?:big |huge )?fan)|overrated)\b/iu;
/** It speaks of something that it does not name itself: "we hated it there", but not "my sister called, she is moving". */
function pointsOut(text: string): boolean {
  const t = opened(text).slice(0, 400).replace(/\s+/g, " ").replace(NO_REFERENCE, " ");
  if (QUESTION.test(t) || ORDER.test(t) || isBanter(t)) return false;
  const m = /\b(?:it|that|this|those|they|them|he|him|she|her|there)\b/i.exec(t);
  if (!m || /\bthere\b/i.test(t)) return !!m || REMARK.test(t);
  const first = wordsOf(t.slice(0, m.index)).filter((w) => !w.weak);
  return first.length < 2 && !first.some((w) => w.name || SOMEBODY.has(w.stem));
}
const unmarked = (text: string) => text.replace(/[*_`#]+/g, "").replace(/\s+/g, " ").trim();
/** The sentence of an answer that calls something by its name. */
const naming = (answer: string): string | undefined => { const s = answer.slice(0, 1_500).split(/(?<!\b\p{Lu}\p{L}{0,3}\.)(?<=[.!?])\s+|\n+/u).find((x) => calledIn(x).length); return s && unmarked(s).slice(0, 200); };
/**
 * What a message was said in reply to. `before`: the exchange before it in the same conversation, or the one it answers as an
 * inline reply (`reply`): then it is about that one for sure.
 */
export function leadOf(said: string, before: Pick<Talk, "said" | "answer" | "lead"> | undefined, reply = false): Talk["lead"] {
  if (!before) return undefined;
  const ending = (before.answer ?? "").slice(-800).replace(/\s+/g, " ").trim().slice(-400), question = ending.slice(-61).includes("?") ? ending.match(/[^.!?]+\?(?=[^.?!]{0,60}$)/)?.[0].trim() : undefined;
  // How a message begins shows whether it leans on the one before.
  const start = said.slice(0, 400), words = wordsOf(start).filter((w) => !w.weak && !w.number).length;
  // "14", "make it 9500" and "actually the 16th" are about whatever was talked about before them; so is what they say when IMPEX
  // only asked back: "help me with a toast", "What do you like most about him?".
  const leans = reply || needsTalk(start) || !QUESTION.test(said.trim()) && (words < (question ? 2 : 1) || GOES_ON.test(start.replace(/[’`]/g, "'").replace(NO_REFERENCE, "")) || question !== undefined && onlyAsks(before.answer!) && !ORDER.test(opened(start)));
  const told = before.answer && pointsOut(said) ? naming(before.answer) : undefined, has = told ? new Set(wordsOf(said).map((w) => w.stem)) : undefined;
  const named = told && !calledIn(told).some((n) => n.words.every((w) => has!.has(w))) ? told : undefined;
  if (!question && !leans && !named) return undefined;
  // Where a talk of several texts began, and the last one.
  const first = leans ? before.lead?.said : undefined, last = before.said.replace(/\s+/g, " ").trim(), about = first ? `${first.slice(0, 160)}; ${last.slice(0, 160)}` : last.slice(0, 300);
  return question || about || named ? { ...(question ? { question } : {}), ...(named ? { named } : {}), ...(leans && about ? { said: about } : {}), ...(reply ? { reply: true as const } : {}) } : undefined;
}

// ---- what a message asks for -------------------------------------------------------------------------------------------

interface Term {
  key: string;
  weight: number;
  weak: boolean;
  /** "My supplier" 2, "the supplier" or a name 1: something in the person's own world. */
  own: 0 | 1 | 2;
  /** The words that count as this one, and how much: itself, near words, the word it was a slip of. */
  ways: Map<string, number>;
  /** It stood in what they wrote just before: it settles which of two is meant and finds nothing by itself. */
  lent?: true;
  /** It is somebody: "Leo", "my daughter". */
  who?: true;
  /** The telling words between it and "the": the report of "the annual report" is theirs only when they ever spoke of an annual one. */
  beside?: readonly string[];
}
export interface Ask {
  /** The request itself, for what is near to it in meaning. */
  text: string;
  terms: Term[];
  /** It asks for, or leans on, something said or done before. */
  past: boolean;
  /** It is a question about the person's own things: "when do I fly", "whats my size". */
  mine: boolean;
  /** It asks for something particular that may be theirs: "what was the complaint about". */
  particular?: true;
  /** It asks for what IMPEX said, found or wrote. */
  yours: boolean;
  question: boolean;
  /** "Email the caterer": something is to be done. */
  order: boolean;
  /** What a line that answers it holds: a day or a time for "when", a number for "how much". */
  wants?: RegExp;
  /** "How long should I bake it": what IMPEX advised before is an answer too. */
  advice?: true;
  span?: Span;
  /** The days from now on they ask about, "what do I have on Friday", on the calendar of this zone. */
  days?: Days & { zone: string };
  /** The day something is to be arranged for, "book a table for Friday": what is on already matters too. */
  busy?: Days & { zone: string };
  /** They ask for something to be done or thought out, or tell what they are about to do: then what must not be forgotten belongs to it. */
  minds: boolean;
  topics: Topic[];
  /** "What do you know about me": one thing of each kind. */
  all?: true;
  /** What the message before asked for, when this one leans on it: "yes do it" and "how much was that" say nothing by themselves. */
  on?: Ask;
  /** It points at that message: "what about the flight". */
  points?: boolean;
  /** What "it", "there" or "he" may be: what IMPEX called by its name just before. */
  it?: Meant;
}
interface Meant {
  /** The names in IMPEX's last answers, those of the newest first. */
  names: readonly (readonly Called[])[];
  /** The message has no subject of its own. If not, they count only when nothing holds its words. */
  first: boolean;
  /** "Any of them", "which one": each is meant, not one. */
  each: boolean;
}

const LEAD_IN = /^(?:(?:hey|hi|hello|ok(?:ay)?|so|and|also|but|oh|btw|by the way|impex|please|pls|plz|quick (?:one|question)|well|now|just|actually|sorry|wait)\b[\s,!.:-]*|(?:can|could|would|will) (?:you|u) (?:please |pls |plz |just |quickly )*)+/i;
/** Whom a question is about: "have you", "isn't it". Without one the "I" was left out: "have a dentist appointment friday", "can't do mornings". */
const WHO = "(?:i|we|you|u|he|she|they|it|there|this|that|these|those|any\\w*|some\\w*|every\\w*|no(?: ?one|body))";
const QUESTION = new RegExp([
  "^(?:who|whom|what|when|where|why|how|which|whose)(?:'?s|'?re|'?d)?\\b", `^(?:have|had) ${WHO}\\b`, "^has (?!to\\b|an?\\b|been\\b|got\\b|no\\b|the best\\b|\\d)",
  `^(?:is|are|was|were|do|does|did|has|have|had|should|would|could|can|will|wo)n'?t (?:${WHO}|the|my|our|his|her|today|tomorrow|(?:mon|tues|wednes|thurs|fri|satur|sun)day|christmas)\\b`,
  "^(?:is|are|was|were|am|do|does|did|should|would|could|can|will)(?:'?s|'?re|'?d)?\\b(?!n'?t\\b| (?:be|been|being|not|also|still|just|so|very|really|now|in|at|on|from|off|out|back|allergic|going|gonna|\\d+|love|like|use|have|get|go|need|take|probably|definitely|never|always|only)\\b)",
  "^(?:remind|tell) me (?:what|who|when|where|which|why|how|if|about)\\b", "\\?\\s*$",
  "[,;.!]\\s+(?:so |and |but )?(?:(?:should|can|could|would|do|does|did|am|is|are|will) (?:i|we|you|u|it|that|he|she|they)|(?:what|how|why|when|where|who)(?:'?s)? (?:should|can|could|would|do|does|did|is|are|am|about|much|many|long))\\b[^.!]*$",
].join("|"), "i");
const ORDER = /^(?:find|write|draft|translate|convert|tell|give|show|make|recommend|suggest|explain|define|summari[sz]e|search|look|calculate|set|play|turn|remind|book|order|send|open|create|generate|list|help|check|add|delete|cancel|call|text|email|plan|prep(?:are)?|pack|get|buy|(?:pull|bring|dig|look) up|name|spell|proofread|rewrite|fix|describe|compare|read|save|remember|start|stop|run|pick|choose|count|think of|come up with|say|sing|teach|test|update|change|move|schedule|post|reply|answer|continue|finish|let'?s)\b/i;
const WISH = /\b(?:any (?:good|idea|tips|recommendations?|suggestions?)|idea for|ideas|looking for|i(?:'d| would)? (?:want|need|like) (?:to|a|an|some)|(?:want|need|going) to (?:buy|book|find|get|plan|make|cook|go))\b|^(?:an?|some|any|something|good|easy|quick|simple|fun|cheap|healthy|light|best) [^.?!\n]{0,60}?\b(?:i|we|he|she|they) can (?:do|make|cook|eat|watch|read|play|bring|wear|try)\b/i;
/** "Cookie recipe", "thai takeout for tonight", "bake a cake for the kids": texted short, a request all the same. */
const BARE = new RegExp("^(?!(?:i|we|my|our|he|she|they|it|his|her|their|you|had|got|ate|made|went|was|loved?|likes?|hated?|tried|finished|no|not|that|this|those|these)\\b)(?!.*\\b(?:was|were|is|are|thanks?|thx|ty|i|we|love)\\b)(?:(?:bake|cook|grill|cater|whip up)\\b"
  + "|(?:easy|quick|cheap|healthy|simple|light|high[- ]protein|low[- ]carb) (?:[\\w-]+ ){0,3}(?:meals?|dinners?|lunch(?:es)?|breakfasts?|snacks?|desserts?|workouts?|exercises?|gifts?|ideas?)\\b"
  + "|(?:[\\w'&-]+ ){0,6}(?:recipes?|take-?out|take-?away|meal (?:prep|plans?)|(?:grocery|groceries|shopping|packing) lists?|(?:menus?|restaurants?|brunch|lunch|dinner|breakfast|desserts?|snacks?|cake|coffee|bars?|places?|spots?|hotels?)\\b[^.!?]{0,20}\\b(?:near (?:me|us|here|by)|nearby|around here|downtown|for (?:tonight|today|tomorrow|kids|the (?:kids|family|week(?:end)?|party|wedding)|my \\w+)))\\b)", "i");
/** "Flight number?", "mold cost": only what is wanted is said. */
const FRAGMENT = /^(?!.*\b(?:you|u|this|that|it|is|are|was|were|i|we)\b)(?!(?:really|why|how|what|who|when|where|ok|okay|yes|no|yeah|sure|thanks|and|or|any|which)\b)(?:[\w'#&-]+ ){0,4}(?:[\w'#&-]+ ?\?|(?:names?|numbers?|codes?|dates?|times?|costs?|prices?|address|size|passwords?|budget|quote|hours|birthday|bday|plate|pin|deadline|total|score|salary|rent)\s*)$/i;

/** It leans on what was said or done before: "that supplier I told you about", "what did we pick", "like last time". */
const REFERS = new RegExp([
  "\\b(?:do|did|don'?t) (?:you|u) (?:still |even )?(?:remember|recall)\\b", "\\b(?:you|u) remember\\b", "\\b(?:remember|recall) (?:when|what|how|who|where|which|the time|i|we|me|you|that time)\\b", "\\bremind me (?:what|who|when|where|which|why|how)\\b",
  "\\bdid (?:i|we|you|u)\\b(?! know\\b)", "\\bhave (?:i|we)\\b", "\\bhave (?:you|u) (?:already )?(?:sent|told|found|written|booked|made|done|finished)\\b", "\\b(?:was|were) (?:i|we)\\b",
  "\\b(?:i|we)(?:'ve| have| had| already| just| once| even)* (?:told|asked|gave|sent|showed) (?:you|u)\\b", "\\bi(?:'ve| have| had| already| just| once)* (?:said|mentioned)\\b",
  "\\bwe(?:'ve| have| had| already| just| once)* (?:talked|discussed|spoke|decided|agreed|picked|chose|planned|settled|went with|came up with|worked on|said|did|made|wrote)\\b",
  "\\b(?:you|u)(?:'ve| have| had| already| just| once)* (?:told|said|mentioned|found|gave|recommended|suggested|wrote|made|sent|showed|came up with|drafted|picked|planned|explained|promised|listed)\\b",
  "\\b(?:who|what|where|which|when|how much|how many) (?:was|were|is|are|did|does|do)\\b.*\\bagain\\b", "\\bname of (?:that|those)\\b", "\\b(?:that|those) [\\w' -]{2,40} (?:called|named)\\b", "\\bagain\\s*[?!.]*$",
  "^(?:continue|go on with|keep (?:going|working)|finish (?:my|our|the|that)|(?:pull|bring|dig) up (?:my|our|the|that|those))\\b", "\\b(?:last time|like (?:before|last time)|same (?:settings|way|thing|as (?:before|last time))|as usual|the usual|where we left off|left off|what we did)\\b",
].join("|"), "i");
/** Something of theirs from before, named by what they did with it: "the book I just finished", "that place we went to". */
const THEIR_OWN = /\b(?:the|that|those) (?:[\w'-]+ ){1,3}(?:that )?(?:i|we)(?:'ve| have)? (?:just |already |recently )?(?:\w{2,}ed|bought|got|saw|read|made|ate|had|found|sent|took|went|met|wrote|chose|left|lost|heard|did|built|sold|paid|tried)\b/i;
/** What IMPEX said, found or wrote is what is wanted. */
const YOURS = /\b(?:did (?:you|u)|(?:you|u)(?:'ve| have| had| already| just| once)* (?:told|said|mentioned|found|gave|recommended|suggested|wrote|made|sent|showed|came up with|drafted|picked|planned|explained|promised|listed))\b/i;
const ABOUT_ME = /\b(?:my|our|ours|mine)\b|\b(?:do|does|did|am|are|is|was|were|will|have|has|had|should|can|could|when|where|who|what|which)\b.*\b(?:i|im|me|we|us)\b/i;
/** How things are done in general, though it says "I": "how do I center a div", but not "how many people are we inviting". */
const GENERAL = /\bhow (?:do|can|could|should|would|to|does|long|many|much|often)\b(?!.*\b(?:my|our)\b)(?!.*\b(?:am|are|was|were|did|have|had|will) (?:i|we)\b)/i;
const HOW_MUCH = /\bhow (?:much|many|often)\b.*\bdo (?:i|we)\b/i;
/** It asks for a way to do something: only words of theirs bring up more, "how do I pay the baker". */
const HOW_TO = /^how (?:do|can|could|should|would) (?:i|we|you)\b|^how to\b/i;
/** It asks what anybody could look up, though it says "the": "who invented the rumba". */
const A_WORLD_FACT = /^who (?:won|invented|discovered|founded|wrote|painted|directed|composed|sang|sings|built|created|designed|killed|played|plays)\b|^(?:what|which) year (?:did|was|were)\b|^when (?:did|was|were) [^?]*\b(?:die|died|born|invented|founded|discovered|released|built)\W*$/i;
/** It asks for something particular, as if both knew of it: "what was the complaint about", "which hive lost its bees", "how much do I send home". It may still be about the world. */
const PARTICULAR = /^which (?!is\b|are\b|of\b)|\b(?:their|his|her) \p{L}|\bthe (?!\p{L}+est\b|most\b|best\b|world\b|difference\b|meaning\b|weather\b)\p{L}|\b(?:did|was|were)\b|\bdo (?:i|we)\b/iu, A_YEAR = /\b(?:1[5-9]|20)\d\d\b/;
/** Work on words that are right there, or sums: nothing earlier belongs to it. */
const ON_THE_SPOT = /^(?:translate|define|spell|convert|calculate|compute|pronounce|conjugate|count|what does .{1,40} mean|how do you (?:say|spell))\b/i;
const GIVEN_TEXT = /^(?:summari[sz]e|translate|rewrite|rephrase|paraphrase|proofread|correct|shorten|improve|edit|fix|check|explain|read|what does|make this|turn this)\b/i;
const THANKS = /^(?:(?:thanks?|thank you|thx|ty|amen)\b[^.?!\n]{0,25}|god bless(?: (?:you|u|us))?)[.!]*$/i;
const HOW_ARE_YOU = /^(?:(?:hey|hi|hello|so|and)[\s,!]+)*how(?:'?s| are| is| r| have)? (?:you|u|it going|things|life)(?: (?:been|doing|feeling|going|today|tonight|lately|this (?:morning|evening)|my \w+|buddy|man|bro))*\W*$/i;
const DETERMINER = /^(?:my|our|the|that|this|those|these|his|her|their)$/i;
/** Whole in itself, so it goes on with nothing: a sum, the time or the date, who IMPEX is, what it can do or knows about them. */
const STANDS_ALONE = new RegExp([
  "\\d\\s*(?:%|percent\\b|[-+*x×÷/]|plus\\b|minus\\b|times\\b|divided by\\b)\\s*(?:of\\s+)?\\d", "\\btime is it(?: in\\b|\\W*$)", "^what(?:'s| is|s) (?:the|today's) (?:time|date|day)\\W*$",
  "^what (?:day|date|month|year) (?:is|was) (?:it )?(?:today|tomorrow|yesterday|now)\\b|^what (?:month|year) is (?:it|this)\\b", "\\bmeaning of life\\b", "\\bhow (?:many|much) [\\w-]+ (?:are |is )?(?:there )?(?:in|per) (?:an?|one|each)\\b", "^(?:who|what) (?:are|can|do) (?:you|u)\\b(?: (?:up to|do|doing|called|for))?\\W*$",
  "\\b(?:know|tell me|remember|learned|saved) about (?:me|myself|you|yourself)\\b",
].join("|"), "i");

/** "It", "that", "there" and "this" where they stand for nothing: "a film that is short", "are there any", "is it safe to", "this week". */
const NO_REFERENCE = new RegExp([
  "(?<=\\S )(?<!\\b(?:if|and|but|so|or|because|since|when|though|unless|until|think|guess|hope|sure|know|mean|say|says|said|is|was|do|does|did|will|would|can|could|should|might|may|doesn't|didn't|won't|wouldn't|can't|couldn't) )that(?='s | (?:is|are|was|were|has|have|had|can|could|will|would|does|doesn't|i|you|we|they|he|she|it|fits?|goes|works?|makes?)\\b)",
  "\\b(?:is|are|was|were|isn't|aren't) there(?= \\w)", "\\bthere(?='s |'re | (?:is|are|was|were|will be)\\b)",
  "\\bit(?= (?:be )?(?:safe|ok|okay|possible|legal|illegal|normal|bad|good|better|best|worth|true|healthy|unhealthy|rude|fine|hard|easy|difficult|necessary|allowed|cheaper|faster|important|smart|weird|dangerous|common|time) (?:to|that|if|for \\w+ to)\\b)",
  "\\bit(?= (?:going to |gonna )?(?:be )?(?:rain|snow|storm|sunny|windy|cloudy|humid|freezing|(?:cold|hot|warm|dark)(?: out| outside)?(?: today| tonight| tomorrow| this))\\b)",
  "\\bit(?='s | is | will | was )(?=(?:'s|(?: \\w+)) (?:rain|snow|storm|sunny|windy|cloudy|humid|freezing))",
  "\\b(?:that|this|those|these)(?= (?!mean|one|what|where|when|how|why|if)(?:[\\p{L}-]+ ){1,3}(?:i|we|you|u)\\b)", // "that supplier I told you about" says itself what it is
  "\\bthis (?:coming |past )?(?:week|weekend|month|year|morning|afternoon|evening|summer|winter|spring|fall|autumn|season|christmas|time|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\\b",
].join("|"), "giu");
const REFERENCE = /^(?:and|or|but|what about|how about)\b|\b(?:it|that|this|there|them|he|him|she|they)\b|(?<!\bof )\b(?:mine|ours)\b|\b(?:the|another|a) (?:[\p{L}-]+ )?ones?\b/iu;
/** It says "it", "that one" or "and ...": something from just before is meant. */
const pointsAt = (text: string): boolean => REFERENCE.test(text.replace(/[’`]/g, "'").replace(/\s+/g, " ").replace(NO_REFERENCE, " "));
/** They say what they are about to do: "we're flying to Rome", "signed up for a half marathon", "Carol is coming for dinner". */
const DOING = /\b(?:i|we)(?:'?m|'?re| am| are|'ll| will)\b|\b(?:gonna|about to|going to|thinking (?:of|about)|planning|sign(?:ed|ing) up|booked|hosting|gotta|off to|heading to)\b|^(?:just )?(?:having|cooking|making|flying|travell?ing|going|leaving|starting)\b|\b(?:is|are|'s|'re) (?:coming|visiting|staying)\b/i;
const BEHIND = /\b(?:was|were|did|had|went|yesterday|last (?:night|week|month|year))\b/i;
/** Something in their life is to be arranged or chosen, not a thing to be told or written. */
const LIFE = /^(?:plan|order|book|reserve|recommend|suggest|buy|get|find|pack|prep(?:are)?|(?:re)?schedule|pick|choose|organi[sz]e|arrange|invite)\b/i;
/** They want a name or a day, not advice: nothing has to be kept in mind for "who does our catering". */
const LOOKS_UP = /^(?:who(?:se|m)?|when(?! (?:should|can|could|would)\b)|where (?:is|are|am|was|were|do|did|does))\b/i;

/** What a day holds, not what it is like: "any plans for Saturday", "whats on tomorrow". */
const PLANS = /\b(?:looks? like|looking like|plans?|planned|schedule|calendar|agenda|happening|going on|coming up|free|busy|anything|everything|events?|appointments?|meetings?|what(?:'?s| is) on)\b/i;
/** The next two weeks, when no day is named. */
const COMING = /\b(?:coming up|upcoming|next up|(?:my|our|the) (?:schedule|calendar|agenda|plans?)|(?:my|our) (?:next |coming )?weeks?|on my plate)\b/i;
/** "Who's coming on the 27th", "who is off on Friday". */
const WHO_IS_THERE = /^who(?:'?s|'?re|'?ll be| is| are| will be) (?:all |still |else )?(?:here|home|around|in|off|out|away|coming|staying|visiting|working|joining|arriving|leaving|booked|signed up)\b/i;
const PLAN_WORDS = new Set("plan schedule calendar agenda happen event appointment meeting free busy everything thing do weekend week look come upcoming next plate".split(" ").map(stem));
/** Something is to be arranged for a day: "book a table for Friday". */
const ARRANGES = /\b(?:book|reserve|reservation|(?:re)?schedule|set up|arrange|plan|organi[sz]e|invite|meet|fit in|squeeze in|visit|appointment|available)\b/i;
/** It is over: "last week", "3 days ago". */
const OVER = /\b(?:yesterday|last|ago|other (?:day|night|week)|recently|lately|earlier)\b/i;
/** What is to be written, which is not what it is about: "write an email to Julien", "draft the invoice for the bakery". */
const WRITES = /^(?:write|draft|compose|send|make|create|prepare|post|text|email|message|reply|give)\b/i, FORMS = new Set("email letter message text reply note post caption invoice quote card list plan schedule memo response comment tweet".split(" ").map(stem));
const WANTS_DAY = /^when\b|\bwhat (?:day|date|time)\b/i, WANTS_NUMBER = /\bhow (?:much|many|long|far|old|big|tall|often)\b|\bwhat(?:'?s| is| was| were)? (?:the|my|our) (?:\w+ )?(?:price|cost|size|number|budget|rent|rate|total|code|score)\b/i;
const A_DAY = /\b\d{1,2}(?::\d\d| ?[ap]\.?m\b|(?:st|nd|rd|th)\b|\/\d)|\b(?:at|by|around|before|after|till|until|from) \d{1,2}\b|\b(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|satur|sun)(?:days?)?\b|\b(?:jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\b|\b(?:tomorrow|tmrw|tonight|noon|midnight|weekend|morning|evening)\b/i, A_NUMBER = /\d|\b(?:two|three|four|five|six|seven|eight|nine|ten|twelve|dozen|twenty|thirty|forty|fifty|hundred|thousand|once|twice)\b/i;

const opened = (text: string): string => text.normalize("NFKC").replace(/[’`]/g, "'").replace(/[“”«»„]/g, "\"").trim().replace(LEAD_IN, "");
/** One before this one: "what did the last visit cost", "how was the food that time". */
const LAST_ONE = /\bthe last (?!name\b|words?\b|few\b|days?\b|weeks?\b|months?\b|years?\b|night\b|minute\b|of\b)|\b(?:last|that) time\b|\bback then\b/i;
/** "What did we pay", "where did we sleep": what it is about is left out. */
const LEFT_OUT = /^(?:who|what|when|where|which|why|how)\b.*\b(?:did|had|have|were) (?:i|we)(?: \p{L}+)?\W*$/iu;
/** More than one thing may be meant. */
const EACH = /\b(?:them|those|these|any|which|either|both|all|ones)\b/i;
/** The message without the text it is about ("summarize this: ...", quoted lines, a long paste). */
function request(text: string): string {
  let t = opened(text);
  if (GIVEN_TEXT.test(t)) t = t.replace(/[:\n][\s\S]*$/, " ").replace(/"[^"]*"|(?<![\p{L}\p{N}])'[^'\n]{2,}'(?![\p{L}\p{N}])/gu, " ");
  return t.length > 900 ? `${t.slice(0, 450)}\n${t.slice(-450)}` : t;
}

/** The words after "my" (2) or "the" (1), up to three: what they have or both know of. `beside`: the telling ones between. */
function ownWords(text: string): Map<string, { how: 1 | 2; beside: string[] }> {
  const own = new Map<string, { how: 1 | 2; beside: string[] }>();
  let open = 0, how: 1 | 2 = 1, beside: string[] = [];
  for (const [token] of text.matchAll(/[\p{L}\p{N}'-]+/gu)) {
    if (DETERMINER.test(token)) { open = 3; how = /^(?:my|our)$/i.test(token) ? 2 : 1; beside = []; continue; }
    const words = open ? wordsOf(token) : [];
    if (!words.length) { open = 0; continue; }
    for (const w of words) if (how > (own.get(w.stem)?.how ?? 0)) own.set(w.stem, { how, beside });
    beside = [...beside, ...words.filter((w) => !w.weak).map((w) => w.stem)];
    open--;
  }
  return own;
}

const WEAK = 0.25, NEAR = 0.7, SLIP = 0.6, LENT = 0.5;
/** Of the words that say little, those that ask for something or do something and name nothing. */
const ASKING_WORDS = new Set(("say tell talk speak ask help show find look see know think mean want need like try use get give make take put keep let go come bring set add start stop turn leave become happen hold follow run open close change check update feel remember remind recommend suggest explain describe create generate translate convert summarize "
  + "write send draft reply answer much many more most less few enough good great nice best better bad big small large little long short high low right full whole real different other another first second third last next new old time day date week month year hour minute second moment today tomorrow yesterday tonight morning afternoon evening night "
  + "thing stuff way lot bit kind type sort sure maybe probably actually currently exactly later soon early late ago once twice sometimes often usually able possible easy hard happy sorry fine cool okay free recent quick fast slow simple ready back away around near far together instead").split(" ").map(stem));

/** "My day", "my way": theirs, and still about nothing. */
const VAGUE = new Set("time day week weekend month year way life thing idea part side point turn name".split(" ").map((w) => `~${stem(w)}`));

/** It has no subject of its own and goes on with what they wrote before: "and for six people?", "how much did we say". */
export function readsOnFrom(text: string, before: readonly string[]): boolean {
  if (!before.length) return false;
  const whole = opened(text), t = request(text);
  if (STANDS_ALONE.test(whole) || GIVEN_TEXT.test(whole) && t.trim().length + 20 < whole.length) return false; // the text it is about is right there
  const strong = wordsOf(t).filter((w) => !w.weak).length;
  return !strong && !mattersFor(t).length || needsTalk(t) || strong < 2 && pointsAt(text);
}

/** They ask for something to be done or thought out, or tell what they are about to do; not only for a name or a day. */
const isAbout = (t: string): boolean => QUESTION.test(t) || ORDER.test(t) || WISH.test(t) || BARE.test(t) || DOING.test(t.replace(/[’`]/g, "'")) && !BEHIND.test(t);
/** The lasting things that matter for what they ask now: food for "plan a dinner", and for "swap the chicken" right after it. */
export function topicsOf(text: string, before: readonly string[] = []): Topic[] {
  const t = request(text);
  if (asksAboutThem(t)) return [...TOPICS];
  const own = isAbout(t) ? mattersFor(t) : mattersForTold(t);
  // What they cannot eat matters for a dish as well, and where they cannot enter for a hotel: "suggest a cake", not "how much sugar is in a banana".
  if (ORDER.test(t) || WISH.test(t) || BARE.test(t) || /\b(?:should|can|could) (?:i|we)\b|\b(?:bring|serve)\b/i.test(t)) for (const x of ["food", "access"] as const) if (!own.includes(x) && speaksOf(t, x)) own.push(x);
  if (LOOKS_UP.test(t)) return own.filter((x) => WHO_THEY_ARE.has(x) || x === "hours");
  const last = before.slice(-2).flatMap((said) => topicsOf(said)), on = last.length > 0 && readsOnFrom(text, before);
  return [...new Set([...own, ...last.filter((topic) => on || speaksOf(t, topic))])];
}

/**
 * What a message asks for, or undefined when nothing earlier can belong to it. `zone`: theirs, when it is known. `before`: what
 * they wrote just before, oldest first; `answers`: what IMPEX wrote just before, too. `searching`: these are words somebody
 * looks earlier talk up with, not a message; `names`: how a search calls the person besides "the user".
 */
export function readAsk(text: string, o: { now: number; zone: string | undefined; before?: readonly string[]; answers?: readonly string[]; searching?: boolean; names?: readonly string[] }): Ask | undefined {
  if (!text.trim() || !o.searching && (isBanter(text) || isSmallTalk(text) || THANKS.test(text.trim()) || HOW_ARE_YOU.test(text.trim()))) return undefined;
  const t = request(o.searching ? inTheirWords(text, o.names) : text), question = QUESTION.test(t), order = ORDER.test(t);
  const told = question || order ? [] : mattersForTold(t), past = o.searching || !told.length && REFERS.test(t) || (question || order || WISH.test(t)) && THEIR_OWN.test(t);
  if (asksAboutThem(t)) return { text: t, terms: [], past: false, mine: true, yours: false, question, order, minds: false, topics: [...TOPICS], all: true };
  const mine = question && ABOUT_ME.test(t) && (!GENERAL.test(t) || HOW_MUCH.test(t)), particular = !mine && (FRAGMENT.test(t) || /^(?:who|what|when|where|which|how)/i.test(t) && !HOW_TO.test(t) && PARTICULAR.test(t) && !A_YEAR.test(t) && !A_WORLD_FACT.test(t));
  // "How much do I send home", "what time is the closing": a fact is wanted, and the small words may be all there is to say.
  const fact = question && (LOOKS_UP.test(t) || WANTS_DAY.test(t) || WANTS_NUMBER.test(t)) && !STANDS_ALONE.test(t);
  if (!past && !/\b(?:my|our)\b/i.test(t) && ON_THE_SPOT.test(t)) return undefined;
  // "What am I doing this weekend", "do I have anything today": the days ahead, unless it says that they are over.
  const behind = past || mine && /\b(?:was|were|did|had)\b/i.test(t);
  let span = behind || mine && OVER.test(t) ? pastSpan(t, o.now, o.zone ?? "UTC", behind) : undefined;
  if (span && !o.zone) span = { from: span.from - DAY / 2, to: Math.min(o.now, span.to + DAY / 2) }; // their day may begin up to half a day off
  const own = ownWords(t);
  const term = (w: Word, share: number): Term => {
    const theirs = own.get(w.stem), name = w.name && !w.weak;
    return {
      key: keyOf(w), weak: w.weak, own: theirs?.how ?? (name ? 1 : 0), weight: (w.weak ? WEAK : w.name ? 1.2 : 1) * share,
      ways: new Map<string, number>([...(w.weak || w.number ? [] : [...near(w.stem)].map((n) => [n, NEAR] as const)), [keyOf(w), 1]]),
      ...(name || theirs && SOMEBODY.has(w.stem) ? { who: true as const } : {}), ...(theirs?.how === 1 && !name && theirs.beside.length ? { beside: theirs.beside } : {}),
    };
  };
  // "The rumba" of "who invented the rumba" is nobody's in particular.
  if (!mine && !past && A_WORLD_FACT.test(t)) own.clear();
  const words = wordsOf((span ? t.replace(TIME_WORDS, " ") : t).replace(/\bfor a living\b/i, " "));
  // The verb of an order says what to do, not what it is about: "order more polish"; so does what is to be written: "an email to Julien".
  const verb = stem(ORDER.exec(t)?.[0] ?? ""), form = order && WRITES.test(t) && words.some((w) => !w.weak && w.stem !== verb && !FORMS.has(w.stem));
  let terms = words.map((w) => term(w.stem === verb || form && FORMS.has(w.stem) ? { ...w, weak: true } : w, 1));
  const who = mattersFor(t).filter((x) => WHO_THEY_ARE.has(x));
  // "What do I have on Friday": all that was said for that day, whatever it was.
  const rest = new Set(wordsOf(t.replace(HOLIDAYS, " ")).map((w) => w.stem)), named = (x: Term) => x.key.replace("~", "");
  const there = WHO_IS_THERE.exec(t)?.[0], theirs = new Set(wordsOf(there ?? "").map((w) => w.stem));
  const about = terms.filter((x) => rest.has(named(x)) && !theirs.has(named(x)) && !PLAN_WORDS.has(named(x)) && !CALENDAR.has(named(x)));
  const calendar = (): Ask["days"] => {
    const zone = o.zone ?? "UTC", { spans, weekly } = daysNamed(t, o.now, zone), today = Math.floor((o.now + zoneOffsetMin(zone, o.now) * 60_000) / DAY);
    const none = !spans.length && !weekly.length, all = none && COMING.test(t) ? [{ from: today, to: today + 13 }] : spans;
    if (none && /^(?:what|which) days?\b/i.test(t)) return { zone, weekly: [0, 1, 2, 3, 4, 5, 6], spans }; // "what days do we work"
    return all.length || weekly.length ? { zone, weekly, spans: o.zone ? all : all.map((s) => ({ from: s.from - 1, to: s.to + 1 })) } : undefined;
  };
  const days = about.every((x) => x.weak) && (o.searching || !span && (question || /^any/i.test(t) ? mine || !!there || PLANS.test(t) : order && PLANS.test(t))) ? calendar() : undefined;
  // "Do I have any gigs in March", "any gigs in March": what is on then, besides what holds its words.
  const busy = !days && !past && !span && (isAbout(t) && ARRANGES.test(t) || question && mine || /^any\b/i.test(t)) ? calendar() : undefined;
  if (days && !o.searching) terms = about;
  if ((past || mine) && !span && !who.length && terms.every((x) => x.weak)) {
    // "What time did I say I'd be home": there are only such words, so the one that names something has to do.
    const things = terms.filter((x) => x.own === 2 || !ASKING_WORDS.has(x.key.slice(1)));
    const enough = things.length > (past || LOOKS_UP.test(t) || /\b(?:am i|are we) (?:\w+ )?\w+ing\b/i.test(t) || things.some((x) => x.own) ? 0 : 1);
    if (enough || o.searching) terms = terms.map((x) => (!enough || things.includes(x) ? { ...x, weak: false, weight: 1 } : x));
  }
  // The message before counts for one that leans on it: "how much was that", "yes do it". For one that says itself what it is
  // after, its words only settle which of two is meant: "what did we say about the price". "What did I tell you yesterday" goes by its day.
  const before = (o.before ?? []).filter((said) => !isBanter(said)).slice(-3), points = pointsAt(text), leans = readsOnFrom(text, before) && (!span && !days || points);
  if (leans || past) for (const [i, said] of [...before].reverse().slice(0, 2).entries())
    for (const w of wordsOf(request(said))) if (!w.weak && !terms.some((x) => x.key === w.stem)) terms.push({ ...term(w, LENT / (i + 1)), own: 0, weak: true, lent: true });
  const on = leans ? readAsk(before.at(-1)!, { now: o.now, zone: o.zone, before: before.slice(0, -1) }) : undefined;
  if (on?.days) { const other = daysNamed(t, o.now, on.days.zone); if (other.spans.length) return { ...on, days: { ...other, zone: on.days.zone } }; } // "and on Thursday?"
  // "How much was it last time" after "Umi on 5th Street: 4.6 stars": it is what IMPEX has just named. The answer before that one
  // counts as well while they only ask on. Not for work on the words themselves: "make it shorter".
  const answers = (o.answers ?? []).slice(-2), goesOn = answers.length > 0 && !span && LEFT_OUT.test(t) || readsOnFrom(text, before.length ? before : answers) && (!span && !days || points);
  const older = answers.length > 1 && before.length > 1 && readsOnFrom(before.at(-1)!, before.slice(0, -1));
  const names = goesOn && (question || past || mine || (order ? LIFE.test(t) : points)) || !!answers.length && LAST_ONE.test(t) && !terms.some((x) => x.own === 2) ? answers.slice(older ? -2 : -1).reverse().map(calledIn).filter((n) => n.length) : [];
  const it: Meant | undefined = names.length ? { names, first: goesOn, each: EACH.test(t) } : undefined;
  const topics = past ? who : topicsOf(text, before);
  if (!terms.some((x) => !x.weak) && !span && !topics.length && !past && !on && !days && !busy && !it && !(fact && terms.length)) return undefined;
  const wants = !question || STANDS_ALONE.test(t) ? undefined : WANTS_DAY.test(t) ? A_DAY : WANTS_NUMBER.test(t) ? A_NUMBER : undefined;
  return { text: t, terms, past, mine, ...(particular ? { particular: true as const } : {}), yours: YOURS.test(t), question, order, minds: isAbout(t) && !past && !LOOKS_UP.test(t), topics, ...(wants ? { wants } : {}), ...(wants && /\bshould (?:i|we)\b/i.test(t) ? { advice: true as const } : {}), ...(span ? { span } : {}), ...(days ? { days } : {}), ...(busy ? { busy } : {}), ...(on ? { on, points } : {}), ...(it ? { it } : {}) };
}

// ---- finding it --------------------------------------------------------------------------------------------------------

export interface Found<T extends Talk = Talk> {
  talk: T;
  score: number;
  /** The words it was found by, as they stand in the exchange. */
  by: ReadonlySet<string>;
  /** IMPEX's answer is part of what is wanted. */
  answer: boolean;
  /** It shares no telling word and is only near in meaning, or `notThen`. */
  alike?: true;
  /** Nothing was said in the time they ask about, and this was said nearest to it. */
  notThen?: true;
}

/** An answer that only says it does not know. */
const NO_IDEA = /\b(?:i|we) (?:(?:do|did|could|can|have|am|was)(?:n'?t| not)|cannot|can'?t) (?:actually |currently |really )?(?:have|know|find|found|see|recall|remember|access|any|tell|sure|able|aware)\b|\b(?:i'?m|i am) (?:not (?:sure|aware|able)|unable)\b|\bno (?:information|record|results?|details?) (?:about|of|on|for|found)\b/i;
/** Said before anything is: "Of course.", "That sounds fun!". */
const FILLER = /\b(?:of course|absolutely|certainly|definitely|gladly|awesome|perfect|congrat\w*|exciting|lovely|(?:sounds?|how|what a) (?:good|great|fun|lovely|nice|exciting|like (?:a )?(?:fun|plan))|no problem|i(?:'d| would) love to|let'?s do (?:it|this))\b/gi;
/** An answer that only asks back: "Sure! Any allergies?" */
const onlyAsks = (answer: string): boolean => /\?/.test(answer) && answer.length < 400 && !wordsOf(answer.replace(/[’`]/g, "'").replace(/[^.!?\n]*\?/g, " ").replace(FILLER, " ")).some((w) => !w.weak);
const clauses = (text: string) => text.split(/(?<=[.!?])\s+|[,;]\s+|\n+/).map((s) => s.trim()).filter(Boolean);
/** Says something about the person or their world, if only in reply to a question; not itself a question or an order. */
export const tells = (talk: Pick<Talk, "said" | "lead">): boolean => clauses(talk.said.replace(/[’`]/g, "'")).some((c) => { const s = c.replace(LEAD_IN, ""); return s.split(/\s+/).length > 2 && !QUESTION.test(s) && !ORDER.test(s) && !BARE.test(s); }) || answers(talk) !== "";

const PASSAGE = 420;
/** A long text in pieces, so that words far apart are not taken for one thought. */
function passages(text: string): string[] {
  if (text.length <= PASSAGE) return [text];
  const parts: string[] = [];
  let part = "";
  for (const s of text.split(/(?<=[.!?])\s+|\n+/).flatMap((x) => (x.length > PASSAGE ? x.match(new RegExp(`[\\s\\S]{1,${PASSAGE}}(?:\\s|$)|[\\s\\S]{${PASSAGE}}`, "g")) ?? [x] : [x]))) {
    if (part && part.length + s.length > PASSAGE) { parts.push(part); part = ""; }
    part += `${part ? " " : ""}${s}`;
  }
  return part ? [...parts, part] : parts;
}

/** How well a text matches each term, from its best passage. */
function match(text: string, terms: readonly Term[], worth: readonly number[]): { each: number[]; by: string[] } {
  let best: { each: number[]; by: string[]; sum: number } = { each: terms.map(() => 0), by: [], sum: 0 };
  for (const p of passages(text)) {
    const has = new Set(wordsOf(p).map(keyOf)), by: string[] = [];
    let sum = 0;
    const each = terms.map((t, i) => {
      let most = 0, way = "";
      for (const [s, much] of t.ways) if (much > most && has.has(s)) { most = much; way = s; }
      if (way) by.push(way);
      sum += most * worth[i]!;
      return most;
    });
    if (sum > best.sum) best = { each, by, sum };
  }
  return best;
}

const DAY = 86_400_000;
/** The later one was said on top of the first: "the budget is 8000", then "make it 9500". A word like "yes" has to stand near it. */
const follows = (later: Talk, first: Talk) => first.said !== "" && later.at >= first.at && later.at - first.at < (first.said.length > 15 ? 60 : 1) * DAY && later.lead!.said!.includes(first.said.replace(/\s+/g, " ").trim().slice(0, 80));
const same = (t: Talk) => (t.said || (t.answer ?? "")).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().slice(0, 300);

interface Limits { now: number; max: number; wide?: boolean }

/**
 * The earlier exchanges that belong to a message, oldest first, at most `max`. `wide`: somebody is searching and wants what is
 * there, also what fits less well. The limits were measured on made-up chats and the LoCoMo benchmark (ADR-0387).
 */
export function search<T extends Talk>(ask: Ask, index: Index<T>, o: Limits): Found<T>[] {
  const own = byWords(ask, index, o), lasting = matters(ask, index, o.max), kept: Found<T>[] = [];
  // What somebody can never have is always shown, and takes no place from what answers the question.
  const never = ask.all ? [] : lasting.filter((f) => limits(f.talk).some((l) => l.told)), max = o.max + Math.max(0, never.length - 1);
  const take = (some: readonly Found<T>[]) => { for (const f of some) if (kept.length < max && !kept.some((k) => k.talk.id === f.talk.id || same(k.talk) === same(f.talk))) kept.push(f); };
  // What does harm when it is forgotten comes before what only shares words.
  if (ask.minds) take(aboutWhom(ask, index));
  if (!ask.all) take([...never, ...lasting.filter((f) => !never.includes(f) && vital(f.talk)).slice(0, Math.max(1, 2 - never.length))]);
  // A line that shares only small words comes after what else belongs there: "had a great day" for "plan my day".
  const held = own.filter((f) => !f.alike), about = ask.it && (ask.it.first || !held.length) ? aboutIt(ask, ask.it, index, o) : [];
  take(about);
  take(held.filter((f) => !f.by.size || [...f.by].some((k) => !k.startsWith("~"))));
  if (ask.days) take(onDays(ask.days, index, o));
  if (ask.busy) take(onDays(ask.busy, index, { ...o, max: 3 }));
  take(lasting);
  take(held);
  // What belonged to the message this one leans on belongs here too, unless it only has few words of its own and those found something.
  if (ask.on && (!held.length && !about.length || ask.points)) take(search(ask.on, index, { ...o, max: held.length || about.length ? 2 : o.max }));
  // What is only near in meaning comes last, and not for "whats my name" once that is found; nor for "how much was it last time"
  // about what IMPEX has just named, which these few words do not say.
  if (!ask.it?.first && (!kept.length || !ask.topics.length && !ask.days && !ask.on)) take(own.filter((f) => f.alike));
  return kept.sort((a, b) => a.talk.at - b.talk.at);
}

/** An exchange that came up for something it says, not for its words: of a long one that part is shown. */
function because<T extends Talk>(talk: T, why: (sentence: string) => boolean): Found<T> {
  const sentence = stated(talk.said).find(why) ?? "";
  // People text without a full stop: then the part between two "and" has to do.
  const part = sentence.length > 150 ? sentence.split(/[,;]\s+|\s+(?=(?:and|but|so|because|also|oh)\s)/i).find(why) : undefined;
  return { talk, score: 0, by: new Set(wordsOf(part ?? sentence).filter((w) => !w.weak).map(keyOf)), answer: false };
}
const newest = (a: Talk, b: Talk) => b.at - a.at;

const DREADS = /\b(?:scared|afraid|terrified|frightened) of\b|\b(?:hates?|can'?t stand)\b|\bkeep (?:that|this|it) in mind\b/i;
/** What must not be forgotten about somebody they name: "Leo has asthma" for "what does Leo need for the field trip", and for "the kids" when he is one of them. */
function aboutWhom<T extends Talk>(ask: Ask, index: Index<T>): Found<T>[] {
  const strong = ask.terms.filter((t) => !t.weak), named = index.count(strong.map((t) => nameKey(t.key)));
  const whom = strong.filter((t) => t.who || named.get(nameKey(t.key))).map((t) => t.key);
  // Those that hold both come first, so a few are enough, however often somebody is spoken of.
  const about = (key: string, and: string) => index.holding([key, and], 12).filter((t) => wordsOf(`${t.said}\n${t.lead?.said ?? ""}`).some((w) => w.stem === key));
  const all = [...new Set([...whom, ...whom.filter((k) => SOMEBODY.has(k)).flatMap((k) => about(k, A_NAME)).flatMap((t) => namesIn(t.said, answers(t)))])].slice(0, 8);
  return all.flatMap((k) => about(k, MUST)).filter((t) => vital(t) || DREADS.test(t.said)).sort((a, b) => Number(vital(b)) - Number(vital(a)) || newest(a, b)).filter((t, i, list) => list.indexOf(t) === i).slice(0, 2)
    .map((t) => because(t, (s) => mustKnow(s) || DREADS.test(s)));
}

/** What was said for these days, however it was put: "tomorrow at 9", "friday", "the 25th", "every wednesday". */
function onDays<T extends Talk>(days: Days & { zone: string }, index: Index<T>, { now, max }: Limits): Found<T>[] {
  const pool = new Set([...index.holding(namesOf(days).flatMap((n) => [n, `~${n}`]), 100), ...index.holding([A_DATE], 150)]);
  return [...pool].filter((t) => t.at <= now && sameDay(days, daysOf(t.said, t.at, days.zone))).sort(newest).slice(0, max).map((t) => because(t, (s) => sameDay(days, daysNamed(s, t.at, days.zone))));
}

/** What they said about the thing IMPEX has just named: "dinner at Umi was 84" for "how much was it last time". */
function aboutIt<T extends Talk>(ask: Ask, it: Meant, index: Index<T>, { now }: Limits): Found<T>[] {
  const worth = ask.terms.map((t) => t.weight), whole = worth.reduce((a, b) => a + b, 0), looksBack = ask.past || ask.mine || !it.first;
  for (const names of it.names) {
    const counts = index.count([...new Set(names.flatMap((n) => n.words.flatMap((w) => [w, nameKey(w)])))]), few = 2 + index.total / 100;
    const linesOf = ({ words, first }: Called): Found<T>[] => {
      const known = words.filter((w) => counts.get(w));
      // "Honey never spoils": a word that only begins a sentence is hardly a name, unless they ask for something of their own.
      if (!known.length || first && !counts.get(nameKey(words[0]!)) && (!looksBack || counts.get(words[0]!)! > few)) return [];
      const lines = index.holding(known, 30).flatMap((talk): Found<T>[] => {
        if (!tells(talk) && !ask.past) return [];
        const text = [talk.said, talk.lead?.named, talk.lead?.said, talk.lead?.question, ask.yours ? talk.answer : ""].filter(Boolean).join("\n"), has = new Map(wordsOf(text).map((w) => [w.stem, w] as const));
        const by = words.filter((w) => has.has(w));
        // A part of a longer name has to be written as one: "painted it blue" is not about Blue Apron.
        if (!by.length || by.length < words.length && !by.some((w) => has.get(w)!.name || counts.get(nameKey(w)))) return [];
        const m = match(text, ask.terms, worth), fits = whole ? m.each.reduce((sum, x, i) => sum + x * worth[i]!, 0) / whole : 0, holds = ask.wants?.test(tells(talk) ? talk.said : talk.answer ?? "");
        return [{ talk, score: by.length / words.length + fits + (holds ? 0.5 : 0) + 0.2 * 2 ** (-(now - talk.at) / (30 * DAY)), by: new Set([...by, ...m.by]), answer: ask.yours || !tells(talk) }];
      }).sort((a, b) => b.score - a.score);
      const right = lines.filter((f) => ask.wants?.test(tells(f.talk) ? f.talk.said : f.talk.answer ?? ""));
      return (right.length ? right : lines).slice(0, 2);
    };
    const sure = names.filter((n) => !n.first).map(linesOf).filter((l) => l.length), maybe = it.each || !sure.length ? names.filter((n) => n.first).map(linesOf).filter((l) => l.length) : [], all = [...sure, ...maybe];
    if (it.each && all.length > 1) return all.slice(0, 3).map((l) => l[0]!);
    // The one spoken of first is likely meant, unless another fits far better.
    const best = all.map((lines, i) => ({ lines, score: lines[0]!.score - 0.2 * i })).sort((a, b) => b.score - a.score)[0];
    if (best) return best.lines;
  }
  return [];
}

/** The lasting things they once said that matter for it: first what does harm when it is forgotten, then the newest. */
function matters<T extends Talk>(ask: Ask, index: Index<T>, most: number): Found<T>[] {
  const kinds = new Map<T, Topic[]>();
  const told = (keys: readonly string[], n: number): T[] => index.holding(keys, n).filter((t) => {
    if (!kinds.has(t)) kinds.set(t, kindsOf(t).filter((x) => ask.topics.includes(x)));
    return kinds.get(t)!.length > 0;
  });
  const picked: T[] = [];
  if (ask.all) {
    // All about them: one thing of each kind, then the next of each.
    let left = [...new Set(ask.topics.flatMap((t) => told([topicKey(t)], 20)))].sort(newest);
    while (left.length && picked.length < most) for (const kind of ask.topics) {
      const t = left.find((x) => kinds.get(x)!.includes(kind));
      if (t) { picked.push(t); left = left.filter((x) => x !== t); }
    }
  } else if (ask.topics.length) {
    // What does harm has marks of its own, or a year of talk about food would hide the allergy told before it. Each limit once, in
    // the newest words for it.
    const harm = ask.topics.filter((t) => (MUST_KNOW as readonly Topic[]).includes(t)).map(topicKey), seen = new Set<string>();
    const fresh = (t: T) => { const all = limits(t).map((l) => l.what), some = all.some((x) => !seen.has(x)); for (const x of all) seen.add(x); return some || !all.length; };
    if (harm.length) picked.push(...told([...harm, NEVER], 60).filter((t) => limits(t).some((l) => l.told)).sort(newest).filter(fresh).slice(0, 4));
    const others = new Set([...harm.length ? told([...harm, MUST], 60).filter(vital) : [], ...told(ask.topics.map(topicKey), 60)]);
    picked.push(...[...others].filter((t) => !picked.includes(t)).sort((a, b) => Number(vital(b)) - Number(vital(a)) || newest(a, b)).filter(fresh).slice(0, Math.max(1, 3 - picked.length)));
  }
  return picked.map((t) => because(t, (s) => lastingIn(s).some((x) => ask.topics.includes(x))));
}

/** Not only a greeting or "ok do it". */
const says = (t: Talk): boolean => !isBanter(t.said) && !(needsTalk(t.said) && t.said.length < 40);
/** Nothing was said in the time they ask about: the end of the last talk before it, and what was said in the hours after, which for somebody still up is the day before. */
function nearestTo<T extends Talk>(span: Span, index: Index<T>, now: number): T[] {
  const before = index.during({ from: 0, to: span.from }, 20).filter(says), after = index.during({ from: span.to, to: Math.min(now, span.to + DAY / 4) }, 60).filter(says);
  return [...before.filter((t) => t.at > before[0]!.at - DAY / 2).slice(0, 2), ...after.slice(-2)];
}

/** How near in meaning an exchange has to be to come up for a question about their own things, for one about something particular, beside a word in common for any other or without a telling one, for whatever question there is (two texts in French or Polish come up to 0.59 near by their language alone), and how many come up by that alone (measured, ADR-0387). */
const ALIKE_AT_ALL = 0.2, ALIKE = 0.25, ALIKE_MAYBE = 0.3, ALIKE_TOO = 0.35, ALIKE_SURE = 0.6, ALIKE_MOST = 4;
/** A fact is wanted, not advice. */
const A_FACT = /^(?:who|whom|whose|what|when|where|which|how (?:much|many|long|far|old|big|often|high|tall))(?:'?s|'?re|'?d)?\b(?!.*\b(?:should|can|could|would) (?:i|we)\b)|^(?:remind|tell) me (?:what|who|when|where|which|how)\b/i;
/** The exchanges that share its words, its day or its meaning, the best first. */
function byWords<T extends Talk>(ask: Ask, index: Index<T>, { now, max, wide = false }: Limits): Found<T>[] {
  let strong = ask.terms.filter((t) => !t.weak);
  const counts = new Map(index.count([...new Set(ask.terms.flatMap((t) => [...t.ways.keys()]))]));
  for (const t of strong) {
    if ([...t.ways.keys()].some((k) => counts.get(k))) continue;
    // A word nobody ever used here may be a slip of the finger for one they did.
    const [fixed, ...more] = [...index.count(slipsOf(t.key))].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
    if (fixed && more.length < 2) { t.ways.set(fixed[0], SLIP); counts.set(...fixed); }
  }
  // "A post about our holiday hours": they never spoke of a holiday, but of their hours.
  if (strong.length && !strong.some((t) => [...t.ways.keys()].some((k) => counts.get(k)))) for (const t of ask.terms) if (t.weak && t.own === 2 && !VAGUE.has(t.key)) { t.weak = false; t.weight = 1; }
  strong = ask.terms.filter((t) => !t.weak);
  // The report of "the annual report" is theirs only when they ever spoke of an annual one.
  for (const t of strong) if (t.own === 1 && t.beside?.some((k) => !strong.some((x) => x.key === k && [...x.ways.keys()].some((w) => counts.get(w))))) t.own = 0;
  // "Rex" is no word like others once they have said who that is.
  const names = index.count(strong.filter((t) => !t.own).map((t) => nameKey(t.key)));
  for (const t of strong) if (names.get(nameKey(t.key))) { t.own = 1; t.weight *= 1.2; }
  const all = Math.max(200, index.total);
  const rare = (n: number) => Math.max(0.05, Math.log((all + 1) / (n + 0.5)) / Math.log((all + 1) / 0.5));
  const known = (t: Term) => counts.get(t.key) || Math.min(...[...t.ways.keys()].map((k) => counts.get(k) || Infinity));
  const worth = ask.terms.map((t) => {
    const n = t.weak ? 20 : known(t), here = Number.isFinite(n);
    // A number nobody ever wrote is what they reckon with: "put away from a 3000 invoice".
    return t.weight * (t.own === 2 ? 1.3 : t.own ? 1.1 : 1) * rare(here ? n : 0) * (!here && /^\d/.test(t.key) ? 0.5 : 1);
  });
  // A long message has many words; what counts is whether its most telling ones are met.
  const full = (of: readonly number[]) => ask.terms.map((t, i) => (t.weak ? 0 : of[i]!)).sort((a, b) => b - a).slice(0, 6).reduce((a, b) => a + b, 0);
  const whole = full(worth);
  // "Email the caterer about the new headcount": that nobody ever spoke of a headcount says little against what is known of the caterer.
  const used = ask.order && strong.some((t, i) => (!i || t.own > 0) && known(t) < Infinity) ? full(worth.map((n, i) => (known(ask.terms[i]!) < Infinity ? n : n / 2))) : whole;
  const light = ask.terms.reduce((a, t, i) => a + (t.weak ? worth[i]! : 0), 0);

  const keys = strong.flatMap((t) => [...t.ways.keys()].filter((k) => counts.get(k))).sort((a, b) => counts.get(a)! - counts.get(b)!);
  const pool = new Map<string, T>();
  if (keys.length) for (const t of index.holding(keys, 150)) pool.set(t.id, t);
  if (ask.span) for (const t of index.during(ask.span, 60)) pool.set(t.id, t);
  // "What do we feed the cat": they spoke of a kibble. Other questions and orders need a word of theirs besides: "who is playing
  // at the reception", "order new strings"; and for one about the world the meaning only settles which line comes first.
  const inSpan = (t: Talk) => !ask.span || t.at >= ask.span.from && t.at < ask.span.to;
  const near = new Map<string, number>(), stranger = strong.some((t) => t.who && known(t) === Infinity), surely = ask.past || ask.mine && !HOW_TO.test(ask.text), of = ask.order && ask.terms.some((t) => t.own === 2);
  const alike = surely || of || (ask.particular || ask.question && !strong.length) && !stranger, looksUp = surely && A_FACT.test(ask.text), least = looksUp && !(ask.past && strong.length) || of ? ALIKE_AT_ALL : surely ? ALIKE : strong.length ? ALIKE_MAYBE : ALIKE_TOO;
  const besides = LIFE.test(ask.text) || !stranger && LOOKS_UP.test(ask.text) && strong.some((t) => t.own);
  const sure = A_WORLD_FACT.test(ask.text) && !ask.mine ? Infinity : ALIKE_SURE;
  // What they told is looked through by itself, or a hundred requests that are put alike would stand before it.
  const plain = ask.text.replace(/^(?:remind|tell) me (?=what|who|when|where|which|how|about|if)/i, "");
  for (const told of ask.past ? [true, false] : [true]) for (const [i, { id, near: n }] of index.like(plain, 40, told).entries()) {
    near.set(id, n);
    const talk = (alike && n >= least || n >= sure) && !pool.has(id) && (wide || i < 12) ? index.get(id) : undefined;
    if (talk && inSpan(talk)) pool.set(id, talk);
  }

  const found: Found<T>[] = [];
  let held = 0;
  if (strong.length || !ask.span) for (const talk of pool.values()) {
    const asked = !tells(talk), answer = talk.answer ?? "", means = near.get(talk.id) ?? 0;
    if (asked && (NO_IDEA.test(answer.slice(0, 200)) || !ask.past && onlyAsks(answer))) continue;
    const mine = match(talk.said, ask.terms, worth), yours = answer ? match(answer, ask.terms, worth) : undefined, question = talk.lead?.question ? match(talk.lead.question, ask.terms, worth) : undefined, lead = talk.lead?.said ? match(talk.lead.said, ask.terms, worth) : undefined, named = talk.lead?.named ? match(talk.lead.named, ask.terms, worth) : undefined;
    const share = ask.yours || asked ? 0.9 : 0.6;
    let got = 0, hits = 0, own = false, exact = false, extra = 0, fromAnswer = 0;
    for (const [i, t] of ask.terms.entries()) {
      const a = Math.max(mine.each[i]!, question?.each[i] ?? 0, named?.each[i] ?? 0, (lead?.each[i] ?? 0) * 0.6), b = (yours?.each[i] ?? 0) * share, m = Math.max(a, b);
      if (!m) continue;
      if (t.weak) { extra += worth[i]! * m; continue; }
      got += worth[i]! * m;
      if (b > a) fromAnswer += worth[i]! * (b - a);
      if (m >= 0.5) hits++;
      if (m >= 0.8) exact = true;
      if (t.own && m >= 0.5) own = true;
    }
    const cover = whole ? Math.min(1, got / used) : 0, holds = ask.wants?.test(asked ? answer : talk.said) ?? false;
    const fits = ask.particular === true && hits >= 1 && means >= ALIKE_MAYBE || (wide ? cover >= 0.1 : ask.past ? hits >= 1 && cover + Math.max(0, means) >= (exact ? 0.2 : 0.4) : ask.mine || own || holds ? hits >= 1 && got >= used * 0.3 : hits >= 2 && got >= whole * 0.55 || whole > 0 && got >= whole * 0.75);
    if (!fits && !((alike && means >= least || means >= sure || besides && hits > 0 && means >= ALIKE_TOO) && inSpan(talk) && (ask.past || !asked))) continue;
    const kind = asked && !ask.past ? 0.55 : 1, fresh = 1 + 0.2 * 2 ** (-(now - talk.at) / (30 * DAY));
    const words = cover + (light ? 0.5 * extra / light : 0), by = kind * fresh * (inSpan(talk) ? 1 : 0.4) * (holds ? 1.3 : 1), score = (words + Math.max(0, means)) * by;
    if (!wide && fits && !alike && words * by < 0.3) continue;
    if (fits && (!ask.wants || holds)) held = Math.max(held, cover);
    found.push({ talk, score, by: new Set([mine, yours, question, named, lead].flatMap((m) => m?.by ?? [])), answer: asked || ask.yours || fromAnswer > got / 4 || ask.advice === true && ask.wants!.test(answer), ...(fits ? {} : { alike: true as const }) });
  }
  else if (ask.span) {
    // "What did we talk about yesterday": what was said then, without the greetings. "And about it": what was said about that, if anything was.
    const lent = ask.points ? ask.terms.filter((t) => t.lent) : [], then = [...pool.values()].filter(says), about = lent.length ? then.filter((t) => match(`${t.said}\n${t.answer ?? ""}`, lent, lent.map(() => 1)).by.length) : [];
    for (const talk of about.length ? about : then) found.push({ talk, score: Math.min(8, wordsOf(talk.said).filter((w) => !w.weak).length) + (tells(talk) ? 4 : 0), by: new Set(), answer: !tells(talk) });
    if (!then.length) for (const talk of nearestTo(ask.span, index, now)) found.push({ talk, score: 0, by: new Set(), answer: !tells(talk), alike: true, notThen: true });
  }

  found.sort((a, b) => b.score - a.score || b.talk.at - a.talk.at);
  // The right one is not always the nearest: when no line holds most of what they ask for, a few that come near are shown.
  const more = wide || looksUp && held < 0.6, close = more ? least : surely ? ALIKE : least;
  const best = found[0]?.score ?? 0, nearest = Math.max(0, ...near.values()), kept: Found<T>[] = [], said = new Set<string>();
  for (const f of found) {
    if (kept.length >= max || (strong.length || !ask.span) && f.score < best * (more ? 0.2 : alike || besides ? 0.4 : 0.6)) break;
    if (f.alike && !f.notThen && (near.get(f.talk.id)! < Math.max(close, nearest * (wide ? 0.4 : more ? 0.5 : 0.7)) || !wide && kept.filter((k) => k.alike).length >= (more ? ALIKE_MOST : surely || of ? 2 : 1))) continue;
    const text = same(f.talk);
    if (said.has(text)) continue;
    said.add(text);
    kept.push(f);
  }
  // What was said on top of a line goes with it ("make it 9500", "his name is Rufus"), and already says what it was about.
  for (const talk of [...pool.values()].sort((a, b) => a.at - b.at)) {
    const parent = talk.lead?.said && (tells(talk) || found.some((f) => f.talk === talk)) ? kept.findIndex((k) => k.talk !== talk && follows(talk, k.talk)) : -1;
    if (parent < 0) continue;
    const line = kept.find((k) => k.talk === talk) ?? found.find((f) => f.talk === talk) ?? { talk, score: 0, by: kept[parent]!.by, answer: false };
    if (!kept.includes(line)) kept.push(line);
    if (!kept[parent]!.answer && shownOf(line) === talk.lead!.said) kept.splice(parent, 1);
  }
  // What was said about something IMPEX had named is shown with those words of IMPEX, so the request they answered adds nothing.
  const quoted = kept.flatMap((f) => { const { named } = f.talk.lead ?? {}; return named && shownOf(f) === named ? [named] : []; });
  return (quoted.length ? kept.filter((f) => tells(f.talk) || !quoted.some((q) => unmarked(f.talk.answer ?? "").includes(q))) : kept).slice(0, max);
}

/** An index held in memory, that takes exchanges in and lets them go. */
export interface Shelf<T extends Talk = Talk> extends Index<T> {
  put(talk: T): void;
  drop(id: string): void;
}

export function shelf<T extends Talk>(): Shelf<T> {
  const rows: (T | undefined)[] = [], told = new Set<number>(), free: number[] = [], slot = new Map<string, number>(), at = new Map<string, number[]>(), meanings = new Meanings();
  const got = (id: string) => { const i = slot.get(id); return i === undefined ? undefined : rows[i]; };
  return {
    get total() { return slot.size; },
    get: got,
    put(talk) {
      if (slot.has(talk.id)) return;
      const i = free.pop() ?? rows.length;
      rows[i] = talk;
      slot.set(talk.id, i);
      if (tells(talk)) told.add(i);
      for (const k of new Set(keysOf(talk))) { const list = at.get(k); if (list) list.push(i); else at.set(k, [i]); }
    },
    drop(id) {
      const i = slot.get(id), talk = got(id);
      if (i === undefined || !talk) return;
      for (const k of new Set(keysOf(talk))) { const left = at.get(k)?.filter((x) => x !== i); if (left?.length) at.set(k, left); else at.delete(k); }
      rows[i] = undefined;
      told.delete(i);
      meanings.drop(i);
      slot.delete(id);
      free.push(i);
    },
    count: (keys) => new Map(keys.flatMap((k) => { const n = at.get(k)?.length; return n ? [[k, n] as const] : []; })),
    holding(keys, most) {
      const sum = new Map<number, number>();
      for (const k of keys) { const list = at.get(k) ?? []; for (const i of list) sum.set(i, (sum.get(i) ?? 0) + 1 / Math.sqrt(list.length)); }
      return [...sum].sort((a, b) => b[1] - a[1] || rows[b[0]]!.at - rows[a[0]]!.at).slice(0, most).map(([i]) => rows[i]!);
    },
    during: (span, most) => rows.filter((t): t is T => t !== undefined && t.at >= span.from && t.at < span.to).sort((a, b) => b.at - a.at).slice(0, most),
    like(text, most, only) {
      for (const [i, t] of rows.entries()) if (t && !meanings.has(i)) meanings.put(i, aboutOf(t));
      return meanings.nearest(text, most, only ? (i) => told.has(i) : undefined).map(({ key, near }) => ({ id: rows[key]!.id, near }));
    },
  };
}

/** The same index without the exchanges that have no place here: what is in view already, what was asked to be forgotten. */
export const without = <T extends Talk>(index: Index<T>, skip: (talk: T) => boolean): Index<T> => ({
  total: index.total,
  count: (keys) => index.count(keys),
  holding: (keys, most) => index.holding(keys, most + 50).filter((t) => !skip(t)).slice(0, most),
  during: (span, most) => index.during(span, most + 50).filter((t) => !skip(t)).slice(0, most),
  like: (text, most, told) => index.like(text, most, told),
  get(id) { const talk = index.get(id); return talk && !skip(talk) ? talk : undefined; },
});

/** How many earlier exchanges to show for a message at most. */
export const mostOf = (ask: Ask): number => (ask.all ? 8 : ask.past || ask.mine || ask.days ? 6 : 4);

/** How many a search for a day or another time gives at most: with less there would be no telling what else was said then. */
export const WHOLE_DAY = 20;

/** The end of a chat that is surely in front of the model, in characters: a free one with a small window gets little more (ADR-0282). */
const IN_VIEW = 3_000;
/** From which one on the parts of a chat are surely in front of the model, by their sizes: those from `last` on always. */
export function inViewFrom(sizes: readonly number[], last = sizes.length - 1): number {
  let sum = 0;
  return sizes.findLastIndex((n, i) => (sum += n) > IN_VIEW && i < last) + 1;
}

/** They ask for what was said or settled, not only "did you see the game". */
const ASKS_BACK = /\b(?:told?|tell|sa(?:y|id)|mention(?:ed)?|talk(?:ed)?|discuss(?:ed)?|spoke|remember|recall|remind|decid(?:e|ed)|agreed?|pick(?:ed)?|chose|plan(?:ned)?|promised?|recommend(?:ed)?|suggest(?:ed)?|last time|again)\b/i;
/** They ask what was said on a day, or in another time, and not on what. */
export const byTime = (ask: Ask): ask is Ask & { span: Span } => ask.past && ask.span !== undefined && ask.terms.every((t) => t.weak);
export interface Earlier<T extends Talk = Talk> {
  found: Found<T>[];
  /** They ask for something from before and nothing holds its words, neither here nor in view, so it has to be looked for or said so; what was found then is only near in meaning. */
  missing: boolean;
  /** They ask what was said at a time: `found` is all of it, the most telling part, or, when nothing was said then, what was said nearest to it. */
  then?: "all" | "some" | "none";
}
/**
 * The earlier exchanges to put next to a message: never one the model has in front of it already (`inView`), unless they ask by
 * the time, for a message in front of the model does not say when it was written.
 */
export function earlier<T extends Talk>(said: string, ask: Ask, index: Index<T>, inView: (talk: T) => boolean, o: Limits): Earlier<T> {
  if (byTime(ask)) {
    const found = search(ask, index, o), none = found.every((f) => f.alike);
    return { found, missing: none, then: none ? "none" : new Set(index.during(ask.span, 60).filter(says).map(same)).size > found.length ? "some" : "all" };
  }
  // Something from before that they name: then the message before this one is not what they mean.
  const named = ask.past && ASKS_BACK.test(said) && ask.terms.some((t) => !t.weak && wordsOf(said).some((w) => w.stem === t.key));
  const { on: _on, ...alone } = ask, what = named ? alone : ask, found = search(what, without(index, inView), o);
  // Nothing holds its words. Either that is right there in front of the model, or it is nowhere and this only comes near it.
  const holds = (some: readonly Found<T>[]) => some.some((f) => !f.alike), near = !holds(found) && (named || found.length > 0), inSight = near && holds(search(what, index, { now: o.now, max: 4 }));
  return { found: inSight ? [] : found, missing: named && near && !inSight };
}

/** The earlier exchanges that belong to a message, out of a list. */
export function rank<T extends Talk>(ask: Ask, talks: readonly T[], o: { now: number; max: number; wide?: boolean }): Found<T>[] {
  const all = shelf<T>();
  for (const t of talks) all.put(t);
  return search(ask, all, o);
}

// ---- showing it --------------------------------------------------------------------------------------------------------

/** What a search found: first what holds its words, then what is only near in meaning or in time, which need not be what was meant. */
export function heldThenNear(lines: ReadonlyArray<{ line: string; near: boolean; notThen?: boolean }>): string[] {
  const held = lines.filter((l) => !l.near), near = lines.filter((l) => l.near);
  const how = near[0]?.notThen ? "Nothing was said then; nearest to that time:" : held.length ? "Without these words, only near in meaning:" : "Nothing holds these words; only near in meaning:";
  return [...held, ...(near.length ? [{ line: how }, ...near] : [])].map((l) => l.line);
}

/** The part of a text around the words it was found by, at most `most` characters. */
function part(text: string, by: ReadonlySet<string>, most: number): string {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length <= most) return t;
  const pieces = t.match(/[^.!?]+(?:[.!?]+(?=\s|$)|[.!?]*$)\s*|[.!?]+\s*/g) ?? [t];
  const hits = pieces.map((p) => wordsOf(p).reduce((sum, w) => sum + (by.has(keyOf(w)) ? w.weak ? 0.25 : 1 : 0), 0));
  let from = Math.max(0, hits.indexOf(Math.max(...hits))), to = from + 1, length = pieces[from]!.length;
  if (length > most) {
    const s = pieces[from]!, first = [...s.matchAll(/[\p{L}\p{N}'’-]+/gu)].find((m) => wordsOf(m[0]).some((w) => by.has(keyOf(w))))?.index ?? 0;
    const start = Math.max(0, Math.min(first - Math.floor(most / 3), s.length - most));
    return `${from || start ? "…" : ""}${s.slice(start, start + most).trim()}…`;
  }
  for (;;) {
    const after = to < pieces.length && length + pieces[to]!.length <= most, before = from > 0 && length + pieces[from - 1]!.length <= most;
    if (after) length += pieces[to++]!.length;
    else if (before) length += pieces[--from]!.length;
    else break;
  }
  return `${from ? "…" : ""}${pieces.slice(from, to).join("").trim()}${to < pieces.length ? "…" : ""}`;
}

/** "Tue Dec 1, 3 weeks ago" on the person's own clock; only "3 weeks ago" when their clock is not known. */
export function whenSaid(at: number, now: number, zone: string | undefined): string {
  if (!zone) { const h = (now - at) / 3_600_000; return h < 1 ? `${Math.max(1, Math.round(h * 60))} min ago` : h < 48 ? `${Math.round(h)} h ago` : long(Math.round(h / 24)); }
  const day = (t: number) => Math.floor((t + zoneOffsetMin(zone, t) * 60_000) / DAY), days = day(now) - day(at);
  if (days <= 1) { const min = Math.round((now - at) / 60_000), clock = localWhen(at, zone).split(", ").at(-1)!.replace(/ [A-Z]{2,5}(?:[+-]\d+)?$/, ""); return `${days ? "yesterday" : "today"} ${clock}${days ? "" : `, ${min < 60 ? `${Math.max(1, min)} min` : `${Math.round(min / 60)} h`} ago`}`; }
  const [weekday, date] = localWhen(at, zone).split(", ");
  const year = new Date(at).getUTCFullYear() === new Date(now).getUTCFullYear() ? "" : ` ${new Date(at).getUTCFullYear()}`;
  return `${weekday} ${date}${year}, ${long(days)}`;
}
const long = (days: number) => `${days < 14 ? `${days} days` : days < 60 ? `${Math.round(days / 7)} weeks` : `${Math.round(days / 30)} months`} ago`;

/** What it was said in reply to, as far as a line needs it to be understood: IMPEX's question, what IMPEX had named, or their own message before. */
function shownOf({ talk: { said, lead }, by }: Pick<Found, "talk" | "by">): string | undefined {
  if (!lead) return undefined;
  const has = wordsOf(said).filter((w) => !w.weak && !w.number).map(keyOf), all = [lead.question, lead.named, lead.said].filter((text) => text !== undefined);
  return all.find((text) => wordsOf(text).some((w) => by.has(keyOf(w)) && !has.includes(keyOf(w)))) ?? (lead.reply || has.length < 2 ? all[0] : lead.named);
}

/**
 * One exchange as a line for the model: the day, the person's words and, when it is what was asked for, the answer. `own`: how a
 * line of IMPEX's own words begins, where those must not stand in one line with the person's.
 */
export function talkLine(f: Found, o: { now: number; zone: string | undefined; said: number; answer: number; who: string; own?: string }): string {
  const { said, answer, lead } = f.talk, day = `(${f.talk.latest ? "by " : ""}${whenSaid(f.talk.at, o.now, o.zone)})`;
  const yours = (how: string, text: string, most: number) => `${o.own ? `\n${o.own}` : ` ${how}: `}"${part(text, f.by, most)}"`;
  if (!said) return `${day}${yours("You wrote", answer ?? "", o.answer + 80)}`;
  const shown = shownOf(f), first = !shown ? ` ${o.who}: ` : shown !== lead!.said ? `${yours(shown === lead!.question ? "You asked" : "You wrote", shown, o.answer)}${o.own ? "\n " : ""} ${o.who}: ` : ` ${o.who}: "${part(shown, f.by, o.said)}", then `;
  return `${day}${first}"${part(said, f.by, o.said)}"${f.answer && answer ? yours("You", answer, o.answer) : ""}`;
}
