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
const METRIC_SIDE = "ⒸⓂⓚ", sameSide = (a: string, b: string) => METRIC_SIDE.includes(a) === METRIC_SIDE.includes(b), ANY = "[ⒸⒻⓂⓊⓚⓝⓟⒷⓍ]";
const JOINT = String.raw`(?:\s*(?:,\s*(?:and|or|nor|plus)?|\/|&|\+|\band\b|\bor\b|\bnor\b|\bplus\b|\balong\s+with\b|\btogether\s+with\b|\bas\s+well\s+as\b|\bwith\b)\s*)`;
/** "miles, feet or Fahrenheit" is one side, "Celsius and Fahrenheit" both, "Celsius and miles" has no value. */
function joined(list: string): string {
  const signs = [...list].filter((c) => /[ⒸⒻⓂⓊⓚⓝⓟⒷⓍ]/.test(c)), has = (s: string) => signs.includes(s);
  if (has("Ⓑ")) return "Ⓑ";
  const left = signs.filter((c) => METRIC_SIDE.includes(c)).length;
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
const TAIL = new RegExp(String.raw`^(?:[\s,]*(?:please|pls|plz|thanks|thank\s+you|ok(?:ay)?|${LASTING}|always|only|forever|ever(?:\s+again)?|again|instead|in\s+general|generally|by\s+default|as\s+a\s+rule|this\s+time|for\s+now|(?:just\s+)?this\s+once|right\s+now|now|for\s+(?:this\s+(?:one|answer|reply|question|chat|conversation)|me|${ALL})|with\s+me|to\s+me|from\s+you|(?:when(?:ever)?|any\s*time|(?:each|every)\s+time)\s+(?:you|I)\s+(?:answer|reply|respond|write|talk|ask|tell|give|show|mention|send|use|say)(?:\s+(?:to\s+)?(?:me|you))?(?:\s+(?:something|anything|a\s+question|things|(?:(?:about|for)\s+)?(?:an?\s+)?${ALL}))?|in\s+(?:your\s+|the\s+|all\s+|any\s+|future\s+)*(?:answers?|repl(?:y|ies)|responses?|messages?)|every\s+(?:single\s+)?time|each\s+time|all\s+the\s+time|at\s+all|any\s*more|any\s+longer|no\s+exceptions|if\s+(?:possible|you\s+(?:can|could|don't\s+mind|want|like)|(?:it|that)'s\s+(?:ok(?:ay)?|possible|fine))|side\s+by\s+side|too|after\s+all|btw|by\s+the\s+way|IMPEX|man|bro|dude|lol|(?:because|since|cuz|as\s+I|even\s+if|even\s+for|unless\s+(?:(?:I|you're|otherwise)\s+)*(?:say|tell|told|ask(?:ed)?\s+(?:you|to|otherwise|(?:for|in)\s+[ⒸⒻⓂⓊⓚⓝⓟⒷ])|request|specif(?:y|ied)|stated?|noted))(?![\w']).*)(?![\w']))*[\s,.!?]*$`, "i");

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
/** An earlier wish goes: "you can use Fahrenheit again", "no longer Celsius only", "forget the metric rule". */
const SIGN = "[ⒸⒻⓂⓊⓚⓝⒷ]", AGAIN = String.raw`(?:\s+(?:again|too|also|as\s+well|now|after\s+all|if\s+you\s+(?:like|want)|whenever(?:\s+you\s+(?:need|like|want))?))*`;
const LIFTS = [
  String.raw`(?:(?:you|u)(?:\s+(?:can|may|could)|(?:'re|\s+are)\s+allowed\s+to)(?:\s+also)?|(?:it's|it\s+is|its)\s+(?:ok(?:ay)?|fine|alright)(?:\s+for\s+you)?\s+to|feel\s+free\s+to|I\s+don't\s+mind\s+if\s+you)\s+(?:use|give\s+me|show\s+me|go\s+back\s+to)\s+(?:the\s+)?${SIGN}${AGAIN}`,
  String.raw`(?:use|go\s+back\s+to)\s+${SIGN}\s+(?:again|too|as\s+well)${AGAIN}`,
  String.raw`${SIGN}(?:'s|\s+is|\s+are)?\s+(?:ok(?:ay)?|fine|alright)(?:\s+(?:with|for|by)\s+me)?${AGAIN}`,
  String.raw`(?:forget|drop|cancel|undo|remove|lift|ignore|never\s?mind|scrap)\s+(?:about\s+)?(?:the\s+|my\s+|that\s+|what\s+I\s+said\s+about\s+)?${SIGN}(?:[\s-]+only)?(?:\s+(?:rule|thing|wish|preference|setting|part|bit|restriction))?`,
  String.raw`(?:no\s+longer|not|no\s+more|no\s+need\s+(?:for|to\s+stick\s+to)|stop\s+(?:using|with|giving\s+me)|don't\s+(?:use|give\s+me|do|worry\s+about)|I\s+(?:no\s+longer|don't)\s+(?:want|need))\s+(?:only\s+${SIGN}|just\s+${SIGN}|${SIGN}[\s-]+only)`,
  String.raw`(?:you|u)\s+don't\s+(?:have|need)\s+to\s+(?:use|stick\s+to|give\s+me)\s+(?:only\s+)?${SIGN}(?:[\s-]+only)?`, String.raw`I\s+don't\s+(?:care\s+about|need|mind)\s+${SIGN}`,
];
const oneOf = (parts: readonly string[]) => new RegExp(String.raw`(?:${parts.join("|")})(?![\w'])`, "i");
const WISH = new RegExp(String.raw`(?<![\w'])(?:${WISHES.join("|")})(?:\s+(?:and\s+|but\s+)?${INSTEAD})?(?![\w'])`, "i"), SELF = new RegExp(String.raw`(?<![\w'])(?:${HIMSELF.join("|")})(?:\s+(?:and\s+|but\s+)?${INSTEAD})?(?![\w'])`, "i");
const BARE = new RegExp(String.raw`(?<![\w'])(?:in\s+)?${MINE}(?:\s+${INSTEAD})?(?![\w'])`, "i"), NO = new RegExp(String.raw`(?<![\w'])${NOT}(?![\w'])`, "i"), LIFT = new RegExp(String.raw`(?<![\w'])${oneOf(LIFTS).source}`, "i");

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

interface Clause { text: string; label: boolean }
/** The sentences of a message in clauses. "10:30" and ":)" hold no colon that parts anything. */
const clausesIn = (text: string): Clause[][] => text.replace(/[:;]-?[()DPp](?!\w)/g, ",").split(/(?<=[.!?])\s+|\n/).map((sentence) =>
  sentence.split(/(?<=:)(?![\d/])\s*|\s*[,;()]\s*|\s+[-–—]+\s+|\s*—\s*|\s+(?:and|but|then|plus|so|though|although|cause)\s+(?!that\b)/i)
    .map((c) => ({ text: c.trim().replace(/[\s.!:]+$/, ""), label: /:\s*$/.test(c) })).filter((c) => c.text));
const filler = (c: string) => LEAD.test(c) || TAIL.test(c);
const foreignLabel = (c: Clause) => c.label && !HIS_LABEL.test(c.text) && !filler(c.text) && !BESIDE.test(c.text) && !partOf(c.text);
const theirWord = (c: Clause) => THEIR_WORD.test(c.text) && !/^(?:thanks?|thank\s+you|because|since|cuz)\b/i.test(c.text) && !partOf(c.text); // "thanks for telling me", "... because my doctor said so"
const heldBack = (c: Clause) => !filler(c.text) && (TO_PASS_ON.test(c.text) || LIMITED.test(c.text));
/** Something in this message is somebody else's word, is to be passed on, or holds for one thing only: an order behind it is not about all his answers. */
export const notHisOwn = (text: string): boolean => clausesIn(text).some((clauses) => clauses.some((c, i) => foreignLabel(c) || theirWord(c) || (i < clauses.length - 1 && heldBack(c))));

const ONE_QUANTITY = /\b(for\s+(?:(?:all|my|the|any|your)\s+)*)?(temp|distance|height|weight|length|speed|size|volume)(?:erature)?s?\b/gi;

interface Part { value?: UnitWish; standing: boolean; says: "wish" | "self" | "no" | "bare" | "lift" }

/** The clause as a wish from its first word to its last, or undefined. */
function partOf(clause: string): Part | undefined {
  const standing = STANDING.test(clause);
  const whole = (re: RegExp): RegExpExecArray | undefined => {
    const m = re.exec(clause);
    return m && LEAD.test(clause.slice(0, m.index)) && TAIL.test(clause.slice(m.index + m[0].length)) ? m : undefined;
  };
  if (whole(LIFT)) return { value: "either", standing, says: "lift" };
  for (const [re, says] of [[WISH, "wish"], [SELF, "self"]] as const) {
    const m = whole(re);
    if (!m) continue;
    const [mine, theirs] = m.slice(1).filter((g) => g !== undefined) as [string, string?]; // "farenheit instead of Fahrenheit" is about the spelling
    return theirs && mine !== "Ⓑ" && sameSide(mine, theirs) ? undefined : { value: VALUE[mine]!, standing, says };
  }
  const no = whole(NO);
  if (no) { const value = OTHER[no[1]!]; return { ...(value ? { value } : {}), standing, says: "no" }; }
  const bare = whole(BARE);
  if (bare?.[2] && bare[1] !== "Ⓑ" && sameSide(bare[1]!, bare[2])) return undefined;
  return bare ? { value: VALUE[bare[1]!]!, standing, says: bare[2] ? "wish" : "bare" } : undefined;
}

/** The unit wish one message states (typed shorthand already written out, quoted text already taken out), or undefined. */
export function unitWishIn(said: string): { value: UnitWish; scope: Scope } | undefined {
  let text = said;
  for (const [word, sign] of SIGNS) text = text.replace(word, sign);
  if (!new RegExp(ANY).test(text)) return undefined;
  if (/[ⒸⒻ]/.test(text)) text = text.replace(/\b(not|never|no|in|or|and|gave\s+me|instead\s+of)\s+([cf])\b(?!['’]|\s*[+#])/gi, (_m, before: string, letter: string) => `${before} ${/c/i.test(letter) ? "Ⓒ" : "Ⓕ"}`);
  text = text.replace(/\bboth\b(?=\s*(?:$|[.,!?;]|please|from|again|always|going|in\s+(?:your|all|future)))/gi, "Ⓑ")
    .replace(new RegExp(String.raw`(?:\bboth\s+(?:in\s+)?)?${ANY}(?:${JOINT}${ANY})+(?:\s+(?:both|side\s+by\s+side|in\s+(?:brackets|parentheses)))?`, "gi"), joined)
    .replace(new RegExp(String.raw`\bboth\s+(?=${ANY})`, "gi"), "")
    .replace(new RegExp(String.raw`\b${WHAT}(?:${JOINT}(?:the\s+|all\s+)?(?=${WHAT}\b))`, "gi"), "");
  const aThing = aboutAThing(said), parts: Part[] = [];
  let foreign = false, more = false, apart = false; // a clause names a unit and is no wish; a clause is about something else; one thing is to be otherwise
  reading: for (const clauses of clausesIn(text)) {
    const sentence = clauses.map((c) => c.text).join(", "), question = /\?$/.test(sentence), last = clauses.length - 1;
    const lasts = clauses.some((c) => filler(c.text) && STANDING.test(c.text)) || OPENS_LASTING.test(sentence); // "Starting now, answer in Celsius"
    let held = clauses.some(theirWord);
    for (const [i, c] of clauses.entries()) {
      const clause = c.text;
      if (foreignLabel(c)) { foreign = more = true; break reading; } // what follows is theirs to the end
      const asks = i === last && question && !/\b(?:ok(?:ay)?|alright|please|pls|plz|thanks)\s*\?$/i.test(sentence);
      const part = partOf(clause);
      if (part && !(asks && !ORDERS_POLITELY.test(clause))) { if (held) foreign = more = true; else parts.push(lasts ? { ...part, standing: true } : part); continue; }
      if (heldBack(c)) held = true;
      const there = ELSEWHERE.exec(clause)?.[1], before = parts.at(-1)?.value;
      if (APART.test(clause) || (there && before && METRIC_SIDE.includes(there) !== (before === "metric" || before === "celsius"))) apart = true;
      if (new RegExp(ANY).test(clause)) { if (!BESIDE.test(clause) && !asks && !ASKS_HIM.test(clause)) foreign = true; more = true; continue; }
      if (!filler(clause) && !BESIDE.test(clause)) more = true;
    }
  }
  // A thing is made or spoken of: only "from now on" in the wish itself still means his answers.
  const his = aThing ? parts.filter((p) => p.standing && SAYS_LASTING.test(said)) : parts;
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
