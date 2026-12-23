// What IMPEX says it did when all it did was write (E-1531): "I've fixed it: ...", "I added a second verse", "I created this haiku".
// Such a sentence is about the words in the reply itself, so no tool has to back it. Every other claim (sent, saved, a file, a
// list, a setting) still needs the tool that did it (ADR-0094). Pure code, and narrow on purpose: the request has to ask for
// words, the thing it changes has to be in this talk ("my LinkedIn post" is on LinkedIn), the verb has to be something writing does,
// the sentence may name nothing outside the reply, and the words themselves have to be there to read.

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
  /\b(?:write|compose|rewrite|reword|rephrase|paraphrase|proofread|shorten|summari[sz]e|simplify|translate|brainstorm|polish|suggest|explain|describe|improvise|rhyme)\b|(?:^|\b(?:and|please|pls|to|you|now|then|also)\s+|[.,:;!?]\s*)(?:draft|outline)\b/i,
  new RegExp(`\\b(?:fix|correct|improve|edit|change|update|finish|complete|continue|extend|expand|add|put|include|insert|remove|delete|replace|swap|check|clean up|solve|sort|convert|give me|give us|make|create|generate|come up with|tell me|need|want|think of|help me with)\\b[^.!?\\n]{0,60}\\b(?:${WORDS})\\b`, "i"),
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

// ---- is the thing in this talk? -------------------------------------------------------------------------------------

/** One earlier request of the talk: his words, the reply, and what tools did for it. */
export interface Exchange { said: string; reply: string; did: ReadonlyArray<{ tool: string; input: unknown; changes?: boolean }> }

/** Wordy things people also keep somewhere else (a post, a schedule, a guest list). One line holds the words for about the same thing. */
const KEPT = ["list", "plan schedule agenda itinerary routine menu outline workout", "email message letter draft reply response", "post tweet caption bio description", "slogan tagline headline",
  "poem haiku limerick rap song verse toast speech", "story tale essay summary", "recipe", "quiz"].map((line) => line.split(" "));
/** "The story", "the poem": written in a talk, not kept like a schedule. "My essay" may be a file of his. */
const PIECE = /^(?:poem|haiku|limerick|rap|song|verse|toast|speech|story|tale|essay|summary)$/;
const KIN = new Map(KEPT.flatMap((line) => line.map((w) => [w, line] as const)));
const KEPT_NOUN = [...KIN.keys()].map((w) => (w === "email" ? "e-?mails?|mails?" : w === "quiz" ? "quiz(?:zes)?" : w.endsWith("ch") ? `${w}(?:es)?` : w.endsWith("y") ? `${w.slice(0, -1)}(?:y|ies)` : `${w}s?`)).join("|");
const SMALL = "to|the|a|an|of|in|on|from|for|and|or|with|my|our|your|his|her|their|this|that|these|those|into|onto|off|at|by|about|it|them|me|is|are|so|as";
/** "My latest LinkedIn post", "the guest list", "to packing list", "bob's schedule": a certain one, not "a packing list for Miami". */
const CERTAIN = new RegExp(`(?<![\\p{L}\\d'’])(?:(my|our|your|his|her|their|the|this|that|these|those|\\p{L}+['’]s)|to|from|in|on|into|onto|off)\\s+((?:(?!(?:${SMALL})\\b)[\\p{L}\\d'’-]+\\s+){0,3})(${KEPT_NOUN})(?![\\p{L}\\d])`, "giu");
const WHICH = /^(?:latest|last|first|second|third|new|old|current|next|other|whole|entire|own|previous|recent|final|updated|short|long|little|big|same|above|original|existing|full|rough)$/i;
/** The request changes something that is there already, instead of asking for something new. */
const MODIFIES = /\b(?:fix|correct|improve|edit|change|update|finish|complete|continue|extend|expand|add|put|include|insert|remove|delete|replace|swap|clean up|sort)\b|\b(?:make|turn|keep) (?:it|this|that|them|these|those|the|my|our)\b/i;
const ITS_TOPIC = /\b(?:for|about|regarding|with|as|like|based on|inspired by) (?:(?:a|an|the|my|our|your|his|her|their|this|that|next|new) ){0,3}[\w'’-]+/gi;
/** What follows is what goes in, not the text to work on: "add to my list: eggs", "change my bio to: Builder". */
const GOES_IN = /\b(?:add|put|include|insert|remove|delete|replace|swap)\s+(?:to|on|in|into|from|with)\b|\b(?:to|to say|to read|with|as)\s*:?\s*$/i;
const SENDS = /send|mail|message|text|whatsapp|telegram|sms|notify/i;

const one = (word: string): string => {
  const w = word.toLowerCase().replace(/['’]s$/, "").replace(/^e-mail/, "email");
  return w === "mail" || w === "mails" ? "email" : w.length < 4 ? w : w.replace(/ies$/, "y").replace(/zzes$/, "z").replace(/(ch|sh|x|ss)es$/, "$1").replace(/([^s])s$/, "$1");
};
const wordsIn = (text: string): Set<string> => new Set((text.match(/[\p{L}\d]+(?:['’-][\p{L}\d]+)*/gu) ?? []).map(one));
/** "Pack" is in the talk, so "the packing list" is. */
const has = (known: ReadonlySet<string>, word: string): boolean => {
  const w = one(word);
  return known.has(w) || (w.length >= 4 && [...known].some((k) => k.length >= 4 && (w.startsWith(k) || k.startsWith(w))));
};
const changed = (e: Exchange): boolean => e.did.some((d) => d.changes !== false);
/** A tool put the words of this reply somewhere later on (a file, a note, a list): changing them there takes a tool again. */
const keptLater = (e: Exchange, later: readonly Exchange[]): boolean => {
  const its = [...wordsIn(e.reply)].filter((w) => w.length >= 4);
  return its.length > 0 && later.some((f) => f.did.some((d) => {
    if (d.changes === false || SENDS.test(d.tool)) return false;
    const there = wordsIn(JSON.stringify(d.input) ?? "");
    return its.filter((w) => there.has(w)).length * 2 >= its.length;
  }));
};

/** The text to work on is in the message itself: "fix this: ...", "shorten my bio: ...". */
function textGiven(said: string): boolean {
  const asked = withoutItsText(said.slice(0, 4_000));
  return asked.trim().length < said.slice(0, 4_000).trim().length && !GOES_IN.test(asked);
}

/**
 * The request changes something that is not in this talk: "add sunscreen to the packing list" when no packing list was written here,
 * "fix the typo in my LinkedIn post", "make it funnier" about a mail that was sent. Only a tool can do that; words in a reply do not.
 */
export function elsewhere(said: string, talk: readonly Exchange[]): boolean {
  const asked = withoutItsText(said.slice(0, 4_000)).replace(ITS_TOPIC, " ");
  if (!MODIFIES.test(asked) || textGiven(said)) return false;
  const here = talk.filter((e, i) => !changed(e) && !keptLater(e, talk.slice(i + 1)));
  const known = new Set(here.flatMap((e) => [...wordsIn(e.said), ...wordsIn(e.reply), ...(e.reply.trim().split(/\n+/).length >= 3 ? ["list"] : [])]));
  let named = false;
  for (const [, which, mods = "", noun = ""] of asked.matchAll(CERTAIN)) {
    named = true;
    if (/^th(?:is|at|ese|ose)$/i.test(which ?? "") && here.length || /^th/i.test(which ?? "") && !mods && PIECE.test(one(noun))) continue;
    const own = mods.split(/\s+/).filter((m) => m && !WHICH.test(m));
    // "The draft" is whatever was written here last.
    const written = one(noun) === "draft" && !own.length && here.some((e) => wordsWork(e.said));
    if (!written && !(own.every((m) => has(known, m)) && (KIN.get(one(noun)) ?? []).some((k) => known.has(k)))) return true;
  }
  if (named || !talk.length) return false;
  const last = talk.findLast((e) => wordsWork(e.said)) ?? talk.at(-1)!; // "it", "a second verse"
  return !here.includes(last);
}

// ---- are the words there? ---------------------------------------------------------------------------------------------

const QUOTES = /["“«]([^"”»]+)["”»]|\*\*([^*]+)\*\*|`([^`]+)`|(?<![\p{L}\d])['‘]([^'’\n]{3,})['’](?![\p{L}\d])/gu;
const POLITE = /^\W*(?:(?:all )?(?:done|set)|sure(?: thing)?|ok(?:ay)?|great|perfect|of course|no problem|absolutely|got it|you(?:['’]re| are) (?:welcome|all set)|here (?:it is|you (?:go|are))|there you go|enjoy|have (?:a|an|fun)\b|good luck|safe travels|happy [\w-]+|hope\b|let me know|feel free|if you(?:['’]d)?\b|just (?:say|tell|let|ask)|say\b|want me to|would you|do you|shall i|should i|is there|anything|that(?:['’]s| is) (?:it|all))\b/i;
const ABOUT_IT = /^\W*(?:it|its|it['’]s|this|that|these|those|they|there|the|your|you|i|i['’](?:ve|m|ll|d)|we|now|also|everything)\b/i;
/** "Added it to your post", when he named no place to put it; and any place on the web. */
const PUT_IT = /\badded (?:it|this|that|them|these|those) to (?:your|the|his|her|their)\b|\b(?:it|this|that|them|these|those) (?:on|in|into|from) (?:your|the|his|her|their)\b/i;
const ON_THE_WEB = /\b(?:to|on|in|into|from) (?:your |the )?(?:gmail|outlook|instagram|linkedin|facebook|twitter|tiktok|youtube|whatsapp|telegram|notion|slack|trello|google|dropbox|discord|reddit|etsy|shopify)\b/i;
/** A sentence, what stands between, a sentence, ... What stands in one pair of quotes stays together: "Builder. Dreamer." */
function pieces(answer: string): string[] {
  const raw = answer.split(/((?<=[.!?:])\s+|\n+)/), quotes = (s: string) => (s.match(/["“”]/g) ?? []).length;
  if (quotes(answer) % 2) return raw;
  const out: string[] = [];
  for (let i = 0; i < raw.length; i += 2) {
    let part = raw[i]!;
    while (quotes(part) % 2 && i + 2 < raw.length) { part += raw[i + 1]! + raw[i + 2]!; i += 2; }
    out.push(part, ...(i + 1 < raw.length ? [raw[i + 1]!] : []));
  }
  return out;
}
const saysItWrote = (sentence: string, said: string): boolean => {
  const s = sentence.split(/["“]/)[0]!;
  return WROTE.test(sentence) && !ACTED.test(sentence) && !outside(s) && !ON_THE_WEB.test(s) && !(PUT_IT.test(s) && !said.match(CERTAIN));
};

/** The reply holds the words it speaks of: behind a colon or a dash, in quotes, on lines of their own, or as a sentence that is not about the work. */
function shown(parts: readonly string[], said: string): boolean {
  const his = wordsIn(said), given = textGiven(said);
  const fresh = (s: string) => [...wordsIn(s)].some((w) => !his.has(w));
  let lines = 0;
  for (const [i, part] of parts.entries()) {
    if (i % 2 || !/[\p{L}\d]/u.test(part)) continue;
    if ([...part.matchAll(QUOTES)].some((m) => { const q = m[1] ?? m[2] ?? m[3] ?? m[4]!; return /[\p{L}\d]/u.test(q) && (given || fresh(q)); })) return true;
    if (saysItWrote(part, said)) {
      if ((part.match(/\s[–—-]\s+(\S.*)$/)?.[1] ?? "").split(/\s+/).some((w) => w && fresh(w)) || (part.match(/(?<=[^\s.!?:]\s)\p{Lu}[\p{L}'’-]+/gu) ?? []).some((w) => !/^I\b/.test(w) && fresh(w))) return true;
      continue;
    }
    if (POLITE.test(part) || /\?\W*$/.test(part)) continue;
    if (i > 1 && /:\W*$/.test(parts[i - 2]!)) return true;
    lines += 1;
    const its = [...wordsIn(part)];
    if (!ABOUT_IT.test(part) || (given && its.filter((w) => his.has(w)).length * 2 >= its.length)) return true;
  }
  return lines >= 3;
}

/** What he asked to have written in the reply; undefined when he asked for no words, or for a change to words that are not in this talk. */
const wordsAsked = (said: readonly string[], talk: readonly Exchange[]): string | undefined => {
  const asks = said.filter(wordsWork);
  return asks.some((s) => elsewhere(s, talk)) ? undefined : asks[0];
};

/** The answer without what it says about its own words, when he asked for words and they are there to read: what is left has to be backed by a tool. */
export function withoutWordClaims(answer: string, said: readonly string[], talk: readonly Exchange[] = []): string {
  const ask = WROTE.test(answer) ? wordsAsked(said, talk) : undefined, parts = pieces(answer), claims = (s: string) => saysItWrote(s, ask!);
  if (ask === undefined || !parts.some(claims) || !shown(parts, ask)) return answer;
  return parts.filter((s, i) => !claims(i % 2 ? parts[i - 1]! : s)).join("");
}

/** Words were asked for and the answer only says that it wrote them: "I've fixed it.", "I've created a packing list. It has 15 items." */
export function onlySaysWritten(answer: string, said: readonly string[], talk: readonly Exchange[] = []): boolean {
  const ask = WROTE.test(answer) ? wordsAsked(said, talk) : undefined, parts = pieces(answer);
  return ask !== undefined && parts.some((s) => saysItWrote(s, ask)) && !shown(parts, ask);
}

/** The words of an answer that claims more than it did ("I've fixed the typo in your LinkedIn post: ..."), without the claim; "" when it holds none. */
export function wordsAlone(answer: string, said: readonly string[]): string {
  const ask = WROTE.test(answer) ? said.find(wordsWork) : undefined, parts = pieces(answer);
  if (!ask || !shown(parts, ask)) return "";
  return parts.filter((s, i) => !WROTE.test(i % 2 ? parts[i - 1]! : s)).join("").trim();
}

const DOER = "(?:you|u|we|i|it|the|my|our|that|this|he|she|they)";
const DONE = "(?:sent|done|saved|set|added|booked|scheduled|created|deleted|removed|updated|changed|fixed|e-?mailed|texted|paid|ordered|posted|published|installed|cancell?ed|finished|deployed)";
const PAST = new RegExp(`^\\W*(?:(?:hey|hi|so|ok(?:ay)?|wait|and|but|impex|yo|um)[\\s,]+)*(?:(?:did|didn['’]?t|have|haven['’]?t|had|hadn['’]?t|has|hasn['’]?t) ${DOER}\\b(?! (?:know|heard|time|a|any|to)\\b)`
  + `|(?:was|were|is|are|isn['’]?t|wasn['’]?t|aren['’]?t) (?:it|that|this|they|(?:the|my|our) [^?\\n]{1,60}?) (?:(?:already|yet|really|actually) )?${DONE}\\b|(?:what|when|who|whom|where|why|how many|how much|which [^?\\n]{1,30}?) (?:did|have|had) ${DOER}\\b)`, "i");

/** "Did you email Dan?", "is my reminder set": asks what was done before, and wants nothing done now. */
export const asksAboutPast = (said: string): boolean => said.length <= 300 && PAST.test(said) && !/\bif (?:not|you (?:haven|didn))\b/i.test(said);

/** Tools that show nothing about what IMPEX did: the clock, sums, public pages. */
const SHOWS_NOTHING = /^(?:|get_datetime|date_math|calculate|load_tools|update_plan|web_search|fetch_url|wikipedia|wayback|news|read_feed|get_weather)$/;
const FOUND_NOTHING = /^\W*(?:(?:no|none|nothing|0|empty|not found)\b|$)|\b(?:no|0|zero) (?:[\w-]+ ){0,3}(?:results?|match(?:es)?|found|messages?|mails?|e-?mails?|entries|items|tasks?|reminders?|files?|events?|records?)\b|\bnot found\b|\bfound nothing\b/i;
const CLOCK = /(?<!\d)(\d{1,2})(?::(\d\d))?\s*([ap])\.?m\b\.?|(?<!\d)(\d{1,2}):(\d\d)(?!\d)/giu;
/** Every question about the past has these; they do not say which thing it is about. */
const ANY_PAST = new Set(("did didnt do does done have havent had hadnt has hasnt was were wasnt werent is are isnt arent you your u we i me my mine it its the a an that this these those they them he him his she her our to of for from on in at by with about and or not yet "
  + "already still really actually again just so ok okay hey hi impex please pls what when who whom where why how many much which there all any some one time today yesterday tonight morning afternoon evening night week last earlier before now ever even go went get got make made tell told say said ask asked "
  + "send sent email mail text texted message write wrote reply replied remind reminder alarm timer schedule task set save saved add added create created delete deleted remove removed change changed update updated fix fixed book booked order ordered pay paid post posted publish published finish finished note file list").split(" "));
const NO_NAME = /^(?:I|I['’]\w+|AM|PM|IMPEX|Yes|No|Done|(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day|January|February|March|April|May|June|July|August|September|October|November|December|Gmail|Outlook|WhatsApp|Telegram|iMessage|Google|Calendar|Email)$/;

/**
 * A claim about something done earlier ("Yes, I emailed Dan at 5:02 PM") stands in what was looked up or in the talk's own record: the one the
 * question is about is in it, and so are every name, number and time the claim gives. "No sent mail matches that" shows nothing.
 */
export function standsIn(claim: string, question: string, found: string, about = ""): boolean {
  if (!found.trim()) return false;
  const text = found.toLowerCase(), known = wordsIn(found);
  const asked = (question.match(/[\p{L}\d]+(?:['’-][\p{L}\d]+)*/gu) ?? []).filter((w) => !ANY_PAST.has(w.toLowerCase().replace(/['’]/g, "")));
  if (asked.length && !asked.some((w) => has(known, w) || (w.length >= 3 && text.includes(w.toLowerCase())))) return false;
  const times = [...found.matchAll(CLOCK)], zoned = /\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)\b/.test(found) || /T\d\d:\d\d/.test(found);
  const minute = (m: RegExpMatchArray) => Number(m[2] ?? m[5] ?? 0), hour = (m: RegExpMatchArray) => Number(m[1] ?? m[4]) % 12;
  const said = [...claim.matchAll(CLOCK)];
  if (!said.every((m) => times.some((t) => (m[2] ?? m[5] ? minute(t) === minute(m) : true) && (zoned || hour(t) === hour(m))))) return false;
  const digits = (s: string) => (s.match(/(?<![\p{L}\d])\d+(?:[.,]\d+)*/gu) ?? []).map((n) => n.replace(/[.,]/g, "")), there = new Set([...digits(found), ...(found.match(/\d+/g) ?? [])]);
  const numbers = digits(claim.replace(CLOCK, " ")), rows = found.split(/\n/).filter((l) => l.trim()).length;
  if (!numbers.every((n) => there.has(n) || (n.length <= 2 && Number(n) <= rows))) return false; // "I sent 2 emails": counted, not read
  const names = [...claim.matchAll(/(?<=[^\s.!?:]\s)\p{Lu}[\p{L}'’-]*(?:\s\p{Lu}[\p{L}'’-]*)*/gu)].map((m) => m[0].split(/\s/).filter((w) => !NO_NAME.test(w))).filter((run) => run.length);
  if (!names.every((run) => run.some((w) => text.includes(w.toLowerCase().replace(/['’]s$/, ""))))) return false;
  if (asked.length || said.length || numbers.length || names.length) return true;
  // "Is my reminder set?", "Yes, I set it.": nothing to compare but what kind of thing was looked up.
  const kinds = question.toLowerCase().match(/mail|remind|alarm|timer|schedul|task|text|messag|note|file|list|event|calend|meet|appoint|book|order|pa(?:y|id)|post|publish|deploy|sent|send/g) ?? [];
  return kinds.some((k) => about.toLowerCase().includes(k.replace(/^sen[dt]$/, "sen").replace(/^paid$/, "pay")));
}

/** What this task's lookups found that can show what was done before, as one text, and what those tools are for; undefined when nothing was looked up. */
export function lookedUp(results: ReadonlyArray<{ tool: string; about: string; text: string }>): { text: string; about: string } | undefined {
  const real = results.filter((r) => !SHOWS_NOTHING.test(r.tool)), found = real.filter((r) => !FOUND_NOTHING.test(r.text));
  return real.length ? { text: found.map((r) => r.text).join("\n"), about: found.map((r) => `${r.tool} ${r.about}`).join("\n") } : undefined;
}
