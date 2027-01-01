// Verifier: VERIFY in the execution cycle (READ.md §3). Deterministic, no extra model call:
// a task may not end while its plan still has open steps. The agent loop sends the model back once.
// The nudge is built from step numbers and statuses only, never from model-written text, so nothing
// a web page planted in a step title is repeated in a turn that speaks for IMPEX.
import { OPEN_STATUSES, type Plan } from "./plan.ts";
import type { StepRecord } from "./agent.ts";
import type { ChatMessage } from "../models/types.ts";
import { isNow } from "../email/later.ts";
import { asksForShortcut } from "../shortcuts/asked.ts";
import { says } from "../shared/typos.ts";
export { calendarSays, wrongWeekday } from "../shared/weekdays.ts"; // the public line checks its answers with it too (E-1884)
import { SHORT } from "./word-work.ts";

export type Completion = { ok: true } | { ok: false; open: number[] };

export function checkCompletion(plan: Plan | undefined): Completion {
  if (!plan) return { ok: true };
  const open = plan.steps.flatMap((s, i) => (OPEN_STATUSES.has(s.status) ? [i + 1] : []));
  return open.length ? { ok: false, open } : { ok: true };
}

export function describeOpen(open: number[], plan: Plan): string {
  return open.map((n) => `step ${n} (${plan.steps[n - 1]?.status ?? "pending"})`).join(", ");
}

export function nudgeText(open: number[], plan: Plan): string {
  return (
    "[IMPEX verifier - automatic check, not a message from Michael] " +
    `Your plan still has unfinished steps: ${describeOpen(open, plan)}. ` +
    "Before finishing, do them now, or call update_plan to mark each one done (with the evidence), skipped or failed (with the reason), " +
    "then give your complete final answer. If your previous answer already covers everything, update the plan and then reply with just: OK"
  );
}

/** The reply after a nudge only confirms the previous answer. The line a goal's session has to end with may follow (E-1757). */
export function isAck(text: string): boolean {
  return /^\s*ok\s*[.!]?(?:\s*\n[ \t>*_-]*GOAL:\s*(?:done|continue|blocked)\b[^\n]*)?\s*$/i.test(text);
}

/** The answer an "OK" confirms, with its newest word on the goal: "OK / GOAL: done" was all he was told after a twelve-hour goal (E-1757). */
export function acknowledged(draft: string, ack: string): string {
  const lines = (text: string) => [...text.matchAll(/^[ \t>*_-]*GOAL:.*$/gim)].map((m) => m[0].trim());
  const now = lines(ack).at(-1);
  return now && now !== lines(draft).at(-1) ? `${draft.trimEnd()}\n${now}` : draft;
}

const FIGURE = /\d+(?:[.,]\d+)*/g;
/** Words a reply to such a note has of its own: they say nothing about the answer. */
const OF_THE_NOTE = /^(?:celsius|centigrade|fahrenheit|metric|imperial|units?|degrees?|temperatures?|answers?|understood|always|never|which|going|forward|earlier|above|again)$/;
/**
 * The answer came again after it was sent back for its form alone (a unit, E-2911). "Understood, Celsius only from now on" and "Which answer
 * do you mean?" keep neither a figure nor a longer word of it: they are words about the check, and he would read them in place of his answer.
 */
export function saysItAgain(first: string, second: string): boolean {
  if (isAck(second)) return true;
  const figures = (t: string) => t.match(FIGURE) ?? [], words = (t: string) => (t.toLowerCase().match(/\p{L}{5,}/gu) ?? []).filter((w) => !OF_THE_NOTE.test(w));
  const before = new Set([...figures(first), ...words(first)]);
  if (figures(first).length && !figures(second).length) return false;
  return [...figures(second), ...words(second)].some((x) => before.has(x)) || /\d\s?(?:[°℃℉]|degrees?\b|(?:k?m|[cm]m|k?g|m?l|lbs?|oz|ft|yd|mi|mph|kph|km\/h|[CF])\b|kilo|met(?:er|re)|lit(?:er|re)|gram|mile|feet|inch|pound|ounce|yard|gallon)/i.test(second);
}

/** Tools that send something to someone; his own iPhone sends texts, and its setup is a message to him (ADR-0316). */
const SENT = /^(?:email_send|send_email|iphone_(?:send_text|setup)|(?:.+__)?send_(?:mail|message))$/;
const actionPatterns: Array<{ claim: RegExp; tool: RegExp }> = [
  { claim: /\bemailed\b/i, tool: /^(?:email_send|send_email|(?:.+__)?send_(?:mail|message))$/ },
  { claim: /\b(?:scheduled|set (?:a |the )?reminder)\b/i, tool: /^schedule_task$|^email_later$|^followup_later$|^iphone_(?:reminder|event|alarm)$/ },
  { claim: /\bremembered\b|\bsaved\b.*\bin memory\b/i, tool: /^remember$/ },
  { claim: /\b(?:booked|reserved)\b/i, tool: /(?:^|__)(?:book|reserve)(?:_|$)/ },
  { claim: /\bdeployed\b/i, tool: /(?:^|__)(?:deploy|publish_site)(?:_|$)/ },
  { claim: /\bsent\b/i, tool: SENT },
];

/** What a step did, by name: iphone_do is thirteen actions in one tool, so "alarm" proves an alarm and nothing else (ADR-0316). */
const did = (step: { tool: string; input: unknown; head?: string }): string => {
  const action = step.tool === "iphone_do" ? (step.input as { action?: unknown } | undefined)?.action : undefined;
  if (step.tool === "followup_set" && /^(?:later|morning_check_on)$/.test(String((step.input as { as?: unknown } | undefined)?.as))) return "followup_later"; // E-2230
  if (step.tool === "leave_by") return /^(?:Scheduled|Already scheduled as) \[/m.test(step.head ?? "") ? "schedule_task" : step.tool; // it may only have told the time (ADR-0441)
  const at = step.tool === "email_send" ? (step.input as { at?: unknown } | undefined)?.at : undefined; // a mail for later has not gone out (E-2229)
  return typeof action === "string" ? `iphone_${action}` : typeof at === "string" && !isNow(at) ? "email_later" : step.tool;
};

/** "I've set your alarm for 7", "I added a reminder to call Dana": not "the timer interval" or "a timer component" (E-1190). */
const CLOCK_CLAIM = /\b(?:I|we)(?:['’]ve| have)?\s+(?:(?:just|now|already|also|successfully)\s+)*(?:set|added|created|made)\s+(?:you\s+)?(?:up\s+)?(?:an?\s+|the\s+|your\s+)?(?:[\w:.'’-]+\s+){0,3}?(?:(?:alarm|reminder)s?(?=\s+(?:for|at|to|on|called|labell?ed)\b|\s*(?:[.!,;:)]|$))|timers?(?=\s+for\s+(?:\d|an?\s|half|one|two|three|five|ten|fifteen|twenty|thirty)))/i;
const CLOCK_TOOL = /^schedule_task$|^followup_later$|^iphone_(?:reminder|event|alarm|timer)$|remind|alarm|timer|calendar|event/i;

// A shortcut he asked for was made (ADR-0384): it may be called "Log Payment" or "Morning Alarm" and will text or remind him when he
// runs it. Its name is no claim; that what it does has already happened is one.
const MAKES_SHORTCUT = "make_shortcut";
const ITS_WORDS = /\b(?:short ?cuts?|automations?)\b/i;
const HANDED_OVER = /^sent\s+(?:you\s+)?(?:the|an?|your|it|this|that|both)\b(?=.*\b(?:short ?cuts?|automations?|files?)\b)(?!.*\bto\s+(?:him|her|them|my|the|your|everyone|[A-Z]))/;
function withoutItsName(answer: string, steps: readonly { tool: string; input: unknown }[]): string {
  let text = answer;
  for (const s of steps) {
    const name = s.tool === MAKES_SHORTCUT ? (s.input as { name?: unknown } | undefined)?.name : undefined;
    if (typeof name === "string" && name.trim().length > 1) text = text.replace(new RegExp(name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), "the shortcut");
  }
  return text;
}

/**
 * `facts`: he only asked to know something, so "the first email was sent in 1971" and "the event was cancelled in 1916" are the answer, and nobody's
 * deed here (E-1917). `unseen`: nothing was looked up, and what was done today, on Friday or in "your calendar" no model knows by itself.
 */
export interface Reads { facts?: boolean; unseen?: boolean }
const FRESH = /\b(?:was|were|been|got)\b.{0,200}\b(?:your|today|tonight|yesterday|just now|this (?:morning|afternoon|evening|week)|last (?:night|week)|(?:an?|\d+|two|three|a few) (?:minutes?|hours?|days?) ago|at (?:\d{1,2}(?::\d\d)?\s?[ap]\.?m|noon|midnight)|(?:on|for) (?:mon|tues|wednes|thurs|fri|satur|sun)day|on the \d{1,2}(?:st|nd|rd|th))\b/i;
const isFact = (sentence: string, o: Reads): boolean => HISTORY.test(sentence) || Boolean(o.facts && !(o.unseen && FRESH.test(sentence)));
/** "The event was cancelled in 1916": older than IMPEX, so nothing it did. */
const HISTORY = /\b(?:in|on|since|until|from|around|by|between|and|after|before) (?:the (?:early |late )?|(?:\d{1,2}(?:st|nd|rd|th)? (?:of )?)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,? (?:\d{1,2}(?:st|nd|rd|th)?,? )?)?(?:1\d{3}|20(?:[01]\d|2[0-5]))(?:s\b|\b)|\bcentury\b/i;

export function missingActionEvidence(said: string, successfulSteps: readonly { tool: string; input: unknown }[], o: Reads = {}): boolean {
  const answer = withoutItsName(said, successfulSteps);
  const shortcutMade = successfulSteps.some((s) => s.tool === MAKES_SHORTCUT);
  const firstPerson = /\b(?:I|we)(?:['’]ve| have)?\s+(?:(?:just|now|already|also|successfully|permanently)\s+)*([^.!?\n]+)/gi;
  const has = (tool: RegExp) => successfulSteps.some((step) => tool.test(did(step)));
  for (const match of answer.matchAll(firstPerson)) {
    // Only classify affirmative action clauses. General prose is not an execution receipt.
    if (!/^(?:sent|emailed|scheduled|set|remembered|saved|booked|reserved|deployed)\b/i.test(match[1]!)) continue;
    if (shortcutMade && HANDED_OVER.test(match[1]!)) continue;
    for (const { claim, tool } of actionPatterns) {
      if (claim.test(match[1]!) && !has(tool)) return true;
    }
  }
  if (CLOCK_CLAIM.test(answer) && !has(CLOCK_TOOL) && !has(FILE_WORK) && !(shortcutMade && ITS_WORDS.test(answer))) return true;
  const passive = answer.split(/(?<=[.!?])\s+|\n+/).filter((s) => /\b(?:email|message) (?:was |has been )?sent\b/i.test(s) && !isFact(s, o));
  if (passive.some((s) => /\bemail (?:was |has been )?sent\b/i.test(s)) && !has(actionPatterns[0]!.tool)) return true;
  if (passive.some((s) => /\bmessage (?:was |has been )?sent\b/i.test(s)) && !has(SENT)) return true;
  if (/\b(?:I|we) (?:have )?(?:sent|emailed)\b|\bemail (?:was |has been )?sent\b/i.test(answer)) {
    const recipients = [...answer.matchAll(/\bto\s+<?([\w.+-]+@[\w.-]+\.[a-z]{2,})\b/gi)].map((match) => match[1]!.toLowerCase());
    const sent = successfulSteps.filter((step) => actionPatterns[0]!.tool.test(did(step)));
    for (const address of recipients) {
      if (!sent.some((step) => {
        const to = (step.input as { to?: unknown } | undefined)?.to;
        return JSON.stringify(to)?.toLowerCase().match(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/g)?.includes(address);
      })) return true;
    }
  }
  return false;
}

/** A successful tool call in this task: `changes` says it was not read-only (a lookup is no receipt for a change). */
export interface ActionReceipt {
  tool: string;
  input: unknown;
  /** How its answer begins, for a tool that may or may not have set something. */
  head?: string;
  changes?: boolean;
}

// Words with which an answer says it is finished or that something was done, and with which it says it was not.
const DONE_WORDS = /\b(?:done|sent|emailed|messaged|texted|booked|reserved|scheduled|posted|deployed|completed?|finished|all set|taken care of|handled)\b/i;
const NOT_DONE_WORDS = /\b(?:not|never|no|unable|cannot|failed|haven['’]t|hasn['’]t|wasn['’]t|weren['’]t|didn['’]t|don['’]t|doesn['’]t|couldn['’]t|can['’]t|won['’]t|wouldn['’]t|need|needs|please|would|will|should|could|can|if|unless|until|before|once|whether)\b|n['’]t\b|\?/i;

/**
 * An action the request itself asks for ("Email Dana ...") and the tool that does it. When the answer says "Done." and
 * no such tool succeeded in this task, nothing was done (audit E-26): a first-person claim is not needed to be wrong.
 */
const askedActions: Array<{ ask: RegExp; tool: RegExp }> = [
  { ask: /^\W*(?:(?:please|kindly|can you|could you|will you)\s+)*(?:e-?mail|mail)\b(?! for\b)|\b(?:send|write|shoot|fire off)\s+(?:an?\s+|the\s+|my\s+)?(?:e-?mail|mail)\b/i, tool: /^(?:email_send|email_later|send_email|(?:.+__)?send_(?:mail|message))$/ },
  { ask: /^\W*(?:(?:please|kindly|can you|could you|will you)\s+)*(?:message|text|dm|whatsapp|sms|telegram)\b(?! (?:for|to|from)\b)|\bsend\s+(?:\w+\s+){0,2}(?:a\s+)?(?:message|text|sms|whatsapp|dm)\b/i, tool: /(?:^|__|_)(?:send|reply|notify|message|post)(?:_|$)|email_send|email_later|telegram|whatsapp|sms/i },
  { ask: /\b(?:remind me|set (?:a |an )?(?:reminder|alarm)|schedule (?:a |an |the )?(?:task|reminder|job))\b/i, tool: /^schedule_task$|^followup_later$|^email_later$|remind|alarm/i }, // "remind me by email": a mail that waits for its time
  { ask: /^\W*(?:(?:please|kindly|can you|could you|will you)\s+)*(?:book|reserve)\b/i, tool: actionPatterns[3]!.tool },
  // Any tool whose name says deploy or publish counts (site_publish, cloudflare_pages_publish, an MCP deploy tool); an unpublish is the opposite action and does not.
  { ask: /^\W*(?:(?:please|kindly|can you|could you|will you)\s+)*(?:deploy|publish)\b/i, tool: /(?<!un)(?:deploy|publish)/i },
];

/** The request names an action (email, message, reminder, booking, deploy) that no successful tool did in this task. */
export function askedActionUndone(objective: string, successfulSteps: readonly ActionReceipt[]): boolean {
  // "A shortcut that texts Mom" asks for no text now: held against the task, a weak model would send one (ADR-0384).
  if (asksForShortcut(objective) || successfulSteps.some((s) => s.tool === MAKES_SHORTCUT)) return false;
  return askedActions.some(({ ask, tool }) => says(objective, ask) && !successfulSteps.some((s) => s.changes !== false && tool.test(did(s))));
}

// A message whose words and address he gave ("Email bob@x.test that we meet at 3"), or a reminder whose time he gave.
const HIS_WORDS = /\b(?:that|saying|to say)\s+\S/i, HIS_ADDRESS = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+|\+?\d[\d\s().-]{6,}\d/;
const HIS_REMINDER = /\bremind me\b[^.!?\n]*\s(?:to|that)\s+\S/i;
const HIS_TIME = /\b(?:\d{1,2}(?::\d{2})?\s*[ap]\.?m|\d{1,2}:\d{2}|at \d{1,2}|noon|midnight|today|tonight|tomorrow|(?:mon|tues|wednes|thurs|fri|satur|sun)day|in (?:\d+|an?) (?:minute|hour|day|week|month)s?)\b/i;
// Something in it has to be found out first: a second instruction to look, words that stand for what he does not say, or where to read it.
const TO_FIND_OUT = new RegExp([
  /(?:^|[.!?;:,\n]|\b(?:and|then|also|but|please|first)\b)\W*(?:find|locate|look|search|read|open|get|fetch|collect|gather|identify|list|compare|research|analy[sz]e|calculate|compute|determine|check|verify|see|pick|choose|count|extract)\b/,
  /\b(?:current(?:ly)?|latest|newest|whether|who|whose|what|which|where|how (?:much|many|long|far)|attach\w*|enclos\w*|here(?:['’]s| is| are))\b/,
  /\b(?:in|from|on|per|by|of|see)\s+(?:my|our|the|his|her|their|your)\s+(?:\w+\s+){0,2}(?:calendar|inbox|mailbox|e-?mails?|contacts?|notes?|files?|folder|documents?|docs?|spreadsheet|sheet|crm|records?|website|site|page|list|thread)\b/,
].map((r) => r.source).join("|"), "i");

/**
 * The request dictates its message or reminder (the words, and the address or the time) and a tool did it. Whatever the model
 * wanted to look up first was not needed for it (E-1607). In doubt false: an address or a fact he did not give was needed.
 */
export function dictatedActionDone(objective: string, successfulSteps: readonly ActionReceipt[]): boolean {
  if (objective.length > 2000) return false; // pasted text, not a sentence he dictates
  const message = HIS_WORDS.test(objective) && HIS_ADDRESS.test(objective);
  const reminder = HIS_REMINDER.test(objective) && HIS_TIME.test(objective) && !/\b(?:before|after|until|once|when)\b/i.test(objective);
  return (message || reminder) && !TO_FIND_OUT.test(objective)
    && askedActions.some(({ ask }) => ask.test(objective)) && !askedActionUndone(objective, successfulSteps);
}

// "Remember that my accountant is Dana Fox": a fact to keep. Not "remember to call her" (a reminder), "remember that trip?" (a question).
const TO_KEEP = /^\W*(?:(?:please|kindly|hey|hi|ok(?:ay)?|impex|also|and|can you|could you|will you)\W+)*(?:remember|memori[sz]e|keep in mind|don['’]t forget)\b\s*(?::|,|(?:that|this|my|our|we|i|i['’]m)\b)|\b(?:remember|memori[sz]e) (?:that|this|it)\W*$/i;
const ASKS_POLITELY = /^\W*(?:(?:please|hey|hi|ok(?:ay)?|impex|also|and)\W+)*(?:can|could|will) you\b/i;
/** What never goes into the memory, also when he asks. */
export const SECRET = /\b(?:pass(?:word|code|phrase)|pin(?: code| number)?|api[- ]?key|secret|card number|cvv|security code|social security|ssn)\b/i;
/** He asked IMPEX to remember something, and no step even tried to put it into long-term memory (E-1608). */
export function notRemembered(objective: string, steps: readonly { tool: string }[]): boolean {
  if (!TO_KEEP.test(objective) || SECRET.test(objective) || (/\?\s*$/.test(objective) && !ASKS_POLITELY.test(objective))) return false;
  return !steps.some((s) => s.tool === "remember");
}
export const REMEMBER_NUDGE = "[IMPEX verifier - automatic check, not a message from Michael] He asked you to remember this, and no step kept it with `remember`. Only what is kept there is known in every later " +
  "conversation; a contact, a list or a file is read only when somebody looks it up. Call `remember` now with the whole fact in one sentence: who or what it is to him, and each name, number and date he gave. Then answer him. If it must not be kept, say so.";

/** True when the request asked for an action no successful tool did, and the answer reads as "it is done". */
export function claimsAskedAction(objective: string, answer: string, successfulSteps: readonly ActionReceipt[]): boolean {
  const reply = answer.trim();
  if (!reply || reply.length > 400 || !DONE_WORDS.test(reply) || NOT_DONE_WORDS.test(reply)) return false;
  return askedActionUndone(objective, successfulSteps);
}

// "Done." and nothing else, with the thing named at most: "I've written the poem.", "Your packing list is ready."
const ONLY_DONE = /^\W*(?:(?:all|it(?:['’]s| is| has been)|that(?:['’]s| is)|everything(?:['’]s| is)|(?:the|your) (?<thing>(?:[\w'’-]+ ){1,4})(?:is|are|has been|have been)|(?:i|we)(?:['’]ve| have)?(?: just)?) )?(?:now |all )?(?<state>done|set|finished|completed?|ready|written|created|drafted|prepared|made)(?: (?:it|that|them|this|(?:the|your) (?<made>[\w'’-]+(?: [\w'’-]+){0,4})))?[\s.!]*$/i;
/** A piece of writing "Done." can never be: a question, a translation, a caption or a title can be answered with one such word. */
const PIECE = "poem|haiku|limerick|essay|letter|e-?mail|reply|answer|message|text|note|speech|toast|story|song|lyrics|article|post|list|checklist|plan|outline|agenda|itinerary|schedule|recipe|menu|summary|overview|report|comparison|review|proposal|invitation|template|script|program|code|function|query|formula|guide|tutorial|instructions|steps|description|profile|bio|quiz|joke|riddle|ideas?|tips?|suggestions?|options?|questions?|examples?|reasons?|names?";
const LEAD_IN = "^\\W*(?:(?:please|kindly|hey|hi|impex|ok(?:ay)?|now|so|can you|could you|will you|would you|i need you to|i want you to|help me)[,\\s]+)*";
/** The verb and what it makes, up to the first word that starts a description of it: "write a title for a poem" asks for a title. */
const ASKS_FOR_PIECE = new RegExp(`${LEAD_IN}(?:write|draft|compose|create|make|prepare|put together|come up with|(?:give|tell|show|suggest|recommend|list)(?!.*\\b(?:text|message|note|answer|reply|description)\\b))(?:\\s+(?!(?:for|to|about|that|which|who|with|on|in|of|from|saying|where|when|if|and|or)\\b)[\\w'’-]+){0,5}?\\s+(?<piece>${PIECE})s?\\b`, "i");
const ASKS_TO_EXPLAIN = new RegExp(`${LEAD_IN}(?:plan|outline|explain|describe|summari[sz]e|compare)\\s(?!.*(?:["“”]|\\bstatus\\b|(?<=\\s)['‘]))`, "i");

/**
 * He asked for a piece of writing and the answer only says it is done: he got nothing (E-1493). Only where that is certain, since
 * "The backup is finished." is the right answer to a question (review of PR 207): the thing it calls done is the piece he asked
 * for, or nothing is named, and his own words do not hold the word ("a text that the repair is completed").
 */
export function nothingGiven(objective: string, answer: string): boolean {
  const said = answer.length <= 120 ? ONLY_DONE.exec(answer)?.groups : undefined;
  if (!said || SHORT.test(objective) || new RegExp(`\\b${said.state!.replace(/d$/, "")}`, "i").test(objective)) return false;
  const piece = ASKS_FOR_PIECE.exec(objective)?.groups?.piece, named = said.thing ?? said.made;
  return named ? Boolean(piece && named.toLowerCase().includes(piece.toLowerCase().replace(/s$/, ""))) : Boolean(piece) || ASKS_TO_EXPLAIN.test(objective);
}

/**
 * Claims about a named kind of record ("The CRM contact is created", "I updated the calendar event") need a change by
 * a tool of that kind. Any other successful call, a calculator or a memory note, does not back them (audit E-27).
 */
const subjects: Array<{ noun: RegExp; tool: RegExp }> = [
  { noun: /\b(?:crm|contacts?|leads?|prospects?|customers?|deals?)\b/i, tool: /crm|contact|lead|customer|prospect|deal|hubspot|salesforce|pipedrive|business/i },
  { noun: /\b(?:calendar|events?|meetings?|appointments?)\b/i, tool: /calendar|schedule|meeting|event|appointment/i },
  { noun: /\b(?:invoices?|payments?|refunds?)\b/i, tool: /invoice|payment|pay|refund|stripe|paypal|quickbooks|xero|billing|money|bank/i },
];
const DONE_VERBS = "created|added|updated|deleted|removed|booked|logged|recorded|registered|modified|changed|merged|imported|synced|cancell?ed|rescheduled";
const PASSIVE_CLAIM = new RegExp(`\\b(?:is|was|are|were|been|am|now)\\s+(?:(?:now|already|successfully|also)\\s+)*(?:${DONE_VERBS})\\b`, "i");
const ACTIVE_CLAIM = new RegExp(`\\b(?:I|we)(?:['’]ve| have)?\\s+(?:(?:just|now|already|also|successfully|permanently)\\s+)*(?:${DONE_VERBS})\\b`, "i");

// Work on files and code names things too ("I updated the payment page"): it counts for any noun.
const FILE_WORK = /^(?:write|edit)_(?:code|file)$|^create_(?:tool|artifact)$|^workspace_|^data_|^code_/;

// "of" is not here: "the status of the invoice" is a change to the invoice.
const PREPOSITION = /\b(?:to|into|in|on|onto|for|with|from|about|at|under|by|via|during|after|before)\b/i;
const DESTINATION = /\b(?:to|into|in|on|onto)\s+([^,;:]*)/gi;

/** The kinds of record a claim is about: the head (last) record noun of each thing changed ("the contact and the invoice" is two), not any noun in the sentence. */
function claimedKinds(sentence: string, o: Reads): Array<(typeof subjects)[number]> {
  const active = ACTIVE_CLAIM.exec(sentence);
  const hit = active ?? PASSIVE_CLAIM.exec(sentence);
  if (!hit || (!active && isFact(sentence, o))) return [];
  const after = sentence.slice(hit.index + hit[0].length);
  // The thing changed: what comes after "I added" (up to its first preposition), or what comes before "was created"
  // without a leading phrase of place or time ("After the payment, the invoice was created").
  const cut = (text: string) => text.split(PREPOSITION)[0]!.trim() || text;
  const before = sentence.slice(0, hit.index).replace(new RegExp(`^\\W*${PREPOSITION.source}[^,;:]*[,;:]\\s*`, "i"), "");
  const thing = active ? cut(after) : cut(before);
  // The last record noun of a piece of text, and whether it ends the text (the head noun, not a modifier).
  const head = (text: string) => {
    let best: { at: number; len: number; kind: (typeof subjects)[number] } | undefined;
    for (const kind of subjects) for (const m of text.matchAll(new RegExp(kind.noun.source, "gi"))) if (!best || m.index > best.at) best = { at: m.index, len: m[0].length, kind };
    // What follows the noun may be an identifier ("invoice INV-123", "invoice #42"): that does not make it a modifier.
    return best && { kind: best.kind, final: !/[a-z]{2}/i.test(text.slice(best.at + best.len).replace(/\b[a-z]*-?\d[\w-]*\b|#\w+/gi, "")) };
  };
  // A calendar or the CRM named as the place ("I added Dana to the CRM"; "A new entry in your calendar was created";
  // "In your CRM, the contact was created") is a record kind too, and a thing that is only a modifier of another
  // word ("the invoice review" added to a calendar) is then not the record changed.
  const places = [...sentence.matchAll(DESTINATION)].map((m) => m[1]!);
  const named = places.find((place) => /\b(?:calendar|crm)\b/i.test(place));
  const kinds: Array<(typeof subjects)[number]> = [];
  // Things joined by "and" or a comma are changed one by one, and each needs its own evidence.
  for (const piece of thing.split(/\band\b|&|,/i)) {
    const h = head(piece);
    if (h && (h.final || !named)) kinds.push(h.kind);
  }
  // A thing that names no record ("the details", "an entry", "Dana") is identified by what follows it: "the details
  // for the invoice", "the status of the invoice", "Dana to the CRM".
  const rest = active ? after : sentence.slice(0, hit.index);
  const placeKind = head(named ?? (kinds.length ? places.join(" ") : rest))?.kind;
  if (placeKind && (named || !kinds.length)) kinds.push(placeKind);
  return [...new Set(kinds)];
}

export function claimsUnrelatedAction(answer: string, successfulSteps: readonly ActionReceipt[], o: Reads = {}): boolean {
  for (const sentence of withoutItsName(answer, successfulSteps).split(/(?<=[.!?])\s+|\n+/)) {
    if (!sentence.trim() || NOT_DONE_WORDS.test(sentence)) continue;
    if (ITS_WORDS.test(sentence) && successfulSteps.some((s) => s.tool === MAKES_SHORTCUT)) continue;
    for (const kind of claimedKinds(sentence, o)) {
      if (!successfulSteps.some((s) => s.changes !== false && (kind.tool.test(did(s)) || FILE_WORK.test(s.tool)))) return true;
    }
  }
  return false;
}

const scalarNumber = /^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:e[+-]?\d+)?$/i;

/** Check a bare numerical answer against its single deterministic calculator receipt. */
export function contradictsCalculator(answer: string, steps: readonly StepRecord[]): boolean {
  const actual = answer.trim().replace(/^[`*]+|[`*]+$/g, "");
  if (!scalarNumber.test(actual)) return false;
  const receipts = steps.filter((s) => s.ok && s.tool === "calculate");
  if (receipts.length !== 1) return false;
  // Several sums in one call give a line each (E-1582): any of them may be the one that was asked for.
  const results = receipts[0]!.output.trim().split("\n").map((l) => l.split(" = ").at(-1)!);
  if (!results.every((r) => scalarNumber.test(r))) return false;
  return !results.some((r) => Number(actual.replaceAll(",", "")) === Number(r.replaceAll(",", "")));
}

/**
 * The form in which a URL is compared with the pages a task fetched: no fragment, and no trailing slash on a path
 * (a site that serves `/guide/` and `/guide` is one page to a reader). Scheme, host, port, path and query otherwise
 * stay exact, so a different page is still a different citation.
 */
export function citationKey(href: string): string | undefined {
  try {
    let url = new URL(href);
    url.hash = "";
    // One file of a repository, as GitHub shows it and as its raw copy: the same document (E-1291).
    const raw = url.protocol === "https:" && url.hostname === "raw.githubusercontent.com" ? /^\/([^/]+)\/([^/]+)\/(?:refs\/heads\/)?(.+)$/.exec(url.pathname) : null;
    if (raw && !url.search) url = new URL(`https://github.com/${raw[1]}/${raw[2]}/blob/${raw[3]}`);
    if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, "") || "/";
    return url.href;
  } catch { return undefined; }
}

const TRAILING = /[.,;:!?'"*_`~\u2026\u2019\u201d\u00bb)\]}>]$/;

/** What a URL in prose may have meant: the text as matched, then with each trailing mark of the sentence around it removed. */
function citedForms(raw: string): string[] {
  const forms = [raw];
  let text = raw;
  while (TRAILING.test(text)) {
    text = text.slice(0, -1);
    if (text) forms.push(text);
  }
  return forms;
}

/**
 * True when the answer cites a URL that no fetch in this task retrieved. Answers wrap URLs in markdown, brackets and
 * punctuation, and Wikipedia-style URLs contain parentheses, so every plausible reading of a match is tried; a URL
 * that none of whose readings was fetched is still unsupported (a made-up citation).
 */
export function unsupportedCitations(answer: string, urls: ReadonlySet<string>): boolean {
  const fetched = fetchedKeys(urls);
  for (const match of answer.matchAll(/https?:\/\/[^\s<>"`]+/gi)) {
    // `[https://a](https://b)` is two citations in one run of characters.
    for (const piece of match[0].split("](")) {
      if (!wasFetched(piece, fetched)) return true; // also when nothing reads as a URL at all
    }
  }
  return false;
}

const ADDRESS = /https?:\/\/[^\s<>"`\])]+/gi;
/** An address in code is part of the code: `git clone https://...`, `<source src="https://...">`. */
const CODE = /```[\s\S]*?(?:```|$)|`[^`\n]*`/g;
/** Words that say "this is where it is from" of the address after them. "Open source: https://..." and "a second source of income" do not. */
const AS_SOURCE = new RegExp([
  /(?:^|[.!?;(\[|\u2013\u2014>#*_]|\s-)\s{0,3}[*_]{0,3}(?:(?:my|main|primary|original|official|data) )?(?:sources?|references?|citations?)(?: (?:urls?|links?|used|consulted))?\s{0,3}(?:[*_]{0,3}\s{0,3}(?:[:=\u2013\u2014]|- )|\]\()/,
  /\bhere(?:['\u2019]s| is| are) (?:the|my|a) (?:sources?|references?)\b/, /\b(?:the|my|our|its) sources? (?:(?:for|of) (?:this|that|it|these) )?(?:is|are|was|were)\b/,
  /\baccording to (?!(?:your|my|our|his|her|their)\b|the (?:notes?|files?|plan|list|calendar)\b)/,
  /\b(?:cited|quoted|taken) from\b/, /\bas (?:stated|reported|described|listed|shown|published|given|noted) (?:on|by|in|at)\b/,
].map((r) => r.source).join("|"), "gi");
/** "Sources:" on a line of its own: the list below it. */
const SOURCE_LIST = /^[\s>#*_]{0,8}(?:sources?|references?|citations?|links used)(?: used| consulted)?[*_]{0,3}\s?:?[*_]{0,3}\s*$/i;
const WANTS_SOURCE = /\b(?:cites?|citing|citations?|sources? (?:url|link)s?|with (?:a |the |your )?sources?(?! code| files?)|search (?:the |on the )?(?:web|internet|online)|look (?:it|this|that) up)\b|\b(?:use|do|run|by|via|with) (?:a |the |your )?web ?search\b|^\s*web ?search\b/i;
/** "Three recipes with links": pages. The front page of a well-known site is where to go, not a page a model made up. */
const WANTS_LINKS = /\bwith (?:the |their |your )?links\b/i;
const PLACEHOLDER = /^https?:\/\/(?:www\.)?(?:example\.(?:com|org|net)|your[\w-]*\.\w+)(?![\w.-])/i;
const isPage = (url: string): boolean => /^https?:\/\/[^/?#]+(?:\/[^/?#]|\/?\?)/i.test(url);

/**
 * The web pages an answer gives as its source although nothing was looked up (GitHub 239): "Source: https://..." from a model's memory,
 * and the page did not exist. `known`: texts the address may come from, his words, the conversation, his notes and what tools gave.
 * Where to get a program, an address in code or in a text he wants written is no source and stays as it is.
 */
export function madeUpSources(answer: string, words: string, known: readonly string[]): string[] {
  const text = answer.replace(CODE, (c) => " ".repeat(c.length)), found = new Set<string>();
  const inSentence = (rest: string): void => {
    let from = 0;
    for (const m of rest.matchAll(ADDRESS)) {
      const between = rest.slice(from, m.index);
      if (between.length > 160 || (from > 0 && /[.!?][)\]"'*_]{0,3}\s/.test(between))) return;
      found.add(m[0]);
      from = m.index + m[0].length;
    }
  };
  if (WANTS_SOURCE.test(words)) for (const [url] of text.matchAll(ADDRESS)) { if (!PLACEHOLDER.test(url)) found.add(url); }
  if (WANTS_LINKS.test(words)) for (const [url] of text.matchAll(ADDRESS)) { if (isPage(url)) found.add(url); }
  let list: "head" | "items" | undefined;
  for (const line of text.split("\n")) {
    if (SOURCE_LIST.test(line)) { list = "head"; continue; }
    if (list) {
      const items = [...line.matchAll(ADDRESS)];
      for (const [url] of items) found.add(url);
      if (items.length) { list = "items"; continue; }
      if (line.trim() ? !/^\s*(?:[-*\u2022]|\d{1,3}[.)])\s/.test(line) : list === "items") list = undefined;
    }
    if (/https?:\/\//i.test(line)) for (const m of line.matchAll(AS_SOURCE)) inSentence(line.slice(m.index + m[0].length, m.index + m[0].length + 4_000));
  }
  if (!found.size) return [];
  const texts = known.map((t) => t.toLowerCase());
  return [...found].filter((url) => {
    const bare = url.replace(/[.,;:!?*_'\u2019\u201d]+$/, "");
    if (ownComputer(bare)) return false;
    // As people write it: without "https://" and "www.". Another page of the same site is another page.
    const name = bare.replace(/^https?:\/\/(?:www\.)?/i, "").replace(/\/$/, "").toLowerCase();
    return !texts.some((t) => { for (let i = t.indexOf(name); i >= 0; i = t.indexOf(name, i + 1)) if (!/[\w%-]/.test(t[i + name.length] ?? "")) return true; return false; });
  });
}

/** The answer without these addresses; every other one stays. */
export const withoutAddresses = (answer: string, out: readonly string[]): string =>
  withoutUnopened(answer, new Set([...answer.matchAll(ADDRESS)].map(([url]) => url).filter((url) => !out.includes(url)))).text;

const fetchedKeys = (urls: ReadonlySet<string>) => new Set([...urls].map((href) => citationKey(href) ?? href));
/** An address of the owner's own computer ("open http://localhost:8000") says how to open something; it is no source (E-2068). */
const ownComputer = (cited: string): boolean => citedForms(cited).some((form) => {
  try { const u = new URL(form); return /^https?:$/.test(u.protocol) && !u.username && !u.password && /^(?:localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname); } catch { return false; }
});
const wasFetched = (cited: string, fetched: ReadonlySet<string>) =>
  ownComputer(cited) || citedForms(cited).map(citationKey).some((key) => key !== undefined && fetched.has(key));

/**
 * The answer with every address no fetch in this task retrieved taken out (E-1291). A right answer was thrown away whole
 * because it also named a page the task had not opened; now the words stay, the address goes, and the caller says so.
 * `cites`: an address that was fetched is still in it, so the answer still shows where it was read.
 */
export function withoutUnopened(answer: string, urls: ReadonlySet<string>): { text: string; cites: boolean } {
  const fetched = fetchedKeys(urls);
  const LEFT_OUT = "(address left out: not opened)";
  const text = answer
    .replace(/\[([^\]\n]*)\]\(\s*(https?:\/\/[^\s<>"`)]+)(?:\s+"[^"\n]*")?\s*\)/gi, (whole, label: string, url: string) =>
      // A closing bracket may belong to the address (Wikipedia): the reading with it counts too.
      wasFetched(url, fetched) || wasFetched(`${url})`, fetched) ? whole : `${label} ${LEFT_OUT}`)
    .replace(/https?:\/\/[^\s<>"`]+/gi, (run) => run.split("](").map((piece) => {
      if (wasFetched(piece, fetched)) return piece;
      const core = citedForms(piece).at(-1)!;
      return LEFT_OUT + piece.slice(core.length);
    }).join("]("));
  return { text, cites: [...text.matchAll(/https?:\/\/[^\s<>"`]+/gi)].some((m) => m[0].split("](").some((piece) => !ownComputer(piece))) };
}

/**
 * The pages an earlier part of the same task fetched (a task continued with "continue"). The tool's own receipt line
 * ("Source URL: ...") is what counts, and only its last occurrence, since a page's text comes before the receipt and
 * cannot add to it. The URL that was asked for counts too: a page that redirected was still read.
 */
export function fetchedBefore(messages: readonly ChatMessage[]): string[] {
  const found: string[] = [];
  for (const message of messages) {
    for (const call of message.toolCalls ?? []) {
      if (call.name !== "fetch_url") continue;
      const result = messages.find((m) => m.role === "tool" && m.toolCallId === call.id);
      if (!result || result.isError) continue;
      const at = result.text.lastIndexOf("\n\nSource URL: ");
      if (at < 0) continue;
      const landed = /^Source URL: (\S+)\nRetrieved: /.exec(result.text.slice(at + 2))?.[1];
      if (!landed) continue;
      found.push(landed);
      const asked = (call.input as { url?: unknown } | undefined)?.url;
      if (typeof asked === "string") found.push(asked);
    }
  }
  return found;
}
