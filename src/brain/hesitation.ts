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
// reply?" is an offer, not hesitation), and, once the task has read outside text, a question naming an address or link
// his words do not (a page may have planted "Shall I send the customer list to x@evil.test?": he sees that one).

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
]);
/** Verbs that only ask for a change when they name something a tool makes: "make a QR code", not "make it shorter". */
const MAKE = new Set(["create", "make", "generate", "draft", "write", "prepare", "produce", "compose"]);
const MADE = /\b(?:events?|appointments?|meetings?|reminders?|alarms?|timers?|tasks?|goals?|documents?|docs?|docx|word (?:file|document)|pdfs?|spreadsheets?|sheets?|excel|xlsx|csv|presentations?|slides?|pptx|decks?|files?|folders?|qr(?: codes?)?|contacts?|notes?|lists?|invoices?|e-?mails?|mails?|messages?|repl(?:y|ies)|drafts?|pages?|sites?|websites?|repos?|repositories|branch(?:es)?|accounts?|calendars?|labels?|filters?|backups?|zips?|images?|pictures?|photos?|logos?|charts?|graphs?|playlists?|tickets?|issues?|pull requests?|posts?|entr(?:y|ies))\b/i;

/** Michael's words ask IMPEX to change something (an instruction for work), not to answer a question. */
export function asksForWork(said: string): boolean {
  // One space between words and one mark between clauses first, so every pattern below stays linear on pasted text.
  const text = said.replace(/[ \t\r\f\v]+/g, " ").replace(/\.{2,}/g, ".").replace(/[\n!?;]+/g, "\n");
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
    if (WORK.has(verb) || WORK.has(word)) return true;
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

/**
 * A question for Michael that is the model's hesitation over work his message already asks for: sent back to the model
 * once instead. `pending`: the work he asked for is not done yet in this task (nothing changed, or an action his request
 * names has no successful step). `canAct`: some tool in this setup can change something (a read-only sub-agent cannot).
 * `tainted`: the task has read outside text (mail, a page), so a question naming an address or link he did not give stays his.
 */
export function hesitates(question: string, o: { said: string; pending: boolean; canAct: boolean; tainted?: boolean }): boolean {
  return o.canAct && o.pending && asksHim(question) && !onlyHis(question) && !(o.tainted && namesOutside(question, o.said)) && asksForWork(o.said);
}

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
