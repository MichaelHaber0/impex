// Lasting things a person once said about themselves, and the requests they matter for though no word is the same: an allergy for
// a dinner, a shoe size for sneakers, a passport for a flight, "I'm a nurse" for "where do I work" (ADR-0387). Pure code for both lines. It only decides what is shown
// to the model next to a request; what the person says now always counts more.
import { wordsOf, stem } from "./words.ts";

export type Topic = "name" | "age" | "work" | "family" | "likes" | "food" | "health" | "body" | "travel" | "clothes" | "screen" | "reading" | "music" | "place";

interface Matter {
  /** Words of a request it matters for. */
  asks?: string;
  /** The question itself. */
  asked?: RegExp;
  /** More words that make a taste one of this kind ("I hate cilantro"). */
  things?: string;
  /** Says it all by itself. */
  fact?: RegExp;
}

const PART = "(?:knee|back|shoulder|ankle|hip|wrist|elbow|foot|feet|leg|neck|heel|achilles|hamstring)s?";
const HURT = "(?:hurts?|hurting|pain|painful|sore|ach(?:e|es|ing)|injur\\w+|surgery|replace\\w*|operat\\w+|arthritis|fractur\\w+|sprain\\w*|torn|tore|broke|broken|twisted|pulled)";
const CANNOT = "\\bi\\b[^.!?]{0,12}\\b(?:can'?t|cannot|can not|shouldn'?t|not allowed to|trouble|struggle)\\b[^.!?]{0,20}\\b(?:stairs|walk(?:ing)?|climb(?:ing)?|lift(?:ing)?|bend(?:ing)?|kneel(?:ing)?|run(?:ning)?|jump(?:ing)?|stand (?:for|long|up))\\b";
const KIN = "(?:wife|husband|partner|girlfriend|boyfriend|fianc[eé]e?|spouse|sons?|daughters?|kids?|children|baby|mom|mum|mother|dad|father|brothers?|sisters?|twins?)";
const TRADE = "(?:nurse|student|chef|cook|pilot|coach|clerk|judge|mechanic|architect|barista|freelance\\w*|intern|ceo|cto|founder|owner|doctor|lawyer|attorney|accountant|consultant|assistant|agent|electrician|plumber|carpenter|"
  + "(?:teach|design|develop|manag|paint|build|photograph|writ|bak|farm|driv|programm|research|lectur|report|produc|direct|train|hairdress|retail|engineer|\\w{3,}(?:tic|log|eer|ap|ent|art))(?:er|or|ist|ian)?)";
const MATTERS: Record<Topic, Matter> = {
  // Who they are: asked for by name, and by "what do you know about me".
  name: {
    asked: /\bmy (?:(?:full|first|last|middle|nick|real)[- ]?)?name\b|\bwhat (?:do|should|can|will) (?:you|u) call me\b/i,
    fact: /\bmy (?:(?:full|first|last|middle|nick|real)[- ]?)?name(?:'s| is)\b|\bcall me (?!at\b|on\b|when\b|back\b|later\b|tomorrow\b|tonight\b|today\b|in\b|if\b|asap\b|now\b|again\b|an?\b|the\b|that\b|it\b|by\b|every\b|once\b|before\b|after\b|around\b)\p{L}|\bi(?:'?m| am) (?:called|named)\b/iu,
  },
  age: {
    asked: /\bhow old (?:am i|i am)\b|\bmy (?:age|birthday|birth ?date|date of birth)\b|\bwhen (?:was|were) i born\b/i,
    fact: /\bi(?:'?m| am) (?:now |already |almost |only )?\d{1,3}(?: years? old| y\/?o)?(?=\s*(?:$|[.,!;]|(?:and|now|but|years?|with)\b))|\bi (?:just )?turn(?:ed)? \d{1,3}\b|\bmy (?:birthday|age|birth ?date|date of birth)(?:'s| is| was)\b|\bi was born\b/i,
  },
  place: { asks: "weather forecast nearby local delivery neighborhood", fact: /\b(?:i|we)(?:'?m|'?re| am| are)? (?:just |recently )?(?:live|living|moved|moving|based|staying) (?:in|to|at|near|on)\b|\b(?:my|our) (?:new |home )?address\b|\bhometown\b/i },
  work: {
    asked: /\bwhere (?:do|did) i work\b|\bwho do i work for\b|\bmy (?:job|work|profession|occupation|employer|company|career)\b|\bwhat do i do(?: for (?:a living|work)| all day)?\s*[?!.]*$/i,
    fact: new RegExp(`\\bi(?:'ve| have)? (?:also |currently |still |now )?work(?:ed)? (?:as|at|for|in|with)\\b|\\bi(?:'?m| am) (?:currently |now )?working (?:as|at|for)\\b|\\bmy (?:job|profession|occupation|company|business|employer) (?:is|makes|sells|does)\\b|\\bi(?:'?m| am) (?:an? )?(?:[\\w-]+ ){0,2}${TRADE}\\b|\\bi (?:run|own|founded|manage|teach|study)\\b|\\bi(?:'?m| am) (?:self[- ]employed|retired|unemployed|studying)\\b|\\bi(?:'ve| have)? (?:just )?(?:got|found|started|landed|took|have) (?:an?|my|the) (?:[\\w-]+ ){0,3}(?:job|gig|internship)\\b`, "i"),
  },
  family: {
    asked: /\bmy (?:family|relatives)\b/i,
    fact: new RegExp(`\\bmy (?:[\\w-]+ )?${KIN}\\b[^.!?]{0,20}\\b(?:is|are|was|called|named|turns?|turned)\\b|\\b(?:i|we)(?:'ve| have)(?: got)? (?:[\\w-]+ ){0,2}(?:${KIN}|siblings|dogs?|cats?)\\b|\\bi(?:'?m| am) (?:married|engaged|single|divorced|widowed|an? (?:dad|father|mom|mum|mother|parent|grand\\w+))\\b`, "i"),
  },
  food: {
    asks: "dinner lunch breakfast brunch supper snack recipe cook cooking meal menu restaurant takeout groceries bake baking dessert eat hungry potluck catering",
    things: "food taste flavor cheese fish seafood shrimp shellfish meat beef pork chicken lamb egg mushroom olive onion garlic tomato cilantro coriander spinach broccoli kale tofu nut peanut almond spicy vegetable fruit chocolate coffee tea wine beer pasta rice pizza sushi burger salad soup curry bread cake pineapple banana avocado coconut mayo mustard pickle bacon oyster",
    fact: /\b(?:allerg(?:y|ic|ies)|intoleran\w+|vegetarian|vegan|pescatarian|kosher|halal|gluten|lactose|dairy[- ]free|c(?:o)?eliac|diabet\w+|low[- ](?:sodium|salt|carb|fat|sugar)|keto|(?:on|started) a diet|cholesterol|(?:don'?t|do not|doesn'?t|can'?t|cannot|never|stopped) (?:eat|eating|drink|drinking))\b/i,
  },
  health: {
    asks: "medicine medication pill drug dose supplement vitamin melatonin painkiller ibuprofen aspirin advil tylenol aleve naproxen acetaminophen paracetamol antibiotic prescription headache migraine fever flu cough nausea",
    fact: /\b(?:blood (?:thinners?|pressure|sugar)|medications?|meds|prescri\w+|pacemaker|insulin|epilep\w+|seizures?|kidney|liver|thyroid|heart (?:condition|disease|attack|failure|problems?)|asthma\w*|pregnant|breastfeeding|diabet\w+|hypertension|migraines|allergic to (?:penicillin|aspirin|ibuprofen|antibiotics|latex))\b|\b(?:i|he|she)(?:'?m| am|'?s| is)? (?:take|takes|taking|on) (?:my |a |his |her )?(?:[\w-]+ )?(?:\d+ ?mg|pills?|metoprolol|warfarin|eliquis|xarelto|lisinopril|metformin|statins?|prednisone|ssris?|antidepressants?|birth control|antibiotics)\b/i,
  },
  body: {
    asks: "workout exercise gym run running training jog yoga stretch marathon hike hiking lift fitness swim pilates",
    // His own body, not his mother's hip.
    fact: new RegExp(`\\bmy (?:\\w+ )?${PART}\\b[^.!?]{0,30}\\b${HURT}\\b|\\bi\\b[^.!?]{0,20}\\b${HURT} (?:my |a )(?:\\w+ )?${PART}\\b|\\bi(?:'?ve got| have| got)?(?: an?)? (?:bad|sore|injured|torn|sprained|broken|weak) ${PART}\\b|\\bi(?:'?m| am|'?ve| have| was)\\b[^.!?]{0,25}\\b(?:asthma|pregnant|heart condition|training for)\\b|${CANNOT}`, "i"),
  },
  travel: {
    asks: "trip travel flight fly vacation holiday hotel airline abroad cruise itinerary getaway airbnb",
    fact: /\b(?:passport|visa (?:expires|runs|is)|(?:afraid|scared|terrified) of (?:flying|planes|heights)|(?:hates?|can'?t stand|dislikes?) (?:flying|planes|to fly)|rather (?:take the (?:train|bus)|drive|fly)|(?:aisle|window) seat|frequent flyer|known traveler|(?:air|car|sea)sick|wheelchair|stairs)\b/i,
  },
  likes: {
    asked: /\bwhat (?:do|did) i (?:like|love|enjoy|hate|dislike)\b|\bwhat am i into\b|\bmy (?:hobb(?:y|ies)|interests?|likes|tastes?|passions?)\b/i,
    fact: /\bi(?:'?m| am)? (?:really |absolutely |just |also |still )*(?:love|like|enjoy|hate|adore|can'?t stand|into|obsessed with|crazy about|a (?:big |huge )?fan of) (?!it\b|that\b|this\b|those\b|these\b|them\b|him\b|her\b|you\b|your\b|u\b|how\b|when\b|what\b|where\b|the (?:first|second|third|last|other|new|idea|way|look|sound|one)\b|to (?:know|see|have|get|go|be|buy|book|ask|do)\b)\w|\bmy (?:hobb(?:y|ies)|passion)(?: is| are)\b/i,
  },
  clothes: {
    asks: "shoe sneaker boot shirt jacket coat dress pants jeans sweater outfit clothes suit tshirt hoodie sandal",
    fact: /\b(?:size|wears?(?: an?)?)\b[^.!?]{0,20}\b(?:\d{1,2}(?:\.5)?|x{0,3}[sml]|small|medium|large)\b/i,
  },
  screen: { asks: "movie film show series watch netflix documentary cinema", things: "horror comedy thriller romance anime scary action western actor" },
  reading: { asks: "book novel read audiobook", things: "author fiction biography poetry" },
  music: { asks: "song music playlist band album concert", things: "jazz rock pop rap country classical techno singer" },
};
export const TOPICS = Object.keys(MATTERS) as Topic[];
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
const TASTE = /\b(?:(?:really |absolutely |just )?(?:hates?|loves?|adores?|dislikes?|prefers?|avoids?)|(?:can'?t|cannot|couldn'?t) stand|(?:don'?t|doesn'?t|do not|never) (?:really )?(?:like|eat|drink|watch|read|listen)|(?:not )?a (?:big |huge )?fan of|favou?rite|fav|rather|crazy about|obsessed with)\b/i;
/** What makes a sentence about somebody in the person's own life, not a general remark. */
const OWN = /\b(?:i|i'?m|im|i'?ve|ive|i'?d|my|me|mine|we|we'?re|our|us|he|she|his|her)\b/i;
const NEAR_ME = /\b(?:near (?:me|us|here|by)|around here|close by|in (?:my|our) (?:area|town|city))\b/i;

/** The lasting things somebody says about themselves or their people here, by what they matter for. Questions say none. */
export function lastingIn(said: string): Topic[] {
  const found = new Set<Topic>();
  for (const sentence of said.replace(/[’`]/g, "'").split(/(?<=[.!?])\s+|\n+/)) {
    if (sentence.length > 400 || /\?\s*$/.test(sentence) || ASKING.test(sentence) || !OWN.test(sentence)) continue;
    const words = TASTE.test(sentence) ? wordsOf(sentence) : [];
    for (const t of TOPICS) if (MATTERS[t].fact?.test(sentence) || words.some((w) => THINGS.get(t)!.has(w.stem))) found.add(t);
  }
  return [...found];
}

/** The kinds of lasting things that matter for a request. */
export function mattersFor(request: string): Topic[] {
  const words = wordsOf(request);
  request = request.replace(/[’`]/g, "'");
  // "Book me a hotel" is about no book.
  const booking = /\bbook (?:me|us|it|an?|the|my|our|this|that)\b/i.test(request);
  return TOPICS.filter((t) => MATTERS[t].asked?.test(request) || words.some((w) => ASKS.get(t)!.has(w.stem) && !(booking && t === "reading")) || t === "place" && NEAR_ME.test(request) || t === "food" && /\b(?:cook|eat|make for (?:dinner|lunch))\b/i.test(request));
}

/** Whether a text is about this kind of thing at all: "swap the chicken" is about food. */
export const speaksOf = (text: string, topic: Topic): boolean => wordsOf(text).some((w) => THINGS.get(topic)!.has(w.stem));

const BEING = "(?:mother|mom|mum|father|dad|brother|sister|son|daughter|kid|child|baby|wife|husband|partner|boyfriend|girlfriend|fianc[eé]e?|cousin|uncle|aunt|grand(?:ma|pa|mother|father|son|daughter)|nephew|niece|friend|boss|manager|co-?worker|colleague|teacher|tutor|coach|trainer|doctor|dentist|vet|therapist|lawyer|accountant|neighbou?r|room ?mate|landlord|client|customer|assistant|nanny|babysitter|dog|puppy|cat|kitten|horse|bird|parrot|rabbit|hamster|turtle)";
const NAME = "([\\p{L}][\\p{L}'-]+)";
/** "My dog rex is", "my friend Dan", "noa is my sister", "is called miso", "her name is maya", "we named the boat luna". */
const NAMED = [
  new RegExp(`\\b(?:my|our)\\s+(?:[\\p{L}-]+\\s+)?${BEING}\\s+${NAME}(?=\\s+(?:is|was|has|had|will|can|does|did|isn'?t|wasn'?t|hasn'?t|doesn'?t)\\b)`, "giu"),
  new RegExp(`\\b(?:[Mm]y|[Oo]ur)\\s+(?:[\\p{L}-]+\\s+)?${BEING}\\s+(\\p{Lu}[\\p{L}'-]+)`, "gu"),
  new RegExp(`(?:^|[.!;,\\n]\\s*|\\b(?:and|but|because|that)\\s+)${NAME}\\s+(?:is|was)\\s+(?:my|our)\\s+(?:[\\p{L}-]+\\s+)?${BEING}\\b`, "giu"),
  new RegExp(`\\b(?:(?:is|was|are|were|it|him|her)\\s+(?:called|named)|name(?:'s| is| was)|named(?:\\s+(?:the|our|my|a)\\s+[\\p{L}-]+)?|${BEING}\\s+called)\\s+${NAME}`, "giu"),
];
/** The names somebody gives here to who and what is theirs, as `stem` spells them: people text them without a capital later. */
export function namesIn(said: string): string[] {
  if (said.length > 2_000) return [];
  const found = new Set<string>();
  for (const sentence of said.replace(/[’`]/g, "'").split(/(?<=[.!?])\s+|\n+/)) {
    if (/\?\s*$/.test(sentence)) continue;
    for (const how of NAMED) for (const m of sentence.matchAll(how)) for (const w of wordsOf(m[1]!)) if (!w.weak) found.add(w.stem);
  }
  return [...found];
}

/** A limit that can do harm when it is forgotten comes before a taste. */
export const mustKnow = (said: string): boolean => (["health", "food", "body"] as const).some((t) => MATTERS[t].fact!.test(said.replace(/[’`]/g, "'")));

/**
 * A note about the person the way they would say it: "The user's sister is Noa" is "my sister is Noa". What names nobody is
 * about them too ("Shoe size is 10"). `name`: how the notes call the person besides that. For matching only; what is shown is
 * the note as it was saved.
 */
export function inTheirVoice(note: string, name?: string): string {
  const who = name ? `(?:the user|user|${name})` : "(?:the user|user)";
  const own = note.replace(VERB_FIRST, (verb) => `I ${verb.toLowerCase()}`).replace(new RegExp(`\\b${who}['’]s\\b`, "gi"), "my").replace(new RegExp(`\\b${who}\\b`, "gi"), "I").replace(/\bI has\b/g, "I have").replace(/\bI is\b/g, "I am")
    .replace(/\bI (?!was\b|does\b|always\b)(\w+[^s\W])s\b/g, (_, verb: string) => `I ${verb.replace(/ie$/, "y").replace(/(?<=[cs]h|o)e$/, "")}`);
  return OWN.test(own) ? own : `my ${own}`;
}
/** "Works as a nurse", "Is 34": a note that leaves out who. */
const VERB_FIRST = /^(?:is|was|has|works|lives|likes|loves|hates|prefers|enjoys|owns|runs|studies|teaches|speaks|plays|drinks|eats|wears|drives|wants|needs|uses|goes)(?= )/i;

/** Words that stand beside what opens something, a password or a card number: it is brought up only where it is safe or asked for. */
export const OPENS_SOMETHING = /\b(?:pass(?:word|code|phrase)s?|pwd|pin(?: ?code| number)?|cvv|cvc|(?:card|account|routing|passport|licen[cs]e|social security) (?:number|no)|ssn|iban)\b/i;

/** A search the model writes, in the person's own words: "user's name" is "my name", "about the user" is "about me". */
export function inTheirWords(query: string, name?: string): string {
  const who = name ? `(?:(?:the )?user|${name})` : "(?:the )?user";
  return query.replace(new RegExp(`\\b${who}(?:['’]?s)?(?=\\s+\\p{L})`, "giu"), "my").replace(new RegExp(`\\b${who}\\b`, "gi"), "me");
}
