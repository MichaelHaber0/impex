// Lasting things a person once said about themselves, and the requests they matter for though no word is the same: an allergy for
// a dinner, a shoe size for sneakers, a passport for a flight, "I'm a nurse" for "where do I work" (ADR-0387). Pure code for both lines. It only decides what is shown
// to the model next to a request; what the person says now always counts more.
import { isKnownWord } from "./meaning.ts";
import { isOrdinary, wordsOf, stem } from "./words.ts";

export type Topic = "name" | "age" | "work" | "family" | "likes" | "food" | "health" | "body" | "access" | "travel" | "clothes" | "screen" | "reading" | "music" | "place" | "rhythm" | "hours" | "prices";

interface Matter {
  /** Words of a request it matters for. */
  asks?: string;
  /** The question itself. */
  asked?: RegExp;
  /** What they only tell, and it matters for that too: "my head is killing me". */
  told?: RegExp;
  /** More words that make a taste one of this kind ("I hate cilantro"). */
  things?: string;
  /** Says it all by itself. */
  fact?: RegExp;
}

const PART = "(?:knee|back|shoulder|ankle|hip|wrist|elbow|foot|feet|leg|neck|heel|achilles|hamstring|acl|meniscus|rotator cuff|shin|calf|groin|rib)s?";
const HURT = "(?:hurts?|hurting|pain|painful|sore|stiff|swollen|ach(?:e|es|ing)|injur\\w+|surgery|replace\\w*|operat\\w+|arthritis|fractur\\w+|sprain\\w*|torn|tore|broke|broken|twisted|pulled|acting up|shot|busted|wrecked|messed up|gave out|giving me trouble|(?:killing|bothering) me)";
const CANNOT = "\\bi\\b[^.!?]{0,12}\\b(?:can'?t|cannot|can not|shouldn'?t|not allowed to|trouble|struggle)\\b[^.!?]{0,20}\\b(?:stairs|walk(?:ing)?|climb(?:ing)?|lift(?:ing)?|bend(?:ing)?|kneel(?:ing)?|run(?:ning)?|jump(?:ing)?|stand (?:for|long|up))\\b";
/** "Half day is 700, full day 1100", "a lesson is 45". */
const PRICED = "(?:an?|half|full) (?:day|hour|session|class|lesson|visit|(?:hair)?cut|trip|tour)s? (?:is |are |costs? |runs? )?\\$?\\d{2,5}\\b(?! ?(?:days?|hours?|hrs?|min(?:ute)?s?|miles?|people|kids|students)\\b)";
const KIN = "(?:wife|husband|partner|girlfriend|boyfriend|fianc[eé]e?|spouse|sons?|daughters?|kids?|children|baby|mom|mum|mother|dad|father|brothers?|sisters?|twins?)";
const TRADE = "(?:nurse|student|chef|cook|pilot|coach|clerk|judge|mechanic|architect|barista|freelance\\w*|intern|ceo|cto|founder|owner|doctor|surgeon|dentist|vet|lawyer|attorney|accountant|consultant|assistant|agent|electrician|plumber|carpenter|contractor|cop|firefighter|paramedic|cashier|waiter|waitress|server|secretary|janitor|nanny|librarian|musician|artist|actor|actress|soldier|officer|technician|handyman|homemaker|sales(?:man|woman|person|rep)|"
  + "(?:teach|design|develop|manag|paint|build|photograph|writ|bak|farm|driv|truck|weld|roof|clean|landscap|bartend|edit|translat|danc|sing|market|recruit|bank|tutor|programm|research|lectur|report|produc|direct|train|hairdress|retail|engineer|\\w{3,}(?:tic|log|eer|ap))(?:er|or|ist|ian)?)";
const FIRM = "(?:business|shop|store|company|salon|studio|restaurant|caf[eé]|bakery|food (?:truck|cart|stand|stall)|gym|agency|bar|farm|firm|clinic|practice|brand|start-?up)";
const MATTERS: Record<Topic, Matter> = {
  // Who they are: asked for by name, and by "what do you know about me".
  name: {
    asked: /\bmy (?:(?:full|first|last|middle|nick|real)[- ]?)?name\b|\bwhat (?:do|should|can|will) (?:you|u) call me\b|\bwhat (?:do )?(?:i go by|(?:people|friends|they|everyone) calls? me)\b/i,
    fact: /\bmy (?:(?:full|first|last|middle|nick|real)[- ]?)?name(?:'s| is)\b|\bi go by (?=\p{L})|\b(?:call|(?:everyone|everybody|family|they all) calls?) me (?!at\b|on\b|when\b|back\b|later\b|tomorrow\b|tonight\b|today\b|in\b|if\b|asap\b|now\b|again\b|an?\b|the\b|that\b|it\b|by\b|every\b|once\b|before\b|after\b|around\b)\p{L}|\bi(?:'?m| am) (?:called|named)\b/iu,
  },
  age: {
    asked: /\bhow old (?:am i|i am)\b|\bmy (?:age|birthday|birth ?date|date of birth)\b|\bwhen (?:was|were) i born\b/i,
    // "Explain it like I'm 5" is nobody's age.
    fact: /(?<!\blike )\bi(?:'?m| am) (?:now |already |almost |only )?\d{1,3}(?: years? old| y\/?o)?(?=\s*(?:$|[.,!;]|(?:and|now|but|years?|with)\b))|\bi (?:just )?turn(?:ed)? \d{1,3}\b|\bmy (?:birthday|age|birth ?date|date of birth)(?:'s| is| was)\b|\bi was born\b/i,
  },
  place: { asks: "weather forecast nearby local delivery neighborhood", fact: /\b(?:i|we)(?:'?m|'?re| am| are)? (?:just |recently )?(?:live|living|moved|moving|based|staying) (?:in|to|at|near|on)\b|\b(?:my|our) (?:new |home )?address\b|\bhometown\b|\bhome base\b/i },
  work: {
    asked: /\bwhere (?:do|did) i work\b|\bhow much (?:do|did) i (?:make|earn|get paid)\b|\bmy (?:salary|pay|wages?|paycheck)\b|\bwho do i work for\b|\bmy (?:job|work|profession|occupation|employer|company|career)\b|\bwhat do i do(?: for (?:a living|work)| all day)?\s*[?!.]*$|\bwho(?:'?s| is|)? work(?:s|ing) (?:for|with) (?:me|us)\b|\b(?:my|our|the) (?:team|crew|staff|employees|workers|guys)\b|\b(?:write|draft|make|create|design|need|post)\b[^.?!]{0,40}\b(?:ads?|advert\w*|flyers?|slogans?|taglines?|brochures?|business cards?|newsletters?|promos?|website|(?:instagram|facebook|tiktok|linkedin|social(?: media)?|google) (?:post|caption|ad|bio|profile)s?|bio(?:graphy)?|about (?:me|us)(?: (?:page|section|text))?|job (?:post(?:ing)?|listing|description|ad)s?)\b|\b(?:my|our) (?:linkedin|resume|cv|cover letter|bio)\b/i,
    fact: new RegExp(`\\bi(?:'ve| have)? (?:also |currently |still |now )?work(?:ed)? (?!best|better|hard)(?:[\\w-]+ ){0,3}(?:as|at|for|in|with)\\b|\\b(?:it'?s|we'?re|there'?s) (?:just |only )?(?:me and|(?:two|three|four|five|six|seven|\\d+) (?:of us|people))\\b|\\bi(?:'?m| am) (?:building|launching) (?!muscle|up\\b)\\w|\\b(?:my|our) (?:team|crew|staff|employees|workers|guys)\\b|\\bi(?:'?m| am) (?:currently |now )?working (?:as|at|for)\\b|\\bmy (?:job|profession|occupation|company|business|employer) (?:is|makes|sells|does)\\b|\\bi(?:'?m| am) (?:an? |the |head |in )?(?:[\\w-]+ ){0,2}${TRADE}\\b|\\bi (?:teach|study)\\b|\\b(?:i|we) (?:run|own|founded|manage|opened|started|have) (?:an?|the|my|our|two|three) (?:[\\w'-]+ ){0,3}${FIRM}\\b|\\b(?:i|we) (?:run|own|offer|give|sell) (?:[\\w'-]+ ){0,2}(?:charters|tours|classes|lessons|workshops|rentals|camps|trips)\\b|\\bi do (?!not\\b)(?:[\\w-]+ ){0,2}(?:\\w{3,}ing|design|repairs?|hair|nails|lashes|make-?up) (?:for|at|in|out of)\\b|\\bi(?:'?m| am) (?:self[- ]employed|retired|unemployed|studying)\\b|\\bi(?:'ve| have)? (?:just )?(?:got|found|started|landed|took|have) (?:an?|my|the) (?:[\\w-]+ ){0,3}(?:job|gig|internship)\\b`, "i"),
  },
  family: {
    asked: /\b(?:my|our|the) (?:family|relatives|kids|children|twins|girls|boys)\b|\bwho (?:am i|are we) (?:married|engaged) to\b/i,
    fact: new RegExp(`\\b(?:my|our) (?:[\\w-]+ )?${KIN}\\b[^.!?]{0,20}\\b(?:is|are|was|called|named|turns?|turned)\\b|\\b(?:i|we)(?:'ve| have)(?: got)? (?:[\\w-]+ ){0,2}(?:${KIN}|siblings|dogs?|cats?)\\b|\\b(?:i|we)(?: just)? (?:got|adopted) (?:an?|two) (?:[\\w-]+ ){0,2}(?:dog|puppy|cat|kitten)s?\\b|\\b(?:mom|mum|mother|dad|father|parent) (?:of|to) (?:an?|one|two|three|four|five|six|\\d|twins|triplets)\\b|\\bi(?:'?m| am) (?:married|engaged|single|divorced|widowed|an? (?:dad|father|mom|mum|mother|parent|grand\\w+))\\b`, "i"),
  },
  food: {
    asks: "dinner lunch breakfast brunch supper snack recipe cook cooking meal menu restaurant takeout groceries bake baking dessert eat hungry potluck catering cocktail barbecue bbq picnic",
    // A party and an evening out are about food and drink as well.
    asked: /\b(?:throw|plan|host|hav(?:e|ing)|organi[sz]e|birthday|dinner|holiday|christmas|office|pool|graduation|engagement|retirement) (?:an?|the|my|our|his|her)? ?(?:[\w-]+ ){0,2}part(?:y|ies)\b|\b(?:suggest|recommend|find|pick|know|any|which|what|good|nice|cool|best) (?:(?:me|us|an?|the|some|good|nice|cool|new|local) )*(?:bars?|pubs?|brewery|winery)\b|\bhappy hour\b|\bnight out\b|\bpick[- ]me[- ]up\b|\b(?:ok(?:ay)?|safe|good|bad|healthy|allowed) for (?:me|us|my [\w-]+|the (?:kids?|children|family|baby|girls|boys|twins))\b/i,
    things: "food taste flavor cheese fish seafood shrimp shellfish meat beef pork chicken lamb egg mushroom olive onion garlic tomato cilantro coriander spinach broccoli kale tofu nut peanut almond spicy vegetable fruit chocolate coffee tea wine beer pasta rice pizza sushi burger salad soup curry bread cake pineapple banana avocado coconut mayo mustard pickle bacon oyster sugar salt caffeine alcohol carb dairy sandwich milk butter yogurt cereal juice soda noodle steak turkey bean cupcake cookie pie snack treat",
    fact: /\b(?:allerg(?:y|ic|ies)|intoleran\w+|vegetarian|vegan|pescatarian|kosher|halal|gluten|lactose|dairy[- ]free|c(?:o)?eliac|epi-?pens?|anaphyl\w+|dialysis|diabet\w+|blood (?:pressure|sugar)|hypertension|pregnan\w+|(?:we(?:'?re| are)|i'?m|i am|she(?:'?s| is)|is) expecting(?! (?:an?|it|that|this|you|them|some|the|to|my|no|more|nothing|company|guests)\b)|expecting (?:a (?:baby|girl|boy|child)|twins)|ivf|breastfeeding|low[- ](?:sodium|salt|carb|fat|sugar)|keto|(?:on|started) a diet|cholesterol|sober|alcoholic|(?:quit|stopped|gave up) (?:drinking|alcohol|booze)|(?:don'?t|do not|doesn'?t|can'?t|cannot|won'?t|refuses to|never|stopped) (?:eat|eating|drink|drinking)|i fast|fasting|ramadan|(?:can'?t|cannot|can not|shouldn'?t|not allowed to) have (?:anything with |any |much |too much )?(?:grapefruit|dairy|gluten|(?:pea)?nuts?|eggs?|milk|cheese|sugar|salt|shellfish|fish|soy|wheat|alcohol|caffeine|meat|pork|beef|chocolate|spicy))\b/i,
  },
  health: {
    asks: "medicine medication pill drug dose supplement vitamin melatonin painkiller ibuprofen aspirin advil tylenol aleve naproxen acetaminophen paracetamol antibiotic prescription headache migraine fever flu cough nausea emergency camping camp hike hiking backpacking",
    asked: /\bfirst[- ]aid\b|(?<!\bsix[- ])\bpack(?:ing)?\b(?! of\b)|\b(?:ok(?:ay)?|safe|good|bad|healthy|allowed) for (?:me|us|my [\w-]+|the (?:kids?|children|family|baby|girls|boys|twins))\b|\bcan i take\b|\bwhat i(?:'?m)? tak(?:e|ing)\b/i,
    told: /\b(?:my|his|her) (?:head|stomach|tummy|throat|chest)(?:'?s| is)? (?:hurts?|hurting|aches?|aching|pounding|killing)\b|\b(?:headache|migraine|fever|nause\w+)\b|\b(?:i|he|she)(?:'?m| am|'?s| is)? (?:feel(?:s|ing)? )?(?:so |really |kinda |a bit )?(?:sick|ill|dizzy|nauseous|unwell)\b(?! of\b)/i,
    fact: /\b(?:allerg(?:y|ic|ies)|blood (?:thinners?|pressure|sugar)|medications?|meds|prescri\w+|pacemaker|insulin|epilep\w+|seizures?|kidney|liver|thyroid|heart (?:condition|disease|attack|failure|problems?)|asthma\w*|pregnan\w+|(?:we(?:'?re| are)|i'?m|i am|she(?:'?s| is)|is) expecting(?! (?:an?|it|that|this|you|them|some|the|to|my|no|more|nothing|company|guests)\b)|expecting (?:a (?:baby|girl|boy|child)|twins)|ivf|breastfeeding|diabet\w+|hypertension|migraines|epi-?pens?|anaphyl\w+|dialysis|chemo\w*|transplant|inhaler)\b|\bmy (?:[\w-]+ )?(?:pills?|medicine|tablets?|injections?)\b|\b(?:i|he|she)(?:'?m| am|'?s| is)? (?:take|takes|taking|on) (?:my |a |his |her )?(?:[\w-]+ )?(?:\d+ ?mg|pills?|metoprolol|warfarin|eliquis|xarelto|lisinopril|metformin|statins?|prednisone|ssris?|antidepressants?|birth control|antibiotics)\b/i,
  },
  body: {
    asks: "workout exercise gym run jog yoga stretch marathon hike lift fitness swim pilates",
    asked: /\btraining\b|\btrain for\b|\b(?:suggest|recommend|find|buy|need|order|get|best|good|comfortable|comfy)\b[^.?!]{0,30}\b(?:shoes?|sneakers?|boots?|insoles?|mattress|chair)\b|\b(?:home|house|bathroom|stairs)\b[^.?!]{0,20}\bsafe(?:r|ty)?\b/i,
    // His own body, not his mother's hip.
    fact: new RegExp(`(?<!\\b(?:he|she|his|her|their|${KIN})\\b[^.!?]{0,40})\\b${PART} (?:pain|aches?|trouble|issues?|problems?|injury)\\b(?=[^.!?]{0,60}\\b(?:me|my|i)\\b)|\\bmy (?:\\w+ )?${PART}\\b[^.!?]{0,30}\\b${HURT}\\b|\\bi\\b[^.!?]{0,20}\\b${HURT} (?:my |a )(?:\\w+ )?${PART}\\b|\\bi(?:'?ve got| have| got)?(?: an?)? (?:bad|sore|injured|torn|sprained|broken|weak) ${PART}\\b|\\bi(?:'?m| am|'?ve| have| was)\\b[^.!?]{0,25}\\b(?:asthma|pregnant|heart condition|training for)\\b|\\bi (?:just )?(?:fell|slipped|tripped) (?:in|on|down|off|over|again)\\b|${CANNOT}`, "i"),
  },
  // A place somebody in a wheelchair cannot enter is no suggestion.
  access: {
    things: "restaurant brunch hotel airbnb venue museum theater cinema cafe bar pub gym pool beach park tour campground trip travel vacation holiday itinerary getaway",
    asked: /\b(?:somewhere|places?|spots?) (?:to|for|near|around|with|in)\b|\bwhere (?:can|should|could) (?:i|we) (?:go|eat|stay|meet)\b|\bnear (?:me|us)\b/i,
    fact: /\b(?:in|use|uses|using|on|have|has|need|needs) (?:an? )?(?:electric |manual )?(?:wheelchair|walker|crutches|mobility scooter|guide dog|service dog)\b|\bwheelchair (?:user|bound|access\w*)\b|\bstep[- ]free\b|\b(?:i'?m|i am|is) (?:legally |partially )?(?:blind|deaf|hard of hearing|paraplegic|quadriplegic|paraly[sz]ed)\b|\b(?:can'?t|cannot) (?:do|climb|manage|use) (?:the )?stairs\b/i,
  },
  travel: {
    asks: "trip travel flight fly vacation holiday hotel airline abroad cruise itinerary getaway airbnb",
    fact: /\b(?:passport|visa (?:expires|runs|is)|(?:afraid|scared|terrified) of (?:flying|planes|heights)|(?:hates?|can'?t stand|dislikes?) (?:flying|planes|to fly)|rather (?:take the (?:train|bus)|drive|fly)|(?:aisle|window) seat|frequent flyer|known traveler|(?:air|car|sea)sick|wheelchair|stairs)\b/i,
  },
  likes: {
    asked: /\bwhat (?:do|did) i (?:like|love|enjoy|hate|dislike)\b|\bwhat am i into\b|\bmy (?:hobb(?:y|ies)|interests?|likes|tastes?|passions?)\b|\b(?:something|anything|things?) (?:fun|to do)\b|\bwhat (?:should|can|could) (?:i|we) do (?:this|on|tonight|today|tomorrow|for fun)\b|\bdate night\b/i,
    fact: /\bi(?:'?m| am)? (?:really |absolutely |just |also |still )*(?:love|like|enjoy|hate|adore|can'?t stand|into|obsessed with|crazy about|a (?:big |huge )?fan of) (?!it\b|that\b|this\b|those\b|these\b|them\b|him\b|her\b|you\b|your\b|u\b|how\b|when\b|what\b|where\b|the (?:first|second|third|last|other|new|idea|way|look|sound|one)\b|to (?:know|see|have|get|go|be|buy|book|ask|do|say|admit|bother|bug|interrupt)\b)\w|\bmy (?:hobb(?:y|ies)|passion)(?: is| are)\b|\bi (?:also |still )?(?:play|paint|collect|surf|ski|climb|knit|sew|sing|dance|garden|volunteer) (?!it\b|that\b|this\b|with (?:it|him|her)\b)\w|\b(?:learning|practi[cs]ing) (?:the |to )?\w/i,
  },
  clothes: {
    asks: "shoe sneaker boot shirt jacket coat dress pants jeans sweater outfit clothes suit tshirt hoodie sandal",
    fact: /\b(?:size|wears?(?: an?)?)\b[^.!?]{0,20}\b(?:\d{1,2}(?:\.5)?|x{0,3}[sml]|small|medium|large)\b/i,
  },
  screen: { asks: "movie film show series watch netflix documentary cinema", things: "horror comedy thriller romance anime scary action western actor", fact: /\b(?:watched|watching|re-?watch\w*|binged|bing(?:e|ing))\b(?! (?:the|my|his|her|our|your|out|over|for) ?(?:kids?|baby|dog|cat|child\w*|game|match|weight|video|\b))/i },
  reading: { asks: "book novel read audiobook", things: "author fiction biography poetry", fact: /\b(?:finished|started|stopped|love|loved|enjoyed|been|currently|i'?m|am|still) reading (?!it\b|that\b|this\b|the (?:e?mail|report|contract|news|manual|label)\b)\w/i },
  music: { asks: "song music playlist band album concert", things: "jazz rock pop rap country classical techno singer" },
  // How their days go, for "plan my day" and "what time should I".
  rhythm: {
    asked: /\bplan (?:out )?(?:my|our|a|the) (?:day|week|weekend|morning|evening|afternoon)\b|\bmy (?:routine|schedule)\b|\bw(?:hat time|hen) should (?:i|we)\b|\b(?:daily|morning|evening|weekly|study|workout|sleep) (?:routine|schedule|plan)\b|\b(?:schedule|book|set up|arrange|plan)\b[^.?!]{0,40}\b(?:calls?|meetings?|appointments?|interviews?|sessions?)\b/i,
    fact: /\b(?:night owl|early bird|a morning person|night ?shifts?)\b|\bi(?:'?m| am| usually| always| never)? (?:work|sleep|wake up|get up|go to bed|study|train|start work|finish work|exercise)\b[^.!?]{0,20}\b(?:best (?:at|in|before|after)|(?:at|around|by|before|after|until|till) (?:\d|night|noon|midnight|dawn)|in the (?:morning|evening|afternoon)s?|mornings|nights)\b|\b(?:i|we) (?:don'?t|never|can'?t|won'?t) (?:take|do|have|accept|schedule) (?:any )?(?:[\w-]+ )?(?:calls?|meetings?|appointments?|jobs?|clients?)\b|\bno (?:calls|meetings|appointments|jobs) (?:before|after|on)\b/i,
  },
  // When their shop is open.
  hours: {
    asked: /\b(?:our|my) (?:[\w-]+ ){0,2}hours\b|\b(?:opening|business|store|shop|office|holiday) (?:hours|times?)\b|\b(?:when|what time|how late|what days) (?:do|are|will) we (?:(?:be|back|still|usually|even|all|next) )*(?:open|clos(?:ed?|ing))\b|\b(?:are we|will we be|if we(?:'re| are)) (?:still |even |also )?(?:open|closed)\b/i,
    fact: /\b(?:we|i)(?:'?re|'?ll be| are| will be| only| always| usually)* (?:open(?:ing)?|clos(?:ed?|ing))\b(?! (?:the|an?|it|up|to|with|your|my|our|this|that)\b)|\b(?:my|our|the) (?:(?:opening|business|store|shop|office|working) )?hours are\b/i,
  },
  // What they take for their work, for a quote or an invoice.
  prices: {
    asks: "quote invoice estimate proposal",
    asked: /\b(?:do|should|would|can|could) (?:i|we) charge\b|\b(?:my|our) (?:rates?|prices?|fees?)\b/i,
    fact: new RegExp(`\\b${PRICED}|\\b(?:my|our) (?:[\\w-]+ ){0,2}(?:rates?|fees?|prices?) (?:is|are|for|went)\\b|\\b(?:i|we) charge\\b`, "i"),
  },
};
export const TOPICS = Object.keys(MATTERS) as Topic[];
/** What can do harm when it is forgotten. */
export const MUST_KNOW = ["health", "food", "body", "access"] as const satisfies readonly Topic[];
/** They ask for all of it: "what do you know about me", "who am I", "write a bio for me". */
const ALL_OF_THEM = new RegExp([
  "^\\W*(?:(?:all |facts |info |things )?(?:about|on) )?(?:me|myself)\\W*$", "^\\W*(?:(?:you|u) )?(?:still )?remember me\\W*$", "^\\W*my (?:personal )?(?:info(?:rmation)?|details|facts|background)\\W*$",
  "\\b(?:know|knew|remember|recall|learn(?:ed|t)?|saved?|stored?|note[ds]?|memor(?:y|ies)|tell (?:me|you|u)|told (?:you|u|me)|anything|everything|something|facts?|info(?:rmation)?|details)\\b[^.?!]{0,30}\\b(?:about|on) (?:me|myself)\\b(?! \\p{L}+ing\\b)",
  "\\bwhat (?:do|have) (?:you|u) (?:have|got) (?:about|on) me\\b", "\\bwho (?:am i|i am)(?=\\W*$|\\W* (?:and|again|to you)\\b)", "\\b(?:do|did|don'?t) (?:you|u) (?:still |even )?(?:know|remember|recogni[sz]e) me\\b(?! \\p{L}+ing\\b)",
  "\\b(?:describe|introduce|sum up) me\\b(?! (?:to|the|an?|how|what|some)\\b)", "\\b(?:bio|biography|profile|portrait|introduction) (?:for|of|about) (?:me|myself)\\b", "\\bmy (?:bio|biography|profile)\\b(?! (?:pic|page|name|link|settings?))",
].join("|"), "iu");
export const asksAboutThem = (request: string): boolean => ALL_OF_THEM.test(request.replace(/[’`]/g, "'"));
/** Who somebody is and what they like: also there when they ask whether it is remembered. */
export const WHO_THEY_ARE: ReadonlySet<Topic> = new Set<Topic>(["name", "age", "work", "family", "likes"]);

const stems = (words: string | undefined) => new Set((words ?? "").split(" ").filter(Boolean).map(stem));
const ASKS = new Map(TOPICS.map((t) => [t, stems(MATTERS[t].asks)])), THINGS = new Map(TOPICS.map((t) => [t, stems(`${MATTERS[t].asks ?? ""} ${MATTERS[t].things ?? ""}`)]));

const ASKING = /^\s*(?:(?:and|so|but|hey|ok|also)\s+)*(?:who|what|when|where|why|how|which|whose|do|does|did|is|are|am|was|were|can|could|should|would|will)(?:'?s|'?re|n't)?\b/i;
const TASTE = /\b(?:(?:really |absolutely |just )?(?:hates?(?! to (?:say|admit|ask|bother|bug|interrupt)\b)|loves?|adores?|dislikes?|prefers?|avoids?)|(?:can'?t|cannot|couldn'?t) stand|(?:don'?t|doesn'?t|do not|never) (?:really )?(?:like|eat|drink|watch|read|listen)|(?:not )?a (?:big |huge )?fan of|favou?rite|fav|rather|crazy about|obsessed with|cut(?:ting)? (?:down|back|out|the)|gave up|giving up|quit|stay(?:ing)? (?:away from|off)|(?:won'?t|refuses? to) (?:eat|touch|drink)|eat(?:ing)? (?:less|more|health(?:y|ier)))\b/i;
/** What makes a sentence about somebody in the person's own life, not a general remark. */
const OWN = /\b(?:i|i'?m|im|i'?ve|ive|i'?d|my|me|mine|we|we'?re|our|us|he|she|his|her)\b/i;
const NEAR_ME = /\b(?:near (?:me|us|here|by)|around here|close by|in (?:my|our) (?:area|town|city))\b/i;

const BEFORE_IT = "^((?:(?:just|also|still|now|currently|recently|finally|and|but|so|oh|btw|fyi|well|actually|honestly)[\\s,]+)*)";
/** "Allergic to nuts btw", "moved to Leeds", "mom of three here": people leave out who when they text. */
const LEFT_OUT: ReadonlyArray<readonly [RegExp, string]> = [
  [new RegExp(`${BEFORE_IT}(?=(?:working|living|staying|moving|training|studying|teaching|taking|trying|allergic|lactose|vegetarian|vegan|pescatarian|diabetic|pregnant|married|divorced|engaged|widowed|retired|unemployed|self[- ]employed|into|obsessed|afraid|scared|terrified)\\b)`, "i"), "$1i'm "],
  [new RegExp(`${BEFORE_IT}(?=(?:(?:proud|single|busy|working|new) )?(?:mom|mum|mother|dad|father|parent) (?:of|to)\\b)`, "i"), "$1i'm a "],
  [new RegExp(`${BEFORE_IT}(?=(?:have|had|got|gotta|adopted|moved|started|finished|quit|stopped|gave up|cut|watched|saw|binged|read|played|love|hate|prefer|enjoy|can'?t|cannot|don'?t|never|hurt|broke|sprained|tore|twisted|pulled|turned|wear|need|want|been)\\b)`, "i"), "$1i "],
  [new RegExp(`${BEFORE_IT}(?=${PRICED})`, "i"), "$1our "],
  [new RegExp(`${BEFORE_IT}(?=(?:clos(?:ed|ing)|open(?:ing)?) (?:(?:early|late|again|on|from|for|until|till|at|by|every|all) )*(?:day|week(?:end)?s?|\\d|the \\d|christmas|thanksgiving|new year|(?:mon|tues|wednes|thurs|fri|satur|sun)days?|(?:jan|feb|mar|apr|may|june?|july?|aug|sep|oct|nov|dec)[a-z]* \\d))`, "i"), "$1we're "],
  [new RegExp(`${BEFORE_IT}(?=(?:[\\w-]+ ){1,2}allerg(?:y|ies) here\\b)`, "i"), "$1i have a "],
  [new RegExp(`${BEFORE_IT}(?=${PART}(?:'s| is| are| has| have| still)? (?:\\w+ )?${HURT}\\b)`, "i"), "$1my "],
];
/** The sentences of a text; one of more than 400 characters is no remark about oneself but something pasted. */
const sentencesOf = (said: string): string[] => said.slice(0, 4_000).replace(/[’`]/g, "'").split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter((s) => s.length <= 400);
const withWho = (sentence: string): string => { const by = LEFT_OUT.find(([left]) => left.test(sentence)); return by ? sentence.replace(...by) : sentence; };

const ANYBODY = "(?:the|an?|this|that|these|those|some|any|every|all|no|one|there|here|it|what|which|who|people|kids|babies|toddlers|children|adults|men|women|boys|girls|humans|animals|dogs|cats|vegans|vegetarians|diabetics|celiacs|everyone|everybody|nobody|someone|somebody|nothing|something|everything)";
const ONE = `(?!${ANYBODY}\\b)(?:(?:mr|mrs|ms|miss|dr|coach|uncle|aunt|auntie|cousin|little|baby)\\.? )?(\\p{L}[\\p{L}-]*)(?:'?s \\p{L}[\\p{L}-]*)?`;
/**
 * "Leo is allergic", "simones dad has", "the kids can't", "Aunt Rosa takes": somebody, though nothing says whose. Only what must
 * not be forgotten is taken from that. Not "the place has", "cats are", "people with ... can't", "salt is bad for".
 */
const SOMEONE = new RegExp(`${BEFORE_IT}(?:(?:the|our) (?:${KIN}|boys?|girls?|little ones?|dogs?|cats?|puppy)|${ONE} and ${ONE}|${ONE}(?! (?:are|have)\\b))`
  + "(?=(?:'s| is| are| has| have| got| can'?t| cannot| can not| doesn'?t| don'?t| does not| do not| won'?t| never| takes?| needs?) (?!(?:an? )?(?:good|great|bad|healthy|unhealthy|ok|okay|safe|better|worse|best|worst)\\b))", "iu");
/** What a sentence says of him, of his people or of somebody it names: the part to read, and who that somebody is. */
function tellsOf(sentence: string): { text: string; who?: string } | undefined {
  if (/\?\s*$/.test(sentence) || ASKING.test(sentence)) return undefined;
  if (OWN.test(sentence)) return { text: sentence };
  const by = SOMEONE.exec(sentence), who = by?.[0].slice(by[1]!.length), text = sentence.slice(by?.[0].length ?? 0);
  // "Pizza has gluten" is about no person, and what "has vegan options" is a place.
  return !who || by!.slice(2).some((name) => name && THINGS.get("food")!.has(stem(name))) || /^ (?:has|have|got)\b/i.test(text) && !text.match(LIMIT) ? undefined : { text, who };
}

/** "Hey im Tessa", "it's Marcus, I do IT", "Dana here": only the large letter tells it from "im tired"; not "it's Monday again". */
const INTRODUCES = /^(?:(?:hey|hi|hello|yo|ok|so|Hey|Hi|Hello|Yo|Ok|So)[\s,!]+)*(?:[Ii]'?m|[Ii] am|[Ii]t'?s|[Tt]his is) (?!(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day|January|February|March|April|May|June|July|August|September|October|November|December|Christmas|Easter|Halloween|Thanksgiving|English|Spanish|French|German|Italian|American|Jewish|Muslim|Catholic|Christian)\p{Lu}\p{Ll}+(?=\s*(?:$|[.,!]|(?:and|here|from|btw|again|your)\b))|^\p{Lu}\p{Ll}+ here\b/u;
/** The lasting things somebody says about themselves or their people here, by what they matter for. Questions say none. */
export function lastingIn(said: string): Topic[] {
  const found = new Set<Topic>();
  for (const sentence of sentencesOf(said).map(withWho)) {
    if (INTRODUCES.test(sentence)) found.add("name");
    const told = tellsOf(sentence);
    if (!told) continue;
    const words = !told.who && TASTE.test(sentence) ? wordsOf(sentence) : [];
    for (const t of told.who ? MUST_KNOW : TOPICS) if (MATTERS[t].fact?.test(told.text) || words.some((w) => THINGS.get(t)!.has(w.stem))) found.add(t);
  }
  return [...found];
}

/** "Running late" is no sport, and a quote from Lincoln no offer. */
const NOT_MEANT = /\b(?:run|runs|running|ran) (?:late|low|out|into|over|through|errands|behind|away|the|my|our|this|that|it|an?(?! (?:\d|mile|marathon|half|race|lap)))\b|\b(?:in the long|on the) run\b|\bquotes? (?:from|by|about|of)\b|\b(?:famous|inspir\w+|motivat\w+|funny|movie|love|life) quotes?\b/gi;
/** The kinds of lasting things that matter for a request. */
export function mattersFor(request: string): Topic[] {
  request = request.replace(/[’`]/g, "'").replace(NOT_MEANT, " ");
  const words = wordsOf(request);
  // "Book me a hotel" is about no book.
  const booking = /\bbook (?:me|us|it|an?|the|my|our|this|that)\b/i.test(request);
  return TOPICS.filter((t) => MATTERS[t].asked?.test(request) || MATTERS[t].told?.test(request) || words.some((w) => ASKS.get(t)!.has(w.stem) && !(booking && t === "reading")) || t === "place" && NEAR_ME.test(request) || t === "food" && /\b(?:cook|eat|make for (?:dinner|lunch))\b/i.test(request));
}

/** What matters for something they only tell: their migraines for "my head is killing me". */
export const mattersForTold = (text: string): Topic[] => { const t = text.replace(/[’`]/g, "'"); return TOPICS.filter((x) => MATTERS[x].told?.test(t)); };

/** Whether a text is about this kind of thing at all: "swap the chicken" is about food. */
export const speaksOf = (text: string, topic: Topic): boolean => wordsOf(text).some((w) => THINGS.get(topic)!.has(w.stem));

/** What a question put to the person asks about them. */
const ASKED_OF: Partial<Record<Topic, RegExp>> = {
  name: /\byour (?:(?:full|first|last|nick|real|preferred)[- ]?)?name\b|\b(?:should|can|may|shall|do) i call you\b/i,
  age: /\bhow old are you\b|\byour (?:age|birthday|birth ?date|date of birth)\b|\bwere you born\b/i,
  place: /\bwhere (?:do )?you(?:'re| are)? (?:live|living|based|located|from)\b|\bwhere are you(?: (?:based|located|from|now|right now))?\s*\?|\b(?:which|what) (?:city|town|area|neighborhood|state|country|zip(?: code)?)\b|\byour (?:home ?town|city|town|area|neighborhood|address|location|zip(?: code)?)\b/i,
  work: /\bwhat do you do(?: for (?:work|a living))?\s*\?|\byour (?:job|work|profession|occupation|company|business|industry|trade)\b|\bwhere do you work\b/i,
  family: /\byour (?:family|kids|children)\b|\bdo you have (?:any )?(?:kids|children|siblings|pets|a (?:partner|family|pet))\b/i,
  likes: /\byour (?:hobbies|interests|passions?)\b|\bwhat (?:do|are) you (?:usually |really )?(?:like|enjoy|love|into)\b/i,
  food: /\b(?:allerg\w+|dietary|intoleran\w+)\b|\bdiet\b|\bfoods? (?:you|to avoid)\b|\byou (?:can'?t|don'?t|do not) eat\b/i,
  health: /\b(?:medications?|medical|health (?:conditions?|issues?|problems?)|allerg\w+)\b/i,
  body: /\b(?:injur(?:y|ies)|fitness level|health (?:conditions?|issues?|problems?)|(?:joint|knee|back) (?:pain|problems?|issues?))\b/i,
  clothes: /\b(?:shoe|shirt|dress|ring|pants?|jacket|clothing|t-?shirt|your) sizes?\b|\bsizes?\b[^?]*\bwear\b/i,
  travel: /\bpassport\b|\b(?:aisle|window)\b/i,
  screen: /\b(?:kinds?|types?|sorts?|genres?) of (?:movies?|films?|shows?|series)\b/i, reading: /\b(?:kinds?|types?|sorts?|genres?) of books?\b/i, music: /\b(?:kinds?|types?|sorts?|genres?) of music\b/i,
};
/** The lasting things a question asks somebody about themselves: "Any allergies?", "What's your name?". */
export const askedOf = (question: string): Topic[] => { const q = question.replace(/[’`]/g, "'"); return TOPICS.filter((t) => ASKED_OF[t]?.test(q)); };

const BEING = "(?:mother|mom|mum|father|dad|brother|sister|son|daughter|kid|child|baby|wife|husband|partner|boyfriend|girlfriend|fianc[eé]e?|cousin|uncle|aunt|grand(?:ma|pa|mother|father|son|daughter)|nephew|niece|friend|boss|manager|co-?worker|colleague|teacher|tutor|coach|trainer|doctor|dentist|vet|therapist|lawyer|accountant|neighbou?r|room ?mate|landlord|client|customer|assistant|nanny|babysitter|dog|puppy|cat|kitten|horse|bird|parrot|rabbit|hamster|turtle)";
/** Who "my ..." is somebody of theirs. */
export const SOMEBODY: ReadonlySet<string> = new Set("mother father brother sister son daughter kid child baby wife husband partner boyfriend girlfriend fiance fiancee spouse cousin uncle aunt grandmother grandfather grandson granddaughter nephew niece friend boss roommate neighbor client dog cat puppy kitten".split(" ").map(stem));
const NAME = "([\\p{L}][\\p{L}'-]+)";
/** "My dog rex is", "my friend Dan", "noa is my sister", "is called miso", "her name is maya", "we named the boat luna". */
const NAMED = [
  new RegExp(`\\b(?:my|our)\\s+(?:[\\p{L}-]+\\s+)?${BEING}\\s+${NAME}(?=\\s+(?:is|was|has|had|will|can|does|did|isn'?t|wasn'?t|hasn'?t|doesn'?t)\\b)`, "giu"),
  new RegExp(`\\b(?:[Mm]y|[Oo]ur)\\s+(?:[\\p{L}-]+\\s+)?${BEING}\\s+(\\p{Lu}[\\p{L}'-]+)`, "gu"),
  new RegExp(`(?:^|[.!;,\\n]\\s*|\\b(?:and|but|because|that)\\s+)${NAME}\\s+(?:is|was)\\s+(?:my|our)\\s+(?:[\\p{L}-]+\\s+)?${BEING}\\b`, "giu"),
  new RegExp(`\\b(?:(?:is|was|are|were|it|him|her)\\s+(?:called|named)|name(?:'s| is| was)|named(?:\\s+(?:the|our|my|a)\\s+[\\p{L}-]+)?|${BEING}\\s+called)\\s+${NAME}`, "giu"),
  // "Leo has asthma", "mei wants fridays off": what only somebody does.
  new RegExp(`(?:^|[.!;,\\n]\\s*|\\b(?:and|but|because|so)\\s+)${NAME}\\s+(?:loves|hates|likes|wants|thinks|texted|studies|lives (?:in|with|near)|turn(?:s|ed) \\d|is (?:\\d|allergic|vegan|vegetarian|pregnant|graduating|getting married)|has (?:asthma|diabetes|epilepsy|autism|adhd|allergies|(?:an?|the) (?:allergy|recital|cold|fever|crush|girlfriend|boyfriend))|(?:can|won)'?t (?:eat|have|stand|sleep)|doesn'?t (?:like|eat|want))\\b`, "giu"),
];
const NOBODY = new RegExp(`^(?:${BEING}|everybody|nobody|school|team|company|bank|class|family|parents)$`, "i");
/** Written large by everybody, so nobody's own: languages and peoples, feasts, and what is on every phone. */
const PEOPLES = new Set(("english spanish french german italian portuguese dutch swedish danish norwegian finnish polish czech russian ukrainian greek turkish arabic hebrew persian hindi urdu chinese mandarin japanese korean vietnamese thai american british irish scottish canadian mexican australian european asian african latin jewish muslim catholic "
  + "bible god jesus santa christmas xmas thanksgiving easter halloween hanukkah ramadan passover").split(" ").map(stem));
const EVERYBODYS = new Set([...PEOPLES, ...("google amazon netflix instagram facebook youtube tiktok twitter snapchat whatsapp uber lyft zoom gmail excel word powerpoint apple android windows mac spotify hulu disney paypal venmo ebay walmart target costco starbucks python javascript java linux internet web").split(" ").map(stem)]);
const TITLES = /\b(?:Mr|Mrs|Ms|Miss|Dr|Prof|Coach|Uncle|Aunt|Auntie|Grandma|Grandpa)\b\.?\s+(?=\p{Lu})/gu;
const LARGE = /^\p{Lu}\p{Ll}/u;
/** The words written large alone inside a sentence: "load to Memphis", "Ava is 11". Those of a title or a longer name are not. */
function alone(sentence: string): string[] {
  const words = sentence.match(/[\p{L}\p{N}][\p{L}\p{N}'-]*|&/gu) ?? [], linked = (i: number) => /^(?:&|of|the|de|la|van|von)$/.test(words[i] ?? "");
  const beside = (i: number, step: -1 | 1) => { let at = i + step; while (linked(at)) at += step; return LARGE.test(words[at] ?? "") && (step > 0 || at > 0); };
  return words.filter((w, i) => i > 0 && LARGE.test(w) && !beside(i, -1) && !beside(i, 1));
}
/**
 * The names somebody gives here to who and what is theirs, as `stem` spells them: people text them without a capital later.
 * `question`: what they answered ("What's her name?" "Biscuit").
 */
export function namesIn(said: string, question = ""): string[] {
  if (said.length > 2_000) return [];
  const found = new Set<string>(), keep = (text: string) => { for (const w of wordsOf(text)) if (!w.weak && !w.number) found.add(w.stem); };
  if (/\bnames?\b|\bcalled\b/i.test(question) && said.length < 40 && !/\?\s*$/.test(said)) keep(said);
  for (const sentence of sentencesOf(said.replace(TITLES, ""))) {
    if (/\?\s*$/.test(sentence)) continue;
    for (const how of NAMED) for (const m of sentence.matchAll(how)) if (!NOBODY.test(m[1]!)) keep(m[1]!);
    for (const word of alone(sentence)) if (!EVERYBODYS.has(stem(word))) keep(word);
  }
  return [...found];
}

/** What a well written text calls by a name, as the words of it: "Dr. Haddad" is "haddad", "The Blue Ridge Parkway" "blue ridge parkway". `first`: an ordinary word, and the start of a sentence may be all that made it large. */
export interface Called { words: string[]; first?: true }
const CALLED = /(?<![\p{L}\p{N}'’])\p{Ll}{0,2}\p{Lu}[\p{L}\p{N}'’-]*(?: (?:(?:of|the|de|la|del|di|da|van|von|&) ){0,2}(?:\p{Lu}[\p{L}\p{N}'’-]*|\d+(?![\p{L}\p{N}:.]\S)))*/gu;
/** "Book Loro", "Visit Barton Springs": what to do with it, no part of the name. */
const FIRST_DO = /^(?:Book|Visit|Contact|Skip|Pick|Grab|Order|Meet|Reserve|Head|Both|Also|Maybe|Consider|Email|Text|Browse|Watch|Read|Play) (?=\p{Lu})/u;
export function calledIn(text: string): Called[] {
  const found = new Map<string, Called>(), t = text.slice(0, 1_500).replace(/[*_`#]+/g, "").replace(TITLES, "\u0001"); // what follows a title is a name
  for (const m of t.matchAll(CALLED)) {
    const starts = /(?:^|[.!?:;\n"“(•–—]\s*|\n\s*(?:-|\d+[.)])\s+)$/.test(t.slice(Math.max(0, m.index - 8), m.index));
    const words = wordsOf(starts ? m[0].replace(FIRST_DO, "") : m[0]).filter((w) => !w.weak && !w.number).map((w) => w.stem);
    if (!words.length || words.length === 1 && (isOrdinary(words[0]!) || PEOPLES.has(words[0]!))) continue;
    const key = words.join(" "), had = found.get(key), first = starts && words.length === 1 && !/ \p{Lu}| \d/u.test(m[0]) && isKnownWord(m[0].replace(/['’].*$/, ""));
    if (!had) found.set(key, { words, ...(first ? { first: true as const } : {}) });
    else if (!first) delete had.first;
  }
  return [...found.values()].slice(0, 30);
}

/** A limit that can do harm when it is forgotten comes before a taste. */
export const mustKnow = (said: string): boolean => sentencesOf(said).map(withWho).some((s) => MUST_KNOW.some((t) => MATTERS[t].fact!.test(s)));
/** No thing that somebody is allergic to: "my allergies", "seasonal allergies", "allergic to mornings". */
const NOT_TO = "(?:my|his|her|their|our|your|the|these|those|this|bad|seasonal|spring|summer|fall|winter|have|has|had|got|any|some|no|and|or|of|with|terrible|awful|severe|mild|own|weird|horrible|from|for|to|about|new|old|crazy|stupid|dumb|worst|food|skin|damn|fucking|mornings?|mondays?|work|bull\\w*|people|exercise|commitment|effort|drama)";
const CONDITION = "(?:anaphyl\\w+|epi-?pens?|c(?:o)?eliac|asthma\\w*|inhaler|epilep\\w+|seizures?|diabet\\w+|insulin|pregnan\\w+|breastfeeding|blood thinners?|warfarin|eliquis|xarelto|pacemaker|dialysis|chemo\\w*|(?:kidney|liver) (?:disease|failure|problems?|transplant|condition|damage)|heart (?:condition|disease|attack|failure|problems?)|(?:high|low) blood (?:pressure|sugar)|hypertension|wheelchair|lactose[- ]intolerant|(?:we(?:'?re| are)|i'?m|i am|she(?:'?s| is)|is) expecting(?! (?:an?|it|that|this|you|them|some|the|to|my|no|more|nothing|company|guests)\\b)|expecting (?:a (?:baby|girl|boy|child)|twins))";
const LIMIT = new RegExp([
  `\\ballerg(?:ic|y|ies) to (?:the |any |all |some |most )*(?!${NOT_TO}\\b)[\\w-]+`, `\\b(?!${NOT_TO}\\b)[a-z-]{3,} allerg(?:y|ies)\\b`, `\\b(?:(?:my|his|her|their|our|the) )?${CONDITION}\\b`,
  // Not "a vegan lasagna".
  "\\b(?:(?:i|he|she|they|we)'?(?:m|s|re)|am|is|are|been|went|going|gone|became|turned|keeps?|eats?|strictly|a|now|still|also) (?:vegetarian|vegan|pescatarian|kosher|halal)(?=\\s*(?:$|[.,;!)]|(?:here|and|or|so|now|but|since|for|too|as|btw|because)\\b))",
].join("|"), "gi");
/**
 * What somebody can never have or do: an allergy to something, a condition and what is taken for it, a diet. `what`: whose it
 * is and what, "son: milk", so that it is the same when it is said again in other words. `told`: it says that they have it, "I
 * have asthma", and not only something about it, "my asthma is bad today". "My allergies are killing me" names none.
 */
export const limitsIn = (said: string): { what: string; told: boolean }[] => sentencesOf(said).map(withWho).flatMap((s) => {
  const about = tellsOf(s);
  if (!about) return [];
  const who = wordsOf(about.who ?? s).filter((w) => about.who || SOMEBODY.has(w.stem)).map((w) => w.stem).join(" ");
  return (s.match(LIMIT) ?? []).map((m) => ({ what: `${who}: ${limitOf(m)}`, told: !/^(?:my|his|her|their|our|the) /i.test(m) }));
});
/** "Nut" of "a nut allergy" and of "allergic to nuts". */
export const limitOf = (text: string): string => wordsOf(text.replace(/\ballerg(?:ic|y|ies)\b/gi, " ")).filter((w) => !w.weak).map((w) => w.stem).join(" ");

/**
 * A note about the person the way they would say it: "The user's sister is Noa" is "my sister is Noa". What names nobody is
 * about them too ("Shoe size is 10"). `names`: how the notes call the person besides that. For matching only; what is shown is
 * the note as it was saved.
 */
export function inTheirVoice(note: string, names?: readonly string[]): string {
  const who = `(?:${calledBy(names).join("|")})`;
  const own = note.replace(VERB_FIRST, (verb) => `I ${verb.toLowerCase()}`).replace(new RegExp(`${START}${who}['’]s${END}`, "giu"), "my").replace(new RegExp(`${START}${who}${END}`, "giu"), "I").replace(/\bI has\b/g, "I have").replace(/\bI is\b/g, "I am")
    .replace(/\bI (?!was\b|does\b|always\b)(\w+[^s\W])s\b/g, (_, verb: string) => `I ${verb.replace(/ie$/, "y").replace(/(?<=[cs]h|o)e$/, "")}`);
  return OWN.test(own) ? own : `my ${own}`;
}
/** "Works as a nurse", "Is 34": a note that leaves out who. */
const VERB_FIRST = /^(?:is|was|has|works|lives|likes|loves|hates|prefers|enjoys|owns|runs|studies|teaches|speaks|plays|drinks|eats|wears|drives|wants|needs|uses|goes)(?= )/i;

/** Words that stand beside what opens something, a password or a card number: it is brought up only where it is safe or asked for. */
export const OPENS_SOMETHING = /\b(?:pass(?:word|code|phrase)s?|pwd|pin(?: ?code| number)?|cvv|cvc|(?:card|account|routing|passport|licen[cs]e|social security) (?:number|no)|ssn|iban)\b/i;

/** The person as "the user" or by one of these names, the longest first; as patterns. */
const calledBy = (names: readonly string[] = []): string[] => ["(?:the )?user", ...[...names].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))];
/** `\b` knows only English letters. */
const START = "(?<![\\p{L}\\p{N}_])", END = "(?![\\p{L}\\p{N}_])";

/** A search the model writes, in the person's own words: "user's name" is "my name", "about the user" is "about me". */
export function inTheirWords(query: string, names?: readonly string[]): string {
  // One after the other: in "about Dana Ruiz" the first name alone would be read as whose Ruiz it is.
  return calledBy(names).reduce((q, who) => q.replace(new RegExp(`${START}${who}(?:['’]?s)?(?=\\s+\\p{L})`, "giu"), "my").replace(new RegExp(`${START}${who}${END}`, "giu"), "me"), query);
}
