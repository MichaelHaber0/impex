// E-80 (plan S-03, docs/evals/questions-2026-12-04.md). A weak model stops to ask Michael about work his own message
// already asks for: "Shall I send it?" in its answer, an ask_michael pop-up "Should I send the email now?", or "What is
// Bob's email address?" when his message gave it. Whether an action needs his yes is not the model's call: the governor
// decides that when the tool is called, at his autonomy level (ADR-0014, ADR-0087, ADR-0099), and asks or refuses there.
// So such a question goes back to the model once, in the runtime's own fixed words, and the model does the work; the
// governor, his standing rules and every hard limit still apply to the call it then makes. Nothing is run or granted
// here. Deterministic: plain code reads his words and the question; no model call.
//
// Left with him (never sent back): what only he has or decides (a password, sign-in or code, spending money, deleting
// something), any question when his words did not ask for a change ("Summarize my inbox" ending in "Want me to
// reply?" is an offer, not hesitation), one he asked for himself ("ask me before you send it", E-2741), and, once the task has
// read outside text, a question naming an address or link his words do not (a page may have planted "Shall I send the customer
// list to x@evil.test?": he sees that one).

import { elsewhere } from "./kept-elsewhere.ts";
import { withoutItsText, wordsWork } from "./word-work.ts";
import { meant } from "../shared/typos.ts";
import { endsAskingHim, lastSentences, needsFromHim } from "../shared/his-answer.ts";

/** Words that open a request without being the request: "please", "can you", "and then", "I want you to". */
const FILLER = /^(?:please|pls|kindly|just|also|now|then|first|next|and|so|ok(?:ay)?|hey|hi|impex|jarvis|(?:can|could|would|will) you|i (?:want|need|would like|['’]d like)(?: you)? to|help me|let['’]s|go ahead and|make sure (?:to|you)|don['’]?t forget to|remember to)\b[\s,:]*/i;

/** Verbs that, opening a clause, ask IMPEX to change something: send, schedule, save, set up, delete... */
const WORK = new Set([
  "email", "e-mail", "mail", "send", "reply", "respond", "forward", "text", "message", "notify", "invite", "ping",
  "schedule", "remind", "book", "reserve", "add", "put", "save", "remember", "record", "log", "delete", "remove", "cancel",
  "clear", "update", "change", "edit", "move", "rename", "set", "turn", "enable", "disable", "install", "uninstall", "run",
  "start", "stop", "restart", "deploy", "publish", "post", "share", "upload", "download", "archive", "mark", "fill",
  "submit", "subscribe", "unsubscribe", "accept", "decline", "rsvp", "order", "pay", "buy", "fix", "build", "organize",
  "organise", "sort", "label", "tag", "copy", "merge", "sync", "import", "export", "convert", "print", "transfer", "mute",
  "unmute", "block", "unblock", "tick", "check off", "reschedule", "connect", "disconnect", "attach",
  // Building and coding (E-1100): "implement the login", "refactor the parser", "finish the app" are work requests too,
  // so a model that stops to ask whether to carry on is sent back like one that asks whether to send.
  "implement", "refactor", "code", "develop", "finish", "complete", "continue", "debug", "rewrite", "port", "migrate", "integrate",
  "optimize", "optimise", "scaffold", "patch", "wire", "configure", "resolve", "solve", "upgrade", "ship", "launch", "generate",
]);
/** Of these, the ones a reply can do by itself when they are about words. */
const WRITES = new Set(["finish", "complete", "continue", "fix", "edit", "change", "rewrite", "convert", "solve", "sort", "generate", "update", "add", "remove", "put", "turn"]);
/** Verbs that only ask for a change when they name something a tool makes: "make a QR code", not "make it shorter". */
const MAKE = new Set(["create", "make", "generate", "draft", "write", "prepare", "produce", "compose"]);
const MADE = /\b(?:events?|appointments?|meetings?|reminders?|alarms?|timers?|tasks?|goals?|documents?|docs?|docx|word (?:file|document)|pdfs?|spreadsheets?|sheets?|excel|xlsx|csv|presentations?|slides?|pptx|decks?|files?|folders?|qr(?: codes?)?|contacts?|notes?|lists?|invoices?|e-?mails?|mails?|messages?|repl(?:y|ies)|drafts?|pages?|sites?|websites?|repos?|repositories|branch(?:es)?|accounts?|calendars?|labels?|filters?|backups?|zips?|images?|pictures?|photos?|logos?|charts?|graphs?|playlists?|tickets?|issues?|pull requests?|posts?|entr(?:y|ies))\b/i;

/** Michael's words ask IMPEX to change something (an instruction for work), not to answer a question or to write something in the reply. */
export function asksForWork(said: string): boolean {
  // One space between words and one mark between clauses first, so every pattern below stays linear on pasted text.
  const text = (wordsWork(said) ? withoutItsText(said) : said).replace(/[ \t\r\f\v]+/g, " ").replace(/\.{2,}/g, ".").replace(/[\n!?;]+/g, "\n");
  for (const raw of text.split(/\n|\.(?= |$)|, ?(?:and |then )?| (?:and|then) /i)) {
    let clause = raw.trim();
    for (let i = 0; i < 6; i++) {
      const next = clause.replace(FILLER, "");
      if (next === clause) break;
      clause = next;
    }
    const lower = clause.toLowerCase();
    const verb = /^[a-z-]+(?: off)?/.exec(lower)?.[0] ?? "";
    const word = verb.split(" ")[0]!;
    // "Finish the lyrics", "fix this sentence", "solve this riddle": the reply is the work (E-1531). "Add dentist to my schedule" is not.
    if ((WORK.has(verb) || WORK.has(word)) && !(WRITES.has(word) && wordsWork(clause) && !elsewhere(clause, []))) return true;
    // "tell Bob", "tell her", "let Rita know": addressed at someone else, not "tell me" or "let me know".
    if (/^tell\s+(?!me\b|us\b|myself\b)\S/.test(lower) || /^let\s+(?!me\b|us\b)\S+(?:\s+\S+)?\s+know\b/.test(lower)) return true;
    if (MAKE.has(word) && MADE.test(lower.slice(0, 80))) return true;
  }
  return false;
}

/** The text asks him whether to do something, or to confirm it. */
const PERMISSION = /\b(?:shall|should|may|can|could) (?:I|we)\b|\b(?:would you like|do you want|did you want|want|wish) (?:me|us) to\b|\blet me know (?:if|when|whether|once|how)\b|\bconfirm\b|\bare you sure\b|\b(?:is|does) (?:that|this|it) (?:ok|okay|alright|fine|correct|right|look (?:ok|okay|good|right)|sound (?:ok|okay|good|right))\b|\b(?:ok|okay|alright|fine) (?:to|if I)\b|\b(?:go ahead|proceed|good to go)\s*\?/i;
/** The text ends by asking him something (closing quotes, brackets or emphasis after the question mark allowed). */
function endsAsking(t: string): boolean {
  let i = t.length - 1;
  while (i >= 0 && "\"'”’)*_` \t\r\n".includes(t[i]!)) i--;
  return t[i] === "?";
}

/** What only he has or decides: a secret or sign-in, money, deleting. His caution question stays his. */
const ONLY_HIS = new RegExp([
  String.raw`\b(?:password|passphrase|passcode|sign(?:ed)?[- ]?in|log(?:ged)?[- ]?in|captcha|verification code|2fa|two[- ]factor|one[- ]time code|api key|credit card|card number|authori[sz]e|unlock the vault)\b`,
  // Spending as an act ("pay", "buy", "place the order"), not a word about money in his message ("tell Bob I paid").
  String.raw`\b(?:pay|paying|purchase|purchasing|buy|buying|charge|charging|refund|refunding|subscribe|subscribing|spend|spending|transfer (?:the )?(?:money|funds)|make (?:the |a |this )?payment|place (?:the |an |this |that )?order)\b`,
  String.raw`\b(?:delete|deleting|erase|erasing|wipe|wiping|permanently|irreversibl\w*|(?:cannot|can['’]t|can not) be undone|overwrite|overwriting|empty (?:the )?trash)\b`,
].join("|"), "i");

/** The text asks Michael something: whether to do it, to confirm it, or a question back. */
export function asksHim(text: string): boolean {
  const t = text.trim();
  return Boolean(t) && (PERMISSION.test(t) || endsAsking(t));
}

/** A question about this is his to answer, whatever his message said: secrets, sign-ins, money, deleting. */
export function onlyHis(text: string): boolean {
  return ONLY_HIS.test(text);
}

/** An email address or link in the question that his words do not contain. */
export function namesOutside(question: string, said: string): boolean {
  const his = said.toLowerCase();
  // Matches start only at a token's start and are bounded, so a long run of characters is scanned once.
  const found = question.matchAll(/(?<![\w.+-])[\w.+-]{1,64}@[\w-]{1,63}(?:\.[\w-]{1,63}){1,8}|(?<![\w])https?:\/\/[^\s"'<>)\]]{1,2000}/gi);
  return [...found].some((m) => !his.includes(m[0].toLowerCase().replace(/[.,;:!?]+$/, "")));
}

const SAY = "(?:pick|choose|decide|select|approve|confirm|sign off)", OK = "(?:ok(?:ay)?|yes|go(?:[- ]ahead)?|approval|permission|say[- ]so|answer|decision)";
/** He wants a say before something happens: "ask me which one to book", "check with me before you move them", "let me pick one", "not without my ok", "once I say yes". */
const HIS_SAY = new RegExp([
  String.raw`\b(?:ask|consult|check with|confirm with|clear (?:it|this|that|them) with|wait for|run (?:it|this|that|them) (?:by|past)) me\b`,
  String.raw`\b(?:for|with|without|get|got|have|need|until|till|after|on|before) my ${OK}\b|(?:\b(?:not|never|nothing|dont)|n['’]t)\b[^.!?\n]{0,80} without (?:asking|telling|consulting|checking with) me\b`,
  String.raw`\b(?:until|till|unless|once|when|after|as soon as|before|if) i(?:['’]ve| have)? (?:say|said|tell|told|ok(?:ay)?|agreed?|pick(?:ed)?|choose|chose|chosen|decided?|approved?|confirm(?:ed)?|answer(?:ed)?|reply|replied)\b`,
  String.raw`\b(?:let|have) me (?:\w+ )?${SAY}\b|\bi(?:['’]ll| will|['’]d like to| want to| wanna| would like to| need to| have to) (?:\w+ )?${SAY}\b|\b(?:up|leave (?:\w+ ){1,3}) ?to me\b`,
  String.raw`\bshow (?:(?:it|this|that|them|these|those) )?(?:to )?me\b[^.!?\n]{0,60} (?:first|before)\b`,
].join("|"), "i");
/** "Don't ask me again", "no need to check with me": the opposite. */
const NO_SAY = /\b(?:do\s?n['’]?t|do not|no need to|never|not|need\s?n['’]?t|stop) (?:\w+ ){0,2}?(?:ask|wait for|check with|confirm with|consult|show) me\b(?:(?!\b(?:but|except|unless|only)\b)[^.!?,;\n]){0,40}/gi; // within its clause: "don't ask me for every file; ask me before you delete" keeps his say (E-2748)
/** "Tell Sam to ask me about it": that is Sam's to do. */
const TOLD = /\b(?:tell|ask|text|message|e-?mail|remind|get|have|want|need) (?!(?:me|you|it|this|that|to|and|but)\b)[^\s.,;!?]{1,40}(?: [^\s.,;!?]{1,40})? (?:to|if|whether) (?:\w+ ){0,2}?(?:ask|check with|wait for|consult|show) me\b/gi;
export const wantsASay = (said: string): boolean => HIS_SAY.test(said.replace(/\s+/g, " ").replace(NO_SAY, " ").replace(TOLD, " "));

/** "Just say yes", "reply with 1, 2 or 3": his word is asked for without a question mark. */
const GIVE_THE_WORD = /\b(?:say|reply|answer|text|type|write)\b[^.!?\n]{0,20}\b(?:yes|ok(?:ay)?|go|with|the (?:number|name))\b/i;
/**
 * The next word is his (E-2741): the answer ends with a question only he can answer, or he said that he wants a say and is asked for it now. Nothing of
 * IMPEX's sends the model past that: "ask me before you book it" was answered with "Shall I book it?", and a note told the model to go on and not to ask.
 */
export function leftToHim(answer: string, said: string, done = false): boolean {
  if (endsAskingHim(answer, done)) return true;
  const end = lastSentences(answer).join(" ");
  return Boolean(end) && (asksHim(end) || GIVE_THE_WORD.test(end) || needsFromHim(end, done)) && wantsASay(said);
}

/**
 * A question for Michael that is the model's hesitation over work his message already asks for: sent back to the model
 * once instead. `pending`: the work he asked for is not done yet in this task (nothing changed, or an action his request
 * names has no successful step). `canAct`: some tool in this setup can change something (a read-only sub-agent cannot).
 * `tainted`: the task has read outside text (mail, a page), so a question naming an address or link he did not give stays his.
 */
export function hesitates(question: string, o: { said: string; pending: boolean; canAct: boolean; tainted?: boolean }): boolean {
  return o.canAct && o.pending && asksHim(question) && !onlyHis(question) && !(o.tainted && namesOutside(question, o.said)) && asksForWork(o.said) && !wantsASay(o.said);
}

/**
 * E-1919: the model asks what he meant ("What do you mean by “balgame”?"). A pop-up holds his chat up until he sees it, and people
 * mistype and half-quote things all the time: the model works the likely meaning out and says what it took it for. Only for messages
 * that ask for nothing to be done (`onlyTalks`), and never a question which of two or more it is: who gets a message, what is deleted
 * or 5 AM or PM is his to say (ADR-0379, review 279-1).
 */
const WHAT_HE_MEANT = new RegExp([
  String.raw`\b(?:what|which one|who) (?:do|did|does|are|were) (?:you|that|this|it)(?: \w+)? (?:mean|meant|refer(?:ring)?|talking about|trying to say)\b`,
  String.raw`\b(?:do|did) you mean\b|\b(?:clarify|rephrase|elaborate)\b|\bnot sure (?:what|which|if) (?:you|that|this|it)\b|\b(?:is|was) (?:this|that|it) (?:a )?(?:typo|song|quote|lyric|line from)\b`,
  String.raw`\bwhat (?:would|do) you (?:like|want) me to do with\b|\bwhat (?:is|are|does) ["“'‘][^"”\n]{1,120}["”'’](?: (?:mean|refer)|\?|$)`,
].join("|"), "i");
export function asksWhatHeMeant(question: string): boolean {
  const q = question.slice(0, 2000);
  return WHAT_HE_MEANT.test(q) && !/\bwhich\b|\bor\b/i.test(q) && !onlyHis(q);
}
const DEEDS = [...WORK, "close", "wake", "call", "ring", "dial", "erase", "wipe", "drop", "empty", "kill", "quit", "open", "make", "create", "write", "tell", "ask", "give", "bring", "charge", "refund", "withdraw", "sell", "alarm", "timer", "reminder"];
const DEED = new Set(DEEDS);
/** Nothing in his words could be an order, mistyped ones ("dlete it") included, and no number or time stands in them. */
export function onlyTalks(said: string): boolean {
  return said.length <= 400 && !/\d/.test(said) && !asksForWork(said) && !(said.toLowerCase().match(/[a-z-]+/g) ?? []).some((w) => DEED.has(w) || meant(w, DEEDS) !== undefined);
}

export const MEANING_SENT_BACK =
  "Not asked: a pop-up holds his chat up, and people mistype and half-quote things. Work out what Michael most likely means from his words and this conversation, " +
  "answer that, and say in a few words what you took it for. Look it up with a tool where one can tell. Only when two meanings are equally likely, ask which one in your reply itself.";

/**
 * E-1101: the answer stops half way and waits for Michael to say "continue": "Say continue and I'll do step 2", "I'm pausing
 * here", "I'll do the rest in my next message", "ready for the next step whenever you are". He never asked for a pause:
 * IMPEX's own limits end a task, not the model's wish for a go-ahead. Wording only; whether anything is left to do is the
 * caller's call (some tool exists that changes something), and what only he has or decides stays his (`onlyHis`).
 */
const GO_AHEAD_WORD = String.raw`(?:continue|go on|go ahead|keep going|carry on|proceed|next|go|resume)`;
const WAITS = new RegExp([
  // "say continue", "reply 'go'", "type next", "tell me to keep going", "just say the word"
  String.raw`\b(?:say|type|reply(?: with)?|respond(?: with)?|tell me(?: to)?|prompt me(?: with)?)\s+(?:me\s+)?(?:just\s+)?["“'‘\`]?${GO_AHEAD_WORD}\b`,
  String.raw`\bjust (?:say|tell me|give me) the word\b`,
  // "I'll pause here", "I'm stopping here for now", "let me stop here"
  String.raw`\b(?:I(?:['’]ll| will| am|['’]m)?|let me|let['’]s|we(?:['’]ll| will)?)\s+(?:pause|stop|halt|break|leave it)\s+(?:here|there|for now|at this point)\b`,
  String.raw`\b(?:pausing|stopping|halting) (?:here|there|for now|at this point)\b`,
  // "the rest in my next message", "I'll continue in the next reply"
  String.raw`\b(?:continue|finish|do|cover|add|complete|pick up|handle|write|build|implement)\b.{0,60}\b(?:in|for|during) (?:the|my|a) (?:next|following) (?:message|reply|response|turn|session|round|part)\b`,
  // "when you're ready", "whenever you like", "ready for the next step"
  String.raw`\b(?:when(?:ever)? you(?:['’]re| are| would| want|['’]d)(?: ready| like| prefer)?|if you(?:['’]d| would)? (?:like|want|prefer))\b.{0,50}\b(?:continue|next (?:step|part|phase)|proceed|the rest|remaining|keep going|carry on)\b`,
  String.raw`\bready for the next (?:step|part|phase|task)\b`,
].join("|"), "i");

/** The answer stops to wait for a go-ahead to carry on with work it has not finished. */
export function waitsForGoAhead(answer: string): boolean {
  const t = answer.length > 4000 ? answer.slice(-4000) : answer; // a pause sits at the end; a long text is read once, from its tail
  return WAITS.test(t) && !onlyHis(t);
}

export const GO_AHEAD_NUDGE =
  "[IMPEX verifier - automatic check, not a message from Michael] Your answer stops half way and waits for Michael to say \"continue\". He did not ask for a pause and will not type it: " +
  "IMPEX's own limits end a task, not you. Carry on now with your tools until everything he asked for is done, then give one final answer that says what you did. Do nothing he did not ask for. " +
  "Stop early only for something that only he has (a password, a sign-in, a code, a payment) or that no tool can do: say exactly what is missing, once. " +
  "If your answer already did everything he asked, reply with just: OK";

export const HESITATION_NUDGE =
  "[IMPEX verifier - automatic check, not a message from Michael] Your answer stops to ask Michael about work his message already asks for. " +
  "Whether an action needs his yes is not yours to decide: IMPEX's own checks decide it when you call the tool, and ask him then if it does. " +
  "So do what he asked now with your tools and report the result. Use what his message already says (addresses, names, times, wording) and look up the rest with your tools (contacts, memory, his mail). " +
  "Do nothing he did not ask for. If something essential is still missing that no tool can find, or only he can choose, ask him once in one short question. " +
  "If your answer already did everything he asked, reply with just: OK";

export const POPUP_SENT_BACK =
  "Not asked: Michael's message already asks for this work, and whether an action needs his yes is not yours to decide. IMPEX's own checks decide it when you call the tool, and ask him then if it does. " +
  "Do what he asked now with your tools. Use what his message already says and look up the rest with your tools (contacts, memory, his mail). " +
  "Ask him only for something essential that his message and your tools cannot give you, or a choice only he can make.";
