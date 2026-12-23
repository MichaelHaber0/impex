// What IMPEX says it did when all it did was write (E-1531): "I've fixed it: ...", "I added a second verse", "I created this haiku".
// Such a sentence is about the words in the reply itself, so no tool has to back it. Every other claim (sent, saved, a file, a
// list, a setting) still needs the tool that did it (ADR-0094). Pure code, and narrow on purpose: the request has to ask for
// words, the verb has to be something writing does, and the sentence may name nothing outside the reply.

/** Things made of words, which a reply can hold. */
const WORDS = "sentences?|paragraphs?|text|wording|words?|phras(?:es?|ing)|grammar|spelling|typos?|punctuation|commas?|tone|style|versions?|verses?|stanzas?|lines?|chorus|lyrics?|rhymes?|poems?|haikus?|limericks?|sonnets?|raps?|songs?|stor(?:y|ies)|plots?|tales?|jokes?|riddles?|puns?|quotes?|captions?|bios?|slogans?|taglines?|titles?|headlines?|hooks?|intros?|introductions?|endings?|conclusions?"
  + "|summar(?:y|ies)|translations?|outlines?|agendas?|essays?|speech(?:es)?|toasts?|letters?|e-?mails?|messages?|repl(?:y|ies)|responses?|posts?|tweets?|descriptions?|drafts?|plans?|recipes?|menus?|itinerar(?:y|ies)|routines?|workouts?|schedules?|lists?|ideas?|examples?|explanations?|questions?|answers?|quiz(?:zes)?|riddles?|options?|names?|pros and cons|sayings?|prayers?|eulog(?:y|ies)|vows?|equations?|puzzles?|sums?|numbers?";
/** Things a tool makes or changes: a request or a claim that names one is about that, not about words. */
const OUTSIDE = new RegExp("\\b(?:files?|folders?|director(?:y|ies)|documents?|docs?|docx|pdfs?|spreadsheets?|sheets?|csv|xlsx|excel|slides?|decks?|presentations?|powerpoint|calendars?|events?|appointments?|meetings?|reminders?|alarms?|timers?|contacts?|crm|address book|(?:to-?do|shopping|grocery|groceries|task|your|my|the|watch) lists?|groceries|tasks?|goals?|missions?"
  + "|notes?|memor(?:y|ies)|settings?|preferences?|rules?|config\\w*|sites?|websites?|web ?pages?|pages?|apps?|code|bugs?|functions?|scripts?|programs?|repos?|repositor(?:y|ies)|branch(?:es)?|commits?|servers?|databases?|passwords?|accounts?|api|keys?|invoices?|payments?|refunds?|orders|carts?|subscriptions?|playlists?|volume|lights?|lamps?|thermostat|temperature|computer|pc|laptop|desktop|phone|iphone|inbox|mailbox|labels?|filters?"
  + "|bookings?|reservations?|tickets?|issues?|workspaces?|images?|pictures?|photos?|logos?|charts?|graphs?)\\b|\\b[\\w-]+\\.(?:md|txt|js|ts|tsx|jsx|py|html|css|json|csv|docx|pdf|xlsx|pptx|png|jpe?g|yml|yaml|sh)\\b|https?:\\/\\/|(?:^|\\s)[~.]?\\/\\w", "i");
/** What the words are for or about is not what is changed: "an agenda for the meeting", "a caption about my app". And "one page" is a length. */
const TOPIC = /\b(?:(?:for|about|regarding|with|from|as) (?:(?:a|an|the|my|our|your|his|her|their|this|that|next|new) ){0,3}[\w'’-]+|of (?:(?:the|my|our|your|his|her|their|this) )?(?:app|site|website|web ?page|meeting|event|phone|computer|code)|(?:a|one|two|three|half a|\d+)[- ]pages?)\b/gi;
const PROGRAM = /\b(workout|training|exercise|fitness|diet|study|reading|running) programs?\b/gi;
const outside = (text: string): boolean => OUTSIDE.test(text.replace(PROGRAM, "$1 routine").replace(TOPIC, " "));

const LANGUAGE = "(?:english|spanish|french|german|hebrew|italian|arabic|russian|portuguese|chinese|japanese|korean|hindi|dutch|polish|turkish|yiddish|latin)";
const TURN = `(?:shorter|longer|simpler|clearer|funnier|nicer|friendlier|catchier|punchier|snappier|smoother|sadder|happier|scarier|wittier|kinder|rhym\\w+|sound|read|flow|(?:more|less|too|very|super|a bit|a little) (?:formal|casual|professional|polite|friendly|fun|funny|serious|personal|positive|confident|concise|detailed|direct|natural|human|exciting|dramatic|poetic|romantic|persuasive|specific|wordy|emotional|clear|short|long|simple)|formal|casual|professional|polite|concise|in ${LANGUAGE})`;
const ASKS = [
  /\b(?:write|compose|rewrite|reword|rephrase|paraphrase|proofread|shorten|summari[sz]e|simplify|translate|brainstorm|polish|draft|suggest|outline|explain|describe|improvise|rhyme)\b/i,
  new RegExp(`\\b(?:fix|correct|improve|edit|change|finish|complete|continue|extend|expand|add|remove|check|clean up|solve|sort|convert|give me|give us|make|create|generate|come up with|tell me|need|want|think of|help me with)\\b[^.!?\\n]{0,60}\\b(?:${WORDS})\\b`, "i"),
  new RegExp(`\\b(?:make|turn|say|put|have|keep) (?:it|this|that|them|these|those)\\b[^.!?\\n]{0,24}\\b${TURN}\\b`, "i"),
  new RegExp(`^\\W*(?:and |now |but |ok |make it |a bit |a little |much |even )*(?:${TURN})(?: please| pls)?\\W*$`, "i"),
  /\b(?:solve|convert)\b[^.!?\n]{0,20}\d/i,
];
const FIXES_THIS = /^\W*(?:(?:please|pls|can you|could you|now) )*(?:fix|correct|improve|edit|check|finish|complete|continue|change|clean up) (?:this|the following|these|that|it)\W*$/i;

/** A request without the text it is about: what stands in quotes, and what follows "fix this:" or a line break. */
export const withoutItsText = (said: string): string => said.replace(/["“][^"”]{8,}["”]/g, " ").replace(/(?::\s|\n)[\s\S]{6,}$/, " ");

/** The request asks for words in the reply (write, fix, shorten, translate, list), not for a change to something outside it. */
export function wordsWork(said: string): boolean {
  const text = said.slice(0, 4_000), asked = withoutItsText(text); // the request comes first, or last
  const last = text.trim().split(/\n+/).at(-1)!;
  if (FIXES_THIS.test(asked) && asked.trim().length < text.trim().length) return true;
  return [asked, ...(last !== text.trim() && last.length <= 120 ? [last] : [])].some((part) => ASKS.some((a) => a.test(part)) && !outside(part));
}

const WROTE = /\b(?:I|we)(?:['’]ve| have)?(?:\s+(?:just|now|already|also|successfully))*\s+(?:created|updated|added|fixed|changed|removed)\b/i;
const ACTED = /\b(?:saved|sent|e-?mailed|scheduled|deleted|remembered|booked|reserved|restarted|deployed|disabled|enabled|turned|installed|set|posted|published|paid|ordered|bought|called|texted|messaged|uploaded|downloaded|shared|moved|renamed|cancell?ed|registered|signed|logged|synced|imported|exported|submitted|ran|executed|notified|invited|forwarded|replied|attached|printed)\b/i;

/** The answer without what it says about its own words, when one of `said` asked for words: what is left has to be backed by a tool. */
export function withoutWordClaims(answer: string, said: readonly string[]): string {
  if (!WROTE.test(answer) || !said.some(wordsWork)) return answer;
  return answer.split(/(?<=[.!?:])\s+|\n+/).filter((s) => !(WROTE.test(s) && !ACTED.test(s) && !outside(s.split(/["“]/)[0]!))).join("\n");
}

const DOER = "(?:you|u|we|i|it|the|my|our|that|this|he|she|they)";
const DONE = "(?:sent|done|saved|set|added|booked|scheduled|created|deleted|removed|updated|changed|fixed|e-?mailed|texted|paid|ordered|posted|published|installed|cancell?ed|finished|deployed)";
const PAST = new RegExp(`^\\W*(?:(?:hey|hi|so|ok(?:ay)?|wait|and|but|impex|yo|um)[\\s,]+)*(?:(?:did|didn['’]?t|have|haven['’]?t|had|hadn['’]?t|has|hasn['’]?t) ${DOER}\\b(?! (?:know|heard|time|a|any|to)\\b)`
  + `|(?:was|were|is|are|isn['’]?t|wasn['’]?t|aren['’]?t) (?:it|that|this|they|(?:the|my|our) [^?\\n]{1,60}?) (?:(?:already|yet|really|actually) )?${DONE}\\b|(?:what|when|who|whom|where|why|how many|how much|which [^?\\n]{1,30}?) (?:did|have|had) ${DOER}\\b)`, "i");

/** "Did you email Dan?", "is my reminder set": asks what was done before, and wants nothing done now. */
export const asksAboutPast = (said: string): boolean => said.length <= 300 && PAST.test(said) && !/\bif (?:not|you (?:haven|didn))\b/i.test(said);
