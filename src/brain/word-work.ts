// Which requests are for words in the reply itself (write, fix, shorten, translate, list), and not for a change to something outside
// it (E-1531); and how words are compared. Used by what checks an answer: own-words.ts, kept-elsewhere.ts, past-claims.ts. Pure code.

/** Things made of words, which a reply can hold. */
export const WORDS = "sentences?|paragraphs?|texts?|wording|words?|phras(?:es?|ing)|grammar|spelling|typos?|punctuation|commas?|tone|style|versions?|verses?|stanzas?|lines?|chorus|lyrics?|rhymes?|poems?|haikus?|limericks?|sonnets?|raps?|songs?|stor(?:y|ies)|plots?|tales?|jokes?|riddles?|puns?|quotes?|captions?|bios?|slogans?|taglines?|titles?|headlines?|hooks?|intros?|introductions?|endings?|conclusions?"
  + "|summar(?:y|ies)|translations?|outlines?|agendas?|essays?|speech(?:es)?|toasts?|letters?|e-?mails?|messages?|repl(?:y|ies)|responses?|posts?|tweets?|descriptions?|drafts?|plans?|recipes?|menus?|itinerar(?:y|ies)|routines?|workouts?|schedules?|lists?|ideas?|examples?|explanations?|questions?|answers?|quiz(?:zes)?|riddles?|options?|names?|pros and cons|sayings?|prayers?|eulog(?:y|ies)|vows?|equations?|puzzles?|sums?|numbers?|excuses?|reviews?|comments?|greetings?|compliments?|dialogues?|monologues?|arguments?|one[- ]liners?|tongue[- ]twisters?|comebacks?|roasts?|insults?";
/** Things a tool makes or changes: a request or a claim that names one is about that, not about words. */
const OUTSIDE = new RegExp("\\b(?:files?|folders?|director(?:y|ies)|documents?|docs?|docx|pdfs?|spreadsheets?|sheets?|csv|xlsx|excel|slides?|decks?|presentations?|powerpoint|calendars?|events?|appointments?|meetings?|reminders?|alarms?|timers?|contacts?|crm|address book|(?:to-?do|shopping|grocery|groceries|task|your|my|the|watch) lists?|groceries|tasks?|goals?|missions?"
  + "|notes?|memor(?:y|ies)|settings?|preferences?|rules?|config\\w*|sites?|websites?|web ?pages?|pages?|apps?|code|bugs?|functions?|scripts?|programs?|repos?|repositor(?:y|ies)|branch(?:es)?|commits?|servers?|databases?|passwords?|accounts?|api|keys?|invoices?|payments?|refunds?|orders|carts?|subscriptions?|playlists?|volume|lights?|lamps?|thermostat|temperature|computer|pc|laptop|desktop|i?phone(?! numbers?\\b)|inbox|mailbox|labels?|filters?"
  + "|bookings?|reservations?|tickets?|issues?|workspaces?|images?|pictures?|photos?|logos?|charts?|graphs?)\\b|(?<![\\w-])[\\w-]{1,80}\\.(?:md|txt|js|ts|tsx|jsx|py|html|css|json|csv|docx|pdf|xlsx|pptx|png|jpe?g|yml|yaml|sh)\\b|https?:\\/\\/|(?:^|\\s)[~.]?\\/\\w", "i");
/** What the words are for or about is not what is changed: "an agenda for the meeting", "a caption about my app". And "one page" is a length. */
const TOPIC = /\b(?:(?:for|about|regarding|with|from|as) (?:(?:a|an|the|my|our|your|his|her|their|this|that|next|new) ){0,3}[\w'’-]+|of (?:(?:the|my|our|your|his|her|their|this) )?(?:app|site|website|web ?page|meeting|event|phone|computer|code)|(?:a|one|two|three|half a|\d+)[- ]pages?)\b/gi;
const PROGRAM = /\b(workout|training|exercise|fitness|diet|study|reading|running) programs?\b/gi, SPOKEN = /\b(voicemail|phone|call|video|movie|film|play|comedy|sketch|podcast|sales|speech) scripts?\b/gi;
/** What tells somebody something: a text, a card, a voicemail. */
export const MESSAGES = "texts?|tweets?|messages?|sms|dms?|whatsapps?|e-?mails?|letters?|repl(?:y|ies)|responses?|answers?|notes?|posts?|captions?|cards?|voicemails?|announcements?|invitations?|excuses?|apolog(?:y|ies)|toasts?|speech(?:es)?";
/** What IMPEX can be told to do besides writing: "... and send it", "..., then delete the folder". */
export const DOES = "send|e-?mail|mail|text|message|dm|forward|post|publish|share|tweet|save|store|schedule|remind|book|reserve|upload|download|submit|set|remember|order|pay|buy|call|print|deliver|delete|cancel|turn|move|rename|install|put|add";
/** "Write a text to dana that i booked the tickets", "how do i tell ron i sold the car?": what the message says is not what is changed. "... and save it to a file" is. */
export const TELLS = new RegExp(`((?:\\b(?:${MESSAGES}|scripts?)\\b|\\b(?:tell(?!\\s+(?:me|us)\\b)|say|word|phrase)\\b|\\bwrite (?:to )?(?:(?:my|our|his|her|their|the) )?(?!(?:an?|the|this|that|it|me|down|some|one|two|three|about|for|in|on|to)\\b)[\\p{L}'’-]+)[^.!?\\n]{0,60}?)`
  + `(?:\\b(?:that|saying|says?|telling|explaining|asking|because|why|how|if|whether)\\b|[.,:;?!]?\\s\\b(?:i|we|he|she|they)\\b(?=\\s(?!(?:want|need|would|['’]d)\\b)|['’]))(?:(?!(?:\\band|\\bthen|[.,;!?]) (?:then |also |please |pls )*(?:${DOES})\\b)[\\s\\S])*`, "iu");
/** "A note to our tenant", "a goodbye note": words for somebody. "A note to buy milk" and "my notes" are kept somewhere. */
const NOTE = new RegExp("\\b(?:(?:thank(?:s|[- ]?you)|good-?bye|farewell|welcome|sick|absence|apology|love|sympathy|condolence|get[- ]well) notes?\\b|(?<=\\b(?:write|draft|compose|word|phrase|need|want|give me|make me|help me with)\\b[^.!?\\n]{0,40}\\b)notes?(?= (?:to|for) (?!(?:self|myself|me|later|today|tomorrow|tonight|next|the (?:meeting|file|project|record|calendar)"
  + "|buy|call|get|pick|check|do|go|ask|send|pay|book|bring|take|return|cancel|order|remember|water|feed|clean|fix|read|write|finish|e-?mail|text|make|renew|see|tell|talk|visit|start|stop|try|use|work|study|practice|drop|schedule|look|find|move|pack|print|put|prepare|submit|update|wash|be|have|add|change|follow|reply)\\b)))", "gi");
/** "A product description for a wooden lamp", "a poem about my old computer": he wants something new, and what it is about is not touched. "... on my website" is. */
const NEW_WORDS = new RegExp(`\\b(write|draft|compose|come up with|think of|give me|give us|make me|create|make|need|want)\\s+(?:me |us )?(?:an?|some|one|two|three|\\d+)\\s+(?:(?!(?:with|in|on|of|from|to|for|and|an?|the)\\b)[\\w'’-]+\\s+){0,3}?(?:(?:${WORDS})\\s+(?:for|about)|(?:${MESSAGES.replace("notes?|", "")}|odes?)\\s+to(?!\\s+(?:(?:my|the|our|an?|this|that)\\s+)?`
  + `(?:notes?|calendars?|files?|folders?|lists?|drafts?|docs?|documents?|sheets?|spreadsheets?|sites?|websites?|pages?|apps?|reminders?|tasks?)\\s*(?:$|[.,;!?]|and\\b|then\\b)))\\s+(?:(?!(?:and|then|on|in|into|onto|to|at|from)\\b)[\\w'’-]+[ ]*){1,8}`, "gi");
export const outside = (text: string): boolean => OUTSIDE.test(text.replace(PROGRAM, "$1 routine").replace(SPOKEN, "$1 text").replace(TOPIC, " "));
/** He asks for a note that is words for somebody: then "I've created a short note:" is about words. */
export const wantsNote = (said: string): boolean => said.search(NOTE) >= 0;

const LANGUAGE = "(?:english|spanish|french|german|hebrew|italian|arabic|russian|portuguese|chinese|japanese|korean|hindi|dutch|polish|turkish|yiddish|latin)";
const TURN = `(?:shorter|longer|simpler|clearer|funnier|nicer|friendlier|catchier|punchier|snappier|smoother|sadder|happier|scarier|wittier|kinder|rhym\\w+|sound|read|flow|(?:more|less|too|very|super|a bit|a little) (?:formal|casual|professional|polite|friendly|fun|funny|serious|personal|positive|confident|concise|detailed|direct|natural|human|exciting|dramatic|poetic|romantic|persuasive|specific|wordy|emotional|clear|short|long|simple)|formal|casual|professional|polite|concise|in ${LANGUAGE})`;
/** "What should i text my boss", "how do i tell ron": he asks a question and wants words. */
export const HOW_TO_SAY = /\b(?:what|how) (?:should|can|could|do|would|to|shall) (?:i |we )?[^.!?\n]{0,30}\b(?:say|text|write|reply|respond|answer|word|phrase|tell)\b/i;
/** "In two words", "a one-line text", "a six word story": he may well get two words. */
export const SHORT = /\b(?:one|two|three|four|five|six|seven|single|few|short|\d{1,2})[- ]+(?:words?|lines?|liner|letters?)\b|\bin (?:a|one) (?:word|line)\b/i;
const ASKS = [
  /\b(?:write|compose|rewrite|reword|rephrase|paraphrase|proofread|shorten|summari[sz]e|simplify|translate|brainstorm|polish|suggest|explain|describe|improvise|rhyme)\b|(?:^|\b(?:and|please|pls|to|you|now|then|also)\s+|[.,:;!?]\s*)(?:draft|outline)\b/i,
  /\b(?:word|phrase)\s+(?:this|that|it|an?|the|my|our|something)\b|\bhelp (?:me|us) (?:to )?(?:tell|say|answer|respond|reply)\b|\b(?:nice|nicer|good|better|polite|kind|right|best|gentle|professional) way to (?:say|tell|put|word|phrase)\b/i,
  // "Text for Kai: ...", "a voicemail script for the vet": the thing alone is the request.
  new RegExp(`(?:^|[.,:;!?\\n]\\s*|\\b(?:and|then|also|please|pls|now)\\s+)(?:(?:an?|one|another|the|short|quick|nice|little|polite|friendly|sweet|cute|funny|formal|birthday|thank[- ]you|love)\\s+){0,4}(?!(?:reply|respon[ds]e?|answer) to )(?:${MESSAGES})(?: scripts?| messages?| texts?)? (?:for|to) (?!me\\b)`, "i"),
  new RegExp(`\\b(?:give me|give us|make me|need|want|help me with)\\b[^.!?\\n]{0,40}\\b(?:${MESSAGES})\\b`, "i"),
  new RegExp(`\\b(?:fix|correct|improve|edit|change|tweak|trim|tighten|modify|touch up|redo|rework|refine|refresh|alter|revise|update|finish|complete|continue|extend|expand|add|put|include|insert|remove|delete|replace|swap|check|clean up|solve|sort|convert|give me|give us|make|create|generate|come up with|tell me|need|want|think of|help me with)\\b[^.!?\\n]{0,60}\\b(?:${WORDS})\\b`, "i"),
  new RegExp(`\\b(?:make|turn|say|put|have|keep) (?:it|this|that|them|these|those)\\b[^.!?\\n]{0,24}\\b${TURN}\\b`, "i"),
  new RegExp(`^\\W*(?:and |now |but |ok |make it |a bit |a little |much |even )*(?:${TURN})(?: please| pls)?\\W*$`, "i"),
  /\b(?:solve|convert)\b[^.!?\n]{0,20}\d/i,
  // "Use ordered in a sentence", "the past tense of send", "say something funny", "what's a good excuse": the words are the answer.
  /\b(?:past tense|past participle|conjugat\w+|in a sentence|say something|(?:is it|do (?:i|you) (?:say|write))\b[^.!?\n]{1,60}\bor)\b/i,
  new RegExp(`\\bwhat(?:['’]?s| is| are) (?:an?|some|your best|the best|another) (?:[\\w-]+ ){0,3}?(?:${WORDS})\\b`, "i"),
  HOW_TO_SAY,
  /\b(?:pretend|imagine|role[- ]?play|in character|act (?:as|like)|(?:answer|reply|respond|speak|talk) (?:as|like))\b/i,
];
const FIXES_THIS = /^\W*(?:(?:please|pls|can you|could you|now) )*(?:fix|correct|improve|edit|check|finish|complete|continue|change|clean up) (?:this|the following|these|that|it)\W*$/i;

/** A request without the text it is about: what stands in quotes, and what follows "fix this:" or a line break. */
export const withoutItsText = (said: string): string => said.replace(/["“][^"“”]{8,}["”]/g, " ").replace(/(?::\s|\n)[\s\S]{6,}$/, " ");

/** The request asks for words in the reply (write, fix, shorten, translate, list), not for a change to something outside it. */
export function wordsWork(said: string): boolean {
  const text = said.slice(0, 4_000), asked = withoutItsText(text); // the request comes first, or last
  const last = text.trim().split(/\n+/).at(-1)!;
  if (FIXES_THIS.test(asked) && asked.trim().length < text.trim().length) return true;
  return [asked, ...(last !== text.trim() && last.length <= 120 ? [last] : [])].some((part) => ASKS.some((a) => a.test(part)) && !outside(part.replace(NOTE, "text").replace(TELLS, "$1 ").replace(NEW_WORDS, "$1 text ")));
}

// ---- the text he gives with the request ---------------------------------------------------------------------------------

/** What follows is what goes in, not the text to work on: "add to my list: eggs", "change my bio to: Builder". */
const GOES_IN = /\b(?:add|put|include|insert|remove|delete|replace|swap)\s+(?:to|on|in|into|from|with)\b|\b(?:to|to say|to read|with|as)\s*:?\s*$/i;
/** The text to work on is in the message itself: "fix this: ...", "shorten my bio: ...". */
export function textGiven(said: string): boolean {
  const asked = withoutItsText(said.slice(0, 4_000));
  return asked.trim().length < said.slice(0, 4_000).trim().length && !GOES_IN.test(asked);
}

// ---- comparing words ----------------------------------------------------------------------------------------------------

export const one = (word: string): string => {
  const w = word.toLowerCase().replace(/['’]s$/, "").replace(/^e-mail/, "email");
  return w === "mail" || w === "mails" ? "email" : w.length < 4 ? w : w.replace(/ies$/, "y").replace(/zzes$/, "z").replace(/(ch|sh|x|ss)es$/, "$1").replace(/([^s])s$/, "$1");
};
export const wordsIn = (text: string): Set<string> => new Set((text.match(/[\p{L}\d]+(?:['’-][\p{L}\d]+)*/gu) ?? []).map(one));
const FILLS = new Set("the that this these those and for with from about please write make give tell say can could you your me my mine our his her their them they she him what how when who why should would will want need text message some one two three short long little new good nice i'm it's not are was were has have had did does just".split(" "));
/** The words that say what a text is about. */
export const content = (text: string): Set<string> => new Set([...wordsIn(text)].filter((w) => w.length >= 3 && !FILLS.has(w)));
const FORMS = /^(?:e?s|e?d|ings?|e?rs?|ly|y|ies|al|ments?|ions?|ive|able|ful|less|ness|n)$/;
/** "Pack" is in the talk, so "the packing list" is. "Shop" does not make "my Shopify store" known. */
export const has = (known: ReadonlySet<string>, word: string): boolean => {
  const w = one(word), form = (long: string, short: string) => long.startsWith(short) && FORMS.test(long.slice(short.length));
  return known.has(w) || (w.length >= 4 && [...known].some((k) => k.length >= 4 && (form(w, k) || form(k, w))));
};
