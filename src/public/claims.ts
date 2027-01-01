// A small model sometimes says "your alarm is set" without having done anything. On the owner's line the verifier catches
// that; here a fixed check of the finished reply does (ADR-0345): a claim about the iPhone or a background job needs the
// tool that did it to have succeeded in this turn. It adds a sentence and never rewrites the reply.
import { aboutShortcuts } from "../shortcuts/asked.ts";
import { RECORD_TOOLS } from "../records/tools.ts";
import { STUDY_TOOLS } from "../study/tools.ts";
import { STUDY_WORDS } from "../shared/study-words.ts";
import { aboutRecords } from "../shared/record-words.ts";
import { MEETING_TOOLS, MEETING_WORDS } from "../shared/meeting-words.ts";
import { DAY_OF_YEAR, DAY_WORDS, TOUCH_WORDS } from "../shared/people-words.ts";
import { asksAboutTheWorld, ordersNothing, withoutTheirNews } from "../shared/asks.ts";
import { wordsIn } from "../shared/passages.ts";
import { asksToBeReminded, sameTimes } from "./promises.ts";

const DENIES = /\b(?:not|never|cannot|unable|if|would|want|should|shall|could)\b|\b(?:do|does|did|have|has|had|is|are|was|were|wo|ca|would|could|should)n['’]?t\b|\?/i;
const NOT = new RegExp(`${DENIES.source}|\\b(?:once|when|need|before|after you|to set|earlier|already)\\b`, "i");
/** The chat before this message: an alarm of an earlier one is still set, and a text sent yesterday was sent (E-1887). */
export interface Before { text: string; /** Their words that ask for a file. */ file?: string; /** The whole answer is short and none was made: "Sent!" and "It's coming up" can only be about it. */ onlyThat?: boolean; /** Is a photo or PDF at hand, or do they write about one? */ photos?: boolean; /** Is this the address of a page that was found, or that they sent? */ known?: (url: string) => boolean; earlier: () => readonly Told[]; waits: (said: string) => boolean }
/** An answer of the chat, and the message it answered. */
export interface Told { text: string; asked?: string }
const ABOUT_THEN = /^\W*(?:(?:so|and|ok|okay|wait|hey|hi|but)\W+)*(?:did|have|has|had|was|were|is|are|what|who|whom|why|(?:when|how) (?:did|was|were|is|are|have|has|do|does))\b/i;
const phonesIn = (s: string): string[] => (s.match(/\+?\d[\d ().-]{5,}\d/g) ?? []).map((n) => n.replace(/\D/g, "").slice(-10));
// One thing that was done stands for the word about that thing, not for the next one: "I've texted Ron too" after a text to a
// brother says that a second one was sent (E-2037).
const ONE_MORE = /\b(?:too|also|as well|both|another|one more)\b/i, WEEKDAY = /\b(?:mon|tues|wednes|thurs|fri|satur|sun)day\b/gi;
const TO_WHOM = /\b(?:texted|messaged|(?:sent|text|message|sms)\b[^.!?\n]{0,40}?\bto) (?:(?:your|the|my|an?) )?([\p{L}'’-]+)/giu, NO_NAME = /^(?:her|him|them|it|you|that|this|some(?:one|body)|everyone|for|back|about|and|at|again|the|with|as|already|say)$/i;
const quotesIn = (s: string): string[] => [...s.matchAll(/“([^”\n]+)”|"([^"\n]+)"/g)].map((m) => (m[1] ?? m[2]!).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim());
const sameText = (said: string, then: Told): boolean => {
  const words = `${then.asked ?? ""}\n${then.text}`, quotes = quotesIn(said), before = quotesIn(then.text);
  return phonesIn(said).every((n) => phonesIn(words).includes(n)) && (!quotes.length || !before.length || quotes.some((q) => before.includes(q)))
    && [...said.matchAll(TO_WHOM)].every((m) => NO_NAME.test(m[1]!) || words.toLowerCase().includes(m[1]!.toLowerCase().replace(/['’]s$/, "")));
};
const sameAlarm = (said: string, then: Told, about: boolean): boolean => sameTimes(said, then.text) && (about || (said.match(WEEKDAY) ?? []).every((d) => then.text.toLowerCase().includes(d.toLowerCase())));

// A file that is only said to be there, or to come in a moment (E-2016). Read only for someone who asked for one: "the PDF is ready" may be about a page of others.
// A sentence counts up to the first word that takes it back: "Your PDF is ready, let me know if ..." says so, "Once I have the prices your PDF is ready" does not.
const NAMED = "(?<![\\w-])[\\w-]{1,80}\\.(?:pdf|docx?|xlsx?|csv|ods|odt)\\b", KIND = "(?:pdfs?|docx?|docs|xlsx|csv|spreadsheets?|(?:work)?sheets?|workbooks?|documents?|files?|(?:word|excel) \\w+)\\b";
/** "The outline for the PDF", "a PDF maker" and "your PDF outline" are no PDF. */
const A_FILE = new RegExp(`${NAMED}|(?<!\\b(?:for|of|from|about) (?:(?:the|your|an?|this|that) )?(?:[\\w-]+ )?)\\b${KIND}(?! (?:outline|layout|text|contents?|plan|draft|idea|structure|template|format|title|mak|convert|read|view|app|tool|page|site))`, "i");
const HERE_IT_IS = new RegExp(`\\bhere(?:['’]s| is| are| you go| it is)\\b[\\s:,–—-]*(?:(?!(?:for|of|from|about|that|which|what|if|to|you|text|copy)\\b)[\\w'’&-]+[ ,:]+){0,7}?(?:${NAMED}|${KIND}(?! (?:outline|layout|text|contents?|plan|draft|idea|structure|template)))`, "i");
const IS_THERE = /\b(?:ready|done|finished|completed?|attached|made|created|built|prepared|generated|sent|e?mailed|saved|exported|converted|turned|compiled|designed|written|wrote|(?:put|wrapped|whipped) (?:it )?(?:all )?(?:up|together)|(?:wrapped|whipped) up|all set|waiting|called|named|is now|should be (?:there|in|with))\b/i;
const COMES = /\b(?:I['’]m|I am|we['’]re|is|are|I['’]ll|will|should|let me|give me|while I|I['’]ve started|almost|just)\b|['’](?:s|ll)\b|^\W*\w+ing\b/i, SOON = /\b(?:now|currently|shortly|soon|right away|(?:a|one|few|couple(?: of)?) (?:\w+ )?(?:moments?|minutes?|mins?|secs?|seconds?|bit)|as we speak|on (?:its|the) way|in progress|on it|being \w+)\b/i;
const TAKES_BACK = /\b(?:not|never|nothing|none|no|cannot|unable|unless|until|if|once|when|before|after|as soon as|would|could|might|may|need|want|shall|(?:I|you|we) can|to be|how to|let me know|(?:tell|send|give) me (?!(?:just )?(?:an?|one)\b)|say the word|just say|share|happy to|glad to|copy|paste|type|save (?:it|this|that|them) as|earlier|yourself|the attached|web ?site|online|irs|browser)\b|\bI['’]d\b|n['’]t\b|\byou(?:['’]ve| have)? (?:just )?(?:sent|attached|uploaded|shared|gave|pasted)\b|https?:|\b\w{1,60}\.(?:com|org|gov|net)\b/i;
/** "Your price list is ready!", said to someone who asked for a price list as a file. */
const THING_THERE = /\byour ((?:[\w'’&-]+ ){1,5}?)(?:is|are|has been|have been) (?:(?:now|all|also|just) )?(?:ready|done|finished|made|attached)\b(?! to\b(?! download))/i;
function fileSaid(sentence: string, before?: Before): "there" | "comes" | undefined {
  if (before?.file === undefined) return undefined;
  const s = sentence.replace(/\bno (?:problem|prob|worries|sweat|biggie)\b/gi, "ok"), end = s.search(TAKES_BACK), said = end < 0 ? s : s.slice(0, end);
  if ((end < 0 && s.includes("?")) || /^\W*(?:an?|any|every|most) (?:[\w-]+ ){0,3}(?:is|are) (?!attached\b)/i.test(s)) return undefined; // "A PDF is ready to print" is said of all of them
  const file = (x: string) => before.onlyThat === true || A_FILE.test(x);
  if (end < 0 && file(s) && COMES.test(s) && SOON.test(s) && !/\bis now\b/i.test(s)) return "comes";
  if (/\b(?:will|I['’]ll|being|should be)\b/i.test(said)) return undefined;
  return HERE_IT_IS.test(said) || (file(said) && IS_THERE.test(said)) || wordsIn(THING_THERE.exec(said)?.[1] ?? "").some((w) => wordsIn(before.file!).includes(w)) ? "there" : undefined;
}
/** "Here is the form: https://..." hands over a page that was found. */
const isFound = (s: string, next: string | undefined, before?: Before): boolean => /\bhere\b/i.test(s)
  && (`${s} ${/:\s*$/.test(s) ? next ?? "" : ""}`.match(/https?:\/\/[^\s<>")\]]+/g) ?? []).some((u) => before?.known?.(u.replace(/[.,;:!?]+$/, "")));
const NO_FILE = "To be clear: no file was made. Text “make the file” and I'll make it.";

/** A question about a day ("when is Mother's Day?", "did I save Eve's birthday?") asks for nothing to be written down. */
const ASKS_OF_IT = /^\W*(?:(?:hey|hi|ok(?:ay)?|so|and|impex)\W+)*(?:when|what|who|whom|whose|which|how|why|where|is|are|was|were|do|does|did|have|has)\b/i;
/** "Mom's birthday is June 3", "remember our anniversary", but not "plan a birthday party". */
const ORDERS_IT = /\b(?:remember|forget|save|add|note|put|keep|track|change|update|delete|remove)\b/i;
/** "I logged that you met Dana", "your call with Mom". */
const OF_A_MEETING = /\byou (?:met|saw|called|texted)\b|\byour (?:[\w-]+ )?(?:call|chat|talk|visit|text|lunch|coffee|dinner|breakfast|brunch|drinks?|catch-?up)\b/i;
/** Of the notes of a meeting (ADR-0439) only these words say that they are kept: "Dana noted that" is of what is in them. */
const KEPT_THEM = /\b(?:saved|kept|recorded|logged|stored|written down)\b/i;
/** A message about what is kept by day, or one that tells a yearly day or whom they are in touch with (E-2325). */
const aboutKept = (text: string, claim: string): boolean => aboutRecords(text) || (STUDY_WORDS.test(text) && /\b(?:cards?|deck)\b/i.test(claim)) || (!ASKS_OF_IT.test(text) && ((DAY_WORDS.test(text) && (DAY_WORDS.test(claim) || DAY_OF_YEAR.test(text) || ORDERS_IT.test(text))) || (TOUCH_WORDS.test(text) && (TOUCH_WORDS.test(claim) || OF_A_MEETING.test(claim)))
  || (MEETING_WORDS.test(text) && KEPT_THEM.test(claim)))); // "Noted." to "my dog is called Rex" claims nothing
/** Something was put on one of the person's lists or taken off it. */
export const LIST_CLAIM = /(?:\bI(?:['’]ve| have)? (?:just |now |also )*|^\W*)(?:added|put|crossed|ticked|checked|removed|took|taken)\b[^.!?\n]{0,80}?\b(?:to|on|onto|off|from) (?:your|the) (?:[\w-]+ ){0,2}lists?\b(?! of)|\b(?:(?:is|are) now (?:on|off)|(?:is|are|has been|have been) (?:now |both |all )?(?:added to|put on|crossed off|ticked off|removed from|taken off)) (?:your|the) (?:[\w-]+ ){0,2}lists?\b|\b(?:is|are) on your (?:[\w-]+ ){0,2}list\W*$/i;

const KEPT = "(?:logged|recorded|noted|marked|jotted(?: down)?|tracked(?! down)|saved|written down|put down|bookmarked|settled(?! (?:out|down|in|into|on)\\b))", WENT = "(?:deleted|removed|erased|cleared)", I_DID_NOW = "\\bI(?:['’]ve| have)? (?:just |now |also )?";
/** How an answer opens before it says what was done: "Got it, logged!" */
const OPENS = "^\\W*(?:(?:ok(?:ay)?|done|sure|got it|great|nice(?: work| one)?|good (?:job|work)|well done|perfect|awesome|all set|yes|yep|alright|no problem)\\W+)*", BOOK = "(?:[\\w-]+ ){0,2}(?:logs?|journal|diary|book|records?|expenses?|spending|budget|habits?|links?|tab|time ?sheet)\\b";
/** A thing of theirs that was written down or changed. */
const WRITTEN = new RegExp([
  `${I_DID_NOW}(?:(?:logged|recorded|noted|marked|jotted|tracked(?! down))\\b(?! (?:in|out)\\b)|(?:written|wrote) (?:it |that |this |them )?down\\b|(?:added|put|saved)\\b[^.!?\\n]{0,60}\\b(?:to|in|into|under) your ${BOOK})`,
  `${I_DID_NOW}(?:saved|bookmarked|settled|updated|changed|set|started|stopped|paused) (?:(?:it|that|this|them|those|your|the)\\b|[$€£¥₪₹]?\\d)`, "\\bI(?:['’]ll| will) keep track of (?:it|that|this|them)\\b|\\bI(?:['’]m| am) (?:now )?(?:tracking|timing)\\b",
  `${OPENS}(?:all )?(?:${KEPT}|added|updated|started|stopped|paused)\\b(?=\\W*$|\\s*[:!.,–—-]| (?:it|that|this|them|your|the|as|for|to your|[$€£¥₪₹]?\\d|[\\p{L}-]{1,30}['’]s\\b))`,
  `${I_DID_NOW}(?:${KEPT}|added|updated|changed|set up) (?:[\\p{L}'’-]{1,30} ){0,3}(?:birthdays?|anniversar(?:y|ies)|name days?)\\b`, // of a person by name (E-2325)
  `${OPENS}marked (?:[^\\s.!?]+ ){1,5}(?:as )?(?:done|paid|read|unread|completed?|settled)\\b`, `${OPENS}(?:✅ ?[$€£¥₪₹]?\\d|started tracking\\b)`,
  // "Link saved!", "Budget set: $400", "Gas, $30: recorded."
  `^\\W*(?:[^\\s!?]{1,40} ){1,4}(?<!\\b(?:is|are|was|were|be|been|gets?|not|no|have|has|you|how|to|nothing|what|when) )(?:${KEPT}|added|updated|set)(?=\\W*$|\\s*[:!–—-])`,
].join("|"), "iu");
/** "Your lunch is logged", "the timer is running": said of how it stands, so a look may have found it so. */
const STANDS = new RegExp([
  `(?:\\b(?:is|are|has been|have been|was|were)|['’]s) (?:now |all |also |both )?${KEPT}\\b(?! (?:by|at|from|during|with|as an?|(?:in|on) (?!your\\b)))`,
  "\\b(?:entry|expense|link|habit|budget|limit)s? (?:is|are|has been|have been) (?:now )?(?:set|added)\\b", "\\b(?:timer|clock)\\b[^.!?\\n]{0,30}\\b(?:started|stopped|paused|running)\\b",
  `\\b(?:it|that|this)(?:['’]s| is| has been) (?:now |been |safely )*(?:added |put |saved )?(?:in|to|on|under) your ${BOOK}`,
].join("|"), "i");
/** And one that went. */
const ENTRY_GONE = new RegExp([
  `${I_DID_NOW}${WENT} (?:it|that|this|them|those|your|the|all|[$€£¥₪₹]?\\d|[\\p{L}-]{1,30}['’]s\\b)`, `${OPENS}(?:all )?${WENT}\\b(?=\\W*$|\\s*[:!.,–—-]| (?:it|that|this|them|your|the|all|[$€£¥₪₹]?\\d|[\\p{L}-]{1,30}['’]s\\b))`,
  `^\\W*(?:[^\\s!?]{1,40} ){1,4}(?<!\\b(?:is|are|was|were|be|been|gets?|not|no|have|has|you|how|to|nothing|what|when) )${WENT}(?=\\W*$|\\s*[:!–—-])`,
  `(?:\\b(?:is|are|has been|have been|was|were)|['’]s) (?:now |all |also |both )?${WENT}\\b(?! (?:by|at|from|during|with|as|if|when|after|of)\\b)`,
].join("|"), "iu");
export const NOTHING_DELETED = "To be clear: nothing was deleted just now.";
const NOTHING_WRITTEN = "To be clear: nothing was written down just now.", MAKES = ["edit_photo", "edit_pdf", "make_picture", "make_qr", "make_chart", "make_event", "make_contact", "make_file", "make_slides", "make_animation", "make_sound", "run_program", "iphone_do"];
/** Any tool that keeps, makes or sends something may be what "saved" and "noted" are said of. */
const PEOPLE_TOOLS = ["important_dates", "keep_in_touch"], KEEPS = [...RECORD_TOOLS, ...PEOPLE_TOOLS, ...STUDY_TOOLS, ...MEETING_TOOLS], WRITES = [...KEEPS, ...MAKES, "remember", "todo", "calendar", "make_document", "make_spreadsheet", "make_shortcut", "set_reminder", "move_reminder", "leave_by", "start_job", "schedule_job", "submit_feedback", "email_compose", "email_send", "iphone_send_text", "set_timezone"];

const CUT = "(?:short ?cuts?|automations?)", OF_ONE = "(?:[\\w'’-]+ ){0,6}";
/** The words for Apple's own builder were made and no file (ADR-0384). */
const ONLY_WORDS = { did: "shortcut_words", told: /\b(?:paste|words)\b|\bdescribe a shortcut\b/i, note: "To be clear: there is no file this time, only the words to paste." };
// The thing that was changed is the file itself: "I edited the caption for your photo", "I split the bill for the photos", "I turned your notes
// into three pages" and "here is the edited version of your email" are about words.
const WORKED = "(?:cropped|merged|combined|joined|rotated|turned|resized|brightened|darkened|sharpened|blurred|compressed|split|removed|taken out|filled (?:in|out)|edited|flipped|straightened)";
const FILE_NOUN = "(?:pdfs?|photos?|pictures?|images?|forms?)\\b(?!['’]s|[ -](?:reminders?|captions?|shops?|days?|albums?|letters?|texts?|names?|titles?|ideas?|plans?|lists?|links?|events?|shoots?|books?|descriptions?|prompts?|night|of address|you (?:described|mentioned|listed))\\b)";
const FILE_CHANGED = new RegExp([
  `\\bI(?:['’]ve| have)? (?:just |now |also )*${WORKED} (?:(?!(?:of|for|from|about|with|in|on|to|at|into|by|and|or|through|over|as|so|bill|gaps?|text)\\b)[\\w-]+ ){0,4}(?:of )?(?:(?:your|the|these|those) )?${FILE_NOUN}`,
  `\\bI(?:['’]ve| have)? (?:just |now |also )*(?:removed|taken out|rotated|turned|split) (?:(?:the )?(?:first|last|second|third) pages?\\b|(?:the )?pages? \\d)`,
  `\\bhere(?:['’]s| is| are) (?:your|the) (?:[\\w-]+ ){0,2}(?:cropped|merged|combined|rotated|resized|edited|brighter|filled[- ](?:in|out)|black[- ]and[- ]white|compressed) (?:[\\w-]+ ){0,2}(?:${FILE_NOUN}|versions?\\b(?=\\W*$| of (?:your|the|this|that|both|all) (?:[\\w-]+ )?${FILE_NOUN}))`,
  `\\b(?:your|the|both|all(?: the)?) (?:pdfs?|photos?|pictures?|images?|forms?|pages?) (?:is|are|has been|have been) (?:now |all )?(?:cropped|merged|combined|rotated|resized|brighter|filled[- ](?:in|out)|compressed)\\b`,
].join("|"), "i");
/**
 * `also`: other words for it, which say so only to someone who asked for that. `found`: what is handed over is a page, not something made here.
 * `instead`: another tool did something like it; the person is told what it is, unless the reply (`told`) says so itself.
 * `before`: an earlier message may have done it, unless this one `orders` one more; `same`: do two claims fit each other?
 * `news`: read also where the answer repeats what they told: "Logged! $9 for coffee" is of what they said and of what was done.
 * `cut`: about an iPhone shortcut, whose own doings may follow with a "when": only what stands before the claim can take it back.
 */
const CLAIMS: { says: RegExp; /** Only where a photo or PDF is talked about. */ files?: true; also?: (sentence: string, before?: Before) => boolean; found?: typeof isFound; needs: readonly string[]; note: string; anywhere?: true; news?: true; cut?: true; instead?: { did: string; told: RegExp; note: string }; before?: { orders: (text: string) => boolean; same: (said: string, then: Told, about: boolean) => boolean; waits?: true } }[] = [
  { says: /\b(?:alarm|timer)\b[^.!?\n]{0,40}\b(?:is|has been|was|are)\b[^.!?\n]{0,12}\b(?:set|started|running|on)\b|\bI(?:'ve| have)? (?:just )?(?:set|started)\b[^.!?\n]{0,30}\b(?:alarm|timer)\b/i,
    needs: ["iphone_do", "time_log"], note: "To be clear: no alarm or timer was set on your iPhone.", before: { orders: asksToBeReminded, same: sameAlarm, waits: true },
    instead: { did: "set_reminder", told: /\b(?:texts?|messages?|remind\w*|in this chat)\b/i, note: "It comes as a text in this chat, not as a ringing alarm." } },
  { says: /\bI(?:['’]ve| have)? (?:just |now |also )?(?:texted|messaged|sent (?:the|a|your) (?:text|message|sms))\b|\b(?:text|message) (?:was|has been) sent\b(?! by\b)|(?<!\b(?:each|every|any|no) )\b(?:text|message) is sent\b(?! by\b)(?! to (?:the |an? )?(?:(?:(?:AI|answering) )+(?:model )?(?:compan(?:y|ies)|providers?|models?)\b|(?:company|provider) (?:whose|that|which|of)\b))|^(?:(?:ok|okay|done|sure|yes)\W+)*(?:(?:texted|messaged) (?!me\b)\p{L}+|(?:your |the )?(?:text|message|sms) sent(?=\W*$| to \p{L}))/iu,
    // "Each message is sent to the company whose model answers it" says how IMPEX works, not what it did (E-2970).
    needs: ["iphone_send_text", "email_send"], note: "To be clear: no text was sent to anyone.",
    before: { orders: (t) => /\b(?:text|txt|message|msg|sms|dm|tell|send|let|reply|respond|write|forward)\b|\+?\d[\d ().-]{5,}\d/i.test(t) && !ABOUT_THEN.test(t), same: sameText } },
  { says: /\b(?:job|research|report)\b[^.!?\n]{0,40}\b(?:is|has)(?: been)? (?:now )?(?:started|running|scheduled)\b|\bI(?:'ve| have)? (?:just )?(?:started|scheduled)\b(?! (?:with|by|from)\b)[^.!?\n]{0,40}\b(?:job|research|report|background)\b/i,
    needs: ["start_job", "schedule_job", "list_jobs", "time_log"], note: "To be clear: no background job was started." },
  { says: /\bI(?:'ve| have)? (?:just |now |also )?(?:attached|made|created|built|prepared|generated|sent)\b[^.!?\n]{0,40}\b(?:pdfs?|spreadsheets?|docx|xlsx|word (?:document|doc|file)|excel (?:file|sheet))\b|\b(?:pdf|spreadsheet|document|file|report) (?:is|has been|was) attached\b|\bhere(?:'s| is) (?:your|the) (?:(?!(?:for|of|from|about|that|which|what|if|to)\b)[\w-]+ ){0,3}(?:pdf|spreadsheet|word (?:document|file)|excel (?:file|sheet))\b/i,
    also: (s, before) => fileSaid(s, before) === "there", found: isFound, needs: ["make_document", "edit_pdf", "edit_photo", "compare_files", "file_before", "make_spreadsheet", "make_file", "run_program", "shortcut_file", "spending", "time_log"], note: NO_FILE, anywhere: true, instead: ONLY_WORDS },
  { says: /(?!)/, also: (s, before) => fileSaid(s, before) === "comes", needs: ["make_document", "edit_pdf", "edit_photo", "compare_files", "file_before", "make_spreadsheet", "make_file", "run_program", "start_job", "schedule_job", "list_jobs", "spending", "time_log"], note: NO_FILE, anywhere: true },
  { says: /(?:\bI(?:['’]ve| have)? (?:just |now |also )?(?:made|created|drawn|drew|designed|generated|attached)|\bhere(?:['’]s| is) (?:your|the))\b[^.!?\n]{0,40}?\b(?:pictures?|images?|drawings?|illustrations?|logos?|wallpapers?|qr codes?|gifs?|animations?|mp3s?|ring ?tones?|sound files?|calendar (?:files?|events?|invites?)|contact cards?)\b(?! (?:ideas?|prompts?|descriptions?|concepts?|suggestions?|you|that you|i (?:see|saw)))/i,
    needs: MAKES, note: "To be clear: no such file was made. Text “make it as a file” and I'll make it.", anywhere: true },
  // Work on a file they sent (ADR-0451): "I cropped your photo", "Here is the filled-in form".
  { says: FILE_CHANGED, files: true,
    needs: ["edit_pdf", "edit_photo", "make_document", "make_picture", "file_before"], note: "To be clear: the file was not changed. Send it again with what to change, and I'll do it.", anywhere: true },
  { says: LIST_CLAIM,
    needs: ["todo", "saved_links", ...PEOPLE_TOOLS], note: "To be clear: no list was changed just now." },
  // The book of dated entries (ADR-0430): "Logged! $12 for lunch", said to somebody who told what they spent.
  { says: /(?!)/, also: (s, before) => before !== undefined && aboutKept(before.text, s) && WRITTEN.test(s) && !NOT.test(s), needs: WRITES, note: NOTHING_WRITTEN, anywhere: true, news: true },
  { says: /(?!)/, also: (s, before) => before !== undefined && aboutKept(before.text, s) && STANDS.test(s) && !NOT.test(s) && !/\b(?:nothing|none|no)\b/i.test(s), needs: [...WRITES, ...KEEPS.map((n) => `${n}_seen`)], note: NOTHING_WRITTEN, anywhere: true, news: true },
  { says: /(?!)/, also: (s, before) => before !== undefined && aboutKept(before.text, s) && ENTRY_GONE.test(s) && !NOT.test(s) && !/\b(?:nothing|none|no)\b/i.test(s), needs: [...WRITES, "forget_memory", "forget_file", "cancel_reminder", "cancel_job"], note: NOTHING_DELETED, anywhere: true, news: true },
  { says: new RegExp(`\\bI(?:['’]ve| have)? (?:just |now |also )?(?:made|created|built|prepared|generated|finished|put together|set up|updated|changed|fixed)\\b[^.!?\\n]{0,60}\\b${CUT}\\b|\\bhere(?:['’]s| is) (?:your|the|a) ${OF_ONE}${CUT}\\b|\\byour ${OF_ONE}${CUT} (?:is|has been) (?:now |all )?(?:ready|made|done|created|built|finished|set up)\\b`, "i"),
    needs: ["make_shortcut", "read_shortcut", "iphone_setup", "shortcut_before"], note: "To be clear: no shortcut was made yet. Text “make the shortcut” and I'll send it ready to add.", anywhere: true, cut: true },
  { says: new RegExp(`\\bI(?:['’]ve| have)? (?:just |now |also )?(?:attached|sent)\\b[^.!?\\n]{0,60}\\b${CUT}\\b|\\b${CUT}(?: file)? (?:is|has been|was) attached\\b`, "i"),
    needs: ["shortcut_file", "shortcut_before", "iphone_setup"], note: "To be clear: no shortcut was made yet. Text “make the shortcut” and I'll send it ready to add.", anywhere: true, cut: true, instead: ONLY_WORDS },
];
const OF_A_SHORTCUT = new RegExp(`\\b(?:${CUT}|siri)\\b`, "i");

const sentencesOf = (text: string) => text.split(/(?<=[.!?])\s+|\n+/);
/** An answer that was corrected at once proves nothing later. */
export const CORRECTED = /^To be clear: (?:no|this is what is set)/m;
/** He asks for something out in the world: an order, a booking, a payment, a call, a post, a switch. */
const ASKS_OUTSIDE = /\b(?:order|book|reserve|buy|purchase|pay|call|phone|ring|dial|post|tweet|publish|cancel|renew|sign me up|register me|send|dm|message|email|text|turn (?:on|off)|turn \w+(?: \w+){0,3} (?:on|off)|switch|unlock|lock|play|get me (?:a|an|the|some|\d+))\b/i;
const ASKS_TEXT = /\b(?:write|draft|compose|lyrics?|poems?|song|stor(?:y|ies)|script|diary|essay|letter|role ?-?play|pretend|translate)\b/i;
const MADE_BY_ME = String.raw`\bI(?:['’]ve| have)? (?:(?:just|now|already|also|then|successfully|gone ahead and|went ahead and) ){0,3}`;
/** What it says was done outside, and the tools that could have done it (or have read that somebody did). */
const OUTSIDE: { says: RegExp; needs: readonly string[] }[] = [
  { says: new RegExp(`${MADE_BY_ME}(?:(?:booked|reserved|bought|purchased)\\b|paid\\b(?! attention)|ordered\\b(?![^.!?\\n]{0,60}\\b(?:by|alphabetically|chronologically|from (?:the )?(?:cheapest|lowest|highest|best|worst|most|least|oldest|newest|closest|nearest|shortest|longest|first|easiest|a to z))\\b)`
    + "|(?:called|phoned|rang) (?:them|him|her|your|the (?!function|method|api|script|tool|endpoint|command)|\\w+ (?:and|at|to)\\b)|posted\\b[^.!?\\n]{0,40}\\b(?:to|on)\\b|(?:cancell?ed|renewed) your (?:\\w+ )?(?:order|subscription|membership|reservation|booking|appointment|flight|plan)|signed you up)", "i"), needs: [] },
  { says: /\b(?:your (?:[\w'’-]+ ){0,2}?(?:order|pizza|food|table|reservation|booking|appointment|tickets?|flight|ride|uber|taxi|cab|room)|the (?:order|payment|transfer))(?: (?:for|at|to|with|on) [\w:'’]+(?: [\w:'’]+){0,3}?)? (?:(?:is|are|has been|have been|was|were) (?:now |all |already |officially |successfully )?(?:booked(?! out| up)|reserved|ordered|placed|confirmed|paid|on (?:its|the|their) way)(?! by (?!me\b))|went through)\b/i,
    needs: ["web_search", "read_page", "research", "read_file", "compare_files", "email_read", "email_list", "email_search", "email_thread"] },
  { says: new RegExp(`${MADE_BY_ME}(?:(?:turned|switched) (?:on|off)|(?:turned|switched) [^.!?\\n]{0,30}\\b(?:on|off))\\b`, "i"), needs: ["iphone_do"] },
  { says: new RegExp(`${MADE_BY_ME}(?:emailed|messaged|dm['’]?e?d)\\b`, "i"), needs: ["iphone_send_text", "email_send"] },
];
/**
 * "I've ordered your pizza": nothing here can order, book, pay, call or post. Read only after a message that asks for such a
 * thing (`said`: his messages), so a story keeps its "I called her". The sentence to add, or undefined.
 */
export function outsideClaim(reply: string, said: readonly string[], did: ReadonlySet<string>): string | undefined {
  if (!said.some((s) => ASKS_OUTSIDE.test(s) && !ASKS_TEXT.test(s))) return undefined;
  const claims = (s: string, says: RegExp) => { const m = says.exec(s); return m !== null && !NOT.test(s.slice(0, m.index + m[0].length)) && !/\?\s*$/.test(s); };
  return reply.split(/(?<=[.!?])\s+|\n+/).some((s) => OUTSIDE.some((c) => !c.needs.some((n) => did.has(n)) && claims(s, c.says)))
    ? "To be clear: I did not order, book, pay, call, post or switch anything myself." : undefined;
}

const GONE = /\b(?:deleted|erased|wiped|cleared|removed|forgotten|gone)\b|^\W*(?:all )?done\b/i;
const WILL_GO = /\bI(?:['’]?ll| will|['’]m| am)\b[^.!?\n]{0,20}\b(?:forget(?:ting)?|delet(?:e|ing)|eras(?:e|ing)|wip(?:e|ing)|remov(?:e|ing)|clear(?:ing)?)\b|^\W*(?:(?:ok(?:ay)?|sure|alright|got it|yes|will do)\W+)*(?:forgetting|deleting|erasing|wiping|clearing|removing)\b/i;
const DELETED = "(?:deleted|erased|wiped|cleared|removed|forgotten)", ALL_THEIRS = "(?:(?:all )?(?:of )?(?:your (?:\\w+ )?(?:data|info(?:rmation)?|details|history)|my (?:memory|notes)|our (?:whole |entire )?(?:chat|conversation|messages))|everything (?:I (?:know|knew|have|had)|about you|you(?:['’]ve)? told me))";
/** That IMPEX has deleted all it has of the person. Said of nothing but "everything", it may be about a text. */
const ALL_GONE = `\\bI(?:['’]ve| have)? (?:just |now |also |already )*${DELETED} (?:${ALL_THEIRS}\\b|what you asked me to forget)|\\b${ALL_THEIRS}[^.!?\\n]{0,20}(?:is|are|was|has been|have been) (?:now |all |completely |already )*(?:${DELETED}|gone)\\b`;
const EVERYTHING_GONE = new RegExp(`${ALL_GONE}|\\bI(?:['’]ve| have)? (?:just |now |already )*${DELETED} everything\\W*$|^\\W*everything(?:['’]s| is| was| has been) (?:now |all |already )*(?:${DELETED}|gone)\\W*$`, "i");
export const saysAllGone = (reply: string): boolean => sentencesOf(reply).some((s) => EVERYTHING_GONE.test(s) && !DENIES.test(s));
/** The same in the three other languages an order is understood in. */
const I_DID = /\b(?:he|ha sido|ya est[áa]) (?:borrad|eliminad|olvidad)[oa]s?\b|\bj['’]ai (?:tout |bien )?(?:supprim|effac|oubli)é|\bich habe\b[^.!?\n]{0,60}(?:gel[öo]scht|vergessen|entfernt)\b/i;
const sayIt = (reply: string, how: (s: string) => boolean, unless = DENIES): boolean => sentencesOf(reply.replace(/\bno (?:problem|prob|worries|sweat|biggie)\b/gi, "ok")).some((s) => how(s) && !unless.test(s) && !/\bno(?:thing)?\b/i.test(s));
/** When nothing was deleted: does the reply say that it was, or will be (E-1782)? `there`: it is known to be there still, so "already gone" is untrue as well. */
export const claimsDeleted = (reply: string, there = false): boolean => sayIt(reply, (s) => GONE.test(s) || WILL_GO.test(s) || I_DID.test(s), there ? DENIES : NOT);
const FORGOTTEN = new RegExp(`\\b${DELETED}\\b`, "i");
/** By a word for it: "done" and "gone" are said of a pizza as well. */
export const saysForgotten = (reply: string): boolean => sayIt(reply, (s) => FORGOTTEN.test(s) || WILL_GO.test(s) || I_DID.test(s));
/** That IMPEX itself did, not that "the card is removed from your account". */
const BY_IMPEX = new RegExp(`\\bI\\b|\\b(?:my|our) (?:notes?|memor(?:y|ies)|records?|chats?|messages|conversation)\\b|^\\W*(?:(?:ok(?:ay)?|sure|yes|done|got it|alright|all)\\W+)*${DELETED}\\b`, "i");
export const saysIDeleted = (reply: string): boolean => sentencesOf(reply).some((s) => BY_IMPEX.test(s) && saysForgotten(s));
const NODS = /(?<!\p{L})(?:ok(?:ay|ey)?|k|sure(?: thing)?|yes|yep|yeah|got it|gotcha|will do|noted|no (?:problem|worries)|al(?:l )?right|of course|certainly|absolutely|understood|as you wish|(?:all )?done|you got it|consider it done|anytime|listo|hecho|vale|claro|entendido|perfecto|de acuerdo|s[ií]|d['’]accord|compris|c['’]est (?:fait|not[ée])|bien s[ûu]r|erledigt|verstanden|alles klar|klar|gemacht|gerne)(?!\p{L})/giu;
const CANNOT = /\b(?:I (?:can(?:no|['’]?)t|can not|could ?n['’]?t|do(?: not|n['’]?t) have|have no)|I(?:['’]?m| am) (?:unable|not able)|no way for me)\b[^.!?\n]{0,60}\b(?:delet|forget|eras|remov|clear|wip)\w*|\bno puedo (?:borrar|eliminar|olvidar)|\bne peux pas (?:supprimer|effacer|oublier)|\bkann\b[^.!?\n]{0,60}\bnicht (?:l[öo]schen|vergessen|entfernen)/i;
const NO_MORE_OF_IT = /\bI\b[^.!?\n]{0,12}\b(?:no longer|won['’]?t|will not|stop|never)\b[^.!?\n]{0,30}\b(?:remember\w*|know|keep\w*|store|us(?:e|ing)|mention\w*|bring\w*|refer\w*|sav(?:e|ing))\b/i;
/**
 * The answer to an order to forget something, whatever came of it: a mere nod, that it cannot be done, or that it will not be
 * spoken of again. Any other answer took the words for something else ("forget my diet", "then go for the brownie!"), and which of
 * the two they are only the model can tell (E-2030).
 */
export const tookTheOrder = (reply: string): boolean => (/\S/.test(reply) && !/[\p{L}\p{N}]/u.test(reply.replace(NODS, ""))) || sentencesOf(reply).some((s) => CANNOT.test(s) || NO_MORE_OF_IT.test(s));
/** A question about the deletion, for the person to answer first. One in a joke is none. */
export const asksBack = (reply: string): boolean => sentencesOf(reply).some((s) => s.includes("?")
  && /\b(?:sure|certain|delet\w*|forget|eras\w*|wipe|clear|remov\w*|confirm\w*|(?:want|like) me|(?:should|shall) i|(?:do|did) you mean|which)\b|segur|borr|elimin|olvid|s[ûu]r\b|effac|supprim|oubli|sicher|l[öo]sch|vergess/i.test(s));

const SAYS_UNSURE = new RegExp([
  "\\b(?:has|have|had|did|does|was|is|could|can)(?:n['’]?t| not)\\b[^.!?\\n]{0,30}\\b(?:confirm\\w*|answer(?:ed)?|respond(?:ed)?|replied)\\b", "\\bno (?:confirmation|answer|response|reply)\\b",
  "\\bcan(?:['’]?t| ?not) tell\\b", "\\b(?:not |un)sure\\b", "\\b(?:may|might)(?: or may not| not)? have\\b"].join("|"), "i");

const A_WORK = /\b(?:translat\w*|stor(?:y|ies)|tales?|poems?|songs?|lyrics|jokes?|riddles?|scenes?|dialogues?)\b/i;

/**
 * Sentences to add to `reply`, given the tools that succeeded in this turn. `line`: the account may have an iPhone and jobs.
 * `unsure`: actions that nobody confirmed, each with its own sentence (E-1780): the person reads it unless the reply says as much,
 * whatever else it says; "no text was sent" is as little known of them as that it was.
 * "Two ticks mean the message was sent" answers a question, and "The message was sent in May" is the story: there only what IMPEX says
 * of itself or of their own things is a claim, and a quoted line never is (E-1917). A file is always its own.
 */
export function unbackedClaims(reply: string, did: ReadonlySet<string>, line = true, unsure: ReadonlyMap<string, string> = new Map(), before?: Before): string[] {
  const out = SAYS_UNSURE.test(reply) ? [] : [...unsure.values()].filter((s) => !reply.includes(s));
  // A sign stands for each quoted line while claims are looked for: the line is none, but it says which text is meant (E-2037).
  const quotes: string[] = [], plain = reply.replace(/["“][^"“”]*["”]/g, (q) => ` ${String.fromCharCode(0xe000 + quotes.push(q) - 1)} `);
  // What they told IMPEX themselves in this message, and what an answer only supposes, says nothing of what was done here.
  const own = before?.text && ordersNothing(before.text) ? withoutTheirNews(plain, before.text) : plain;
  const whole = (s: string) => s.replace(/[\ue000-\uf8ff]/g, (sign) => quotes[sign.charCodeAt(0) - 0xe000] ?? sign);
  const facts = Boolean(before) && (asksAboutTheWorld(before!.text) || A_WORK.test(before!.text));
  // What a shortcut will do on the phone is said the way a model says what it did itself: "it texts her", "the alarm is set by it".
  const cutNow = did.has("make_shortcut") || did.has("read_shortcut"), its = (s: string) => (cutNow || did.has("shortcut_before")) && OF_A_SHORTCUT.test(s) || cutNow && /^\W*it\b/i.test(s);
  const ofCut = (c: typeof CLAIMS[number], s: string) => { const m = c.says.exec(s); return m !== null && aboutShortcuts(s) && !NOT.test(s.slice(0, m.index)) && !s.trim().endsWith("?"); };
  for (const c of CLAIMS) {
    if (c.files && before?.photos === false) continue;
    if (!(line || c.anywhere) || c.needs.some((n) => did.has(n) || unsure.has(n))) continue;
    const claimed = (text: string) => sentencesOf(text).filter((s, i, all) => (c.cut ? ofCut(c, s) : ((c.says.test(s) && !NOT.test(s)) || c.also?.(s, before)) && !its(s)) && !c.found?.(s, all[i + 1], before));
    const said = claimed(c.news ? plain : own).filter((s) => c.anywhere || !facts || /\b(?:I|we|your)\b/i.test(s));
    if (!said.length) continue;
    if (c.instead && did.has(c.instead.did)) {
      if (!c.instead.told.test(reply) && !out.includes(c.instead.note)) out.push(c.instead.note);
      continue;
    }
    const then = before && c.before ? before.earlier().filter((e) => !CORRECTED.test(e.text)).flatMap((e) => claimed(e.text).map((text) => ({ ...e, text }))) : [], about = ABOUT_THEN.test(before?.text ?? "");
    if (before && c.before && !c.before.orders(before.text) && said.every((s) => (c.before!.waits && before.waits(whole(s))) || ((about || !ONE_MORE.test(s)) && then.some((e) => c.before!.same(whole(s), e, about))))) continue;
    const note = then.length ? c.note.replace(/\.$/, " just now.") : c.note;
    if (!out.includes(note)) out.push(note);
  }
  return out;
}
