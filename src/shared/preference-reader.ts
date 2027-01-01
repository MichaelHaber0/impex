// Reading how a person likes to be answered from their own words (ADR-0135): pure text rules, no file, no store, no
// model. Shared by the owner's preference learner (src/memory/learn.ts, which re-exports all of it) and the public
// platform (src/public/conversation.ts), which must not import the owner's memory modules (ADR-0170).
export type PreferenceDim = "length" | "technical" | "format" | "emoji" | "tone" | "questions" | "progress" | "units";
export type LearningMode = "auto" | "explicit" | "off";
export type Scope = "session" | "always" | "correction";

export interface Reading { dim: PreferenceDim; value: string; scope: Scope }

/** What each value means, as one sentence about `who` (the note's text) and as a few words (the style block). */
export const VALUES: Record<PreferenceDim, Record<string, { note: (who: string) => string; style: string }>> = {
  length: {
    short: { note: (w) => `${w} prefers short, concise answers.`, style: "short, concise answers: lead with the answer, no padding" },
    detailed: { note: (w) => `${w} prefers detailed, thorough answers.`, style: "detailed, thorough answers with the reasoning" },
  },
  technical: {
    expert: { note: (w) => `${w} is technical: skip beginner explanations.`, style: "technical: skip beginner explanations, use the precise terms" },
    plain: { note: (w) => `${w} prefers plain-language explanations without jargon.`, style: "plain language: explain terms, no jargon" },
  },
  format: {
    bullets: { note: (w) => `${w} prefers bullet points.`, style: "bullet points" },
    prose: { note: (w) => `${w} prefers plain prose over bullet lists.`, style: "plain prose, not bullet lists" },
  },
  emoji: { none: { note: (w) => `${w} prefers no emojis.`, style: "no emojis" } },
  tone: {
    casual: { note: (w) => `${w} prefers a casual, relaxed tone.`, style: "casual, relaxed tone" },
    formal: { note: (w) => `${w} prefers a formal, professional tone.`, style: "formal, professional tone" },
  },
  questions: {
    fewer: { note: (w) => `${w} prefers fewer questions: decide routine details yourself.`, style: "fewer questions: settle routine details yourself" },
    more: { note: (w) => `${w} prefers to be consulted on details before you decide them.`, style: "check details with him before deciding them" },
  },
  progress: {
    brief: { note: (w) => `${w} prefers results over progress updates.`, style: "results only, no running commentary" },
    detailed: { note: (w) => `${w} prefers regular progress updates.`, style: "regular progress updates while working" },
  },
  // E-2911: which units he reads. One value: who wants Celsius and miles says so in a note of his own.
  units: {
    metric: { note: (w) => `${w} wants metric units only (km, m, kg, °C), never miles, feet, pounds or Fahrenheit.`, style: "metric units only (km, m, kg, °C): a value in another unit is converted, and no miles, feet, pounds or Fahrenheit are put beside it" },
    imperial: { note: (w) => `${w} wants US units only (miles, feet, pounds, °F), never metric ones.`, style: "US units only (miles, feet, pounds, °F): a metric value is converted, and no metric value is put beside it" },
    celsius: { note: (w) => `${w} wants temperatures in Celsius only, never Fahrenheit.`, style: "temperatures in Celsius only: a Fahrenheit value is converted, and no Fahrenheit value is put beside it" },
    fahrenheit: { note: (w) => `${w} wants temperatures in Fahrenheit only, never Celsius.`, style: "temperatures in Fahrenheit only: a Celsius value is converted, and no Celsius value is put beside it" },
  },
};

export function preferenceNote(dim: PreferenceDim, value: string, who = "Michael"): string {
  return VALUES[dim][value]!.note(who);
}

// Where the words stand decides as much as the words (E-211): "be brief" is about IMPEX's answers when that is what he
// says, and about a voicemail in "be brief in the voicemail you leave". Three kinds of rule:
// - a phrase counts when its clause starts with it (after LEAD), names nothing else behind it (TAIL, or no OTHER thing)
//   and no other clause is about something else ("plan a trip to Rome, keep it brief" is about the plan);
// - `named`: the words name IMPEX or its answers ("your answers are too long"), so the rest may be about anything;
// - `fact`: what he says about himself ("I'm a developer") holds whatever else the message asks for.
// None counts when someone else said it ("the teacher said be concise") or in a pasted letter.
interface Rule { dim: PreferenceDim; value: string; re: RegExp; named?: true; fact?: true }
const ANSWERS = String.raw`(?:answers?|replies|responses|messages|explanations?)`;
const YOURS = String.raw`your\s+${ANSWERS}`;
const VERY = String.raw`(?:(?:way|much|far|a\s+(?:bit|little)|very|really|so|always|still|all|nice\s+and)\s+)*`;
const EMOJIS = String.raw`(?:emojis?|emoticons?|smiley\s+faces|smileys?)`;
const BULLETS = String.raw`(?:bullet\s+(?:points?|lists?)|bullets?)`;
const HATE = String.raw`(?:I\s+)?(?:(?:really|honestly|absolutely|kinda)\s+)?(?:hate|can't\s+stand|don't\s+(?:like|want|need))(?:\s+(?:the|these|your|getting|reading))?`;
const PROSE = String.raw`(?:sentences|paragraphs|prose|text)`;
const FORMAL = String.raw`(?:formal|professional)`;
/** A beginner at this, or at computers: "a beginner at chess" and "new to this town" say nothing of how to explain. */
const AT_THIS = String.raw`(?=\s*(?:$|[,.!?;:]|(?:and|so|but|here|stuff|kind\s+of)\b|(?:at|in|with|to|on)\s+(?:(?:this|that|it|all\s+(?:of\s+)?this)\s*(?:$|[,.!?;:]|(?:and|so|but|stuff|kind\s+of)\b)|coding|programming|computers?|software|tech(?:nology)?)))`;
/** "Don't ask" with nobody else named behind it: "no need to ask Bob" is about Bob. */
const ASK = String.raw`ask(?!\s+(?!(?:me|first|back|for|so|about|any|every|each|all|again|permission|questions?|too|that|this|these|those|stupid|dumb|silly|unnecessary|more|clarifying|follow|if|when|unless|because|cuz|or|and|just|please|thanks|before|twice|now|always|here|anymore|IMPEX|bro|man|dude)\b)[\w'])`;
const CASUAL = String.raw`(?:casual|relaxed|informal|chill|lowkey)`;
// Units (E-2911). The words name what they are about (temperatures, units), so the rest of the message may be about
// anything else: `named`. A verb counts only as an order: "use Celsius", not "should I use Celsius or Fahrenheit".
const CELSIUS_WORD = String.raw`(?:cel[cs]ius|centigrade)`, FAHRENHEIT_WORD = String.raw`f(?:ah|a)rh?en?h(?:ei|ie|e)(?:gh)?t`; // as people spell them: celcius, farenheit
const CELSIUS = String.raw`(?:degrees\s+)?${CELSIUS_WORD}`;
const FAHRENHEIT = String.raw`(?:degrees\s+)?${FAHRENHEIT_WORD}`;
const METRIC = String.raw`(?:the\s+)?metric(?:\s+(?:units|system|measurements?))?`;
const US_UNITS = String.raw`(?:(?:the\s+)?(?:imperial|US(?:\s+customary)?|american)\s+(?:units|system|measurements?)|imperial)`;
const TEMPS = String.raw`(?:(?:all\s+|the\s+|my\s+|any\s+)?(?:temperatures?|temps?|weather|forecasts?))`;
const MEASURES = String.raw`(?:(?:all\s+|the\s+|my\s+|any\s+)?(?:units|measurements?|distances|weights|heights|lengths|everything))`;
/** Where an order of his can start: at the beginning, behind a mark, or behind a word that leads one in ("so use metric", "can you use
 *  Celsius", "from now on ..."). "Scientists always use Celsius", "most countries use metric" and "weather apps show temperatures in
 *  Celsius" have somebody else in that place, "why do Americans never use metric" has too, and "do you use Celsius?" asks. */
const FROM_HIM = String.raw`(?<=^|[,.;:!?(]\s*|\b(?:please|kindly|and|so|but|also|just|now|ok|okay|hey|then|plus|IMPEX|on|forward|onwards?|today|future|general|default|rule)[\s,]+|\b(?:can|could|would|will)\s+you\s+(?:please\s+)?|\byou\s+to\s+)`;
const ORDERED = String.raw`${FROM_HIM}(?:(?:always|only|just|please|kindly)\s+)*`;
const GIVE = String.raw`${ORDERED}(?:give|tell|show|send|report|write|quote)\s+(?:me\s+|us\s+)?`;
/** "temperatures in Celsius" as a wish of its own: it leads, or follows his "I want". "The forecast gives temperatures in Fahrenheit" tells what a forecast does. */
const WANTED = String.raw`(?:${FROM_HIM}|(?<=\b(?:want|need|prefer|like|keep|with)\s+))`;
const NO_MORE = String.raw`(?:${FROM_HIM}(?:never(?:\s+(?:use|give\s+me|show\s+me|send\s+me))?|no(?:\s+more)?|stop\s+(?:using|with|giving\s+me|sending\s+me|showing\s+me)|don't\s+(?:use|give\s+me|send\s+me|show\s+me)|${HATE})|without)`;
const I_USE = String.raw`I\s+(?:only\s+|just\s+)?(?:prefer|want|like|need|use|think\s+in|understand|know|read|work\s+in)`;
const NOT_THE = String.raw`,?\s+(?:not|never|no|instead\s+of|rather\s+than)\s+(?:in\s+)?`;
/** "from now on Celsius" is a wish; "in the future Celsius may be replaced" and "always metric or imperial?" are none. */
const NO_VERB = String.raw`(?!\s+(?:or|is|are|was|were|will|would|may|might|can|could|should|must|has|have|had|does|do|did|won't|isn't|aren't|gets?|became|becomes?|remains?|stays?)\b)`;
const unitRules = (mine: string, theirs: string, what: string): string[] => [
  String.raw`${GIVE}${what}\s+(?:only\s+)?in\s+${mine}(?:\s+only)?`, String.raw`${ORDERED}use\s+${mine}(?!\s+or\b)(?:\s+only)?(?:\s+(?:for|with)\s+${what})?`,
  String.raw`${WANTED}${what}\s+(?:(?:should|must)\s+be\s+)?(?:only\s+|always\s+)?in\s+${mine}(?:\s+only)?`, String.raw`(?:${mine}\s+only|only\s+(?:in\s+)?${mine})(?!\s*\?)`,
  String.raw`(?:in\s+)?${mine}${NOT_THE}${theirs}`, String.raw`${NO_MORE}\s+${theirs}`, String.raw`${I_USE}\s+${mine}(?!\s+or\b)`,
  String.raw`${FROM_HIM}always\s+(?:in\s+)?${mine}${NO_VERB}`, String.raw`(?:from\s+now\s+on|going\s+forward|in\s+(?:the\s+)?future|by\s+default|as\s+a\s+rule)[,:]?\s+(?:in\s+|only\s+|just\s+)?${mine}${NO_VERB}`,
  String.raw`my\s+units?\s+(?:is|are)\s+${mine}`,
];
const rule = (dim: PreferenceDim, value: string, parts: string[], kind: { named?: true; fact?: true } = {}): Rule => ({ dim, value, re: new RegExp(String.raw`(?<![\w'])(?:${parts.join("|")})(?![\w'])`, "i"), ...kind });
const RULES: Rule[] = [
  rule("length", "short", [
    String.raw`(?:keep|make)\s+${YOURS}\s+${VERY}(?:short(?:er)?|brief(?:er)?|concise)`, String.raw`${YOURS}\s+(?:are|were|is|get|keep\s+getting|have\s+been)\s+${VERY}(?:too\s+)?(?:long|wordy|verbose)`, String.raw`(?:shorten|cut\s+down)\s+${YOURS}`,
  ], { named: true }),
  rule("length", "short", [
    String.raw`keep\s+(?:${ANSWERS}|it|things|this|that)\s+${VERY}(?:short|brief|concise)`, String.raw`(?:short|shorter|brief|briefer|concise)\s+${ANSWERS}`,
    String.raw`be\s+${VERY}(?:more\s+)?(?:brief|concise|succinct)`, String.raw`(?:be\s+)?less\s+(?:wordy|verbose|chatty|detail|text|words)`, String.raw`fewer\s+words`,
    String.raw`get\s+(?:straight\s+)?to\s+the\s+point`, String.raw`(?:too|so)\s+much\s+text`, String.raw`(?:a|another|such\s+a)\s+wall\s+of\s+text`, String.raw`too\s+(?:long|wordy|verbose)|shorter`, String.raw`tldr(?:\s+style)?(?:\s+${ANSWERS})?`, String.raw`just\s+(?:(?:tell|give)\s+me\s+)?the\s+answers?`, String.raw`short\s+and\s+(?:sweet|simple)`,
    String.raw`cut\s+(?:out\s+)?the\s+(?:fluff|waffle|filler|essays?|small\s+talk)`, String.raw`no\s+(?:fluff|waffle|filler|padding|essays?|long\s+(?:${ANSWERS}|paragraphs|texts?))`,
    String.raw`(?:stop|no\s+more|enough)\s+(?:with\s+)?(?:the\s+|these\s+)?(?:writing\s+(?:me\s+)?|sending\s+(?:me\s+)?)?(?:such\s+)?(?:novels|essays|walls\s+of\s+text|long\s+${ANSWERS}|rambling)`,
    String.raw`you're\s+${VERY}(?:too\s+)?(?:rambling|wordy|verbose|long-winded)`, String.raw`you\s+(?:talk|write|say)\s+${VERY}too\s+much`, String.raw`don't\s+(?:write|say)\s+(?:so|that|this)\s+much`,
    String.raw`${HATE}\s+(?:(?:such|so)\s+)?(?:long|wordy|endless|huge)\s+(?:${ANSWERS}|paragraphs|texts?)`,
    String.raw`the\s+(?:short\s+version|bottom\s+line|gist|main\s+points?|key\s+points?)`, String.raw`(?:one|two|three|a\s+few|a\s+couple\s+of|[1-3])\s+(?:sentences?|lines?)\s+(?:(?:is|are)\s+(?:enough|plenty|fine)|max|at\s+most|tops)`,
    String.raw`I\s+(?:don't\s+have\s+(?:the\s+)?time|have\s+no\s+time|don't\s+want)\s+to\s+read\s+(?:all\s+)?(?:of\s+)?(?:that|this|it)`, String.raw`nobody\s+reads\s+${ANSWERS}\s+(?:this|that)\s+long`,
  ]),
  rule("length", "detailed", [
    String.raw`${YOURS}\s+(?:are|were|is|get|have\s+been)\s+${VERY}(?:too\s+)?(?:short|brief|thin|terse|vague)`, String.raw`(?:make|keep)\s+${YOURS}\s+${VERY}(?:longer|more\s+(?:detailed|thorough))`,
  ], { named: true }),
  rule("length", "detailed", [
    String.raw`(?:long|longer|fuller|(?:more\s+)?(?:detailed|thorough|in-?depth))(?:,?\s+(?:detailed|thorough|in-?depth))?\s+${ANSWERS}`, String.raw`(?:explain|answer)\s+(?:it\s+|this\s+|that\s+|things\s+|everything\s+)?(?:in\s+(?:more|full|greater)\s+detail|more\s+fully|in\s+depth|thoroughly)`,
    String.raw`${HATE}\s+(?:(?:such|so)\s+)?(?:short|brief|one[-\s]line)\s+${ANSWERS}`, String.raw`too\s+(?:short|brief|terse)|more\s+details?|elaborate(?:\s+more)?|go\s+(?:deeper|in\s+depth|into\s+(?:more\s+)?(?:detail|depth))`, String.raw`don't\s+(?:be\s+so\s+(?:brief|short|terse)|hold\s+back\s+(?:on\s+)?(?:the\s+)?details?|leave\s+(?:out\s+)?(?:the\s+)?details?(?:\s+out)?)`,
    String.raw`the\s+(?:full|long|whole)\s+(?:explanation|answer|version|story)(?:,?\s+not\s+(?:a|the)\s+(?:summary|short\s+version))?`,
  ]),
  rule("technical", "expert", [
    String.raw`I'm\s+(?:an?\s+)?(?:(?:senior|software|backend|frontend|web|full[-\s]?stack)\s+)*(?:developer|engineer|programmer|coder|dev)(?!\s+(?:advocate|relations|recruiter|manager|friend|job|role|position))`,
    String.raw`I'm\s+(?:technical|not\s+a\s+beginner${AT_THIS})`, String.raw`I\s+(?:know\s+how\s+to\s+(?:code|program)|(?:write\s+(?:code|software)|code|program)\s+for\s+a\s+living)`,
  ], { fact: true }),
  rule("technical", "expert", [
    String.raw`(?:skip|no\s+need\s+(?:to\s+explain|for))\s+the\s+(?:basics|eli5|beginner\s+(?:stuff|parts?)|intro(?:\s+(?:stuff|parts?))?)`, String.raw`(?:you\s+)?don't\s+(?:(?:need|have)\s+to\s+)?explain\s+(?:the\s+)?(?:basics|programming|coding|code)(?:\s+to\s+me)?`,
    String.raw`be\s+(?:more\s+)?technical`, String.raw`use\s+(?:the\s+)?(?:\w+\s+)?(?:terms|terminology|jargon)\s+with\s+me`, String.raw`use\s+(?:the\s+)?(?:technical|industry|proper|precise|right|correct)\s+(?:terms|terminology)`, String.raw`(?:full\s+|technical\s+)?jargon\s+(?:is\s+)?(?:ok(?:ay)?|fine|welcome)`,
    String.raw`the\s+technical\s+(?:breakdown|version|explanation)`, String.raw`talk\s+to\s+me\s+like\s+(?:I'm\s+)?an?\s+(?:dev|developer|engineer|programmer|expert|pro)`, String.raw`assume\s+(?:that\s+)?I\s+know\s+(?:the\s+basics|what\s+[^,.!?]{1,40}\s+(?:is|are|means?))`,
  ]),
  rule("technical", "plain", [
    String.raw`I'm\s+(?:not\s+(?:very\s+|really\s+)?(?:technical|tech[-\s]?savvy)|not\s+(?:very\s+|really\s+)?good\s+with\s+(?:computers|tech(?:nology)?)|not\s+an?\s+(?:techie|tech\s+person|programmer|developer|engineer)|(?:a\s+(?:complete\s+|total\s+|absolute\s+)?beginner|new(?!\s+here))${AT_THIS})`,
  ], { fact: true }),
  rule("technical", "plain", [
    String.raw`(?:explain|talk|speak|say)\s+(?:it\s+|this\s+|that\s+|things\s+)?(?:to\s+me\s+)?(?:(?:more\s+)?simply|in\s+(?:plain|simple|simpler)\s+(?:english|language|words|terms)|like\s+(?:I'm\s+(?!an?\s+(?:expert|pro|dev|developer|engineer|programmer)\b)[\w' ]{1,40}|a\s+normal\s+person))`,
    String.raw`(?:in\s+)?(?:plain|simple)\s+(?:english|language|words|terms)|eli5`, String.raw`(?:less|no|stop\s+(?:using|with)(?:\s+the)?|without)\s+(?:jargon|acronyms)`, String.raw`too\s+technical`,
    String.raw`use\s+(?:simple|simpler|easier|plain|everyday|normal)\s+(?:words|language|english|terms)`, String.raw`stop\s+using\s+(?:big\s+words|fancy\s+words|technical\s+(?:words|terms)|words\s+I\s+don't\s+(?:understand|know))`,
    String.raw`keep\s+(?:it|things)\s+simple\s+for\s+(?:an?\s+)?(?:non[-\s]?(?:expert|technical\s+person|techie)|beginner|layman|normal\s+person|dummies)`,
    String.raw`I\s+(?:have\s+no\s+idea|don't\s+(?:know|understand))\s+what\s+(?:those|these|the|half\s+(?:of\s+)?(?:those|these|the)|all\s+(?:those|these))\s+(?:words|terms)\s+mean`, String.raw`I\s+don't\s+(?:get|understand)\s+(?:the\s+)?(?:tech(?:nical)?\s+(?:stuff|terms|words)|jargon)`, String.raw`not\s+a\s+(?:programmer|developer|techie)`,
  ]),
  rule("format", "bullets", [String.raw`(?:use|put|write|give\s+me)\s+${BULLETS}\s+in\s+${YOURS}`], { named: true }),
  rule("format", "bullets", [
    String.raw`(?:use\s+|(?:answer|reply)\s+(?:in|with)\s+|(?:I\s+(?:like|prefer|want)|give\s+me)\s+)?${BULLETS}(?:\s+(?:in|for)\s+${ANSWERS}|\s+(?:instead\s+of|over|not)\s+${PROSE})?`,
    String.raw`(?:I\s+(?:like|prefer|want)|give\s+me)\s+lists`, String.raw`(?:(?:I\s+(?:like|prefer|want)|give\s+me)\s+)?lists\s+(?:instead\s+of|over|not)\s+(?:${PROSE}|(?:big\s+|long\s+)?(?:blocks|walls)\s+of\s+text)`,
    String.raw`(?:a\s+list|lists|${BULLETS})\s+(?:is|are|would\s+be)\s+(?:easier|better|nicer)(?:\s+to\s+read)?`,
  ]),
  rule("format", "prose", [
    String.raw`(?:no(?:\s+more)?|stop\s+(?:using|with)(?:\s+the)?|fewer|without|drop\s+the|enough\s+(?:with\s+)?(?:the\s+)?|don't\s+use(?:\s+any)?|${HATE})\s+(?:${BULLETS}|lists|tables)(?:\s+(?:or|and)\s+(?:${BULLETS}|lists|tables))?`,
    String.raw`(?:(?:write|answer|reply|talk)\s+(?:it\s+|this\s+|to\s+me\s+)?(?:as|in|with|using)\s+|in\s+|use\s+)?(?:normal|full|whole|proper|plain|regular)\s+${PROSE}(?:,?\s+(?:instead\s+of|not)\s+(?:a\s+list|${BULLETS}|lists))?`, String.raw`${BULLETS}\s+(?:annoy|bother)\s+me`, String.raw`${PROSE}\s+(?:is|are)\s+(?:fine|better|easier|nicer)(?:\s+to\s+read)?`,
  ]),
  rule("emoji", "none", [String.raw`(?:no(?:\s+more)?|stop\s+(?:using|with|putting)(?:\s+the)?|fewer|less|drop\s+the|leave\s+out(?:\s+the)?|don't\s+(?:use|put)(?:\s+any)?|${HATE})\s+${EMOJIS}\s+in\s+${YOURS}`], { named: true }),
  rule("emoji", "none", [
    String.raw`(?:no(?:\s+more)?|stop\s+(?:using|with|sending)(?:\s+(?:the|so\s+many|me))?|without(?:\s+any)?|fewer|less|(?:drop|lose|skip|leave\s+out)(?:\s+(?:the|all))?|enough(?:\s+with)?(?:\s+(?:the|these))?|don't\s+use(?:\s+(?:any|so\s+many))?|${HATE}|too\s+many)\s+${EMOJIS}`,
  ]),
  rule("tone", "casual", [String.raw`(?:you're|you\s+are|you\s+sound)\s+${VERY}too\s+(?:formal|stiff|robotic)`, String.raw`(?:be|talk|sound)\s+${VERY}(?:(?:more\s+)?${CASUAL}|less\s+(?:formal|stiff|robotic))\s+(?:with|to)\s+me`], { named: true }),
  rule("tone", "casual", [
    String.raw`(?:be|talk|sound|stay)\s+${VERY}(?:(?:more\s+)?${CASUAL}|less\s+(?:formal|stiff|robotic))`, String.raw`keep\s+(?:it|things)\s+${VERY}${CASUAL}`, String.raw`loosen\s+up`, String.raw`(?:stop\s+being|no\s+need\s+to\s+be|don't\s+be)\s+so\s+(?:formal|stiff|robotic)`,
    String.raw`(?:talk|speak|write)\s+(?:to\s+me\s+)?like\s+(?:a\s+(?:friend|buddy|human|real\s+person)|we're\s+friends)`,
  ]),
  rule("tone", "formal", [String.raw`(?:you're|you\s+are|you\s+sound)\s+${VERY}too\s+(?:casual|informal|chatty)`, String.raw`(?:be|talk|sound)\s+${VERY}(?:more\s+)?${FORMAL}\s+(?:with|to)\s+me`], { named: true }),
  rule("tone", "formal", [
    String.raw`(?:be|talk|sound|stay)\s+${VERY}(?:more\s+)?${FORMAL}`, String.raw`keep\s+(?:it|things)\s+${VERY}(?:${FORMAL}|proper)`, String.raw`(?:use\s+)?(?:an?\s+)?(?:${FORMAL}|business|respectful(?:\s+business)?)\s+(?:tone|language)`,
    String.raw`(?:no|don't\s+use(?:\s+any)?|stop\s+using)\s+slang`, String.raw`(?:stop\s+being|don't\s+be)\s+so\s+(?:casual|chatty|informal)`,
  ]),
  rule("questions", "fewer", [
    String.raw`(?:stop|quit)\s+(?:asking(?:\s+me)?(?:\s+(?:(?:so\s+many|all\s+(?:these|those)|these|stupid)\s+)?(?:questions|things|stuff|follow[-\s]?ups?))?|bugging\s+me|checking\s+with\s+me)`, String.raw`(?:(?:ask|asking)\s+(?:me\s+)?)?(?:fewer|less|so\s+many)\s+questions`, String.raw`(?:no|zero)(?:\s+more)?\s+(?:follow[-\s]?up\s+|clarifying\s+)?questions`, String.raw`one\s+question\s+(?:max|at\s+most)(?:\s+per\s+(?:message|answer|reply))?`, String.raw`stop\s+(?:interrogating|questioning)\s+me`,
    String.raw`(?:decide|figure)\s+(?:it\s+|that\s+|the\s+details\s+|things\s+|everything\s+|small\s+things\s+|routine\s+things\s+)?(?:out\s+)?(?:yourself|on\s+your\s+own)`, String.raw`use\s+your\s+(?:own\s+)?judge?ment`,
    String.raw`(?:(?:you\s+)?don't\s+(?:(?:need|have)\s+to\s+)?|no\s+need\s+to\s+)(?:${ASK}(?:\s+me)?(?:\s+(?:first|back|for\s+permission|so\s+much|about\s+(?:every|each|all\s+the|small|little)\s+(?:(?:single|small|little|tiny)\s+)?(?:thing|detail|step)s?))?|(?:bother|bug)\s+me\s+with\s+(?:(?:small|little|minor|every|these)\s+)?(?:decisions?|details?|things?|stuff|questions?))`,
    String.raw`you\s+ask\s+(?:me\s+)?${VERY}(?:too\s+)?(?:many\s+(?:questions|things)|much)`, String.raw`why\s+do\s+you\s+keep\s+asking(?:\s+me)?(?:\s+(?:things|questions|stuff))?`,
  ]),
  rule("questions", "more", [
    String.raw`(?:double[-\s]?check|check(?:\s+in)?)\s+with\s+me\s+(?:more(?:\s+often)?|first)`, String.raw`ask\s+(?:away|me\s+(?:more\s+(?:often|questions)|stuff|first|before\s+you\s+(?:decide|do)\s+(?:anything|things|something)))`, String.raw`feel\s+free\s+to\s+ask(?:\s+me)?(?:\s+(?:stuff|questions|anything))?`,
    String.raw`ask\s+me\s+(?:more\s+follow[-\s]?ups?|(?:everything|anything|whatever)\s+you\s+need)`, String.raw`more\s+questions\s+(?:is|are)\s+(?:fine|ok(?:ay)?|good|welcome)`, String.raw`keep\s+me\s+in\s+the\s+loop\s+on\s+(?:the\s+)?details`,
  ]),
  rule("progress", "brief", [
    String.raw`(?:fewer|less|no(?:\s+more)?|stop(?:\s+(?:sending|giving))?(?:\s+me)?)\s+(?:progress\s+|status\s+)?updates`, String.raw`stop\s+(?:sending|giving)\s+me\s+(?:progress|status)\s+(?:messages|reports)`, String.raw`just\s+(?:(?:tell|give)\s+me\s+)?the\s+(?:end\s+|final\s+)?(?:result|outcome)s?`,
    String.raw`no\s+need\s+to\s+tell\s+me\s+(?:every|each)\s+(?:step|thing|detail)`, String.raw`(?:only|just)\s+(?:(?:message|tell|text|ping|write)\s+me|say\s+(?:done|so))\s+when\s+(?:it's|it\s+is|you're|you\s+are|everything's|everything\s+is)\s+(?:done|finished|ready)`,
    String.raw`(?:a\s+|one\s+)?(?:quick|short|single)\s+(?:update|message|text|ping)\s+when\s+(?:it's\s+|you're\s+)?(?:done|finished|ready)`, String.raw`(?:don't|stop)\s+narrat(?:e|ing)(?:\s+(?:everything|every\s+step|what\s+you're\s+doing))?`, String.raw`(?:I\s+)?(?:don't\s+need|no)\s+(?:a\s+|the\s+)?play[-\s]by[-\s]play`,
  ]),
  rule("progress", "detailed", [
    String.raw`more\s+(?:progress\s+|status\s+)?updates`, String.raw`keep\s+me\s+(?:posted|updated|in\s+the\s+loop)(?:\s+with\s+(?:the\s+|all\s+the\s+)?details)?`, String.raw`(?:I\s+(?:want|like|need)|give\s+me|send\s+me)\s+(?:(?:regular|frequent|constant|detailed|progress|status)\s+)*(?:updates|progress\s+reports)`,
    String.raw`(?:I\s+(?:want|like|need)|give\s+me|send\s+me)\s+an?\s+(?:status|progress)\s+update\s+every\s+[\w ]{1,20}`, String.raw`tell\s+me\s+what\s+you're\s+doing`, String.raw`update\s+me\s+(?:on|at|after)\s+every\s+step`,
  ]),
  // The wider wish first: "metric only, never Fahrenheit" is metric.
  rule("units", "metric", unitRules(METRIC, String.raw`(?:${US_UNITS}|miles|feet|inches)(?:(?:,\s*|\s+(?:or|and)\s+)(?:miles|feet|pounds|inches|ounces|yards|gallons|fahrenheit))*`, MEASURES), { named: true }),
  rule("units", "imperial", unitRules(US_UNITS, METRIC, MEASURES), { named: true }),
  rule("units", "celsius", unitRules(CELSIUS, FAHRENHEIT, TEMPS), { named: true }),
  rule("units", "fahrenheit", unitRules(FAHRENHEIT, CELSIUS, TEMPS), { named: true }),
];

/** Phone typing without apostrophes and in shorthand, written out, so that every rule needs one spelling. */
const TYPED: Array<[RegExp, string]> = [
  [/\btl;\s?dr\b/gi, "tldr"], [/[’‘´]/g, "'"], [/\b(do|does|is|was|are|did|ca|wo)nt\b/gi, "$1n't"], [/\bdo\s+not\b/gi, "don't"], [/\bim\b|\bI\s+am\b/gi, "I'm"], [/\byoure\b/gi, "you're"], [/\bthats\b/gi, "that's"], [/\bid\s+(?=like|love|prefer|rather|appreciate)/gi, "I'd "],
  [/\bits\s+(?=done|finished|ready|too\b|way\b|hard\b|easier\b|annoying\b)/gi, "it's "], [/\bu\b/gi, "you"], [/\bur\b/gi, "your"], [/\b(?:pls|plz)\b/gi, "please"], [/\b(?:ty|tysm|thx|thnx|kthx)\b/gi, "thanks"],
  // E-2911: "never use emojis" is "from now on don't use emojis", the wording a standing wish most often has, and no rule
  // read it. Only as an order of his: "my boss never uses emojis" and "I never use bullets" say nothing of his answers.
  [new RegExp(String.raw`${FROM_HIM}(?:never(?:\s+ever)?|don't\s+ever)\s+(?=(?:use|send|put|ask|write|give|narrate|be|talk|bug|bother)\b)`, "gi"), "from now on don't "],
];
const STANDING = /\b(?:always|from\s+now\s+on|going\s+forward|in\s+(?:the\s+)?future|every\s+time|each\s+time|by\s+default|as\s+a\s+rule|permanently|in\s+general|generally)\b/i;
const ONCE = /\b(?:this\s+time|for\s+now|just\s+this\s+once|this\s+once|for\s+this\s+(?:one|answer|reply|task|question|chat|conversation)|right\s+now|in\s+a\s+(?:hurry|rush))\b/i;
const GENERAL = /\bI\s+(?:like|prefer|hate|want)\b|\bI'm\s+(?:an?\s+)?(?:\w+\s+)?(?:developer|engineer|programmer|coder|dev|technical|beginner|not)\b/i;
const NEGATION = /\b(?:don't|never|not|no\s+need\s+to|doesn't|isn't|wasn't)\s+(?:[\w']+\s+){0,4}$/i;
// "Stop using emojis", "never use bullets": a short message that starts by ending something is a standing preference;
// a long one ("stop asking me about the venmo payments, just pay them") is about that matter, this conversation only.
const SHORT_STANDING = /^\s*(?:please\s+)?(?:stop|never|quit)\b/i;
const WHEN_YOU = String.raw`when(?:ever)?\s+(?:you\s+(?:answer|reply|respond|write|talk|explain|text)|(?:answering|replying|writing|talking))(?:\s+(?:to\s+)?me)?`;
/** Words that may stand before the preference without making it about something else. */
const LEAD = new RegExp(String.raw`^(?:(?:please|kindly|hey|hi|yo|bro|dude|ok(?:ay)?|so|and|also|well|hmm|ugh|just|now|again|still|too|way|much|far|bit|really|honestly|actually|seriously|maybe|perhaps|try\s+to|start|IMPEX|always|(?:from\s+)?now\s+on|going\s+forward|in\s+(?:the\s+)?future|in\s+general|generally|by\s+default|as\s+a\s+rule|next\s+time|this\s+time|for\s+(?:now|me|this\s+one)|with\s+me|a\s+(?:bit|little)|kinda|kind\s+of|(?:can|could|would|will)\s+you|you\s+(?:should|can|could|may|must|need\s+to|have\s+to)|I'd\s+(?:like|love|prefer|rather|appreciate)(?:\s+(?:you|it\s+if\s+you|if\s+you))?(?:\s+(?:to|have|get|would|could|an?))?|I\s+(?:only\s+|just\s+|really\s+)?(?:want|need|like|prefer|request)(?:\s+you)?(?:\s+to)?|give\s+me|(?:answer|reply|write|respond|talk)(?:\s+(?:to\s+)?me)?|as\s+I\s+said|like\s+I\s+said|I\s+(?:said|told\s+you|asked\s+you)(?:\s+to)?|that\s+(?:is|was)|that's|it\s+(?:is|was)|it's|this\s+is|${WHEN_YOU})(?![\w'])[\s,:]*)*$`, "i");
/** Words that may follow it. */
const TAIL = new RegExp(String.raw`^(?:[\s,]*(?:please|thanks|thank\s+you|ok(?:ay)?|from\s+now\s+on|going\s+forward|always|in\s+general|generally|by\s+default|as\s+a\s+rule|next\s+time|this\s+time|for\s+now|(?:just\s+)?this\s+once|right\s+now|for\s+this\s+(?:one|answer|reply|task|question|chat|conversation)|with\s+me|to\s+me|for\s+me|from\s+you|at\s+this|${WHEN_YOU}|when\s+I\s+ask(?:\s+you)?(?:\s+(?:something|a\s+question|things))?|in\s+(?:your\s+|the\s+)?${ANSWERS}|here|every\s+time|each\s+time|all\s+the\s+time|at\s+all|any\s*more|any\s+longer|in\s+(?:the\s+|all\s+)?future(?:\s+(?:${ANSWERS}|correspondence))?|again|instead|only|more|better|a\s+(?:bit|little)|so\s+much|along\s+the\s+way|as\s+you\s+go|while\s+you(?:'re)?\s+work(?:ing)?|to\s+get\s+it\s+right|if\s+(?:you're\s+)?(?:unsure|not\s+sure|in\s+doubt|you\s+need(?:\s+to)?)|IMPEX|man|bro|dude|(?:because|since|cuz|unless|even|or\s+I(?:'m|\s+won't|\s+will))\b.*)(?![\w']))*[\s,.!?]*$`, "i");
/** A clause that is about nothing: a filler, a thank you, "just do it" beside "don't ask". */
const NEUTRAL = /^(?:(?:thanks|thank\s+you|great|good|nice|cool|perfect|yes|yeah|no|relax|just\s+(?:do|decide|write|get|answer|execute)(?:\s+(?:it|that))?(?:\s+done)?|keep\s+it\s+(?:clean|real|light)|go\s+ahead|(?:that|it)(?:'s|\s+is|\s+was)\s+(?:great|good|fine|nice|ok(?:ay)?|a\s+lot|too\s+much|annoying|hard\s+to\s+read|(?:a\s+bit\s+|too\s+)?thin)|I'm\s+(?:in\s+a\s+(?:hurry|rush)|busy|driving|at\s+work|on\s+(?:my|the)\s+phone|tired)|I\s+(?:have\s+(?:no\s+|the\s+)?time|can\s+handle\s+it)|(?:because|since|cuz)\b.*)(?![\w'])[\s,.!?]*)+$/i;
/** Someone else's words: "the teacher said", "my boss wants", "I asked them to". What he said himself ("I said", "I told you") is his. */
const REPORTED = /\b(?:(?!I\b)[\p{L}']+\s+(?:said|says|told|tells|wrote|writes|asked|asks|wants|wanted|thinks|suggests|suggested|recommends|recommended|mentioned|complains|complained|replied|emailed|texted)|(?:I|we)\s+(?:told|asked)\s+(?!you\b|IMPEX\b))\b/iu;
/** A pasted letter or mail: a header line, or a greeting to somebody. */
const LETTER = /(?:^|\n)\s*(?:(?:subject|from|to|cc|sent|date)\s*:|(?:hi|hello|hey|dear|good\s+(?:morning|afternoon|evening))\s+(?!(?:impex|there|again|man|bro|buddy|dude|you)\b)[\p{L}'’.-]+(?:\s+[\p{L}'’.-]+)?\s*(?:,|\n))/iu;
/** What comes behind words that name IMPEX, when they are about something else after all: "be formal to the landlord". */
const ELSE = /^\s+(?:(?:on|in|for|to|with|at|about|of)\s+(?!me\b|my\b|you\b|your\b|general\b|this\b|here\b|now\b|(?:the\s+)?future\b)|(?:is|are|was|were|get|gets|got|have|has|had|do|don't|should|can|could|will|would)\s+(?!(?:always\s+|so\s+much\s+|much\s+)?(?:better|nicer|easier|great|best|fine|enough|plenty|what\s+I)\b))/i;
/** A thing or a person the words behind the preference could be about instead. */
const OTHER = /\b(?:e-?mails?|letters?|posts?|tweets?|reports?|docs?|documents?|essays?|articles?|proposals?|summary|captions?|bio|descriptions?|scripts?|slides?|deck|pages?|story|code|functions?|tests?|videos?|ads?|titles?|headlines?|notes?|invit\w+|resume|cv|poems?|speech|recipes?|forms?|surveys?|website|site|app|bot|newsletters?|contracts?|papers?|homework|presentations?|listings?|reviews?|group|team|boss|clients?|customers?|teachers?|his|her|him|their|them|our|us|(?:the|my|these|those|that|this)\s+[\w']+|for\s+(?!me\b|you\b|now\b)[\w']+)\b/i;
const CLAUSES = /(?<=[.!?])\s+|\s*[,;]\s*|\s+[-–—]\s+|\s+(?:and|but|then|plus)\s+|\s+(?=just\s+(?:the|give|tell|use|say)\b)|\s+so\s+(?=(?:please|just|don't|no|skip|explain|use|keep|be|you|give|talk|speak|stop|answer|write)\b)|(?<!\b(?:like|words|terms|things|stuff|what|that|because|since|cuz|if|when|as|and|or|who|just|only|please|you|to))\s+(?=(?:give\s+me|I\s+don't|I'm\s+(?:in|not|an?)|no\s+(?:more\s+)?(?:emojis?|smileys?|bullets?|lists?|jargon|fluff|slang)|bullets\s+annoy)\b)/i;
const MAX_CHARS = 300;
const MORE_WORDS = 8;

/** The how-to-answer preferences one owner message states (empty for almost every message). */
export function readPreferences(message: string): Reading[] {
  if (message.length > MAX_CHARS || LETTER.test(message)) return [];
  // Quoted and code text is someone else's words (text to send, a pasted mail): never read as his preference.
  let text = message.replace(/```[\s\S]*?```|`[^`]*`|"[^"]*"|“[^”]*”|'[^'\n]{12,}'/g, " ");
  for (const [typed, meant] of TYPED) text = text.replace(typed, meant);
  text = text.replace(/(?<=\S\s)(short|brief|clear|simple|casual|relaxed|informal|chill|lowkey|formal|professional|proper)(?:,|\s+(?:and|&))\s+(?:sweet|simple|clear|concise|direct|to\s+the\s+point|casual|relaxed|chill|friendly|fun|serious|polite|respectful|professional|formal)\b/gi, "$1").replace(/\s+/g, " ").trim();
  if (!text) return [];
  const words = text.split(" ").length;
  const out = new Map<PreferenceDim, Reading>();
  const found = (r: Rule, said: string) => {
    if (out.has(r.dim)) return;
    // "Keep your answers short" is about answers in general; "keep it short" may be about this one: counted, not saved.
    const general = /\b(?:answers|replies|responses|explanations|messages)\b/i.test(said);
    // A unit is stated, not guessed (E-2911): with a standing word, a "never", an "I use" or as the whole message
    // ("Use Celsius.") it is his from now on; beside something else ("... of ethanol? Celsius only.") it is this
    // conversation's and is never counted towards a preference.
    const units = r.dim === "units";
    const outright = STANDING.test(text) || (units ? /^(?:never|I|my)\b/i.test(said) || /\bmy\s+units?\s+(?:is|are)\b/i.test(text) || (words <= 5 && !text.includes("?")) : GENERAL.test(text) || general) || (SHORT_STANDING.test(text) && words <= 8);
    const scope: Scope = ONCE.test(text) ? "session" : outright ? "always" : units ? "session" : "correction";
    out.set(r.dim, { dim: r.dim, value: r.value, scope });
  };
  for (const r of RULES) {
    const m = r.named ? r.re.exec(text) : null;
    if (m && !REPORTED.test(text.slice(0, m.index)) && !NEGATION.test(text.slice(0, m.index)) && !ELSE.test(text.slice(m.index + m[0].length))) found(r, m[0]);
  }
  const ends = (rest: string) => TAIL.test(rest) || (!ELSE.test(rest) && !OTHER.test(rest) && rest.trim().split(" ").length <= MORE_WORDS);
  const phrases: Array<[Rule, string]> = [];
  const reported = REPORTED.test(text);
  let elsewhere = reported;
  for (const clause of text.split(CLAUSES).filter((c) => c?.trim())) {
    let about = false;
    for (const r of RULES) {
      const m = r.re.exec(clause);
      if (!m) continue;
      if (r.named) { about ||= out.has(r.dim); continue; }
      if (!LEAD.test(clause.slice(0, m.index)) || !(r.fact || ends(clause.slice(m.index + m[0].length)))) continue;
      about = true;
      // "Always use bullet points" is a rule for every answer, whatever else the message asks for; so is what he says about himself.
      if (!reported && (r.fact || STANDING.test(clause))) found(r, m[0]); else phrases.push([r, m[0]]);
    }
    if (!about && !NEUTRAL.test(clause) && !LEAD.test(clause) && !TAIL.test(clause)) elsewhere = true;
  }
  if (!elsewhere) for (const [r, said] of phrases) found(r, said);
  return [...out.values()];
}

/** For the public platform's enum-only preferences (src/public/conversation.ts): the note texts of one dimension. */
export function preferenceNotes(dim: PreferenceDim, who: string): string[] {
  return Object.keys(VALUES[dim]).map((v) => VALUES[dim][v]!.note(who));
}

// E-2911: an answer held against the unit he asked for. A value needs its number or its sign: the bare word
// ("never Fahrenheit", the novel "Fahrenheit 451") is no temperature given in it. Unit words count in lower case and
// in the plural only, so "8 Mile" and "500 Miles" stay the titles they are.
const NUMBER = String.raw`(?<![\w.,])-?\d[\d.,]*`;
const IN_FAHRENHEIT = String.raw`(?:${NUMBER}\s?)?(?:°\s?F\b|℉)|${NUMBER}\s?(?:degrees?|deg\.?)\s+(?:F\b|[Ff]ahrenheit)|${NUMBER}\s+[Ff]ahrenheit`;
const IN_CELSIUS = String.raw`(?:${NUMBER}\s?)?(?:°\s?C\b|℃)|${NUMBER}\s?(?:degrees?|deg\.?)\s+(?:C\b|[Cc]elsius|[Cc]entigrade)|${NUMBER}\s+(?:[Cc]elsius|[Cc]entigrade)`;
/** His message asks for the other side itself: "the US equivalent", "in both units", "convert it". "An American recipe" asks for nothing. */
const THEIRS_US = String.raw`\b(?:imperial|(?:US|U\.S\.|american)\s+(?:customary\s+)?(?:units?|system|measurements?|equivalent|scale)|both|either|convert\w*|conversion|equivalent)\b`;
const THEIRS_METRIC = String.raw`\b(?:metric|SI\s+units?|european\s+(?:units?|system|equivalent|scale)|both|either|convert\w*|conversion|equivalent)\b`;
const GIVEN: Record<string, { value: RegExp; named: RegExp; want: string; other: string }> = {
  celsius: { value: new RegExp(IN_FAHRENHEIT, "g"), named: new RegExp(String.raw`${FAHRENHEIT_WORD}|°\s?F\b|℉|\b(?:in|to|into|deg(?:rees?)?\.?)\s+F\b|${THEIRS_US}`, "i"), want: "temperatures in Celsius only", other: "Fahrenheit" },
  fahrenheit: { value: new RegExp(IN_CELSIUS, "g"), named: new RegExp(String.raw`${CELSIUS_WORD}|°\s?C\b|℃|\b(?:in|to|into|deg(?:rees?)?\.?)\s+C\b|${THEIRS_METRIC}`, "i"), want: "temperatures in Fahrenheit only", other: "Celsius" },
  metric: {
    value: new RegExp(String.raw`${IN_FAHRENHEIT}|${NUMBER}(?:\s?|-)(?:miles|mph|feet|ft|inches|lbs?|ounces|oz|gallons|yards)\b`, "g"),
    named: new RegExp(String.raw`\b(?:${FAHRENHEIT_WORD}|miles?|mph|feet|foot|ft|inch(?:es)?|pounds?|lbs?|ounces?|oz|gallons?|yards?)\b|°\s?F\b|℉|${THEIRS_US}`, "i"), want: "metric units only", other: "miles, feet, pounds or Fahrenheit",
  },
  imperial: {
    value: new RegExp(String.raw`${IN_CELSIUS}|${NUMBER}\s?(?:km\/h|kph|km|kilomet(?:er|re)s|kg|kilograms|kilos|cm|centimet(?:er|re)s)\b`, "g"),
    named: new RegExp(String.raw`\b(?:${CELSIUS_WORD}|km|kph|kilomet(?:er|re)s?|kg|kilograms?|kilos?|cm|centimet(?:er|re)s?|met(?:er|re)s?|grams?|lit(?:er|re)s?)\b|°\s?C\b|℃|${THEIRS_METRIC}`, "i"), want: "US units only (miles, feet, pounds, °F)", other: "metric",
  },
};
const numbersIn = (text: string): Set<string> => new Set([...text.matchAll(/\d[\d.,]*/g)].map((m) => m[0].replace(/,/g, "").replace(/\.+$/, "")));

/**
 * What an answer gives in a unit he asked never to get: the first such value as written, or undefined. A number he
 * wrote himself is his ("350 degrees" of his recipe may be repeated), a message that names the other unit asks about
 * it ("what is 100 °F in Celsius?"), and code is no prose.
 */
export function unitBreach(value: string, answer: string, asked: string): string | undefined {
  const g = GIVEN[value];
  if (!g || g.named.test(asked)) return undefined;
  const his = numbersIn(asked);
  const prose = answer.replace(/```[\s\S]*?```|`[^`\n]*`/g, " ");
  for (const m of prose.matchAll(g.value)) {
    const n = /\d[\d.,]*/.exec(m[0])?.[0].replace(/,/g, "").replace(/\.+$/, "");
    if (n === undefined || !his.has(n)) return m[0].trim();
  }
  return undefined;
}

/** What goes back to the model, once, for such an answer. */
export function unitNudge(value: string, found: string, who = "Michael"): string {
  const g = GIVEN[value]!;
  return `[IMPEX verifier - automatic check, not a message from ${who}] He asked for ${g.want}, and your answer gives "${found}". Give the whole answer again with every such value converted, and with no ${g.other} value beside it. ` +
    "A title that holds such a word stays as it is (a book, a film, a song), and so does a value his message itself asks for in that unit; any other value is converted or left out. He has not seen that answer and will read only your next one: write it as the first and only answer, with no word about this check or about that answer and its faults.";
}
