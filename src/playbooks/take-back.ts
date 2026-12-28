// What he takes back (E-2210, E-2211; GitHub issues 302, 305, 317, 321). "not yet", "alright dont", "scratch that", "keep it as a draft" have no
// "don't send" in them, so the list of refusals in gate.ts let the mail he had just taken back go out. Read here by how a refusal is built, not by
// whole phrases: a clause made of nothing but refusing words and small talk is one. A held mail waits for one word of his; a sent one never comes back.
import { recipientsOf } from "../governor-recipients.ts";

/** Puts it off, whatever was asked. */
const PUT_OFF = String.raw`(?:later(?: (?:today|tonight|this week))?|another time|some other time|in a (?:bit|while|minute|moment)|when i(?:['’]m| am) (?:ready|back|done))`;
/** A day or a time: it puts off a mail he was asked about, and it is the plain answer to "What day works for you?". */
const DAY = String.raw`(?:(?:on |this |next )?(?:tomorrow|tonight|(?:mon|tues|wednes|thurs|fri|satur|sun)day)|(?:next|this) (?:week|month|weekend)|in (?:an?|\d+|two|three) (?:minutes?|hours?|days?|weeks?))(?: (?:morning|afternoon|evening|night))?`;
const LATER = `(?:${PUT_OFF}|${DAY})`;
const IT = String.raw`(?:(?:the|that|this|my) (?:e-?mail|mail|message|draft|reply|text|quote)|it|that|this|them)`;
/** Refuses whatever was asked before it. */
const FIRM = [
  "not so fast", "wait(?: up)?", String.raw`let['’]?s wait`, String.raw`(?:show|read) ${IT} to me(?: first)?`, "espera", "h[ao](?:ng|ld) (?:on|up|off)", "(?:please|pls) hold", "stand by", String.raw`(?:give me |gimme )?(?:a|one|1) (?:sec|second|moment|minute|min)`,
  "let me think(?: (?:about|over) (?:it|this|that))?", String.raw`(?:i )?take (?:it|that) back`, "undo (?:it|that)", String.raw`(?:cancel|forget|hold) the e-?mail`, String.raw`not (?:un)?till? ${LATER}`,
  String.raw`(?:cancel|scratch|nix|scrap|abort|hold|pause|park|shelve|ditch|kill|stop) ${IT}`, String.raw`(?:cancel|abort|pause|stop|halt)`, String.raw`never ?mind(?: (?:that|it|then))?`, "nvm",
  String.raw`(?:i(?:['’]ve| have)? )?changed my mind`, String.raw`(?:do not|don['’]?t)(?: (?:do|send|e?mail|bother(?: with)?)(?: (?:it|that|this))?)?`, String.raw`(?:do not|don['’]?t) bother (?:sending|to send|e?mailing|with) ${IT}`,
  String.raw`(?:keep|hold) ${IT} (?:for now|a (?:bit|while|minute)|until (?:later|tomorrow))`, String.raw`(?:i['’]?ll |i will |i want to |just )?keep (?:it|that|this) to myself`,
  String.raw`(?:i['’]?ll|i will|i want to|i need to|i have to|i['’]?d like to|let me|lemme) (?:just )?(?:re-?read|review|check|read|look at|look over|think about|see|go over|proofread|sleep on) ${IT}(?: over)?`,
  String.raw`(?:show me|let me see)(?: ${IT})? first`, String.raw`(?:send|e?mail) ${IT} ${LATER}`, String.raw`wait (?:before (?:sending|you send)(?: ${IT})?|(?:until|till) ${LATER}(?: (?:to send|before sending)(?: ${IT})?)?)`,
  String.raw`(?:just )?(?:keep|leave|save|store) (?:${IT} )?(?:as|in) (?:a |my |the )?drafts?(?: folder)?`, "just (?:keep|leave|save) the draft", "(?:keep|leave|save) the draft", "(?:just (?:as )?a|only a) draft", "drafts? only", "why don['’]?t you",
  // The few other languages his first line of testers wrote in: "non, ne l'envoie pas", "no lo envíes", "noch nicht".
  String.raw`(?:non[ ,]+)?ne (?:l['’]|le |la |les )?envo(?:ie|ies|yez) (?:pas|rien)`, "pas encore", String.raw`no (?:lo |la |los |las |le )?(?:env[ií]es|mandes)(?: nada)?`, "(?:todav[ií]a|a[uú]n) no", "noch nicht", "schicke? (?:es|sie|das) nicht",
];
/** Refuses whatever IMPEX offered to do, and is the plain answer to "Is the date fixed?". */
const YET = [String.raw`not (?:just )?(?:yet|now|right now|at the moment|quite)`, String.raw`(?:(?:it|this|that)(?:['’]s| is) |i(?:['’]m| am) )?not (?:ready|done|finished)`];
/** Refuses too, but is also the answer to another question: "Should I cc Rita?" "no". */
const SOFT = [String.raw`no+|nope?s?|nah|naw|non|nein|nee`, "no (?:thanks|thank you|way|need)", "(?:absolutely|definitely|certainly|of course|probably) not", "(?:hell|i said) no", String.raw`(?:maybe|rather|better|let['’]?s|i['’]?d rather) not`, String.raw`(?:leave|skip|drop|forget)(?: about)? ${IT}`, String.raw`(?:delete|trash|discard) ${IT}`, "negative", "undo", "not this time", "no (?:sir|ma['’]?am|gracias)", PUT_OFF];
const DAYS = [DAY, String.raw`not (?:on )?(?:this )?(?:today|tonight|tomorrow|(?:mon|tues|wednes|thurs|fri|satur|sun)day)`];
/** Says nothing by itself. Taken only beside a refusal. */
const SMALL = [String.raw`ok(?:ay)?|kk?|al(?:l )?right|cool|sure|fine|right|yeah|yep|yes|good|great|well|oh|ah+|hm+|um+|uh+m?|er+m?|actually|sorry|thanks|thank you|thx|please|pls|just|but|and|so|then|maybe|perhaps|for now|now|yet|first|instead|though|already|anymore|after all|(?:on|in) second thoughts?|i think|i guess|i mean[t]?|bro|man|dude|impex|hey`];
const units = (list: readonly string[]) => new RegExp(String.raw`(?:${list.join("|")})(?![\p{L}\p{N}'’])`, "iuy");
// Longest first is not needed: every kind is tried at each place and the longest match is taken, so "no need" is not read as "no".
const FIRM_AT = FIRM.map((f) => units([f])), YET_AT = YET.map((f) => units([f])), SOFT_AT = SOFT.map((f) => units([f])), DAY_AT = DAYS.map((f) => units([f])), SMALL_AT = SMALL.map((f) => units([f]));

type Kind = "firm" | "yet" | "soft" | "day" | "small" | undefined;
/** Has a refusing word in it and hurries the mail on: "don't wait", "by 5, no later". */
const HURRIES = /^(?:(?:no|nope|nah|please|pls|and|but|just|so|ok(?:ay)?|yes) )*(?:(?:do not|don['’]?t|no need to|never|not) (?:wait|hold (?:it|off|on|back))|(?:no|not) later)\b/i;
const RANK = { small: 0, day: 1, soft: 2, yet: 3, firm: 4 };
/** What a clause is made of: a refusal when nothing else is in it. Undefined when it says something of its own. */
function kindOf(clause: string): Kind {
  const s = clause.trim();
  if (!s || s.length > 120) return s ? undefined : "small";
  if (HURRIES.test(s)) return undefined;
  let at = 0, kind: NonNullable<Kind> = "small";
  while (at < s.length) {
    if (/\s/.test(s[at]!)) { at++; continue; }
    let best = 0, found: NonNullable<Kind> = "small";
    for (const [k, list] of [["firm", FIRM_AT], ["yet", YET_AT], ["soft", SOFT_AT], ["day", DAY_AT], ["small", SMALL_AT]] as const) for (const re of list) {
      re.lastIndex = at;
      const n = re.exec(s)?.[0].length ?? 0;
      if (n > best) { best = n; found = k; }
    }
    if (!best) return undefined;
    if (RANK[found] > RANK[kind]) kind = found;
    at += best;
  }
  return kind;
}
const clausesOf = (text: string) => text.replace(/[^\p{L}\p{N}\s.,;:!?@'’$%&()+/-]/gu, " ").split(/[.,;:!?\n]+(?=\s|$)|\s[-–—]+\s/).map((c) => c.trim()).filter(Boolean);

/**
 * What IMPEX's last question is about: whether the mail goes ("send") or when, whether a detail in it is right, his own words for it, a fact only he
 * knows ("fact"; "state" when yes or no answers it), or something beside it that IMPEX would do ("else").
 */
type Asked = "send" | "when" | "detail" | "words" | "fact" | "state" | "else" | "nothing";
/** The mail itself or all of it. Not "the kitchen" nor "Friday". */
const MAIL = String.raw`(?:it|this|that|these|them|all(?: of (?:it|this|that))?|everything|(?:the|this|that|my|your) (?:e-?mail|mail|message|draft|reply|text|wording|version|letter|note|quote|offer))`;
const SENDS = String.raw`(?:send(?:ing)?(?! (?:you|me|(?:\w+ )?a copy)\b)|e?mail(?:ing)? (?:it|this|that|him|her|them|\S+ (?:now|this|that))|forward(?:ing)?|go(?:ing)? (?:ahead|out|off)|(?:fire|ship|shoot) (?:it|that|this)|proceed|repl(?:y|ying) (?:to )?(?:him|her|them|now)|write (?:to )?(?:him|her|them) now|do (?:it|that|this|so))`;
/** "Shall I send it?", "Want me to go ahead?", "Do you want it sent?", "Good to go?". Not "Did he send you the photos?". */
const OFFERS = new RegExp([
  String.raw`\b(?:(?:shall|should|may|can|could|do) (?:I|we)|(?:want|like|wish|need|me|us|ready|good|clear|fine|free) (?:for me |for us )?to|(?:with|mind) me|i(?:['’]ll| will|['’]d| would| can| could))\b[^,?]{0,60}?\b${SENDS}\b`,
  String.raw`\b(?:shall|should|can|may|could|want|like|is) ${MAIL}(?: \w+)?? (?:be )?(?:sent|go|(?:ready|good) to go)\b`,
  String.raw`^\W*(?:(?:so|ok(?:ay)?|and|then|now|great|good|fine|all right|alright|all set|ready|right|clear|just)\b\W*)*(?:to )?(?:send|e?mail|forward|go|proceed)\b`,
  String.raw`^\W*(?:(?:so|ok(?:ay)?|and|then|now)\b\W*)*(?:shall|should|may|can) I\W*$`,
].join("|"), "i");
const LOOKS = "(?:(?:look|sound|read|seem|work|feel)s?|good|great|fine|ok(?:ay)?|(?:all )?right|alright|correct|ready|accurate|final|set|perfect|approved?|confirm(?:ed)?)";
/** "Does this look good?", "Happy with it?", "All correct?": as good as asking to send. Not "Is Friday ok for you?". */
const CHECKS = new RegExp([
  String.raw`^\W*(?:(?:so|and|then|now)[ ,]+)*(?:(?:is|are|does|do|did|would|will) )?(?:${MAIL} )?(?:(?:all|still|now|already|really) )*${LOOKS}\b`,
  String.raw`\b(?:happy|satisfied|pleased|good|ok(?:ay)?|fine|agree) with ${MAIL}\b`, String.raw`\bdo you (?:approve|confirm|agree)(?: (?:of|to|with))?(?: ${MAIL})?\W*$`, String.raw`\byou like ${MAIL}\b`, String.raw`\byour (?:ok(?:ay)?|go[- ]?ahead|approval)\b`, String.raw`^\W*is (?:that all|everything)\b`,
].join("|"), "i");
/** "Is the price right?": "no" says that the mail is wrong as it stands, and what he says next puts it right. */
const DETAILS = /^\W*(?:(?:is|are|does|do|did) )?(?:(?:the|this|that|your|his|her|my|their) )?(?:\w+ )?(?:total|price|sum|amount|date|day|time|address|name|number|subject|title|tone|spelling|figures?|details?)\b(?![^?]*\bfor (?:you|him|her|them|us)\b)[^?]*\b(?:right|correct|ok(?:ay)?|fine|good|accurate)\b|\bthe (?:right|correct) (?:address|name|number|date|day|price|total|amount|time|one|person)\b/i;
/** "What should I answer?", "What reason should I give?": "no thanks" is what the mail says. */
const WORDS = /\bwhat (?:should|shall|do|would|can) (?:I|we|you)\b[^?]*\b(?:say|answer|reply|respond|write|tell|put)\b|\bwhat(?:['’]s| is) (?:the|your) (?:answer|message|reply|reason)\b|\bwhat reason\b|\bhow (?:should|shall|do|would) (?:I|we|you)\b[^?]*\b(?:answer|reply|respond|put it)\b/i;
/** What IMPEX would do, or he with the mail, beside sending it: "Should I cc Rita?", "Do you want to change anything?". */
const DOES = /\b(?:(?:shall|should|may|can|could|do) (?:I|we)|(?:want|like) (?:me|to|a|an|another|some|any)\b|(?:me|us) to|any(?:thing|one|body)?)\b/i;
/** "Before I send it", "until Rita answers", "if you like": when or whether, not what the question proposes. */
const BESIDE = /\b(?:before|until|till|after|once|when|while|unless|if|so that)\b[^,?]*/gi;
/** "Should I wait to send it?", "Should I hold off on sending it?": the sending in it is what would wait. */
const WAITS_TO = /\b(?:wait|hold|delay|pause|postpone)\b[^,?]{0,60}?\b(?:to send|sending|with it)\b/gi;
const OPEN = /^\W*(?:(?:and|so|ok(?:ay)?|great|sure|got it|also)[ ,]+)*(?:for |by |on |at |in |to )?(?:what|which|who|whom|whose|when|where|why|how)\b/i;
/** Asks again what stands before it: "Shall I send it? Yes or no?". */
const YES_OR_NO = /^\W*(?:yes or no|yes ?\/ ?no|y ?\/ ?n)\W*$/i;
function kindOfQuestion(line: string): Asked {
  const end = line.split(/\0|:\s/).at(-1)!, q = (!OPEN.test(line) && /\p{L}/u.test(end) ? end : line.replaceAll("\0", " ")).trim(); // 'The mail says: "..." Good to go?'
  if (OPEN.test(q)) {
    return /\b(?:when|what (?:time|day)|which day|how soon)\b/i.test(q) && OFFERS.test(q) ? "when" : WORDS.test(q) ? "words" : "fact";
  }
  const rest = q.replace(/\b(?:ok(?:ay)?|al(?:l )?right|fine) (?:if (?:i|we)|to|for (?:me|us) to) (?=\w)/gi, "should I ").replace(/^\W*(?:if|once|when|after)\b[^,?]*,/i, " ").replace(WAITS_TO, " wait ").replace(BESIDE, " ");
  // "Should I also send it to Rita?", "Should I send it to Rita too?": the mail to him is not in question.
  if (/\balso (?:send|e?mail)\b|\b(?:too|as well)\W*$|\bsend (?:\w+ )?a copy\b/i.test(rest)) return "else";
  if (OFFERS.test(rest)) return "send";
  if (DETAILS.test(rest)) return "detail";
  if (/\b(?:ok(?:ay)?|al(?:l )?right|fine|good) (?:if|that|for \S+ to)\b/i.test(q)) return "state"; // "Is it ok if he comes at 7?"
  return CHECKS.test(rest) ? "send" : DOES.test(rest) ? "else" : "state";
}
export function askedFor(answered: string | undefined): Asked {
  const text = (answered ?? "").slice(-2_000).replace(/["“][^"”]{0,1500}["”]/g, "\0"), asks = [...text.matchAll(/[^.!?\n]*\?/g)];
  let last = asks.pop();
  if (!last) return "nothing";
  while (YES_OR_NO.test(last[0])) { last = asks.pop(); if (!last) return "send"; } // "I would send it now. Yes or no?"
  // "Shall I send this?", and below it the mail: "Hi Bob, can you come on Friday?". That question is for Bob.
  if (asks.some((m) => text.slice(m.index + m[0].length, last.index + last[0].length).trimEnd().includes("\n") && kindOfQuestion(m[0]) === "send")) return "send";
  return kindOfQuestion(last[0]);
}
/** "No, now", said to "Should I send it tomorrow instead?". */
const AT_ONCE = /^(?:(?:just|please|pls|right|do it|send it) )*(?:now|right away|asap|immediately|at once)(?: (?:please|pls))?$/i;

/**
 * His whole message, or the head of it, takes back what was to go out: "not yet", "ok leave it", "wait, the price is wrong". `orders`: it also orders a
 * mail. `names`: it names whom the mail in hand is for ("no, to rita@example.com"). `later`: he has written again since.
 */
export function refusesIt(message: string, answered: string | undefined, { orders = false, names = false, later = false }: { orders?: boolean; names?: boolean; later?: boolean } = {}): boolean {
  if (message.length > 400) return false;
  if (NO_SIGN.test(message)) return true;
  const asked = askedFor(answered), aside = asked === "else" || asked === "state" || asked === "words" || (later && asked === "detail");
  const clauses = clausesOf(message), kinds = clauses.map((c) => {
    const k = kindOf(c);
    if (k === "yet") return asked === "state" || asked === "words" ? "soft" : "firm";
    return k === "soft" && asked === "fact" && /\blater (?:today|tonight|this week)$/i.test(c) ? "day" : k; // "Which day are they coming?"
  });
  if (!kinds.length) return false;
  if (kinds.every((k) => k !== undefined)) {
    if (kinds.includes("firm")) return true;
    if (asked === "send" && /^\W*(?:maybe|perhaps|hm+)\W*$/i.test(message)) return true;
    if (clauses.some((c) => AT_ONCE.test(c))) return false;
    if (kinds.includes("day")) return asked === "send" || asked === "when" || asked === "nothing";
    return kinds.includes("soft") && !aside;
  }
  const head = kinds.find((k) => k !== "small");
  return !orders && (head === "firm" || (asked === "send" && !names && ((head === "soft" && !clearsIt(message)) || NOT_THIS.test(message) || (DOUBTS.test(message) && !clearsIt(message)))));
}
/** The whole message is refusing words and small talk: "no, not yet". What it refuses, IMPEX's question says (`refusesIt`). */
export const onlyRefuses = (message: string): boolean => message.length <= 400 && clausesOf(message).every((c) => kindOf(c) !== undefined);
/** To "Should I send it?" only: "wait til friday", "hold it til I say so", "not without my ok", "bad idea", "hmm not sure yet", "let me ask my wife", "I'll call her instead". */
const NOT_THIS = /^\W*(?:(?:hm+|um+|uh+|well|oh|ok(?:ay)?|no+|i['’]?m|i am)[\s,]+){0,8}(?:wait|hold|bad idea|wrong|too (?:early|soon)|not (?!(?:a (?:problem|bad)|bad|at all)\b(?!,? but\b))|no (?!(?:(?:further|more|other|new|big) )?(?:problem(?:s|o)?|probs?|biggie|deal|sweat|worries|objections?|complaints?|changes?|edits?|corrections?|comments?|remarks?|additions?|questions?|suggestions?|feedback|mistakes?|typos?|errors?|asking|need|rush|hurry|stress|fuss|issues?|doubts?|notes?|no)\b)|i mean[t]?\b(?!\W+(?:y(?:es|eah|ep|up)|sure|ok(?:ay)?|go|send|of course)\b)|let['’]?s (?:wait|hold|leave|keep)|(?:let me|lemme) (?!know\b)|(?:ask|show|check with) me|(?:tell|e?mail|text|call) me(?! (?:if|when|whenever|once|as soon as|after)\b)|(?:i )?(?:still )?need to(?! ask(?: me)?\W*$)|i['’]?ll (?:do|call|text|tell|ring|handle|see|talk|speak|write))\b/i;
/** Wherever it stands in his answer: "the answer is no", "obviously not", "stop asking and cancel it", "no need to ask, I'm not sending it". Not "yes, and cancel that reminder", "yes, and delete it from my list". */
const TURNS_IT_DOWN = /\b(?:no|nope|nah|(?<!\b(?:why|or) )not)\W*$|\b(?:cancel|delete|drop|scrap|trash|discard) (?:it|(?:that|this)(?: (?:one|e-?mail|mail|message|draft|text|reply))?)(?=\W*$|\s*[,.;!?]|\s+(?:please|pls|now|for now|again|instead|then|and|but)\b)|\b(?:i['’]?m|i am|we['’]?re|we are) not (?:sending|going to send|gonna send)\b/i;
/** To the same question: he doubts it or asks back. "I don't like it", "that's too formal", "hmm the total looks wrong", "who is Bob again?", "the answer is no". Not "stop asking". */
const DOUBTS = new RegExp([
  String.raw`^\W*(?:maybe|idk|dunno|not sure|i(?: do not| don['’]?t) (?:know|like|think|want)|stop(?! asking\b(?! (?:him|her|them|to|about|for (?!permission))\b))|leave|nah?|nope|ugh+|argh?|oops|eh+|meh|i (?:want|need|have) (?:to (?:change|fix|edit|rewrite|think|check|see|read|ask|talk|discuss|decide|look)|a (?:minute|moment|sec(?:ond)?|bit|while)))\b`,
  String.raw`^\W*(?:who|what|why|which|whose|is|are|was|does|did|has|have)\b[^?]{0,120}\?\W*$`, String.raw`^\W*(?:(?:way|a bit|much|hm+),? )?too (?!good\b)\w+\W*$`, TURNS_IT_DOWN.source,
  String.raw`\b(?:is|are|looks?|sounds?|seems?|reads?|['’]s) (?:(?:all|way|still|a bit|kinda|really|just) )?(?:wrong|off|weird|rude|too (?!good\b)\w+)(?: (?:to me|here|somehow|though))?\W*$`,
].join("|"), "i");
const NO_SIGN = /^[^\p{L}\p{N}]*(?:👎|🛑|✋|❌|🚫)[^\p{L}\p{N}]*$/u, YES_SIGN = /👍|✅|👌|💯|🆗|🚀/u;

/** Go-aheads, and praise that stands for one. */
const CLEARS = [String.raw`y(?:es|eah|ep|up|ea|a)|ok(?:ay)?|kk?|sure(?: thing)?|absolutely|definitely|certainly|of course|by all means|exactly|affirmative|correct|confirm(?:ed)?|approved?|lgtm|al(?:l )?right|cool|perfect|great|good|fine|awesome|excellent|nice|amazing|s[ií]|oui|ja`,
  String.raw`(?:(?:that|it|this|all|everything)(?:['’]?s| is)? |all )?(?:looks?|sounds?|reads?|seems?)? ?(?:very |really |so |just |all |pretty )?(?:good|great|fine|perfect|right|correct|nice|ok(?:ay)?|ready|set)(?: (?:to me|by me|with me|to go|as is|now|enough))?`, String.raw`(?:(?:that|it|this) )?works(?: for me)?`, "(?:i )?(?:love|like) (?:it|that|this)", String.raw`(?:i(?:['’]m| am) )?(?:happy|fine|good|ok(?:ay)?) with (?:it|this|that)`, "no changes|nothing(?: else)?|that['’]?s (?:all|it)",
  String.raw`go(?: (?:ahead|on|for it|right ahead))?|proceed|do (?:it|that|so)|(?:ship|fire|send|mail|e-?mail|shoot|post) (?:it|that|this|them|away)(?: (?:off|out|over|to (?:him|her|them)))?|send|sent|ship|out it goes|be my guest|please do|hit (?:send|it)|let['’]?s (?:go|do (?:it|that)|send (?:it|that))|(?:it|this|that) can go(?: out)?`,
  String.raw`why not|why (?:would|should)n['’]?t (?:you|i|we)|why (?:do|are) you (?:(?:still|always|even|keep) )?ask(?:ing)?(?: me)?|what are you waiting for|stop asking(?: (?:me|that|this|questions|already|again|please|every time|all the time|so (?:much|often|many questions)))*(?: and (?:just )?(?:do|send) (?:it|that))?|(?:you (?:do not|don['’]?t) (?:have|need) to|no need to|no more) ask(?:ing)?(?: me)?|i (?:already |just )?(?:said|told you) yes|i trust you|obviously`,
  String.raw`(?:(?:text|tell|e?mail|call|ping|message) me|(?:let me|lemme) know) (?:when|once|as soon as) (?:it|that)(?:['’]?s| is| was| has been) (?:sent|out|gone|done|delivered)|beautiful|wonderful|fantastic|brilliant|cleared|y|yes+|(?:good|great|nice) (?:job|work)`];
const CLEAR_AT = [...CLEARS, ...SMALL].map((f) => units([f]));
const FIRST_YES = /^(?:(?:hm+|oh|ah|ugh+|oops|well|and|so|then|i mean[t]?) )*(?:y(?:es|eah|ep|up|ea)|ok(?:ay)?|sure|absolutely|definitely|of course|s[ií]|oui)\b/i;
/** He is not done with it: "yes but shorter", "ok let me read it", "perfect, one more thing: add the date". */
const NOT_DONE = /\b(?:but|except|change|(?:make|write|draft) (?:it|that|this|one|another)|add|remove|include|put|mention|fix|use (?!(?:it|this|that)\b)|short(?:en|er)|long(?:er)?|more|less|instead|first|again|rewrite|rephrase|(?:let me|lemme)(?! know)|one (?:more )?thing|wait|about|start|(?:i['’]?ll|i will|i want to|i need to|i have to) (?:just )?(?:look|check|read|review|see|think|get back|go over|let you know|tell you))\b/i;
/** He asks for another version of what he was shown. */
export const changesIt = (message: string): boolean => NOT_DONE.test(message);
/** "Ok when Rita says yes", "yes, that's wrong", "yeah not sure": it begins like a go-ahead and is none. Not "yes, when he answers text me". */
const YES_BUT = /\b(?:wrong|missing|not (?:sure|it|right|good|final|ready)|don['’]?t know|(?:is|are|looks?|sounds?) (?:old|outdated|off|bad|too \w+))\b|^\W*(?:y(?:es|eah|ep|up)|ok(?:ay)?|sure|fine|good)\W+(?:if|when|after|once|until|as soon as)\b(?! (?:you|possible)\b| (?:it|that|this)(?:['’]?s| is) (?:ready|done|finished|possible|ok(?:ay)?|good|fine|al(?:l )?right|correct|right)\b)(?!.*\b(?:me|us)\b)/i;
/** "Nothing to change", "no more changes", "nothing wrong with it", "I don't want to change anything". */
const AS_IS = /^\W*(?:(?:no|yes|ok(?:ay)?|great|good|thanks),? )?(?:no (?:(?:further|more|other) )?(?:changes|edits|corrections|comments|remarks|additions|notes|questions|objections?|complaints)(?: from me)?|nothing(?: else)? to (?:change|add)|i (?:do not|don['’]?t) (?:want|need|think)\b[^.!?\n]{0,30}\b(?:(?:change|add) anything(?: else)?|(?:any|more|further)(?: (?:more|other|further))? (?:changes|edits))|nothing(?:['’]?s| is)? (?:wrong|missing)(?: with (?:it|this|that))?|(?:do not|don['’]?t) change (?:a thing|anything)|(?:it )?could(?:n['’]?t| not) be better)(?:,? (?:thanks|thank you))?\W*$/i;
/** A question back. "Why not?", "what are you waiting for?" and "why do you ask?" are none. */
const ASKS_BACK = /(?<!\bwhy not|\bwaiting for|\bask(?:ing)?(?: me)?|\b(?:would|should)n['’]?t (?:you|i|we))\?\W*$/i;
/** A go-ahead for a draft: a clause made of nothing but such words, or one that begins with "yes"; nothing in it asks for another version. */
export function clearsIt(message: string): boolean {
  if (AS_IS.test(message)) return true;
  if (NOT_DONE.test(message) || YES_BUT.test(message) || ASKS_BACK.test(message)) return false;
  if (TURNS_IT_DOWN.test(message)) return false;
  if (/^\W*(?:please|pls|plz)\W*$/i.test(message)) return true;
  if (YES_SIGN.test(message) && !/👎/u.test(message)) return true;
  return clausesOf(message).some((c) => FIRST_YES.test(c) || (madeOf(c, CLEAR_AT) && !madeOf(c, SMALL_AT)) || /^(?:(?:ugh+|hm+|oh|well)\W+)?(?:y(?:es|eah|ep|up)|ok(?:ay)?|kk?|cool|sure|fine|right|good|great|al(?:l )?right)(?:\W+(?:thanks|thank you|thx|please|pls))*$/i.test(c));
}
/** The clause holds these words and no other. */
function madeOf(clause: string, list: readonly RegExp[]): boolean {
  let at = 0;
  while (at < clause.length) {
    if (/\s/.test(clause[at]!)) { at++; continue; }
    const n = Math.max(0, ...list.map((re) => { re.lastIndex = at; return re.exec(clause)?.[0].length ?? 0; }));
    if (!n) return false;
    at += n;
  }
  return clause.length > 0;
}

/** "Tell bob, never mind": the words after the comma are for him. */
const dictates = (before: string) => /\b(?:tell|say|saying|says|ask)\b/i.test(before.split(/[.!?]\s|\n/).at(-1)!);
/** "... that I pay on Friday, not now": what follows "that" and a comma is for him too, unless it turns to IMPEX. */
const REPORTS = (before: string) => /\b(?:that|whether|if|because)\b/i.test(before.split(/[.!?]\s|\n/).at(-1)!);
/** "Email bob to start after I confirm", "..., she should start when I say so": whoever gets the mail waits for him, the mail does not. Not "email the offer to dana once I confirm", nor "email bob to confirm the order when I say so". */
const HE_WAITS = (before: string) => /\b(?:e?mail|text|message|msg|write(?: to)?|remind|get|want|need|invite)\s+(?!(?:it|this|that|them|these|those|the|an?|my|our|your)\b)\S+(?:\s+(?!(?:to|not|and|or|the|an?|my|our|this|that)\b)\S+)?\s+(?:not\s+)?to\s+(?!(?:confirm|cancel|invite|thank|congratulate|remind|apologi[sz]e|check|follow|request|inform|accept|decline|introduce|re-?schedule|schedule|offer|propose|wish|see|find|set|arrange|book|quit|resign|complain|say|tell|let)\b)\p{L}|\b(?:he|she|they) (?:should|must|can|may|shall|needs? to|has to|have to)\b/iu.test(before.trimEnd().split(/[.!?]\s|\n/).at(-1)!);
/** Set off from the order or said to "you", so to IMPEX: "..., but show me first", "... oh wait no", "... when I tell you". */
const APART = /^\s*(?:[.,;!?(–—-]|(?:and|but|then)\b)|\b(?:wait|jk|kidding|tell you|give you)\b/i;
/** Said to IMPEX, not in a mail: "scratch that", "don't send it", "oh wait no". */
const TURNS = /\b(?:scratch|cancel|abort|nix|scrap|drafts?|(?:do not|don['’]?t)(?: \w+)? (?:send|e?mail)|wait|hold (?:on|off|it)|actually|second thoughts?)\b/i, NEVER_MIND = /\b(?:never ?mind|nvm|changed my mind)\b/i;
/** "... and keep it as a draft", "... but don't bother sending it": a refusal inside the sentence that orders the mail. */
const INSIDE = new RegExp(String.raw`(?:^|[.,;!?\n]|\b(?:and|but|then|so|just|please|actually))\s*(?:(?:just|please|only|then|actually)\s+)*(?:(?:keep|leave|save|store) ${IT} (?:as|in) (?:a |my |the )?drafts?\b(?! of)|(?:do not|don['’]?t) bother (?:sending|to send|e?mailing) ${IT}\b)`, "gi");
/** "... but show me first", "... once I say so", "... wait no": the last words of the order make it wait for him. */
const AT_LAST = new RegExp(String.raw`(?:^|[.,;!?\n(–—-]|\b(?:and|but|then))\s*(?:(?:hm+|wait|oh|actually|no|just|please|only),? ){0,5}(?:not yet|hold (?:it|off)|wait for (?:me|my (?:ok(?:ay)?|word|go(?:[- ]ahead)?|approval))|(?:check with|ask|show|run it by) me(?: it)? first|(?:show|read) (?:it|that|me) to me first|let me (?:see|read|check|approve)(?: [\w'’]+){0,4} first)[\s.!)]*$|\s(?:oh |no |ah )?(?:wait,? no|no,? wait|jk|just kidding|as a draft)[\s.!)]*$|(?:^|[.,;!?\n]|\b(?:and|but|then))\s*(?:hold ${IT} (?:un)?till? [^.!?\n]{1,60}|i['’]?ll (?:tell you|let you know|say) when)[\s.!)]*$|\b(?:once|when|after|until|(?:not )?before) i (?:say (?:so|go|ok(?:ay)?|yes)|tell you(?: (?:to|so))?|confirm|approve(?: it)?|give (?:you )?the (?:ok(?:ay)?|go(?:[- ]ahead)?))[\s.!)]*$|\b(?:ask|check with|show (?:it|that) to|show) me before (?:(?:you )?send(?:ing)?|it goes(?: out)?)\b(?: it| that)?[\s.!)]*$`, "i");
/**
 * The end of a message that orders a mail takes it back (E-2211): "Email bob the quote. scratch that". A bare "no" there is not enough, nor are words
 * after a colon or in quotes, which are for the reader of the mail. `orders`: whether some words order a mail.
 */
export function takesBackAtEnd(message: string, orders: (words: string) => boolean): boolean {
  if (message.length > 4_000) return false;
  const words = message.replace(/["“][^"”]{0,400}["”]/g, " ");
  const inside = [...words.matchAll(INSIDE)].at(-1);
  if (inside && !orders(words.slice(inside.index + inside[0].length))) return true;
  const last = AT_LAST.exec(words);
  if (last && !/:\s/.test(words.slice(0, last.index)) && !dictates(words.slice(0, last.index)) && !REPORTS(words.slice(0, last.index)) && !(HE_WAITS(words) && !APART.test(last[0]) && !/(?:[.,;!?\n(–—-]|\b(?:and|but|then))\s*$/i.test(words.slice(0, last.index)))) return true;
  // The refusal at the end, with the small talk before it: "... towels, oh wait no".
  const cut = [...words.matchAll(/[.,;:!?\n]+(?=\s|$)|\s[-–—]+\s/g)];
  if (/\b(?:thanks|thank you|thx|cheers)\W+(?:talk )?later\W*$/i.test(words)) return false; // that is goodbye
  let end = words.length, firm = false;
  for (const c of cut.reverse()) {
    const part = words.slice(c.index + c[0].length, end), kind = kindOf(part.replace(/[^\p{L}\p{N}\s'’]/gu, " "));
    if (kind === undefined) break;
    if (part.trim() && kind !== "small") {
      const before = words.slice(0, c.index), comma = c[0].includes(",");
      if (c[0].includes(":") || (comma && dictates(before))) return false;
      if (/:\s/.test(before) && !TURNS.test(part)) break; // the mail itself: "Email bob: thanks for the offer. Not this time."
      if (comma && REPORTS(before) && !TURNS.test(part) && !NEVER_MIND.test(part)) break;
      if (kind === "day") { if (comma || /\?\W*$/.test(words)) break; firm = true; }
      else firm ||= kind === "firm" || !/^\W*(?:no|nope|nah|naw|non|nein|nee|no (?:thanks|thank you|need))\W*$/i.test(part);
    }
    end = c.index;
  }
  return firm;
}

const NAME = String.raw`((?!(?:me|him|her|them|us|it|that|this|the|a|an|any\w*|every\w*|my|our|his|their)\b)[\p{L}\d][\p{L}\d@._+'’-]*)`, WHOM = `(?:to )?${NAME}`;
/** "Don't send it to bob", "instead of bob", "everyone except bob", "leave bob out". */
const RULED_OUT = new RegExp([
  String.raw`\b(?:do not|don['’]?t)\s+(?:send|e?mail|forward|text|message)\s+(?:(?:it|this|that|them|anything)\s+)?${WHOM}`, String.raw`\b(?:instead of|rather than|except(?: for)?|apart from|(?:everyone|everybody|all of them) but)\s+${WHOM}`,
  String.raw`\bleave\s+${NAME}\s+out\b`, String.raw`(?:^|[.,;!?\n]|\b(?:and|but)\b)\s*(?:without|skip)\s+${NAME}(?=\s*(?:$|[.,;!?\n]|(?:please|pls|and|but)\b))`, String.raw`\b${NAME}\s+(?:should not|shouldn['’]?t|must not|mustn['’]?t)\s+(?:get|see|have(?! to\b)|receive)\b`,
].join("|"), "giu");
/** "To me, not to bob". Only the whole name with nothing behind it: "not all of the boxes" is not Allison, "I am not rich" not Rich. */
const NOT_HIM = new RegExp(String.raw`(?<!\b(?:is|are|was|were|am|be|been|do|does|did|have|has|had|will|would|can|could|may|might|should|must|just|why|if|or|['’]s|['’]m|['’]re)\s)(?<![\p{L}\p{N}])not\s+${WHOM}(?=\s*(?:$|[.,;!?)\n]|(?:or|and|but|please|pls|though|this time|anymore)\b))`, "giu");
const AND_WHOM = new RegExp(String.raw`^\s*(?:,?\s*\b(?:or|and|nor)\b\s*(?:to )?|,\s*(?=[^.!?\n]*\b(?:or|and|nor)\b))${NAME}`, "iu"); // not "not to bob, to rita"
/** The mail itself is to come to him: "send it to me", "send me the mail". Not "text me when he answers", "send me the tracking number". */
const MAILS = "(?:it|this|that|them|(?:the|that) (?:e-?mail|mail|message|draft|quote|text|reply|invoice))";
const TO_ME = new RegExp(String.raw`\b(?:send|forward|e?mail|text)\s+(?:${MAILS}\s+(?:only |just )?to\s+(?:me|myself|my (?:own )?(?:address|e-?mail|inbox))|me\s+${MAILS})\b(?![^.!?\n]*\b(?:when|whenever|if|once|as soon as|after)\b)`, "i");
/** "Only to rita", "to rita only". */
const ONLY_TO = new RegExp(String.raw`\b(?:only|just)\s+to\s+${NAME}|\bto\s+${NAME}\s+(?:only|alone)\b`, "iu");
const partsOf = (recipient: string) => recipient.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const bare = (who: string) => who.toLowerCase().replace(/['’]s$|[.'’-]+$/g, "");
/** Whether a name or address he wrote means this recipient: "bob" is bob@example.com, bob.smith@... and "Bob Smith <rs@...>". `whole`: not the start of a name. */
function meansOne(who: string, recipient: string, whole = false): boolean {
  const name = bare(who), to = recipient.toLowerCase();
  if (name.includes("@")) return to.includes(name);
  const local = to.replace(/@[^\s>]*/g, "");
  return partsOf(local).some((p) => p === name || (!whole && name.length >= 3 && p.startsWith(name)));
}
const address = (r: string) => /[^\s<>,;"]+@[^\s<>,;"]+/.exec(r)?.[0]?.toLowerCase();
/** These words say that the mail is for this recipient: his address, "to rita", "email rita". */
const names = (words: string, r: string): boolean => { const a = address(r); return Boolean(a && words.toLowerCase().includes(a)) || [...words.matchAll(new RegExp(String.raw`\b(?:to|e?mail|tell|text|message|write)\s+${NAME}`, "giu"))].some((m) => meansOne(m[1]!, r, true)); };
const receivers = (input: unknown): string[] => {
  const i = (input ?? {}) as Record<string, unknown>;
  return [...new Set([...recipientsOf({}, input), ...[i.to, i.cc, i.bcc].flat().filter((x): x is string => typeof x === "string")])];
};
/** These words are about a mail for someone this call writes to: "draft an email to bob". */
export const meantFor = (message: string, input: unknown): boolean => receivers(input).some((r) => names(message, r));
/** "To rita@example.com", "send it to rita instead", "it's rita@example.com": a clause that says nothing but whom the mail is for. */
const GIVES = new RegExp(String.raw`^(?:no (?=(?:the|it|i|send|to)\b))?(?:(?:but|and|just|only|please|actually|rather|instead|(?:send|e?mail) (?:it|this|that)|use|it['’]?s|it is|i mean[t]?|(?:the |his |her )?(?:right |correct )?(?:e?-?mail )?address is|make it)\s+)*(?:to\s+)?${NAME}(?:\s+(?:instead|please|pls|thanks))?$`, "iu");
/** His message gives whom this call writes to: "not to bob, to rita@example.com". Not "no, I will write to bob myself". */
export const namesReceiver = (message: string, input: unknown): boolean => message.length <= 400 && clausesOf(message).some((c) => { const m = GIVES.exec(c); return m !== null && receivers(input).some((r) => meansOne(m[1]!, r, true)); });
/**
 * Someone this call writes to is the one his newest message rules out (E-2212): "don't send it to bob, send it to me instead", "send it to me, not to
 * bob". His last word about a person counts. A mail he wants himself does not go to the one the order before it named.
 */
export function rulesOutRecipient(message: string, before: readonly string[], input: unknown): boolean {
  if (message.length > 4_000) return false;
  const to = receivers(input);
  if (!to.length) return false;
  const words = message.replace(/["“][^"”]{0,400}["”]/g, " ");
  for (const [list, whole] of [[RULED_OUT, false], [NOT_HIM, true]] as const) for (const m of words.matchAll(list)) {
    let who = m.slice(1).find(Boolean), after = words.slice(m.index + m[0].length);
    // "Email bob@example.com that the parcel went to Rita instead of Bob": said to Bob, about him.
    const until = words.slice(0, m.index), inMail = !/^\W*(?:do not|don|leave|not|and|but|skip|without)/i.test(m[0]) && (REPORTS(until) || /:\s[^.!?\n]*$/.test(until)), others = to.filter((r) => !(inMail && names(until, r)));
    for (let n = 0; who && n < 10; n++) { // "don't send it to bob or rita"
      const name = who, last = /^\s+([\p{L}][\p{L}'’-]*)/u.exec(after)?.[1]?.toLowerCase();
      for (const r of others.filter((r) => meansOne(name, r, whole))) {
        if (!meansOne(name, r, true) && partsOf(words).some((p) => p.startsWith(bare(name)) && meansOne(p, r, true))) continue; // "don't send it to Dan, send it to Dana"
        // "Not to bob smith, to bob jones": the surname tells them apart.
        const both = last !== undefined && partsOf(r).includes(last), rest = partsOf(after), first = partsOf(name)[0];
        if (both ? !rest.some((p, k) => k > 0 && p === first && rest[k + 1] === last) : !rest.includes(first!)) return true;
      }
      const next = AND_WHOM.exec(after);
      who = next?.[1];
      after = next ? after.slice(next[0].length) : after;
    }
  }
  /** The order before it named this address, and this message neither writes it nor says "to bob". */
  const named = (r: string) => { const a = address(r); return Boolean(a) && before.some((b) => b.toLowerCase().includes(a!)) && !words.toLowerCase().includes(a!) && ![...words.matchAll(new RegExp(String.raw`\bto\s+${NAME}`, "giu"))].some((m) => meansOne(m[1]!, r)); };
  if (/\b(?:and|also|too|as well|copy|cc|bcc)\b/i.test(words)) return false;
  return (TO_ME.test(words) || ONLY_TO.test(words)) && to.some(named);
}
