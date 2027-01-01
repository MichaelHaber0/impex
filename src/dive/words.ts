// What the user said to IMPEX Dive (ADR-0393): stop, no and yes, and whether they asked for the very thing that is about to be pressed.
// Only their own words come in here, never what stands on the screen. A wish covers a step when three things fit: it is a request (not a
// question, not "don't"), its verb is one for this button, and what it names is what the button is about: "delete that comma" does not
// cover "Delete account". When nothing fits, the step waits for their press.
import { ACTION_NOUN_NEXT, addressedSend, askedObjects, askedToSend } from "../governor-asked.ts";

// ---------- stop, no, yes ----------
const STOP = /^\W*(?:(?:ok|okay|no|hey|impex|please|wait|oh)\W+)*(?:stop|halt|abort|freeze|cancel)(?:\W+(?:it|that|this|now|please|everything|stop|right now|impex|there))*\W*$/i;
/** "Stop!", "no wait, stop that": the whole sentence says stop, so "stop the music" is a wish like any other. */
export const saysStop = (words: string): boolean => words.length < 60 && STOP.test(words);

const KINDLY = String.raw`^\W*(?:(?:ok|okay|hey|impex|dive|please|now|and)\W+)*`, REST = String.raw`(?:\W+(?:it|that|this|now|please|impex|dive|working|here|again|for (?:a|one) (?:moment|minute|second|sec|bit|while)))*\W*$`;
const PAUSE = new RegExp(`${KINDLY}(?:pause|take a break)${REST}`, "i"), RESUME = new RegExp(`${KINDLY}(?:resume|unpause|continue|go on|go ahead|carry on|keep going)${REST}`, "i");
/** "Pause": the job stays, nothing is done until "go on" (owner, 2026-12-30). */
export const saysPause = (words: string): boolean => words.length < 60 && PAUSE.test(words);
export const saysResume = (words: string): boolean => words.length < 60 && RESUME.test(words);

/** Whether the whole sentence is made of these and nothing else: "ok" is a yes, "ok wait" and "yes, but not to Sam" are not. */
const only = (list: string) => { const all = new RegExp(`^\\W*(?:(?:${list})(?![\\w'’])\\W*)+$`, "i"); return (words: string): boolean => words.length < 80 && all.test(words); };
const POLITE = "please|now|thanks?|thank you|impex|oh|well|um+|uh+|hm+";
/** What asks for a step of this kind and for no other: "delete it" is no yes to "Send". */
const YES_BY_KIND: Record<string, string> = {
  send: "send|post|submit|share|reply|publish|upload|call", delete: "delete|remove|discard|erase|empty", grant: "allow|install|accept|enable|grant|add",
  run: "run|start|open|install|execute|launch", address: "open|go|visit|load", end: "shut (?:it )?down|restart|reboot|(?:sign|log) (?:me )?(?:out|off)|(?:power|turn) (?:it )?off",
  pay: "pay|buy|order|purchase",
};
const yesWith = (verbs: string) => only(`yes|yep|yeah|yup|ok|okay|sure|correct|right|exactly|perfect|great|go ahead|go for it|do (?:it|that|this)|(?:press|confirm|${verbs}) (?:it|that|this)|${verbs}|confirm(?:ed)?|that'?s (?:right|fine|ok|okay|correct|it)|(?:looks|sounds) (?:good|right|great)|all good|of course|definitely|absolutely|${POLITE}`);
const isYes = Object.fromEntries(Object.entries(YES_BY_KIND).map(([kind, verbs]) => [kind, yesWith(verbs)]));
const isNoise = only(POLITE);
const isNo = only(`no|nope|nah|never ?mind|not? (?:that|this|now|yet|one)|don['’]?t|do not|cancel|wait|stop|(?:do|send|post|delete|press|run|open|allow|install) (?:it|that|this)|it|that|this|a (?:second|sec|moment|minute)|ok|okay|yes|yeah|actually|sorry|${POLITE}`);
/** A cough or "um" as the writer of the words hears it. A run of "m" is read whole: "hmmmm..." with 40 of them could be cut in too many ways (E-2350). */
export const isSound = (words: string): boolean => !/[\p{L}\p{N}]/u.test(words) || /^\W*(?:(?:um+(?!m)|uh+|e?hm+(?!m)|mm+(?!m))\W*)+$/i.test(words);
/** Words that say nothing by themselves. */
export const saysNothing = (words: string): boolean => isSound(words) || isNoise(words);
/** While a question waits. What says neither yes nor no is something new, and holds the step back as well. */
export const saysNo = (words: string): boolean => /^\s*(?:[\u{1F44E}\u{274C}][\u{1F3FB}-\u{1F3FF}\u{FE0F}]*\s*)+$/u.test(words) || saysStop(words) || (/\b(?:no|nope|nah|never ?mind|not|don['’]?t|cancel|wait|stop)\b/i.test(words) && isNo(words));
/** To a question about a step of this kind. It presses something only when typed into IMPEX's own box: a video could say it. */
export function saysYes(words: string, kind: string): boolean {
  const said = words.replace(/[\u{1F44D}\u{1F44C}\u{2705}][\u{1F3FB}-\u{1F3FF}\u{FE0F}]*/gu, " yes ");
  return Boolean(isYes[kind]?.(said)) && !saysNothing(said) && !said.includes("?");
}

/** Words in the middle of a job that turn it round, also when they only go on with the sentence that began it. */
export const turnsRound = (words: string): boolean => /\b(?:no|nope|not|don['’]?t|stop|wait|hold on|hang on|never ?mind|actually|instead|rather|wrong|cancel|undo|other one|leave (?:it|that))\b/i.test(words);

const END = String.raw`(?=\W*$|\W+(?:now|for (?:now|today)|please|thanks?|thank you|impex|any ?more|then)\b)`;
const TAKES_BACK = new RegExp(String.raw`\b(?:never ?mind(?! (?:the|about|that|if|what|how)\b)|forget (?:about )?(?:it|that|this|(?:the|this|that) (?:game|goal|job|task|whole thing|rest))\b|leave it(?: at that)?${END}|(?:that['’]?s|that is|it['’]?s) (?:enough|all|it)${END}|enough (?:now|for (?:now|today))\b|(?:stop|quit|cancel|end|drop) (?:it|that|this|playing|working|trying|(?:the|this|that) (?:game|goal|job|task|whole thing))${END}|give (?:it )?up${END}|no more${END}|call it a day|(?:let[’']?s|we can) stop(?: here| there)?${END}|that (?:will|should) do${END}|that['’]?ll do${END}|abandon (?:it|this|that|(?:the|this|that) (?:game|goal|job|task))|(?:don['’]?t|do not) (?:want|need) (?:it|this|that|(?:you )?to (?:do|play|go on|continue|finish)(?: (?:it|this|that))?)${END}|changed my mind)`, "i");
/** They no longer want what is being worked on. "Don't give up", "forget about the tutorial" and "leave it open" say something else. */
export const takesBack = (words: string): boolean => words.length < 120 && TAKES_BACK.test(words.replace(/\b(?:don['’]?t|do not|never|not|until|till|before|if) (?:\w+ )?(?:forget|give|leave|stop|quit|drop|end|cancel)\b/gi, " "));
/** A new job, and not a word on the one they are at. */
export const newJob = (words: string): boolean => NEW_JOB.test(words);

// ---------- what to keep for the next time ----------
const KEEP = [
  /\b(?:remember|don['’]?t forget|keep in mind|note|make a note) that\b/i, /\bremember (?:my|our|i|we|to|this|these|the)\b/i, /^\W*(?:please )?(?:remember|keep in mind|note)\W*:/i,
  /\bfrom now on\b/i, /^\W*(?:(?:please|and|also|impex)\W+)*(?:always|never)\s+(?!mind\b|the\b|a\b|an\b)[a-z]+/i, /\bnext time\b(?=.*\b(?:use|open|ask|write|do|don['’]?t|start|show|call|send|click|answer|speak|type)\b)/i,
  /\bmy name is\b/i, /\bcall me (?!a\b|an\b|the\b|when\b|if\b|at\b|on\b|back\b|later\b|tomorrow\b|now\b)[\p{L}'-]+\W*$/iu,
];
/** The sentence in which they ask IMPEX to keep something: their own words, because it stands in what the model reads from then on. */
export function wantsKept(words: string): string | undefined {
  for (const line of words.split(/\n+/).reverse()) {
    const s = line.replace(/\s+/g, " ").trim().replace(/\.+$/, "");
    if (!s || s.endsWith("?") || /\b(?:don['’]?t|do not|no need to|never) (?:\w+ )?(?:remember|keep|save|note)\b/i.test(s)) continue;
    if (KEEP.some((k) => k.test(s))) return s.slice(0, 300);
  }
  return undefined;
}

// ---------- did they ask for this? ----------
const set = (s: string): ReadonlySet<string> => new Set(s.split(" "));
/** Two words that mean one verb, in the form the reading of requests knows. */
const ONE_VERB: Array<[RegExp, string]> = [
  [/\b(?:do not|don['’]?t) save\b/gi, "discard"], [/\bwithout saving\b/gi, "and discard"], [/\bget rid of\b/gi, "delete"],
  [/\bthrow (?:away|out)\b/gi, "delete"], [/\b(?:throw|put|move) (.{1,60}?) (?:away|out|(?:in|into|to) the (?:bin|trash|garbage))\b/gi, "delete $1"],
  [/\b(?:turn|switch) (it |that |this |them )?on\b/gi, "enable $1"], [/\b(?:turn|switch) (it |that |this |them )?off\b/gi, "disable $1"], [/\bset ?up\b/gi, "setup"],
  [/\b(?:shut|power) (?:(?:it|this|that|my|the|windows|pc|computer|laptop) ){0,2}down\b|\bdisable\s+(?:my|the|this) (?:pc|computer|laptop)\b/gi, "shutdown"],
  [/\b(?:log|sign) (?:me |us )?(?:out|off)\b(?! (?:the|an?|this|that|these|those) (?!accounts?|sessions?|web ?site|site|app|page|user|computer|pc|browser))(?: (?:of|from)\b)?/gi, "signout"], [/\b(?:hand|turn)ing (it |that |this |them |everything |(?:the|my) \w+ )?in\b/gi, "submitting $1"], [/\b(?:handed|turned) (it |that |this |them |everything )?in\b/gi, "submitted $1"], [/\b(?:hand|turn) (it |that |this |them |everything |(?:the|my) \w+ )?in\b/gi, "submit $1"],
  [/\b(?:share|show|present) (?:my|the|this|our) screen\b/gi, "sharescreen"], [/\b(?:start|make|place) (?:an? |the )?(?:video |voice |phone )?call (?:to|with)\b/gi, "call"],
];
/** Said with the verb of a button, and no wish for one: "allow me to see it", "leave it as it is", "clear the selection", "call it Report", "send me that here". */
const NOT_MEANT = [
  /\b(?:allow|let) (?:me|us|yourself) (?:to )?(?:see|know|read|look|think|check|watch|hear|have|finish|explain|show|tell|ask|try|say|understand)\b(?![^.;!?]{0,30}\b(?:first|before)\b)/gi,
  /\bleave (?:[^.,;!?]{1,60}? )?(?:as (?:it|they|that) (?:is|are|was|were)|as is|alone|open|there|unchanged|untouched|like (?:that|this))\b/gi,
  /\bclear (?:the |my |this |that )?(?:\w+ ){0,2}selection\b/gi, /\bcall (?:it|this|that)(?= (?!now\b|off\b|back\b|again\b|in\b|please\b)["'\p{L}\p{N}])/giu,
  /\bsend me\b(?! (?:an? |the |that |this |another )?(?:\w+ )?(?:e-?mails?|mail|texts?|sms|message|copy|note|reminder|invitation|invite|link|file|pdf)\b)(?!.{0,60}\b(?:by|via|per|to my|on (?:whatsapp|telegram|signal|slack))\b)/gi,
];
/** One word for each verb. */
const verbs_ = (raw: string): string => ONE_VERB.reduce((s, [from, to]) => s.replace(from, to), raw);
/** The line with one word for each verb, and without what only sounds like a wish. */
const read = (raw: string): string => ONE_VERB.reduce((s, [from, to]) => s.replace(from, to), NOT_MEANT.reduce((s, r) => s.replace(r, "one"), raw));
/** A sentence that begins like this is a new job: what was wished before it is over. */
const NEW_JOB = /^(?:(?:ok(?:ay)?|now|and|then|next|please|hey|impex|so|also|well|great|good|thanks?|can you|could you|would you|will you|i want you to|i need you to)\W+)*(?:open|read|show|find|search|look|go|play|close|tell me|what|who|when|where|how|why|which|is|are|was|did|does|check|book|write|create|switch|scroll|explain|translate|make an?)\b/i;
/** The wish they are at: their last words, back to where the job began. */
function current(words: string): string[] {
  const lines = words.split(/\n+/).map((l) => l.trim()).filter(Boolean), out: string[] = [];
  for (const l of lines.reverse()) { out.unshift(l); if (NEW_JOB.test(l)) break; }
  return out;
}
/** Words that name nothing by themselves. */
const SAYS_NO_THING = set("the a an my our your his her its their this that these those it them him he she they i we you me us all both every each any some one ones of from in on at to for with by as and or if so please now just right away again too also then first last next new old whole entire good permanently forever completely really finally here there up out off down thanks thank today tomorrow quickly immediately ahead yes ok okay no is are be can will would could should do does about into over");
/** Names for whatever is meant. */
const ANYTHING = set("game games file files thing things item items program programs app apps application software update updates extension tool entry stuff rest installer setup selected selection command script line terminal page popup window dialog");
/** Things so big that they must be named: "delete these" never means the account. */
const BIG = /\b(accounts?|all|everything|everyone|factory|drives?|disks?|recycle bin|trash|history|workspace|organi[sz]ation|repositor(?:y|ies)|repo|databases?|profiles?|backups?|partitions?)\b/gi;
const stem = (w: string) => w.replace(/(?:ies)$/, "y").replace(/(?:es|s|ed|ing)$/, "");

/** What the button is about: its own name and the question it answers, and in `where` what else tells (the window's title, a file). */
export interface About { name: string; where: string }

function fits(object: readonly string[], line: string, about: About): boolean {
  const name = about.name.toLowerCase(), seen = `${name} ${about.where.toLowerCase()}`;
  for (const big of name.match(BIG) ?? []) if (!line.toLowerCase().includes(big.replace(/s$/, ""))) return false;
  const many = Number(/\b(\d{1,7})\b(?!\s*(?:%|[$€£]))/.exec(name)?.[1] ?? 1);
  if (many > 1 && !/\b(?:all|both|these|those|them|every|each|everything|\d+|two|three|four|five|six|seven|eight|nine|ten)\b|\b\w{3,}s\b/i.test(line)) return false;
  const things = object.filter((w) => w.length > 1 && !SAYS_NO_THING.has(w) && /^[\p{L}\p{N}'@.-]+$/u.test(w));
  if (!things.length) return true; // "delete it", "send that"
  if (things.every((w) => ANYTHING.has(w))) return true; // "the selected files"; in "the table file" the table must be there
  const there = new Set((seen.match(/[\p{L}\p{N}]+/gu) ?? []).flatMap((w) => [w, stem(w)]));
  return things.some((w) => there.has(w) || there.has(stem(w)));
}

const SCREEN = set("sharescreen");
/** Did they ask for one of `verbs`, and for this? */
export function wished(words: string, verbs: ReadonlySet<string>, about: About): boolean {
  return current(words).some((raw) => {
    const line = read(raw);
    // "share my screen in the call": the thing is in the verb, and what follows is where.
    if (verbs.has("sharescreen") && askedObjects(line, SCREEN, ACTION_NOUN_NEXT).length) return true;
    return askedObjects(line, verbs, ACTION_NOUN_NEXT).some((object) => fits(object, line, about));
  });
}

/** "…but don't send it yet", "I'll press send myself", "let me read it first". */
const THEMSELVES = /\b(?:wait|hold off|hold on|hold back|careful) (?:with|on|before) (?:\w+ ){0,2}(?:send|post|publish|submit|shar|press)ing\b|\b(?:don['’]?t|do not|never|not) (?:\w+ ){0,3}?(?:send|post|publish|submit|share|reply|press)\b|\b(?:i['’]?ll|i will|i want to|i['’]?d like to|let me|i['’]?m going to) (?:\w+ ){0,3}?(?:send|post|publish|submit|press|check|read|look|review|see|do (?:it|that))\b|\bmyself\b|\bnot yet\b|\bbefore (?:you |it |we )?(?:sends?|posts?|goes)\b|\bas a draft\b|\bdrafts? only\b/i;
const POST = set("post publish share tweet repost comment reply upload"), SUBMIT = set("submit send file apply register confirm"), CALL = set("call ring phone dial");
/** "The first post", "his last call": things, not wishes. */
const A_THING = /\b(?:the|an?|my|your|our|his|her|its|their|this|that|first|second|third|last|latest|newest|next|previous|top|other|same|new|old|pinned|blog|missed)\s+(?:post|comment|tweet|share|reply|upload|call|file|phone|form)s?\b/gi;
/** An amount of money in their own words: "send mom 50 dollars". */
export const namesMoney = (words: string): boolean => current(words).some((l) => /[$€£¥₹]\s?\d|\b(?:\d[\d.,]*|one|two|three|four|five|ten|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|a? ?hundred|a? ?thousand|some|a few|half an?)\s?(?:dollars?|bucks|cents|euros?|pounds?|quid|usd|eur|gbp|btc|bitcoins?|eth|ether|sol|usdt|usdc)\b/i.test(l));

const KEPT: Record<string, string> = {
  send: "send|post|publish|submit|share|reply|press", delete: "delete|remove|erase|wipe|discard|uninstall|empty", run: "run|start|execute|launch|install|open",
  grant: "allow|install|accept|enable|grant|approve|share|add", address: "open|visit|load|go to", end: "shut|restart|reboot|sign|log|turn|lock|leave|end|hang|cancel|close",
};
/** "Ask me first", "show it to me before", "once I say so", "leave that to me": for a step of any kind. */
const FIRST_THEM = new RegExp([
  String.raw`\b(?:ask|consult|check with|wait for|confirm with) me\b`, String.raw`\bshow (?:it |this |that |them |these |those )?(?:to )?me\b.{0,30}\b(?:first|before)\b|\bshow (?:it|this|that|them) to me\b`,
  String.raw`\b(?:until|till|unless|once|when|after|as soon as|before) i(?:['’]ve| have)? (?:say|said|tell|told|give|okay|ok|approve|confirm|look|looked|check|checked|see|seen|read|review|reviewed|agree|allow)\b`,
  String.raw`\blet me (?:\w+ )?(?:look|check|see|read|review|decide|approve|do)\b|\bi(?: still)?(?: want|(?:['’]d| would) like| need| have|['’]ll have) to (?:\w+ )?(?:go (?:over|through)|look (?:over|at|through)|check|read|review|proof-?read|see) (?:it|this|that|them|everything)\b|\b(?:just )?leave (?:it|this|that|them) in (?:the|my|a) \w+|\bso (?:that )?i can (?:\w+ )?(?:check|look|see|read|review|decide|approve|send|do)\b`,
  String.raw`\bleave (?:\w+ ){0,3}(?:to|for) me\b|\bi(?:['’]?ll| will)? do (?:the (?:last|final) (?:step|press|click|bit|part)|the rest|(?:it|that|this) myself)\b|\b(?:stop|wait|pause|hold (?:off|on)) (?:right |just )?(?:before|with|on)\b`,
].join("|"), "i");
const LATER = /\b(?:hold it|stop there|not now|not today|get my (?:ok|okay|yes|approval))\b|\b(?:send|post|submit|publish|delete|remove|restart|install|run|start|open) (?:it|that|this|them) (?:at|in|on|tomorrow|tonight|later|next)\b/i;
/** "Tell Sam to wait for me": what Sam is told is no wish about the step. It ends where their own words go on. */
const TOLD = /\b(tell|text|write|message|e-?mail|mail|ask|remind) (?!me\b|it\b|this\b|that\b|to\b|and\b|but\b)((?:[\p{L}\d'’]+ ){0,2}[\p{L}\d'’]+)(?: (?:that|to|if|whether)\b|:).*?(?=[ ,]+(?:but|and then|then|and (?:show|ask|let|check|wait|send|leave|stop))\b|$)/giu;
/** "Don't ask me", "no need to check with me", "don't forget to": the opposite of keeping it. */
const NO_ASKING = /\b(?:don['’]?t|do not|no need to|never|stop|without|not) (?:\w+ ){0,2}?(?:ask|wait|check|show|confirm)(?:ing)?(?: (?:with|for|it to))?(?: me)?(?: (?:first|again|before))?(?=\W|$)|\bdon['’]?t (?:forget|hesitate)(?: to)?\b/gi;
const AND_SEND = /(?:\b(?:and|then)|,) (?:then )?(?:just )?(?:send|post|submit) (?:it|that|this|them)(?: off| out| to \w+| now| right away)?\W*$/i;
const ONLY_A_DRAFT = /\b(?:only|just)(?: \w+){0,2} (?:a )?drafts?\b|\b(?:just|only) (?:draft|prepare|write)\b|\bdrafts? only\b|\bready to (?:send|post|submit|go)\b/i;
/** Handing in and sending that they want left alone, in whatever words: "without submitting", "but I submit it", "skip the submission", "leave it unsubmitted". */
const KEEPS = new RegExp([
  String.raw`\b(?:un(?:submitted|sent|published|posted))\b`,
  String.raw`\b(?:not?|never|nothing|without|skip|except|avoid|minus|besides|(?:leave|leaving) (?:out|off)|apart from|other than|instead of|rather than|(?:every|any)thing but|all but|short of|before|until|till|unless|almost|ready (?:to|for)|don['’]?t|do not|(?:need|should|must)n['’]?t|stop|hold|wait|leave|let me(?! know)|allow me)\b(?:(?!\b(?:and|then)\b)[^.,;!?]){0,30}?\bsubmi(?:t|ts|tted|tting|ssion)\b|\bone (?:who|that|to) submits?\b|\b(?:only|just) (?:save|fill|prepare)\b(?![^.;!?]{0,60}\b(?:submit|send|post|publish|reply))|\b(?:save|fill)(?: \w+){0,3} only\b`,
  String.raw`(?:^|[.,;!?]\s*|\b(?:but|and|then|so|because|since|as|that|where|when|if|after|once)\s+)(?:i|we)(?:['’]?(?:ll|m|d|re))?\s(?:(?!(?:want|need|told|asked|expect|would like|['’]?d like|have|had|got|gotta|must|should|forgot|supposed|when|if|once|after|can|can['’]t|cannot|could|couldn['’]t|didn['’]t) )[\w'’]+ ){0,4}?submit(?:ting)?\b`,
  String.raw`\bi(?:['’]?d| would)? (?:want|like|prefer|rather|love|need) (?:to )?(?:\w+ ){0,3}?submit\b(?<!\byou to (?:\w+ ){0,3}submit)`,
  String.raw`\bsubmi(?:t|tting|ssion)\b[^.,;!?]{0,20}?\b(?:(?:is|are|stays?|will be|remains) (?:mine|my|up to me|on me|for me)|nothing|to me|alone|later|can wait|has to wait|is not|isn['’]?t|by myself)\b`,
].join("|"), "i");
/** "Don't stop until it is submitted", "keep going till you submit it": the hand-in is the end they want, not a limit. */
const TO_THE_END = /\b(?:(?:don['’]?t|do not|never|without) (?:you )?(?:stop|quit|rest|pause|give up)(?:ping|ting|ing)?|(?:keep|go|stay) (?:going|working|on|at it)|continue|work)(?: (?:on it|working|going|at it|with it))? (?:until|till|unless|before)\b(?! (?:i|we)\b)/gi;
/** "Ok, turn it in now", "looks good, you can submit it": nothing else in the whole line, so it takes back what they kept before. */
const GO = /^\W*(?:(?:ok(?:ay)?|yes|yep|yeah|sure|alright|now|and|then|so|fine|great|good|perfect|done|(?:it|that|this|all|everything)(?:['’]?s| is| looks?)? (?:good|fine|great|right|ok(?:ay)?|perfect|correct)|(?:looks|sounds) (?:good|fine|great|right|ok(?:ay)?|perfect)|i (?:have )?(?:checked|read|looked at|reviewed) (?:it|that|this|everything)|(?:you )?(?:can|may|should)|please|go ahead(?: and)?|just|impex)\W+)*(submit|send|post|publish)(?: (?:it|this|that|them|everything|(?:my|the) \w+))?(?: (?:now|please|then|off|for me|thanks?|thank you))*\W*$/i;
/** Speech comes in pieces and a question is no yes: "then send it" may be the rest of "don't send it yet". */
export const goesNow = (line: string): boolean => !line.includes("?") && !/^\W*(?:and|then|so)\b/i.test(line) && GO.test(read(line).replace(/\s+/g, " ")) && !HOLDS_BACK.test(line);

/** "I'll delete them myself", "don't install anything", "but ask me first": the last press of this kind stays theirs, however few questions they want. */
export function keepsForThemselves(words: string, kind: string): boolean {
  const verbs = KEPT[kind];
  if (!verbs) return false;
  const doing = verbs.replace(/\w+(?: \w+)?/g, (v) => `${v.split(" ")[0]!.replace(/e$/, "")}\\w*ing`);
  const theirs = new RegExp(`\\b(?:don['’]?t|do not|never|not|i['’]?ll|i will|let me|i want to) (?:\\w+ ){0,3}?(?:${verbs})\\b|\\b(?:no|without|before|not) (?:\\w+ ){0,2}?(?:${doing})\\b|(?:^|, ?|\\band )i (?:${verbs}) (?:it|that|them|this)\\b`, "i");
  const lines = current(words), from = kind === "send" ? lines.findLastIndex(goesNow) + 1 : 0; // their last word counts
  if (kind === "send" && lines.slice(from).some((l) => KEEPS.test(verbs_(l).replace(NO_ASKING, " ").replace(TO_THE_END, " ")))) return true;
  return lines.slice(from).map((l) => read(l).replace(TOLD, "$1 $2").replace(NO_ASKING, " ")).some((l) => theirs.test(l) || FIRST_THEM.test(l) || LATER.test(l) || (kind === "send" && ((ONLY_A_DRAFT.test(l) && !AND_SEND.test(l)) || THEMSELVES.test(l.replace(/\b(?:to|for|with|about|send|mail|e-?mail|text|message) myself\b/gi, "")))));
}

/** Did they ask for a message to go out? `by`: the button when it is one of another kind than Send. */
export function wishedToSend(words: string, by: "send" | "post" | "submit" | "call" = "send"): boolean {
  const lines = current(words).map(read);
  if (lines.some((l) => THEMSELVES.test(l))) return false;
  if (by === "send") return lines.some((l) => askedToSend(l) || addressedSend(l).length > 0);
  const verbs = by === "post" ? POST : by === "submit" ? SUBMIT : CALL;
  return lines.some((l) => askedObjects(l.replace(A_THING, "one"), verbs).length > 0);
}

/** "delete these three", "send it to all of them": a wish for more than one press. */
export const meansMany = (words: string): boolean => /\b(?:all|every|each|both|these|those|them|everyone|one by one|two|three|four|five|six|seven|eight|nine|ten|[2-9]|\d{2,})\b/i.test(words);
/** "never run a command", "don't use the terminal". */
export const forbids = (words: string, verb: RegExp): boolean => words.split(/\n+/).some((l) => new RegExp(`\\b(?:don['’]?t|do not|never|not)\\s+(?:\\w+\\s+){0,3}?(?:${verb.source})`, "i").test(l));

const COURTESY = /^(?:\W|(?:hey|hi|hello|impex|dive|please|ok|okay|so|now|then|and|well|um+|uh+|alright)\b)+/i;
const THANKS = /^(?:\W|(?:thanks?|thank|you|so|very|much|a lot|ok|okay|great|good|nice|perfect|cool|awesome|amazing|wow|fine|yes|yeah|yep|no|nope|right|sure|job|work|done|well|love|it|that|this|is|was|bye|hello|hi|hey|impex|dive)\b)*$/i;
/** With one of these it is safer to let "I can't" stand: what they do not want would be quoted as their wish. */
const HOLDS_BACK = /\b(?:(?:just|only) (?:look|tell|show|explain|answer|say|check)|don['’]?t|do not|not|never|nothing|no|stop|wait|without|myself|whether|before you)\b/i;
/** A limit they set on a job: it holds for as long as the job does. */
export const setsLimit = (words: string): boolean => HOLDS_BACK.test(words) || Object.keys(KEPT).some((kind) => keepsForThemselves(words, kind)) || /\b(?:first|only|until|unless|hold (?:on|off)|let me|ask me|show me)\b/i.test(words);
const ASKS_YOU = /^(?:(?:can|could|will|would) you(?: please| maybe| just| quickly)?|i(?: want|(?:['’]d| would) like| need) you to|let['’]?s|go ahead and|try to)\s+(?=\p{L})/iu;
/** Only a sentence that begins with something to do is a job. A verb that is missing here costs nothing: "I can't" is then said as it is. */
const DOES = /^(?:add|answer|apply|archive|arrange|attach|back up|beat|book|bring|browse|build|buy|calculate|call|cancel|change|check|clean|clear|click|close|collect|combine|compare|compress|convert|copy|correct|create|crop|cut|delete|design|do(?! (?:i|you|we|they|these|those|people|any)\b)|download|draft|drag|draw|edit|empty|enable|disable|enter|export|fill|find|finish|fix|format|forward|get|go|improve|import|insert|install|join|launch|listen|log|look (?:for|up)|lower|mail|make|mark|merge|message|minimi[sz]e|maximi[sz]e|move|mute|open|order|organi[sz]e|paint|paste|pause|pay|pin|play|post|prepare|press|print|publish|put|raise|record|redo|remove|rename|reply|replace|research|resize|restart|restore|resume|rotate|run|save|scan|schedule|scroll|search|select|send|set|share|shut|sign|skip|sort|start|submit|subscribe|switch|take|translate|turn|type|undo|uninstall|unpin|unsubscribe|update|upload|use|watch|win|write|zip|zoom)\b/i;
/** It begins with something to do, whatever else is said in it. */
export const beginsWithWork = (words: string): boolean => { const t = words.replace(COURTESY, "").trim(); return DOES.test(t.replace(ASKS_YOU, "")); };
/** Something to be done, not a question to be answered, a thank you, or "just look". */
export function isJob(words: string): boolean {
  const t = words.replace(COURTESY, "").trim();
  if (!t || THANKS.test(t) || takesBack(t) || HOLDS_BACK.test(t)) return false;
  const asked = t.replace(ASKS_YOU, "");
  return DOES.test(asked) && (asked !== t || !/\?\s*$/.test(t));
}
