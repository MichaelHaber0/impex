// Is a message about an iPhone shortcut (Apple's Shortcuts app), and does it ask for one to be made (ADR-0384)? One answer for
// both lines: which tools to offer, what counts as finished, and that "a shortcut that texts Mom" is no order to text her now.

import { RELATIVE } from "./build.ts";

/** Apple's own words: nothing else is meant by them. */
const APPLE = /\bicloud\.com\/shortcuts\/|\bdescribe a shortcut\b|\b(?:siri|apple|i ?phone|ipad|ios)(?:['’]s)? (?:\w+ )?(?:short ?cuts?|automations?)\b|\bshort ?cuts? app\b|\.shortcut\b/i;
/** A shortcut of another kind: on a keyboard, on a desktop, or a quicker way. */
const OTHER = /\b(?:key ?board|desktop|windows|taskbar|start menu|excel|sheets|word|vim|vs ?code|photoshop|figma|gmail|terminal|editor|browser|command line|hot ?key)(?:['’]s)? short ?cuts?\b|\bshort ?cut keys?\b|\b(?:tak(?:e|es|en|ing)|took|cut(?:ting)?|no) (?:a |any |the )?short ?cuts\b|\btak(?:e|ing) a short ?cut\b|\bshort ?cuts? (?:for|on|to|in) (?:my |the |a |this )?(?:desktop|taskbar|start menu|folder|windows|pc|computer|laptop|key ?board)\b/i;
const WORD = /\bshort ?cuts?\b/i;
/** What Apple calls them in German, Spanish, French, Italian and Portuguese, but not those on a keyboard. */
const ABROAD = "\\b(?:kurzbefehle?n?|atajos?|raccourcis?|atalhos?|comand[oi] rapid[oi])\\b(?! (?:(?:de|del|do|da|des|du) )?(?:teclado|clavier|tastiera|tastatur))";
const SAID_ABROAD = new RegExp(ABROAD, "i");
const MAKE_ABROAD = new RegExp(`\\b(?:mach(?:e|en|st)?|erstell(?:e|en|st)?|bau(?:e|en|st)?|schreib(?:e|en)?|brauche|m[öo]chte|will|haz(?:me)?|hacer(?:me)?|crea(?:r|me|mi|re)?|cr[ée]+(?:e[rz]?)?(?:[- ]moi)?|quiero|necesito|fais(?:[- ]moi)?|faire|veux|voudrais|fai|fammi|voglio|vorrei|faz(?:er)?|faça|cri[ae]r?|quero|preciso)\\b.{0,40}?${ABROAD}`, "i");
/** The phone doing something by itself, without the word: "make my iPhone read me the weather every morning". An alarm is its own thing. */
const PHONE = "\\b(?:my |the |your )?(?:i ?phone|phone|ipad)\\b";
const AUTOMATION = new RegExp(`${PHONE}.{0,80}\\bautomations?\\b|\\bautomations?\\b.{0,40}\\b(?:on|for) ${PHONE}`, "i");
const BY_ITSELF = new RegExp(`\\b(?:make|have|get|set(?: up)?|want|let) ${PHONE} (?!.{0,60}\\b(?:alarm|timer|ring|wake)).{0,100}\\b(?:when(?:ever)?|every (?:day|morning|evening|night|time|hour|week\\w*)|each (?:day|morning|evening|night|time)|as soon as|automatically|by itself|on its own)\\b`, "i");

/** What starts or does it is something only a phone has: "an automation for when I get home", "when I get home …, make that automation". */
const PHONE_ONLY = "\\b(?:i (?:get (?:home|to|in(?:to)?|out|back|off|up|there)|leave|arrive|come (?:home|back)|reach|plug|unplug|connect|wake|say|tap|go to (?:bed|sleep)|(?:stop|dismiss|turn off) (?:my |the )?alarm)|battery|charger|charging|car ?play|low power|sunset|sunrise|nfc|airplane mode|(?:car|my) blue ?tooth|blue ?tooth connects|(?:turn|switch)(?:s|es)? (?:on|off) (?:my |the )?(?:wi-?fi|blue ?tooth))\\b";
/** What such a one does is the phone's: it texts his boss, plays a list, turns something on. A customer is no friend of the phone. */
const PHONE_DOES = new RegExp(`\\bautomations?\\b (?:that|which|to) (?:will |can )?(?:(?:texts?|calls?|messages?|facetimes?|rings?) (?:(?:my|our) (?:\\w+ )?(?:${RELATIVE})|mom|mum|dad|grandma|grandpa)\\b(?! (?:orders?|invoices?|tickets?))|plays? (?:my|a|an|the|some) (?:[\\w'’-]+ ){0,3}(?:playlist|music|song|podcast|radio)\\b|(?:turns?|switch(?:es)?|puts?|sets?) (?:on |off )?(?:(?:my|the) )?(?:phone |i ?phone )?(?:do not disturb|dnd|dark mode|silent mode|focus|low power|airplane mode|wi-?fi|blue ?tooth|flashlight|alarm|brightness|volume)\\b)`, "i");
const OF_A_PHONE = new RegExp(`\\bautomations?\\b.{0,80}${PHONE_ONLY}|${PHONE_ONLY}.{0,200}\\b(?:that|this|it|an?) (?:[\\w'’-]+ )?automations?\\b`, "i");
/**
 * An order for the moment something happens to their phone: "text my wife when I leave work", "when I get home turn on wifi".
 * Nobody but the phone knows that moment. "When I get home I'll call her" is no order, and a reminder is IMPEX's own.
 */
const MOMENT = `\\b(?:when(?:ever)?|every ?time|each time|as soon as|once)\\s+(?:[\\w'’%-]+\\s+){0,3}?${PHONE_ONLY}`;
const BESIDES = "(?:(?!\\b(?:i|i['’](?:ll|m|d|ve)|we|you|he|she|they|it|who|what|how|should|must|have to|need|remind\\w*|forget|remember|let me|help)\\b)[^.!?\\n]){0,80}?";
const POLITE = "(?:(?:please|pls|plz|hey|hi|ok(?:ay)?|then|also|and|just|automatically|auto|(?:can|could|would|will) (?:you|u)|(?:have|make|let|i want|i['’]d like) (?:my (?:i ?)?phone|it|you)(?: to)?)[\\s,]+)*";
const PHONE_ACT = `(?:(?:text|call|message|facetime|ring) (?:(?:my|our) (?:\\w+ )?(?:${RELATIVE})|mom|mum|dad|grandma|grandpa)\\b|(?:turn|switch) (?:(?:on|off)\\b|(?:[\\w'’-]+ ){1,4}?(?:on|off)\\b)|(?:play|open|start) \\w|(?:set|put) (?:on )?(?:my|the) (?:phone|i ?phone|volume|brightness|ringer|focus|playlist)\\b|(?:mute|silence) (?:my|the) \\w)`;
const THEN_DO = [new RegExp(`^\\W*${POLITE}${MOMENT}${BESIDES}[\\s,]+${POLITE}${PHONE_ACT}`, "i"), new RegExp(`^\\W*${POLITE}${PHONE_ACT}${BESIDES}${MOMENT}`, "i")];
/** Said of a thing that happens at such a moment: "log my mood when I get home, make it automatic". */
const BY_IT_ALONE = /\bmake (?:it|that|this) (?:run |happen )?automatic(?:ally)?\b|\bautomate (?:it|that|this)\b/i, AT_A_MOMENT = new RegExp(MOMENT, "i");
const DAILY = /\b(?:every|each) (?:(?:single|week|other) ?)?(?:day|morning|noon|afternoon|evening|night|hour|weekday|week|month|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b|\bdaily\b|\bon (?:weekdays|weekends)\b/i;
/** The wish names a moment or a time at which it is to run without them. "When I tap it" and "when I say good morning" are neither. */
export const runsByItself = (wish: string): boolean => DAILY.test(wish) || BY_IT_ALONE.test(wish) || AT_A_MOMENT.test(wish.replace(/\bwhen(?:ever)? i (?:say|tap)\b/gi, ""));
const A_COMPUTER = /\b(?:pc|computer|laptop|desktop|server|monitor|vpn)\b/i;
const atAMoment = (text: string): boolean => !A_COMPUTER.test(text) && (THEN_DO.some((r) => r.test(text)) || (BY_IT_ALONE.test(text) && AT_A_MOMENT.test(text)));

const TO_SIRI = /\bsiri\b.{0,80}\b(?:when(?:ever)?|if|(?:each|every) time) i say\b/i;

export function aboutShortcuts(message: string): boolean {
  const text = message.slice(0, 2_000);
  return APPLE.test(text) || (WORD.test(text) && !OTHER.test(text)) || [SAID_ABROAD, AUTOMATION, BY_ITSELF, OF_A_PHONE, PHONE_DOES, TO_SIRI].some((r) => r.test(text)) || atAMoment(text);
}

const MAKE = "(?:build|make|create|generate|write|design|develop|give|set up|put together|come up with|prepare|need|want|get|send|do)";
// The thing made is the shortcut itself: not "a list of shortcut ideas", "a tweet about my shortcut".
const BETWEEN = "(?:\\s+(?!(?:about|for|of|to|with|on|in|from|that|this|these|those|which|and|or|by|names?|list|tweet|post|note|reminder|email|message|picture|image|icon|description)\\b)[\\w'’-]+){0,6}?";
const THING = "\\s+(?:short ?cuts?|automations?)\\b(?!\\s+(?:ideas?|names?|descriptions?|icons?|app|faster|shorter|better|tips?)\\b)";
const ASKS = new RegExp(`\\b${MAKE}\\b${BETWEEN}${THING}|^\\W*(?:an?|one|the)\\s+(?:[\\w'’-]+\\s+){0,3}short ?cut\\s+(?:that|to|for|which|where|when)\\b|^\\W*(?:siri |i ?phone )?short ?cut (?:that|to|for|which|when)\\b(?! (?:copy\\w*|past\\w+|undo|redo|select all|new tab)\\b)|\\b(?:into|as) (?:an? )?(?:\\w+ ){0,2}short ?cut\\b`, "i");
/** What it is to do was said before: "…, make that a shortcut", "can you build that automation for me". Not "make that shortcut shorter". */
const THAT = /\b(?:build|make|create|generate|write|design|program|set ?up) (?:me )?(?:that|this|it|the|these|those) (?:into )?(?:an? )?(?:[\w'’-]+ )?(?:short ?cuts?|automations?)\b(?=\W*$|\s*[.!,;:?]|\s+(?:for|on|in|please|pls|now|and|so|thanks?|thx)\b)/i;
/** The same message says when or what: a new one, whatever was made before it. */
const SAID_FIRST = /(?:^|[\s,.;])(?:when(?:ever)?|every(?:day| \w+)|each \w+|as soon as|if|at \d[\d:]*(?: ?[ap]\.?m\.?)?)\s.{8,}?\b(?:that|this|it) (?:an? )?(?:[\w'’-]+ )?(?:short ?cuts?|automations?)\b/is;
/** "How do I make one?" and "what does it do?" ask about one; "can you make one" asks for it. */
const QUESTION = /^\W*(?:how|what|why|which|where|who|is|are|does|do|did|should)\b/i;

/** Whether somebody wants a shortcut made now. */
export function asksForShortcut(message: string): boolean {
  const text = message.slice(0, 2_000);
  if (!aboutShortcuts(text) || QUESTION.test(text)) return false;
  return [ASKS, THAT, BY_ITSELF, TO_SIRI, MAKE_ABROAD].some((r) => r.test(text)) || atAMoment(text);
}

/** What a wish is made of before it says what the shortcut is for, and words that do not say it either. */
const SAYS_NOTHING = /\b(?:please|pls|plz|thanks?|can|could|would|will|you|u|i|me|us|we|my|your|the|an?|some|any|one|two|new|another|custom|own|cool|nice|good|great|useful|helpful|simple|quick|handy|little|make|made|build|create|write|give|get|set|up|want|need|like|love|to|have|do|it|that|this|for|with|of|on|in|and|or|so|hey|hi|hello|impex|siri|apple|i ?phones?|ipads?|ios|phones?|apps?|short ?cuts?|automations?|now|today|help|how|is|are|there|way|possible|able|know|if|just|really|something|anything|first|yourself|work|home|school|life|business|fun)\b/gi;
/** "Make me a shortcut", "can you make iPhone shortcuts?": then a question back is the right answer. */
export function saysNotWhat(message: string): boolean {
  const text = message.slice(0, 2_000);
  if (!aboutShortcuts(text)) return false; // the answer to a question, or a thing that happens at a moment
  return SAID_ABROAD.test(text) ? text.trim().split(/\s+/).length <= 4 : !/\p{L}{2}/u.test(text.replace(SAYS_NOTHING, " "));
}

/** "When I leave work, text my wife, make that a shortcut", "make this shortcut: ask who, then …": the one in the message, not one made before. */
export function describesIt(message: string): boolean {
  const text = message.slice(0, 2_000);
  return THAT.test(text) && (SAID_FIRST.test(text) || /\b(?:short ?cut|automation)\s*:\s*\S/i.test(text)) && asksForShortcut(text);
}
/** "Can you build that automation?": which one it is stands in the messages before. */
export const wantsThatOne = (message: string): boolean => THAT.test(message.slice(0, 2_000)) && !QUESTION.test(message);
