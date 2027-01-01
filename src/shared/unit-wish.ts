// A wish about units in his own words (E-2911): "always Celsius", "from now on metric, never miles". Said for good it stands in
// every conversation and is held against every answer, so a wrong yes costs him every answer that follows, and a no costs nothing:
// the model reads the message itself in any case. So every clause that names a unit has to be a wish from its first word to its
// last. "I read Fahrenheit 451 last week", "I need the metric that shows how we do", "my oven is Fahrenheit only" and "always show
// Celsius in the app" each hold a word more, and say nothing about his answers. Pure text rules, no file, no model.
import type { Scope } from "./preference-reader.ts";

export const CELSIUS_WORD = String.raw`(?:cel[cs]ius|centigrade)`, FAHRENHEIT_WORD = String.raw`f(?:ah|a)rh?en?h(?:ei|ie|e)(?:gh)?t`; // as people spell them: celcius, farenheit
/** One value: who wants Celsius and miles says so in a note of his own. `both`: always the two side by side; `either`: an earlier wish is lifted. */
export type UnitWish = "metric" | "imperial" | "celsius" | "fahrenheit" | "both" | "either";

/**
 * Something that is made for somebody, or that shows units itself. What is said of units or of form beside it ("Build me a weather app.
 * Always show Celsius.", "write a bio, never use bullets") is about that thing, not about how he is answered.
 */
const THING = String.raw`(?:apps?|applications?|web\s?sites?|sites?|web\s?pages?|pages?|home\s?pages?|widgets?|dashboards?|(?:chat)?bots?|scripts?|programs?|plug-?ins?|extensions?|games?|apis?|databases?|prompts?|code|functions?|spreadsheets?|sheets?|tables?|charts?|graphs?|slides?|decks?|presentations?|pdfs?|docs?|documents?|reports?|essays?|articles?|papers?|blogs?|posts?|tweets?|captions?|bios?|newsletters?|e-?mails?|letters?|listings?|ads?|flyers?|posters?|signs?|labels?|menus?|brochures?|leaflets?|manuals?|handbooks?|guides?|polic(?:y|ies)|contracts?|forms?|surveys?|quiz(?:zes)?|tests?|lessons?|worksheets?|templates?|stor(?:y|ies)|poems?|speech(?:es)?|videos?|descriptions?|translations?|proposals?|resumes?|cvs?|readmes?|invitations?|cards?|products?|shops?|stores?|thermostats?|sensors?|displays?|screens?)`;
const MAKE = String.raw`(?:build|make|creat|writ|draft|design|cod|develop|generat|prepar|translat|rewrit|summari[sz]|proofread|compos|print|edit|updat|redesign|add|put|set|change|mak|fill\s+in|work(?:ing)?\s+on)(?:e|es|ing|ting|ten)?`;
const FOR_A_THING = new RegExp(
  String.raw`\b${MAKE}\b[^.?!\n]{0,80}?\b${THING}\b|\b(?:in|on|for|inside|within|into|of|to)\s+(?:my|the|our|this|that|these|a|an|his|her|their|every|each|all)\s+(?:[\w-]+\s+){0,2}?${THING}\b|^\W*(?:[\w-]+\s+){0,2}?${THING}\s*:|\b(?:need|want)\s+(?:an?|some|the|my)\s+(?:[\w-]+\s+){0,4}?${THING}\b|`
  + String.raw`^\W*(?:(?:please|hey|hi|ok|okay|can\s+you|could\s+you|IMPEX)[\s,]+)*(?:translate|rewrite|rephrase|summari[sz]e|proofread|caption|draft|write|compose|(?:reply|respond|answer)\s+to)\b`, "i");
/** Words that reach past the thing at hand, whatever it is: "always" and "never" do not ("the app should always ..."). */
const LASTING = String.raw`(?:from\s+now\s+on|going\s+forward|(?:in|for)\s+(?:the\s+|all\s+)?future|from\s+(?:today|here|this\s+(?:point|day|moment))(?:\s+(?:on|onwards?|forward|out))?|starting\s+(?:now|today)|moving\s+forward|henceforth|as\s+of\s+(?:now|today)|(?:in\s+|for\s+)?(?:all|every|each|any)\s+(?:of\s+)?(?:your\s+|our\s+|my\s+|future\s+)*(?:answers?|repl(?:y|ies)|responses?|chats?|conversations?|questions?))`;
const OPENS_LASTING = new RegExp(String.raw`^\W*(?:(?:please|hey|hi|ok(?:ay)?|so|and|IMPEX)[\s,]+)*${LASTING}\b`, "i");
const SAYS_LASTING = new RegExp(String.raw`\b${LASTING}\b`, "i");

/** The message orders a thing, or speaks of one: what it says of form or units holds for that, unless it says "from now on". */
export const aboutAThing = (text: string): boolean => FOR_A_THING.test(text);
export const saysLasting = (text: string): boolean => SAYS_LASTING.test(text);

// Each unit word as one sign, so that the rules below need one spelling: a scale (Ⓒ Ⓕ), a system (Ⓜ Ⓤ), single units of one (ⓚ ⓝ), and
// ⓟ for the words that may be something else (pounds of money, cups of tea). Ⓑ: both sides. Ⓧ: a mixture there is no value for.
const SIGNS: Array<[RegExp, string]> = [
  [new RegExp(String.raw`(?:\bdegrees?\s+)?\b${CELSIUS_WORD}\b|°\s?C\b|℃|\bdegrees?\s+C\b`, "gi"), "Ⓒ"],
  [new RegExp(String.raw`(?:\bdegrees?\s+)?\b${FAHRENHEIT_WORD}\b|°\s?F\b|℉|\bdegrees?\s+F\b`, "gi"), "Ⓕ"],
  [/\bboth\s+(?:of\s+(?:them|the)\s+)?(?:units?|systems?|scales?|measurements?)(?:\s+systems?)?\b/gi, "Ⓑ"],
  [/\b(?:the\s+)?metric\s+(?:units?|system|measurements?|measures?|values?)\b|\bmetric\b/gi, "Ⓜ"],
  [/\b(?:the\s+)?(?:imperial(?:\s*\/\s*US)?|(?<!\b(?:give|tell|show|send|let|for|to|help|between|of)\s)US(?:\s+customary)?|U\.S\.|American|customary)\s+(?:units?|system|measurements?|measures?|values?)\b|\bimperial\b/gi, "Ⓤ"],
  [/\b(?:miles?|mph|feet|foot|inch(?:es)?|yards?)\b/gi, "ⓝ"],
  [/\b(?:pounds?|lbs?|ounces?|oz|gallons?|pints?|cups?)\b/gi, "ⓟ"],
  [/\b(?:km\/h|kph|kms?|kilomet(?:er|re)s?|kgs?|kilograms?|kilos?|cms?|centimet(?:er|re)s?|met(?:er|re)s?|millimet(?:er|re)s?|mm|millilit(?:er|re)s?|ml|lit(?:er|re)s?|grams?)\b/gi, "ⓚ"],
];
const signed = (text: string): string => SIGNS.reduce((t, [word, sign]) => t.replace(word, sign), text);
const METRIC_SIDE = "ⒸⓂⓚ", sameSide = (a: string, b: string) => METRIC_SIDE.includes(a) === METRIC_SIDE.includes(b), ANY = "[ⒸⒻⓂⓊⓚⓝⓟⒷⓍ]";
const JOINT = String.raw`(?:\s*(?:,\s*(?:and|or|nor|plus)?|\/|&|\+|\band\b|\bor\b|\bnor\b|\bplus\b|\balong\s+with\b|\btogether\s+with\b|\bas\s+well\s+as\b|\bwith\b)\s*)`;
/** "miles, feet or Fahrenheit" is one side, "Celsius and Fahrenheit" both, "Celsius and miles" has no value. "Stop giving me Fahrenheit, Celsius only" is no list. */
function joined(list: string): string {
  const signs = [...list].filter((c) => /[ⒸⒻⓂⓊⓚⓝⓟⒷⓍ]/.test(c)), has = (s: string) => signs.includes(s);
  const left = signs.filter((c) => METRIC_SIDE.includes(c)).length;
  if (signs.length === 2 && left === 1 && /^.\s*,\s*.$/.test(list)) return list;
  if (has("Ⓑ")) return "Ⓑ";
  if (left && left < signs.length) return (has("Ⓒ") && has("Ⓕ")) || (has("Ⓜ") && has("Ⓤ")) || (has("ⓚ") && has("ⓝ")) ? "Ⓑ" : "Ⓧ";
  if (left) return has("Ⓜ") || (has("Ⓒ") && has("ⓚ")) ? "Ⓜ" : signs[0]!;
  return has("Ⓤ") || (has("Ⓕ") && signs.some((c) => c !== "Ⓕ")) ? "Ⓤ" : has("ⓝ") ? "ⓝ" : signs[0]!;
}

const WHAT = String.raw`(?:temperatures?|temps?|weather|forecasts?|units?|measurements?|measures?|distances?|weights?|heights?|lengths?|speeds?|sizes?|volumes?|quantities|amounts?|values?|numbers?|figures?|conversions?|everything|anything|answers?|repl(?:y|ies)|responses?|results?)`;
const ANY_OF = String.raw`(?:(?:all|the|my|any|your|every|each|of|these|those|future)\s+)*`, STUFF = String.raw`(?:\s+(?:stuff|things?|units?|values?))?`, WHATS = `${ANY_OF}${WHAT}${STUFF}`;
/** Behind "for" or "when I ask about" it has to be in every answer: "always Celsius for the weather" leaves his oven out. */
const ALL = `${ANY_OF}(?!(?:weather|forecasts?)\\b)${WHAT}${STUFF}`;
/** What may stand in front of such a wish, and what behind it. */
const LEAD = new RegExp(String.raw`^(?:(?:please|pls|plz|kindly|hey|hi|hello|yo|bro|dude|ok(?:ay)?|so|and|but|also|well|hmm|ugh|oh|just|now|again|still|really|honestly|actually|seriously|maybe|perhaps|btw|by\s+the\s+way|fyi|(?:new|one|quick|another)\s+(?:more\s+)?(?:thing|note|change|rule|request)|go\s+ahead(?:\s+and)?|try\s+to|start|IMPEX|always|only|for\s+(?:now|me)|with\s+me|${LASTING}|in\s+general|generally|by\s+default|as\s+a\s+rule|this\s+time|(?:can|could|would|will)\s+(?:you|u)|you\s+(?:should|must|need\s+to|have\s+to)|make\s+sure(?:\s+(?:to|you|that))*|remember(?:\s+(?:to|that))?|(?:for|when\s+it\s+comes\s+to|regarding|about)\s+${ALL}|for\s+(?:the\s+(?:last|\w+th)\s+time|real|\w+'s\s+sake)|it\s+would\s+help(?:\s+a\s+lot)?\s+if\s+you|I'd\s+(?:like|love|prefer|rather|appreciate)(?:\s+(?:you|it\s+if\s+you|if\s+you))?(?:\s+to)?|I\s+(?:only\s+|just\s+|really\s+)?(?:want|need|prefer)(?:\s+you)?(?:\s+to)?|as\s+I\s+said|like\s+I\s+said|I\s+(?:said|told\s+you|asked\s+you)(?:\s+to)?)(?![\w'])[\s,:]*)*$`, "i");
const TAIL = new RegExp(String.raw`^(?:[\s,]*(?:please|pls|plz|thanks|thank\s+you|ok(?:ay)?|${LASTING}|always|only|forever|ever(?:\s+again)?|again|back|instead|in\s+general|generally|by\s+default|as\s+a\s+rule|this\s+time|for\s+now|(?:just\s+)?this\s+once|right\s+now|now|for\s+(?:this\s+(?:one|answer|reply|question|chat|conversation)|me|${ALL})|with\s+me|to\s+me|from\s+you|(?:when(?:ever)?|any\s*time|(?:each|every)\s+time)\s+(?:you|I)\s+(?:answer|reply|respond|write|talk|ask|tell|give|show|mention|send|use|say)(?:\s+(?:to\s+)?(?:me|you))?(?:\s+(?:something|anything|a\s+question|things|(?:(?:about|for)\s+)?(?:an?\s+)?${ALL}))?|in\s+(?:your\s+|the\s+|all\s+|any\s+|future\s+)*(?:answers?|repl(?:y|ies)|responses?|messages?)|every\s+(?:single\s+)?time|each\s+time|all\s+the\s+time|at\s+all|any\s*more|any\s+longer|no\s+exceptions|if\s+(?:possible|you\s+(?:can|could|don't\s+mind|want|like)|(?:it|that)'s\s+(?:ok(?:ay)?|possible|fine))|side\s+by\s+side|too|after\s+all|btw|by\s+the\s+way|IMPEX|man|bro|dude|lol|(?:because|since|cuz|as\s+I|even\s+if|even\s+for|unless\s+(?:(?:I|you're|otherwise)\s+)*(?:say|tell|told|ask(?:ed)?\s+(?:you|to|otherwise|(?:for|in)\s+[ⒸⒻⓂⓊⓚⓝⓟⒷ])|request|specif(?:y|ied)|stated?|noted))(?![\w']).*)(?![\w']))*[\s,.!?]*$`, "i");

const MINE = "([ⒸⒻⓂⓊⒷ])", ONLY = String.raw`(?:\s+(?:only|alone|exclusively|values?|numbers?))?`, JUST = String.raw`(?:(?:only|just|always|exclusively)\s+)*`;
const GIVE = String.raw`(?:give|gave|giving|show|tell|send|report|write|quote|list|state|display|express|provide|answer|reply|respond|talk|do|have|put|convert|includ(?:e|ed|ing)|keep|set|switch|change)`;
/** A wish for one unit, whole: what it says of `MINE` is how he is answered. */
const WISHES = [
  String.raw`${JUST}(?:use|used|using|stick\s+(?:to|with)|go\s+with|stay\s+(?:in|with)|default\s+to|(?:switch|go|revert)\s+(?:back\s+)?to(?:\s+(?:using|giving))?|change\s+to|speak|do|want|(?:${GIVE})(?:\s+(?:me|us))?)\s+${JUST}${MINE}${ONLY}(?:\s+(?:for|with|on)\s+${ALL})?`,
  String.raw`${JUST}${GIVE}\s+(?:me\s+|us\s+)?(?:${WHATS}\s+)?${JUST}(?:in|to|with|using)\s+${JUST}${MINE}${ONLY}`,
  String.raw`(?:(?:can|could|would|will)\s+)?${WHATS}\s+(?:${LASTING}\s+)?(?:(?:should|must|has\s+to|have\s+to|needs?\s+to|can|could)\s+${JUST}(?:be(?:\s+(?:written|given|shown|stated|expressed))?|come|stay|use|show|give|have|contain)\s+|(?:be|come)\s+)?${JUST}(?:in\s+|as\s+|to\s+)?${JUST}${MINE}${ONLY}`,
  String.raw`only\s+(?:in\s+)?${MINE}`, String.raw`(?:in\s+)?${MINE}\s+(?:only|exclusively)`, String.raw`(?:I\s+want|I(?:'d|\s+would)\s+(?:like|prefer|rather\s+have))\s+${JUST}${MINE}${ONLY}`,
  String.raw`${MINE}\s+${WHATS}`,
  String.raw`(?:make|keep|do)\s+(?:it|everything)\s+${JUST}(?:in\s+)?${MINE}${ONLY}`,
];
/** He says it of himself: "I use metric", "I only understand Celsius", "my unit is Celsius". */
const HIMSELF = [
  String.raw`I\s+(?:always\s+|only\s+|just\s+|mostly\s+)?(?:use|prefer|think\s+in|work\s+in|go\s+by|speak)\s+${JUST}${MINE}${ONLY}`,
  String.raw`I\s+(?:only|just)\s+(?:know|understand|read|get|speak|do|want|need)\s+${MINE}`, String.raw`I\s+(?:know|understand|read|get|speak)\s+(?:only\s+|just\s+)${MINE}`,
  String.raw`my\s+(?:preferred\s+|default\s+|own\s+)?(?:units?|preference|default)\s+(?:is|are)\s+${MINE}`, String.raw`${MINE}\s+(?:is|are)\s+(?:my\s+(?:preferred\s+|default\s+)?(?:units?|scale|preference|default|system)|what\s+I\s+(?:use|prefer|know|understand)|(?:correct|right|better|best|easier)\s+for\s+me)`,
];
const THEIRS = "([ⒸⒻⓂⓊⓝⓟⓚ])";
/** What he wants no more of. Behind a wish in the same breath ("Celsius instead of Fahrenheit") and as a clause of its own. */
const INSTEAD = String.raw`(?:not|never|no|instead\s+of|rather\s+than|over|without)\s+(?:in\s+|use\s+|any\s+)*${THEIRS}`;
const NOT = String.raw`(?:(?:never(?:\s+ever)?|don't(?:\s+ever)?|do\s+not|stop|quit|avoid|no\s+more|no|not|without|I\s+never\s+want|I\s+(?:really\s+|honestly\s+|absolutely\s+)?(?:hate|can't\s+stand|don't\s+(?:want|need|understand|know|get|use))|I\s+can't\s+(?:read|stand|use))\s+(?:(?:use|using|give|giving|show|showing|send|sending|tell|telling|me|us|answer|answering|reply|replying|with|in|to\s+see|see|any|the|${WHATS})\s+)*?)${THEIRS}(?:\s+(?:values?|units?|numbers?|stuff|temperatures?))?`;
/** An earlier wish goes, where another unit is allowed ("you can use Fahrenheit again") or the one he had asked for is to end ("no longer Celsius only", "forget the metric rule"). */
const SIGN = "[ⒸⒻⓂⓊⓚⓝⒷ]", AGAIN = String.raw`(?:\s+(?:again|too|also|as\s+well|now|after\s+all|if\s+you\s+(?:like|want)|whenever(?:\s+you\s+(?:need|like|want)(?:\s+(?:it|them|to))?)?|(?:if|when(?:ever)?|where(?:ver)?)\s+(?:it|that)(?:'s|\s+is)?\s+(?:fits?|makes?\s+(?:more\s+)?sense|helps?|works?|easier|better|useful|needed|clearer)(?:\s+(?:better|best))?|alongside\s+${SIGN}))*`;
const ALLOWS = [
  String.raw`(?:(?:you|u)(?:\s+(?:can|may|could)|(?:'re|\s+are)\s+allowed\s+to)(?:\s+also)?|(?:it's|it\s+is|its)\s+(?:ok(?:ay)?|fine|alright)(?:\s+for\s+you)?\s+to|feel\s+free\s+to|I\s+don't\s+mind\s+if\s+you)\s+(?:use|give\s+me|show\s+me|go\s+back\s+to)\s+(?:the\s+)?${SIGN}${AGAIN}`,
  String.raw`(?:use|go\s+back\s+to)\s+${SIGN}\s+(?:again|too|as\s+well)${AGAIN}`,
  String.raw`${SIGN}(?:'s|\s+is|\s+are)?\s+(?:ok(?:ay)?|fine|alright)(?:\s+(?:with|for|by)\s+me)?${AGAIN}`, String.raw`I\s+don't\s+mind\s+${SIGN}`,
];
const ENDS = [
  String.raw`(?:forget|drop|cancel|undo|remove|lift|ignore|never\s?mind|scrap)\s+(?:about\s+)?(?:the\s+|my\s+|that\s+|what\s+I\s+said\s+about\s+)?${SIGN}(?:[\s-]+only)?(?:\s+(?:rule|thing|wish|preference|setting|part|bit|restriction))?`,
  String.raw`(?:no\s+longer|not|no\s+more|no\s+need\s+(?:for|to\s+stick\s+to)|stop\s+(?:using|with|giving\s+me)|don't\s+(?:use|give\s+me|do|worry\s+about)|I\s+(?:no\s+longer|don't)\s+(?:want|need))\s+(?:only\s+${SIGN}|just\s+${SIGN}|${SIGN}[\s-]+only)`,
  String.raw`(?:you|u)\s+don't\s+(?:have|need)\s+to\s+(?:use|stick\s+to|give\s+me)\s+(?:only\s+)?${SIGN}(?:[\s-]+only)?`, String.raw`I\s+don't\s+(?:care\s+about|need)\s+${SIGN}`,
];
/** What he had asked for, spoken of as a thing: "the Celsius only rule", "my request for metric", "what I said about Celsius", "the one unit thing". */
const KIND = String.raw`(?:units?|measurements?|scales?|systems?)`, UNITS = String.raw`(?:(?:units?|measurements?)(?:\s+systems?)?)`, ONE_UNIT = String.raw`(?:one|a\s+single|single|the\s+same)[\s-]+${KIND}(?:\s+systems?)?`;
const SETTING = String.raw`(?:rules?|settings?|preferences?|restrictions?|limitations?|polic(?:y|ies)|lock(?:down)?|thing)`, ORDER = String.raw`(?:${SETTING}|things|stuff|mode|requests?|orders?|instructions?|messages?|wish(?:es)?|limits?|experiment|phase|part|bit|business)`;
const ITS = String.raw`(?:(?:the|my|that|this|your|whole|entire|earlier|old|previous|last|silly|stupid|dumb)\s+)*`, ONLY_X = String.raw`(?:(?:only|just)[\s-]+(?:using\s+)?${SIGN}|${SIGN}[\s-]+only)`;
const WHEN_SAID = String.raw`(?:\s+(?:from|I\s+(?:gave|sent|said|texted|set|asked\s+for|told\s+you))(?:\s+(?:you|earlier|before|yesterday|last\s+\w+|the\s+other\s+day|(?:a|some)\s+(?:few\s+)?\w+\s+ago))+)?`;
const RULE = new RegExp(String.raw`(?<![\w'])(?:${ITS}(?:${ONLY_X}|(?:no[\s-]+)?${SIGN})(?:[\s-]+${ORDER})+|${ITS}${ONLY_X}|${ITS}(?:(?:(?:only|just)[\s-]+)?${ONE_UNIT}(?:[\s-]+only)?(?:\s+for\s+good)?[\s-]+${ORDER}|${UNITS}[\s-]+${SETTING})`
  + String.raw`|${ITS}${ORDER}\s+(?:for|about|on|of|to\s+(?:(?:only|just|always)\s+)?(?:use|stick\s+to|go\s+with|answer\s+in))\s+(?:(?:only|just|using|always)\s+)*(?:${SIGN}|${ONE_UNIT})(?:[\s-]+only)?`
  + String.raw`|(?:what|everything|all)\s+I\s+(?:said|told\s+you|asked\s+for)\s+(?:(?:before|b4|earlier|yesterday|last\s+\w+)\s+)?(?:(?:about|on)\s+)?(?:(?:only|just|using|wanting|the)\s+)*${SIGN}(?:[\s-]+only)?(?:[\s-]+${ORDER})?)${WHEN_SAID}(?![\w'])`, "gi");
/** That thing as one sign for the side it was for: Ⓖ metric, Ⓗ US, Ⓡ not said ("the unit rule", "the Fahrenheit restriction"). "The no Fahrenheit rule" was for Celsius. */
const ruled = (clause: string): string => clause.replace(RULE, (words) => {
  const sign = new RegExp(SIGN).exec(words)?.[0];
  if (sign === "Ⓑ") return words;
  return !sign || /\b(?:restrictions?|said|told)\b/i.test(words) ? "Ⓡ" : METRIC_SIDE.includes(sign) !== new RegExp(String.raw`\bno[\s-]+${SIGN}`, "i").test(words) ? "Ⓖ" : "Ⓗ";
});
const THE_RULE = "[ⒼⒽⓇ]", IT = String.raw`(?:${THE_RULE}|${ITS}${SIGN})`, WANTING = String.raw`(?:ask|want|insist|set|tell|choos|pick|request|demand|go|stick|switch|limit|say|us)\w*`, FOR_IT = String.raw`(?:(?:for|on|to|you|it|about|use|in|with|us|me|everything|myself|only|just)\s+)*`;
const BAD = String.raw`(?:(?:just|really|clearly|honestly|probably|obviously|actually|such|an?|my|total|big|huge|complete|very|so|too|pretty|kind\s+of|kinda)\s+)*(?:mistake|(?:bad|dumb|stupid|silly|terrible|awful|horrible)(?:\s+(?:idea|call|choice|move))?)`;
/**
 * He takes it back, in everyday words. Like a wish, the clause has to say so from its first word to its last: a word of it somewhere is no
 * word against the wish ("the Celsius rule was not a mistake"). What is missed here is left to the model, whose note ends the wish too (noteOnWish).
 */
const TAKEN_BACK = [
  // "drop the Celsius rule", "turn the unit restriction off", "stop forcing Celsius on me"
  String.raw`(?:(?:forget|ignore|never\s?mind|nvm)(?:\s+(?:about|on))?|drop|cancel|undo|remove|lift|scrap|scratch|ditch|lose|revert|reverse|end|withdraw|revoke|disable|disregard|delete|get\s+rid\s+of|do\s+away\s+with|give\s+up(?:\s+on)?|take\s+(?:back|off)|(?:turn|switch)\s+off|(?:stop|quit)(?:\s+(?:with|using|doing|it\s+with|giving\s+me|sticking\s+to|insisting\s+on))?|enough\s+(?:of|with)|no\s+(?:more|need\s+for)|(?:done|finished)\s+with)\s+${THE_RULE}`,
  String.raw`(?:turn|switch|take)\s+${THE_RULE}\s+(?:off|back)`, String.raw`(?:stop|quit)\s+(?:(?:forcing|pushing)\s+${IT}(?:\s+on\s+(?:me|us))?|(?:forcing|limiting|converting|changing|putting|switching|turning)\s+(?:(?:me|us|it|things|everything|all)\s+)?(?:in|into|to)\s+${IT}|insisting\s+on\s+${IT}|(?:using|sticking\s+to)\s+(?:only|just)\s+${ONE_UNIT})`,
  // "I take it back", "I regret asking for it", "I was wrong about it", "I'm done with it", "I no longer want it"
  String.raw`I(?:'m|'ve)?\s+(?:(?:am|have|hereby|now|officially|just)\s+)*(?:(?:tak(?:e|ing|en)|took)\s+back|withdr(?:aw|ew|awn|awing)|rescind(?:ed|ing)?|retract(?:ed|ing)?|revok(?:e|ed|ing)|cancel(?:l?ed|l?ing)?|drop(?:ped|ping)?|lift(?:ed|ing)|scrap(?:ped|ping)?|revers(?:e|ed|ing)|giv(?:e|ing|en)\s+up(?:\s+on)?|remov(?:ed|ing)|end(?:ed|ing))\s+${IT}`, String.raw`I(?:'m)?\s+(?:take|taking)\s+${IT}\s+back`,
  String.raw`I\s+(?:(?:really|honestly|now|kinda|kind\s+of|deeply|totally)\s+)*regret\s+(?:(?:ever\s+)?${WANTING}\s+${FOR_IT})?(?:${IT}|${ONE_UNIT})`, String.raw`I\s+(?:should(?:n't|\s+not|\s+never)\s+have|never\s+should\s+have|wish\s+I\s+(?:hadn't|had\s+never))\s+(?:${WANTING}|told|said|gone|chosen|stuck)\s+${FOR_IT}(?:${IT}|${ONE_UNIT})`,
  String.raw`I(?:'m|\s+am|\s+was)\s+(?:(?:so|totally|completely)\s+)*wrong\s+(?:(?:about|on|with)\s+${THE_RULE}|(?:(?:about|on)\s+|to\s+)${WANTING}\s+${FOR_IT}${IT})`, String.raw`I(?:'ve|\s+have)?\s+(?:just\s+)?changed\s+my\s+mind\s+(?:about|on)\s+(?:${THE_RULE}|${WANTING}\s+${FOR_IT}${IT})`,
  String.raw`I(?:'m|\s+am)\s+(?:(?:so|really|just|all|totally|officially|kinda)\s+)*(?:(?:done|finished|through)\s+with|(?:sick|tired)(?:\s+and\s+tired)?\s+of|over)\s+(?:(?:using|having|getting|seeing)\s+(?:everything\s+in\s+)?)?${IT}`, String.raw`I\s+(?:no\s+longer|don't|never)\s+(?:(?:really|even|actually)\s+)?(?:want(?:ed)?|need|asked\s+for)\s+(?:${THE_RULE}|everything\s+in\s+${IT})`,
  String.raw`(?:you|u)\s+(?:no\s+longer|don't)\s+(?:have|need)\s+to\s+(?:use|stick\s+to|give\s+me|answer\s+in|(?:keep|put|convert)\s+everything\s+(?:in|to|into))\s+${IT}`, String.raw`no\s+need\s+to\s+(?:keep|put|convert|have)\s+everything\s+(?:in|to|into)\s+${IT}`,
  // "the Celsius rule was a mistake", "the metric thing is over"
  String.raw`(?:I\s+(?:think|guess|admit)\s+(?:that\s+)?)?(?:${WANTING}\s+${FOR_IT})?${IT}\s+(?:was|were|is|has\s+been)\s+${BAD}`, String.raw`it\s+was\s+${BAD}\s+to\s+${WANTING}\s+${FOR_IT}${IT}`,
  String.raw`${THE_RULE}\s+(?:(?:is\s+)?(?:(?:now|officially)\s+)?(?:over|off|void|dead|history|cancell?ed|rescinded|revoked|lifted|withdrawn)(?!\s+again)|is\s+(?:(?:now|officially)\s+)?(?:done|finished|outdated|obsolete|no\s+longer\s+(?:needed|necessary|valid|helpful|useful|practical))|has\s+been\s+(?:cancell?ed|rescinded|revoked|lifted|withdrawn)|(?:was|is)\s+(?:only\s+|just\s+)?temporary|no\s+longer\s+(?:appl(?:y|ies)|holds?|stands?|counts?|matters?)|doesn't\s+(?:apply|hold|stand|count|matter)\s+any\s?more|(?:can|should|must|has\s+to|needs\s+to)\s+(?:go|end|stop))`,
  // no unit named: "go back to normal units", "you can mix units again", "use whatever unit fits", "any unit is fine"
  String.raw`(?:(?:go|switch|change|revert|turn|put|move)\s+(?:(?:it|things|everything)\s+)?(?:back\s+)?|back\s+)to\s+(?:(?:the|using)\s+)*(?:normal|regular|mixed|default)\s+${UNITS}`, String.raw`(?:(?:(?:you|u)\s+(?:can|may)|feel\s+free\s+to|(?:it's\s+)?(?:ok(?:ay)?|fine)\s+to|I\s+don't\s+mind\s+if\s+you)\s+mix\s+(?:up\s+)?(?:the\s+|your\s+)?${UNITS}|mix\s+(?:up\s+)?(?:the\s+|your\s+)?${UNITS}\s+again)(?:\s+(?:like|as)\s+before)?`,
  String.raw`(?:go\s+back\s+to\s+)?(?:use|using|give\s+me|show\s+me|go\s+with|pick|choose)\s+(?:whatever|whichever|any|mixed|(?:normal|regular)(?=.*\bagain\b)(?:\s+mixed)?)\s+${UNITS}(?:\s+(?:(?:that|you)\s+)?(?:fits?|works?|makes?\s+(?:the\s+most\s+)?sense|like|want|prefer|is\s+(?:easiest|best|common|normal))(?:\s+best)?(?:\s+for\s+(?:each\s+thing|the\s+(?:context|situation|task|question)))?)?`, String.raw`(?:any|either|mixed|all|whatever)\s+${UNITS}\s+(?:is|are|works?)(?:\s+(?:ok(?:ay)?|fine|good|allowed|alright))?(?:\s+(?:with|for|by)\s+me)?${AGAIN}`, String.raw`I\s+don't\s+(?:care|mind)\s+(?:about\s+(?:the\s+)?${UNITS}|(?:which|what)\s+${UNITS}(?:\s+you\s+use)?)`,
];
/** The other unit may come again, in more words than above. */
const WELCOME = [
  String.raw`(?:(?:you|u)(?:\s+(?:can|may|could)|(?:'re|\s+are)\s+(?:allowed|free|welcome)\s+to)(?:\s+(?:also|now|just|totally|start))*|(?:it's\s+|it\s+is\s+)?(?:now\s+)?(?:ok(?:ay)?|fine|alright)(?:\s+(?:now|again|for\s+you))*\s+to|feel\s+free\s+to|I\s+don't\s+mind\s+if\s+you)\s+(?:use|using|go\s+(?:back\s+to(?:\s+using)?|with)|give\s+me|show\s+me|say|write|include|add|answer\s+in|mix\s+in|throw\s+in|switch\s+(?:back\s+)?to)\s+(?:the\s+)?${SIGN}${AGAIN}`,
  String.raw`${SIGN}(?:'s|\s+is|\s+are)?\s+(?:(?:now|also|totally|perfectly|all)\s+)*(?:ok(?:ay)?|fine|alright|good|allowed|welcome|acceptable|back\s+(?:on\s+the\s+(?:table|menu)|in\s+play))(?:\s+(?:with|for|by)\s+me)?${AGAIN}`, String.raw`bring\s+(?:back\s+${SIGN}|${SIGN}\s+back)`,
  String.raw`(?:I(?:'m|\s+am)?\s+)?(?:now\s+)?(?:accepts?|(?:fine|ok(?:ay)?|good|happy)\s+with)\s+${SIGN}${AGAIN}`,
];
const oneOf = (parts: readonly string[]) => new RegExp(String.raw`(?:${parts.join("|")})(?![\w'])`, "i");
const WISH = new RegExp(String.raw`(?<![\w'])(?:${WISHES.join("|")})(?:\s+(?:and\s+|but\s+)?${INSTEAD})?(?![\w'])`, "i"), SELF = new RegExp(String.raw`(?<![\w'])(?:${HIMSELF.join("|")})(?:\s+(?:and\s+|but\s+)?${INSTEAD})?(?![\w'])`, "i");
const BARE = new RegExp(String.raw`(?<![\w'])(?:in\s+)?${MINE}(?:\s+${INSTEAD})?(?![\w'])`, "i"), NO = new RegExp(String.raw`(?<![\w'])${NOT}(?![\w'])`, "i"), ALLOW = new RegExp(String.raw`(?<![\w'])${oneOf(ALLOWS).source}`, "i"), END = new RegExp(String.raw`(?<![\w'])${oneOf(ENDS).source}`, "i");
const BACK = new RegExp(String.raw`(?<![\w'])${oneOf(TAKEN_BACK).source}`, "i"), COMES = new RegExp(String.raw`(?<![\w'])${oneOf(WELCOME).source}`, "i");
/** In front of a take-back more may stand than in front of a wish: "can we ...", "you can now ...", "let's ...". */
const MAY_LEAD = new RegExp(String.raw`${LEAD.source.slice(0, -1)}(?:(?:(?:can|could)\s+we|(?:you|u|we)\s+(?:can|may|should)|let's|sorry|alright|ye(?:ah|h|s|p)|nah|k|change\s+of\s+plans?|new\s+plan|correction|update|good\s+news|heads[\s-]?up|(?:just\s+)?so\s+you\s+know|quick\s+(?:one|note|update)|apologies|my\s+bad|turns\s+out|on\s+second\s+thought)(?![\w'])[\s,]*(?:(?:please|pls|now|just|also)\s+)*)?$`, "i");

const VALUE: Record<string, UnitWish> = { "Ⓒ": "celsius", "Ⓕ": "fahrenheit", "Ⓜ": "metric", "Ⓤ": "imperial", "Ⓑ": "both" };
/** What a "no" to one side asks for. Miles alone are no temperature, kilometres neither: they say nothing by themselves. */
const OTHER: Record<string, UnitWish> = { "Ⓒ": "fahrenheit", "Ⓕ": "celsius", "Ⓜ": "imperial", "Ⓤ": "metric" };
const STANDING = new RegExp(String.raw`\b(?:${LASTING}|always|every\s+(?:single\s+)?time|each\s+time|by\s+default|as\s+a\s+rule|permanently|forever|ever\s+again|in\s+general|generally)\b`, "i");
const ONCE = /\b(?:this\s+time|for\s+now|just\s+this\s+once|this\s+once|for\s+this\s+(?:one|answer|reply|task|question|chat|conversation)|right\s+now|in\s+a\s+(?:hurry|rush))\b/i;
/** A clause about himself or the reason, and a word of thanks: they belong to the wish. */
const BESIDE = /^(?:(?:thanks?|thank\s+you|ty|ok(?:ay)?|cool|great|sorry|please|lol|cheers|yes|no|yeah)\b.*|(?:because|since|cuz)\b.*|(?:I'm|I\s+am|we're|I\s+(?:live|grew\s+up|come|was\s+born))\b.*|I\s+(?:can't|don't|never)\s+(?:read|understand|know|get)\s+(?:it|them|that|those)\b.*|I\s+(?:keep|changed|take)\b.*)$/i;
const ORDERS_POLITELY = new RegExp(String.raw`\b(?:can|could|would|will)\s+(?:you|u|${WHATS})\b`, "i");
const ASKS_HIM = /^\W*(?:(?:so|and|but|hey|hi|ok|btw)[\s,]+)*(?:what|whats|what's|how|why|when|where|who|which|is|are|was|were|does|do|did|has|have|should|convert|translate|tell\s+me|calculate)\b/i;

// Whose word it is. "My teacher said, always use metric" and "NASA's rule: always metric" are somebody else's, "tell Bob: from now on use
// Celsius" is to be passed on, "for baking, Fahrenheit only" and "always metric, but miles for roads" hold for one thing. Behind a colon
// anything can stand in front (a name, a sign, a title), so there only a label of his own ("one thing:", "I said it twice:") keeps it his.
const POLITE = String.raw`^\W*(?:(?:please|pls|hey|hi|ok(?:ay)?|so|and|but|also|now|then|oh|well|btw|just|IMPEX|(?:can|could|would|will)\s+you|go(?:\s+and)?)[\s,]+)*`;
const SAID = String.raw`(?:sa(?:id|ys|ying)|t(?:old|ells|elling)|ask(?:s|ed|ing)|wr(?:ote|ites|itten|iting)|replied|taught|teaches|(?:suggest|recommend|insist|instruct|mention|remind|warn|explain|preach)(?:s|ed|ing)|(?:demand|order|claim|text|e-?mail|post|messag|stat)ed|(?:advis|announc)(?:es|ed|ing)|(?:will|would|can|used\s+to)\s+(?:always\s+)?(?:say|tell|advise|recommend|insist))`;
const TO_IMPEX = String.raw`(?:you|u|IMPEX|for|to|that|it|this|about|again|before|already|twice|once|not|nicely|(?:so\s+)?many|an?\s+(?:hundred|thousand|million)|\d+|two|three)\b|${ANY}`;
const RULE_OF = String.raw`(?:rules?|orders?|notes?|advice|polic(?:y|ies)|motto|slogan|instructions?|recommendations?|guidelines?|laws?|standards?|tips?|words|wish(?:es)?|requests?)`;
const THEIR_WORD = new RegExp([
  String.raw`(?<!^\W*|\b(?:I|we|you|your\s+(?:\w+\s+)?(?:answer|reply|response|message))(?:'\w+)?\s+(?:[\w']+\s+){0,3}?)\b${SAID}\b`, String.raw`^\W*${SAID}\b(?!\s+(?:${TO_IMPEX}))`, // "he said", and "came by and said"; not "I said", "told you"
  String.raw`\b(?:they|people|everyone|everybody|(?:the|my|our|his|her|their|some|most|many)\s+(?:[\w-]+\s+)?[\w-]+s|(?:doctor|teacher|expert|scientist|parent|manual|guideline|instruction)s)\s+(?:(?:always|all|usually|often|just)\s+)?(?:say|tell|ask|write|recommend|suggest|advise|insist|teach|claim|demand)\b`,
  String.raw`\b(?:I|we)(?:'\w+)?\s+(?:[\w']+\s+){0,3}?(?:t(?:ell|old|elling)|ask(?:ed|ing)?|remind(?:ed|ing)?|text(?:ed|ing)?|e-?mail(?:ed|ing)?|messag(?:e|ed|ing)|warn(?:ed|ing)?|advis(?:e|ed|ing)|(?:sa(?:id|y|ying)|wr(?:ote|ite|iting)|repl(?:y|ied)|explain(?:ed)?)\s+to|wr(?:ote|ite|iting)\s+on)\s+(?!${TO_IMPEX})\S`, // "I told my brother"
  String.raw`\b(?:I(?:'m|'ve\s+been|\s+(?:was|got|have\s+been))|we(?:'re|'ve\s+been|\s+(?:are|were|got|have\s+been)))\s+(?:\w+\s+){0,2}?(?:told|asked|taught|advised|instructed|ordered|reminded|warned)\b`,
  String.raw`\b(?:according\s+to|per\s+(?:my|our|the|his|her|their|company)(?!\s+(?:last|previous|earlier|first|request|message|note|preferences?|settings?)\b)|in\s+the\s+words\s+of)\b`, String.raw`(?<!\b(?:it|that|here|there|what|let))'s\s+(?:[\w-]+\s+){0,2}?${RULE_OF}\b`, String.raw`\b(?:his|her|their|company|house|lab|school|class|team|club|office|kitchen|family|safety|exam)\s+${RULE_OF}\b`,
  String.raw`\b${RULE_OF}\s+(?:of|from|for|at|in|by)\s+(?!${ALL}|the\s+future\b)(?:the|my|our|his|her|their)\b`,
].join("|"), "i");
const TO_PASS_ON = new RegExp(String.raw`${POLITE}(?:(?:tell|text|message|dm|ping|e-?mail|mail|remind|inform|notify|warn|teach|ask)\s+(?!(?:me|us|you|IMPEX)\b)|let\s+(?!(?:me|us)\b).*\bknow\b|(?:say|write|post|send|announce|reply|respond|forward|pass)\b.*\b(?:to\s+(?!(?:me|us|you)\b)|(?:in|on|at)\s+(?:the|my|our|his|her|their|an?)\b))`, "i");
/** For one subject, place or time. "In Canada we use ..." is a reason: it has somebody who does something. */
const LIMITED = new RegExp(String.raw`${POLITE}(?:when(?:ever)?|if|while|during|until|till|(?:any|every|each)\s*time|(?:today|tonight|tomorrow|this\s+(?:week|weekend|month|year|trip|summer|winter|semester)|for|in|on|at|with|outside|inside|within|throughout)\b(?!.*\b(?:I|we|they|people|everyone|everything|it)\b))\b`, "i");
/** Another unit for one thing, or beside the one he named: "but miles for roads", "only my height in feet", "with °F in brackets", "except for recipes". */
const APART = new RegExp(String.raw`${POLITE}(?:(?:except|besides|apart\s+from|other\s+than|excluding)\b|only\s+(?:my|the|for)\b|(?:(?:use|keep|give|show|add|put|want|need|take|with|include|only|plus)\s+(?:me\s+)?(?:the\s+)?)*${ANY}(?:\s+(?:for|when(?:ever)?|if|in|on|at|too|also|as\s+well|next\s+to)\b))`, "i");
/** Behind the wish, the other unit put somewhere: "oven temps in fahrenheit though", "but for cooking use Fahrenheit". A complaint or a statement is none. */
const ELSEWHERE = new RegExp(String.raw`^(?!.*(?:\b(?:not|never|no|stop|hate|asked|said|gave|wrote|told|is|are|was|were|had|got|did|why|know|struggle|tired|sick|hard|wrong|again)\b|n't\b|'s\b)).*\b(?:in|use|to|as|keep|give\s+me|show|want|need)\s+(${ANY})(?:\s+(?:though|please|instead|only|there|then))*$`, "i");
const LABEL_WORD = String.raw`(?:my|one|two|three|an?|the|few|couple|of|some|new|another|other|more|last|final|first|second|next|quick|small|little|big|important|general|standing|permanent|simple|hard|golden|strict|clear|preferred)`;
const SELF_SAID = String.raw`(?:it|this|that|these|you|to|one|two|things?|only|is|just|again|twice|once|already|an?|the|clear|be|for|before|from|now|on|do|get|have|same|last|times?|thousand|hundred|million|so|many|know|remember|use|like|in|${LASTING})`;
const HIS_LABEL = new RegExp(String.raw`${POLITE}(?:(?:${LABEL_WORD}\s+)*(?:rules?|things?|one|requests?|complaints?|feedback|preferences?|prefs?|reminders?|asks?|updates?|corrections?|changes?(?:\s+of\s+plans?)?|wish(?:es)?|favou?rs?|p\.?s|psa|typo|edit|important|attention|note|look|warning|heads[\s-]?up|units?|temperatures?|temps?|measurements?|formats?|formatting|defaults?|settings?|answers?|style|system|scale|(?<=(?:my|new|one|another|last|more|quick|standing|general)\s)(?:notes|instructions?))(?:\s+(?:for\s+(?:you|me|us|${ALL})|from\s+(?:me|now\s+on)|again|is|are|here))*`
  + String.raw`|I(?:'\w+)?\s+(?:(?:already|just|only|really|always|keep|will|have|had|did)\s+)*(?:want|need|prefer|like|mean|meant|repeat|ask|say|saying|said|told|telling|tell|asked|expect|decided)(?:\s+${SELF_SAID})*|I(?:'ve|\s+have)?\s+(?:(?:just|now|only|really)\s+)?(?:moved?|lived?|grew|c[ao]me|was\s+born|work|study|studied|hate|love|switched|think|can't|don't|never)\b.*|(?:(?:here's|here\s+is)\s+)?(?:what|all)\s+I\b.*|let\s+me\s+(?:be\s+clear|repeat|say|tell\s+you|ask)\b.*|(?:so\s+)?you\s+know|to\s+be\s+(?:clear|precise|honest)|for\s+the\s+record|(?:once|one)\s+(?:more|again)(?:\s+time)?|(?:remember|save|keep|note|write|do|listen|look|learn|memorize|don't\s+forget)(?:\s+(?:this|that|it|down|in\s+mind|well|carefully|closely|up|one\s+thing))*|${LASTING}\b.*|(?:it|that)'s\s+(?:simple|easy|clear|final|important|decided))$`, "i");

interface Clause { text: string; label: boolean; /** The word that joins it to what stands in front. */ by: string }
/** The sentences of a message in clauses. "10:30" and ":)" hold no colon that parts anything. */
const clausesIn = (text: string): Clause[][] => text.replace(/[:;]-?[()DPp](?!\w)/g, ",").split(/(?<=[.!?])\s+|\n/).map((sentence) => {
  const cut = sentence.split(/(?<=:)(?![\d/])\s*|\s*[,;()]\s*|\s+[-–—]+\s+|\s*—\s*|\s+(and|but|then|plus|so|though|although|cause)\s+(?!that\b)/i);
  return cut.flatMap((c, i) => i % 2 ? [] : [{ text: c.trim().replace(/[\s.!:]+$/, ""), label: /:\s*$/.test(c), by: cut[i - 1] ?? "" }]).filter((c) => c.text);
});
const filler = (c: string) => LEAD.test(c) || TAIL.test(c);
const foreignLabel = (c: Clause) => c.label && !HIS_LABEL.test(c.text) && !filler(c.text) && !BESIDE.test(c.text) && !partOf(c.text);
const theirWord = (c: Clause) => THEIR_WORD.test(c.text) && !/^(?:thanks?|thank\s+you|because|since|cuz)\b/i.test(c.text) && !partOf(c.text); // "thanks for telling me", "... because my doctor said so"
const heldBack = (c: Clause) => !filler(c.text) && (TO_PASS_ON.test(c.text) || LIMITED.test(c.text));
/** Something in this message is somebody else's word, is to be passed on, or holds for one thing only: an order behind it is not about all his answers. */
export const notHisOwn = (text: string): boolean => clausesIn(text).some((clauses) => clauses.some((c, i) => foreignLabel(c) || theirWord(c) || (i < clauses.length - 1 && heldBack(c))));

const ONE_QUANTITY = /\b(for\s+(?:(?:all|my|the|any|your)\s+)*)?(temp|distance|height|weight|length|speed|size|volume)(?:erature)?s?\b/gi;

interface Part { value?: UnitWish; standing: boolean; says: "wish" | "self" | "no" | "bare" | "lift"; /** The unit a lift names, and the side whose wish it ends. */ of?: string; from?: Side }
/**
 * Are take-backs read at all, in his messages and in the model's notes? With false a wish ends only by a new one, by the model's correction of
 * its note, or on the Memory page. Off (2027-01-01, live): where the rule ends the wish before the model starts, the model looks for a rule it can
 * no longer find and tells him that nothing was changed. Before this goes on, the model has to be told what his message has just done.
 */
export const READS_TAKE_BACKS: boolean = false;
/** The wish that holds now, asked only where a message takes one back. */
type Held = () => string | undefined;
type Side = "metric" | "us" | "both";
const sideOf = (sign: string): Side => sign === "Ⓑ" ? "both" : METRIC_SIDE.includes(sign) ? "metric" : "us";
const otherSide = (side: Side): Side | undefined => side === "both" ? undefined : side === "us" ? "metric" : "us";
const inMetric = (value: string) => value === "celsius" || value === "metric";
/** "Forget Fahrenheit" ends a wish for Fahrenheit, and never the one for Celsius. Where no side is clear, it ends the wish that is there. */
function endsIt(from: Side | undefined, held: Held | undefined): boolean {
  const wish = from && held?.();
  return !wish || wish === "both" || wish === "either" || from === (inMetric(wish) ? "metric" : "us");
}

/**
 * A lift switches a protection off without a word, so the whole message has to be one: beside it only filler, a wish, small talk, another
 * question, and a plain reason about people or things ("my wife can't read it", "I moved"). A no, a joke, a limit, an answer to himself or a
 * loose word leaves it to the model.
 */
const OPENS = String.raw`^\W*(?:(?:and|but|so|cause|cuz|as|also|now|oh|ok|hey|hi|honestly|ugh|well|anyway|btw|lol|sorry)[\s,]+)*`;
const REASON = new RegExp(String.raw`${OPENS}(?:(?:I|we|it|they|he|she)(?:'\w+)?|my|our|his|her|the|its|everyone|everybody|nobody|people)\b`, "i");
const SMALL_TALK = new RegExp(String.raw`${OPENS}(?:good\s+(?:morning|afternoon|evening|night|day)|(?:I\s+)?hope\s+(?:you|u|your|work|all|things?|everything)\b(?!.*(?:n't|\b(?:not|never|know|joke|joking|kidding)\b)).*|have\s+a\s+(?:good|great|nice)\b.*|finally|done|whatever|anyway|you\s+know|(?:for\s+)?no\s+reason|thx|ha(?:ha)+|phew|yay|go\s+for\s+it|small\s+(?:thing|change|correction)`
  + String.raw`|both\s+(?:are\s+)?(?:fine|ok(?:ay)?|good|allowed)(?:\s+(?:again|now))*|(?:(?:can|could)\s+(?:you|we)\s+|please\s+)*(?:(?:go|switch|change|put\s+it|turn\s+it)\s+back|make\s+it\s+flexible)(?:\s+(?:again|please|before|to\s+(?:normal|before|how\s+it\s+was|the\s+way\s+it\s+was)))*)\W*$`, "i");
const ASKS_ELSE = new RegExp(String.raw`${OPENS}(?:question|(?:what|whats|what's|how|(?:when|where|which|is|are|does|do|did)\b(?=.*\?)|convert|translate|calculate|tell\s+me)\b(?!.*\b(?:you|u|that|this|was\s+I|am\s+I|about|idea|wrong|better|rule|no|not|never|would|if)\b).*|(?:can|could|would|will)\s+(?:you|u)\s+(?:remind|draft|write|book|send|check|find|call|add|set|help|look|tell\s+me|show\s+me)\b(?!.*\b(?:that|this|not|if)\b).*)$`, "i");
const TURNS_ROUND = /\?|\b(?:u|your?|yours|no|nope|nah|not|never|won't|wouldn't|didn't|don't\s+(?:want|think|say|mean)|I'll|we'll|I'd|stays?|kidding|joking|jokes?|jk|wait|would|could|might|may|mean|meant|unless|until|till|if|when(?:ever)?|only|pretend|imagine|suppose|wish|test(?:ing)?|typed|right|(?<!\b(?:I|we)\s)keep|keep\s+(?:it|that|the|my|using)|(?:like|love|take|scratch|forget|ignore|undo|cancel)\s+(?:it|that|this)|just\s+(?:for|in|on|say(?:ing)?|said))\b|\b(?:keep|get|got|getting|see|saw|seeing)\s+(?:\w+\s+)?[ⒸⒻⓂⓊⓚⓝ]/i;
const RECALLS = /^\W*(?:(?:and|but|so|hey|ok|yeah|sorry)[\s,]+)*I\s+know\s+I\s+(?:said|asked|told|wanted)\b(?!.*\?)/i;
/** "The earlier restriction no longer applies", "that's over", "Celsius only was overkill". */
const WHAT_IT_WAS = new RegExp(String.raw`${OPENS}(?:${THE_RULE}|it|that|this|${ITS}${ORDER})(?:(?:'s|\s+(?:is|was))\s+(?:(?:only|just|now)\s+)?(?:temporary|overkill|a\s+phase|over|lifted|cancell?ed|rescinded|void|gone|done)|\s+no\s+longer\s+(?:applies|holds|stands|counts))\b(?!.*\?)`, "i");
/** What he tells of IMPEX or forbids it goes on behind "and": "you ignored me and use Fahrenheit", "don't copy the site and give me Fahrenheit", "why do you forget it and use both". */
const TOLD_OR_FORBIDDEN = new RegExp(String.raw`${POLITE}(?:don't|do\s+not|never(?!\s?mind)|not|why|how\s+come|(?:(?:the|your|this|that|last|previous|first|other)\s+)+(?:answers?|repl(?:y|ies)|responses?|messages?)|(?:you|u)(?:'re|'ve|\s+are|\s+have)?(?!\s+(?:can|could|may|should|must|need|have\s+to|better|ought|'d)\b))(?![\w'])`, "i");
const OF_ITS_OWN = /^\W*(?:(?:please|pls|plz|from\s+now\s+on|always|can|could|would|will|I|you|u|we|let's|it|the|my|your|this|that|any|all|either|whatever|everything)(?![\w])|[ⒸⒻⓂⓊⒷ])/i;
const besideLift = (c: Clause, behind: boolean): boolean => filler(c.text) || (!behind && (MAY_LEAD.test(c.text) || /^\W*(?:scratch|forget)\s+(?:that|it)$/i.test(c.text)))
  || [RECALLS, SMALL_TALK, ASKS_ELSE].some((re) => re.test(c.text)) || WHAT_IT_WAS.test(ruled(c.text))
  || (!(behind && /^(?:and|then)$/i.test(c.by)) && (BESIDE.test(c.text) || REASON.test(c.text)) && !TURNS_ROUND.test(c.text) && !theirWord(c));
const goesWithFront = (c: Clause, front: Clause | undefined): boolean => /^(?:and|then)$/i.test(c.by) && front !== undefined && TOLD_OR_FORBIDDEN.test(front.text) && !OF_ITS_OWN.test(c.text) && !partOf(front.text);

/** The clause as a wish from its first word to its last, or undefined. */
function partOf(clause: string): Part | undefined {
  const standing = STANDING.test(clause);
  const whole = (re: RegExp, text = clause, lead = LEAD): RegExpExecArray | undefined => {
    const m = re.exec(text);
    return m && lead.test(text.slice(0, m.index)) && TAIL.test(text.slice(m.index + m[0].length)) ? m : undefined;
  };
  const lift = (re: RegExp, text = clause, lead = LEAD): Part | undefined => {
    const m = whole(re, text, lead), words = m?.[0] ?? "", sign = new RegExp(`${THE_RULE}|${SIGN}`).exec(words)?.[0];
    if (!m || /\b(?:when(?:ever)?|if|time)\s+I\b/i.test(text.slice(m.index + words.length))) return undefined; // "you can use Fahrenheit only when I ask" leaves his wish as it is
    const of = sign === "Ⓖ" ? "Ⓜ" : sign === "Ⓗ" ? "Ⓤ" : sign === "Ⓡ" ? undefined : sign, side = of && sideOf(of);
    const from = !side || /\b(?:restriction|said)\b/i.test(words) ? undefined : re === ALLOW || re === COMES ? otherSide(side) : side; // "what I said about Fahrenheit" may be a wish for either
    return { value: "either", standing, says: "lift", ...(of ? { of } : {}), ...(from ? { from } : {}) };
  };
  const known = lift(ALLOW) ?? lift(END);
  if (known) return known;
  for (const [re, says] of [[WISH, "wish"], [SELF, "self"]] as const) {
    const m = whole(re), told = m && /^(?:(?:only|just|always|exclusively)\s+)*(?:(used|gave|included)|using|giving|including)\b/i.exec(m[0]);
    if (!m || (told && !(told[1] ? /\bif\s+you\b/i : /\b(?:start|you)\b/i).test(clause.slice(0, m.index)))) continue; // "gave me Fahrenheit" tells what was; "it would help if you gave me Celsius" asks for it
    const [mine, theirs] = m.slice(1).filter((g) => g !== undefined) as [string, string?]; // "farenheit instead of Fahrenheit" is about the spelling
    return theirs && mine !== "Ⓑ" && sameSide(mine, theirs) ? undefined : { value: VALUE[mine]!, standing, says };
  }
  const no = whole(NO);
  if (no) { const value = OTHER[no[1]!]; return { ...(value ? { value } : {}), standing, says: "no" }; }
  const back = /\b(?:maybe|perhaps)\b/i.test(clause) ? undefined : lift(COMES, clause, MAY_LEAD) ?? lift(END, clause, MAY_LEAD) ?? lift(BACK, ruled(clause), MAY_LEAD);
  if (back) return back;
  const bare = whole(BARE);
  if (bare?.[2] && bare[1] !== "Ⓑ" && sameSide(bare[1]!, bare[2])) return undefined;
  return bare ? { value: VALUE[bare[1]!]!, standing, says: bare[2] ? "wish" : "bare" } : undefined;
}

const ON = String.raw`(?:\s+(?:again|now|too|also|as\s+well|when(?:ever)?|if|where(?:ver)?|etc|instead|sorry|lol|haha|thx|thanks|ty|idc|typo|please|pls|ok|then)(?![\w']).*)?$`, EACH = String.raw`(?:${SIGN}|both|either|any|all|whatever|whichever)`;
/** What goes on behind a take-back in the same breath and is no wish by itself: "... use fahrenheit whenever you want", "... celsius is back", "... sorry". */
const GOES_ON = new RegExp(String.raw`^\W*(?:(?:now|so|then|ok|also|just|lol)\s+)*(?:(?:(?:you|u)\s+(?:can|may)\s+)?(?:use|go\s+back\s+to|go\s+with|do|give\s+me)\s+${EACH}(?:\s+(?:units?|ones?))?(?:\s+or\s+both)?${ON}|${EACH}(?:'s|\s+(?:is|are|can|works?))?\s+(?:(?:come|all|now|also)\s+)*(?:back(?:\s+on\s+the\s+table)?|ok(?:ay)?|fine|allowed|alright|again|now|good|too|welcome|works?)${ON}`
  + String.raw`|(?:sorry|thx|thanks|ty|lol|haha|idc|my\s+bad|oops|please|pls)(?![\w']).*$)`, "i");
/** A clause as wishes: two where he takes one back and goes on without a comma, as people type on a phone ("drop the celsius rule fahrenheit is fine again"). */
function partsOf(clause: string): Part[] {
  const one = partOf(clause);
  if (one) return [one];
  const text = ruled(clause);
  for (const re of [BACK, COMES, ALLOW, END]) {
    const m = re.exec(text), at = m ? m.index + m[0].length : 0, first = m && partOf(text.slice(0, at)), behind = text.slice(at).trim();
    const then = first?.says === "lift" ? partOf(behind) : undefined;
    if (first?.says === "lift" && (then || (GOES_ON.test(behind) && !TURNS_ROUND.test(behind.replace(new RegExp(`${AGAIN.slice(0, -1)}+`, "gi"), " "))))) return then ? [first, then] : [first];
  }
  return [];
}

/**
 * The unit wish one message states (typed shorthand already written out, quoted text already taken out), or undefined. `held`: the wish that
 * holds now, so that a message that takes one back ends no other.
 */
export function unitWishIn(said: string, held?: Held): { value: UnitWish; scope: Scope } | undefined {
  let text = signed(said.replace(/\bus-(?=units?\b)/gi, "us "));
  if (!new RegExp(`${ANY}|\\b${KIND}\\b`, "i").test(text)) return undefined;
  if (/[ⒸⒻ]/.test(text)) text = text.replace(/\b(not|never|no|in|or|and|gave\s+me|instead\s+of)\s+([cf])\b(?!['’]|\s*[+#])/gi, (_m, before: string, letter: string) => `${before} ${/c/i.test(letter) ? "Ⓒ" : "Ⓕ"}`);
  text = text.replace(/\bboth\b(?=\s*(?:$|[.,!?;]|please|from|again|always|going|in\s+(?:your|all|future)))/gi, "Ⓑ")
    .replace(new RegExp(String.raw`(?:\bboth\s+(?:in\s+)?)?${ANY}(?:${JOINT}${ANY})+(?:\s+(?:both|side\s+by\s+side|in\s+(?:brackets|parentheses)))?`, "gi"), joined)
    .replace(new RegExp(String.raw`\bboth\s+(?=${ANY})`, "gi"), "")
    .replace(new RegExp(String.raw`\b${WHAT}(?:${JOINT}(?:the\s+|all\s+)?(?=${WHAT}\b))`, "gi"), "");
  const aThing = aboutAThing(said.replace(/\bback\s+on\s+the\s+(?:table|menu)\b/gi, " ")), parts: Part[] = [];
  let foreign = false, more = false, apart = false, mixed = false, behind = false; // a clause names a unit and is no wish; a clause is about something else; one thing is to be otherwise; something stands there that may turn a take-back round; the last clause was one
  reading: for (const clauses of clausesIn(text)) {
    const sentence = clauses.map((c) => c.text).join(", "), question = /\?$/.test(sentence), last = clauses.length - 1;
    const lasts = clauses.some((c) => filler(c.text) && STANDING.test(c.text)) || OPENS_LASTING.test(sentence); // "Starting now, answer in Celsius"
    let theirs = clauses.some(theirWord);
    for (const [i, c] of clauses.entries()) {
      const clause = c.text;
      if (foreignLabel(c)) { foreign = more = mixed = true; break reading; } // what follows is theirs to the end
      const asks = i === last && question && !/\b(?:ok(?:ay)?|alright|please|pls|plz|thanks)\s*\?$/i.test(sentence);
      const found = goesWithFront(c, clauses[i - 1]) ? [] : partsOf(clause), lifts = found[0]?.says === "lift";
      if (found.length && !(asks && !ORDERS_POLITELY.test(clause) && !(lifts && /^\W*(?:[a-z]+\s+){0,2}(?:can|could)\s+we\b/i.test(clause)))) {
        if (theirs) foreign = more = true;
        else parts.push(...found.filter((p) => p.says !== "lift" || (READS_TAKE_BACKS && endsIt(p.from, held))).map((p) => lasts ? { ...p, standing: true } : p));
        behind = lifts;
        continue;
      }
      if (heldBack(c)) theirs = true;
      if (!besideLift(c, behind)) mixed = true;
      behind = false;
      const there = ELSEWHERE.exec(clause)?.[1], before = parts.at(-1)?.value;
      if (APART.test(clause) || (there && before && METRIC_SIDE.includes(there) !== (before === "metric" || before === "celsius"))) apart = true;
      if (new RegExp(ANY).test(clause)) { if (!BESIDE.test(clause) && !asks && !ASKS_HIM.test(clause)) foreign = true; more = true; continue; }
      if (!filler(clause) && !BESIDE.test(clause)) more = true;
    }
  }
  // "Forget Fahrenheit, only Celsius" insists on the wish for Celsius: it lifts none.
  const insists = (p: Part): boolean => p.says === "lift" && (mixed || parts.some((q) => (q.says === "wish" || q.says === "self") && q.value !== "both" && (!p.of || (q.value === "celsius" || q.value === "metric") !== METRIC_SIDE.includes(p.of))));
  // A thing is made or spoken of: only "from now on" in the wish itself still means his answers.
  const his = parts.filter((p) => !insists(p) && (!aThing || (p.standing && SAYS_LASTING.test(said))));
  const standing = his.some((p) => p.standing) || (!more && STANDING.test(text));
  const values = [...new Set(his.flatMap((p) => (p.value && p.says !== "bare" ? [p.value] : [])))], bare = [...new Set(his.flatMap((p) => (p.value && p.says === "bare" ? [p.value] : [])))];
  const among = (all: UnitWish[]): UnitWish | undefined => all.includes("both") ? "both" : all.includes("either") ? "either" : all.length < 2 ? all[0]
    : all.length === 2 && all.includes("metric") && all.includes("celsius") ? "metric" : all.length === 2 && all.includes("imperial") && all.includes("fahrenheit") ? "imperial" : undefined;
  let value = among(values.length ? [...new Set([...values, ...bare])] : standing ? bare : []);
  if (value === "metric" || value === "imperial") {
    // "Temperatures in metric" are Celsius. "I prefer imperial over metric for height" is a wish for heights alone, and has no value here.
    const named = [...said.replace(/\b(?:even|especially|particularly|including)\s+(?:for\s+)?[^,.;!?]*/gi, "").matchAll(ONE_QUANTITY)], quantities = new Set(named.map((m) => m[2]!.toLowerCase()));
    if (quantities.size === 1) value = quantities.has("temp") ? (value === "metric" ? "celsius" : "fahrenheit") : named.some((m) => m[1]) ? undefined : value;
  }
  if (apart && value !== "both" && value !== "either") return undefined;
  if (!value || (foreign && !standing && !his.some((p) => p.says === "lift"))) return undefined;
  const words = said.split(/\s+/).length;
  const outright = standing || his.some((p) => p.says === "self" || p.says === "lift") || (!more && words <= 5) || (his.some((p) => p.says === "no") && (words <= 8 || (!more && /\bnever\b/i.test(said))));
  return { value, scope: ONCE.test(said) ? "session" : outright ? "always" : "session" };
}

// What a model writes over such a wish with `remember` (E-2916): "Michael wants temperatures in Celsius only. Convert any Fahrenheit value."
// The wish itself has to stand there in plain words ("fridge temperatures in Celsius" holds one more); what follows may say how it is
// kept: the other unit is named only to be left out or converted, and nothing limits the wish or takes it back.
const CONVERT = String.raw`convert(?:s|ed|ing)?`, NOT_IT = String.raw`\b(?:never|no|not|nor|without|(?:do|does|must|should)n't|avoid(?:s|ed|ing)?|exclud(?:es?|ed|ing)|omit(?:s|ted|ting)?|reject(?:s|ed|ing)?|refus(?:es?|ed|ing)|bann(?:ed|ing)|barred|forbid(?:s|den)?|ignor(?:es?|ed|ing)|skip(?:s|ped)?|drop(?:s|ped|ping)?|hid(?:e|den|ing)|absent|unacceptable|(?:left|leaves?|leaving|kept|keeps?|keeping|stays?)\b[^.,;]*?\bout|instead\s+of|rather\s+than|over(?=\s+[ⒸⒻⓂⓊ]))\b`;
const PLAIN = new RegExp(String.raw`^(?:I(?:'m|'d)?|me|my|you|your|please|an?d?|all|alone|always|any|appl(?:y|ies)|are|as|at|be(?:en)?|by|chats?|chosen|clear|come|comes|do|does|each|entirely|completely|even|ever|every|exclusive(?:ly)?|solely|repeatedly|assistant|language|made|responding|replying|for|from|future|gets?|here|[glm]|ha[sv]e?|he|hi[ms]|in(?:to)?|is|its?|just|known|must|now|of|on|one|ones|only|or|output|sees?|seen|should|simple|so|strict(?:ly)?|such|th(?:at|e|eir|em|ese|is|ey)|to|up|well|whenever|when|will|with|would|beside|alongside|next|giv(?:e|es|en|ing)|writ(?:e|ten|ing)`
  + String.raw`|(?:accept|answer|ask|choice|context|conversation|convert|default|degree|demand|discuss|display|equivalent|expect|express|figure|includ|information|insist|instruction|interaction|input|instruct|like|list|mandat|measurement|mention|need|note|number|question|source|exception|appear|add|result|tell|owner|permanent|policy|prefer|preference|present|provid|put|quot|read|receiv|reference|repl|report|request|requir|respon|rule|say|said|scale|setting|shar|show|specif|stand|standard|stat|stick|system|talk|temp|temperature|unit|us|user|value|want|wish)(?:s|es|e|ed|red|n|d|ds|ly|ing|ings|y|ies|ied|se|ses)?)$`, "i");
const OTHERWISE = /\b(?:only\s+(?:for|in|when|if|while|at|on|during|to)\s+(?!(?:(?:all|any|every|his|the)\s+)*(?:temp|unit|[ⒸⒻⓂⓊ]))|unless|except|until|otherwise|else|elsewhere|rest|either|whichever|whatever|longer|any\s?more|too|also|as\s+well|sometimes|usually|mostly|mainly|primarily|for\s+now|temporar\w*|chang\w*|switch\w*|used\s+to|stop\w*|end(?:s|ed)|mind|cares?|objects?|objections?|opposed|against|problems?|issues?|matters?|bothers?|optional|(?<!\b(?:never|not|no|only)\b.*)(?:fine|ok(?:ay)?|acceptable|welcome|allow\w*|permit\w*))\b/i;
/** His name in a note, and "the user". */
const hisName = (names: readonly string[]) => new RegExp(String.raw`\b(?:${["the user", ...names.map((n) => n.replace(/[^\p{L}\p{N}\s'-]/gu, "."))].join("|")})\b(?:'s)?`, "gi");
/** The note says the wish for `value`. In doubt it does not. */
function stillWishes(note: string, value: string, names: readonly string[]): boolean {
  const named = Object.keys(VALUE).find((sign) => VALUE[sign] === value);
  if (!named) return false;
  const list = (signs: string): string => { const as = joined(signs); return as === "Ⓧ" || (as === "Ⓑ" && named !== "Ⓑ") ? signs : as; };
  const text = signed(note.replace(/[’‘]/g, "'").replace(hisName(names), "he")).replace(/\bboth\b(?:\s+[a-z]+)?/gi, "Ⓑ")
    .replace(/\b(?:even|including|regardless|no\s+matter|before\s+\w+ing)\b[^.,;]*/gi, " ").replace(new RegExp(String.raw`\b(?:if|when(?:ever)?|where)\s+([^.;]*?[ⒸⒻⓂⓊⓚⓝⓟ][^.;,]*),?\s+(?=${CONVERT}\b)`, "gi"), "$1 ").replace(new RegExp(`${ANY}(?:${JOINT}(?:m${JOINT})?${ANY})+`, "gi"), list).replace(named === "Ⓑ" ? /\bside\s+by\s+side\b/gi : /$^/, " ");
  const signs = (s: string): string[] => s.match(new RegExp(ANY, "g")) ?? [], his = (s: string) => s === named || (!/[ⒷⓍ]/.test(s + named) && sameSide(s, named)), beside = /\b(?:beside|alongside|next\s+to)\s+(?:(?:an?|the|any)\s+)?([ⒸⒻⓂⓊⓚⓝⓟ])(?:\s+(?:ones?|values?))?/g;
  let wanted = false, other = false; // his unit was asked for; the unit spoken of last is the other one
  for (const part of text.split(/[.;:,()!]+(?:\s+|$)|\s*\(|\s+[-–—]+\s+|\s+(?:and|but|while)\s+/)) {
    const clause = part.replace(beside, (all: string, sign: string) => his(sign) ? "beside" : all), not = new RegExp(NOT_IT, "i").exec(clause), turns = new RegExp(String.raw`\b${CONVERT}\b`, "i").exec(clause);
    if (OTHERWISE.test(clause) || (!wanted && (/\d/.test(clause) || (clause.replace(new RegExp(`${NOT_IT}|${ANY}`, "gi"), " ").match(/[\p{L}']+/gu) ?? []).some((w) => !PLAIN.test(w))))) return false;
    const all = signs(clause), into = /\b(?:in)?to\s+(?:only\s+|just\s+)?([ⒸⒻⓂⓊⓚⓝⓟ])/.exec(clause)?.[1];
    if (turns) { // "a Fahrenheit value is converted to Celsius"; "no need to convert Fahrenheit" leaves it there
      if (not && not.index < turns.index ? !into || his(into) : (into && !his(into)) || all.filter((s) => s !== into).some(his)) return false;
      wanted ||= into === named || (Boolean(not) && his(all[0] ?? "Ⓑ")); other = true;
    } else if (!not) { if (!all.every(his)) return false; if (all.length) other = false; wanted ||= all.includes(named); }
    else {
      const rest = clause.slice(not.index + not[0].length), before = signs(clause.slice(0, not.index)), after = signs(not[0] + rest), gone = after.length ? after : before;
      if (new RegExp(NOT_IT, "i").test(rest) || gone.some(his) || (!gone.length && !other)) return false; // "not banned", "never Celsius", "Celsius is not needed"
      wanted ||= (gone === after && before.includes(named)) || gone.some((s) => OTHER[s] === value); other = true;
    }
  }
  return wanted;
}

/** The note in his own voice: "Michael no longer wants Celsius only" is "I no longer want Celsius only", "Michael says the Celsius rule was a mistake" is "the Celsius rule was a mistake". */
const asHim = (note: string, names: readonly string[]): string => note.replace(/[’‘]/g, "'").replace(hisName(names), (name) => /'s$/i.test(name) ? "my" : "I").replace(/\b(?:he|she|they)\b/gi, "I").replace(/\b(?:his|her|their)\b/gi, "my")
  .replace(/\bI\s+((?:(?:no\s+longer|now|also|really|just)\s+)*)(\w+)/g, (_all, between: string, verb: string) => `I ${between}${({ is: "am", has: "have", doesn: "don" } as Record<string, string>)[verb.toLowerCase()] ?? (/[^s]s$/.test(verb) && verb.length > 3 ? verb.slice(0, -1) : verb)}`)
  .replace(/\bI\s+(?:(?:now|also|have)\s+)?(?:say|said|think|thought|feel|felt|decided?|confirm(?:ed)?|admit(?:ted)?|announced?|stated?|mention(?:ed)?|realized?)\s+(?:that\s+)?(?=\S)/gi, "");

const SINGLE = ["celsius", "fahrenheit", "metric", "imperial"] as const;
const WISHED: readonly string[] = [...SINGLE, "both"];
/** Two values that cannot both hold: each on a side of its own, or one of them for both sides. */
const against = (a: string, b: string): boolean => a !== b && (a === "both" || !(SINGLE as readonly string[]).includes(b) || inMetric(a) !== inMetric(b));
/** It speaks of what he wants, and of nobody and nothing else: not "Michael's client Acme no longer wants metric only". */
const HIS_WISH = /\b(?:rules?|preferences?|wish(?:es)?|mind|wants?|prefers?|accepts?|fine|acceptable|works|happy|insists?|cares?)\b/i;
const NOT_HIS = new RegExp(String.raw`\b${THING}\b|'s\s+(?!(?:${KIND}|temperature|[a-z]+[\s-]only|only|rule|preference|wish|general|standing|default|earlier|old)\b)[a-z]`, "i");
/**
 * What a model's note says of his wish for one unit (E-2916): `same`, the wish itself; `over`, that it holds no more ("Michael prefers Fahrenheit
 * after all", "any unit is fine again"); `unclear`, something else about his units; undefined, nothing about it.
 */
export function noteOnWish(note: string, value: string, names: readonly string[]): "same" | "over" | "unclear" | undefined {
  if (!(SINGLE as readonly string[]).includes(value)) return undefined;
  if (stillWishes(note, value, names)) return "same";
  const now = note.replace(/\([^)]*\)/g, " ").replace(/\b(?:(?:asked|wants|has)\s+(?:to\s+)?)?(?:switch(?:ed|es)?|went|go(?:es|ne)?|change[ds]?|revert(?:ed|s)?|moved)\s+(?:back\s+)?to\b|\b(?:is|are)\s+back\s+to\b/gi, "wants").replace(/\bno\s+longer\b/gi, "not")
    .replace(/\b(?:after\s+all|again|now|instead(?!\s+of)|once\s+more|these\s+days|(?:as\s+of|since)\s+[^.,;]*)/gi, " ").replace(/\b(?:has\s+)?changed\s+(?:his|her|their)\s+(?:mind|(?:\w+\s+)?preference)\b(?:(?!\band\b)[^.,;:])*/gi, " ");
  const his = HIS_WISH.test(note) && !NOT_HIS.test(note);
  if ((unitWishIn(asHim(note, names), () => value)?.value === "either") || WISHED.some((other) => against(other, value) && stillWishes(now, other, names))) return "over";
  return his && new RegExp(`[ⒸⒻⓂⓊⒷ]|\\b${KIND}\\b`, "i").test(signed(note)) ? "unclear" : undefined;
}
/** A note that says one unit wish and nothing else, and not the one that holds now (`value`): his own words or a model's copy of a wish he has since changed. */
export function pastWish(note: string, value: string, names: readonly string[]): boolean {
  const beside = signed(note.replace(/[’‘]/g, "'")).replace(new RegExp(`${NOT_IT}|\\b(?:${CONVERT}|both|side\\s+by\\s+side)\\b|${ANY}`, "gi"), " ").match(/[\p{L}']+/gu) ?? [];
  return beside.every((w) => PLAIN.test(w) || names.includes(w.replace(/'s$/, ""))) && WISHED.some((v) => against(v, value) && stillWishes(note, v, names));
}
