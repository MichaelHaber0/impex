// Drafts first (ADR-0101). While a business playbook is in force, the outbound actions it lists (sending email or
// messages, posting, paying) are held unless Michael's own words ask for that kind of action. Plain code reads his
// words, so a model that "helpfully" sends the chasing emails it was asked to prepare cannot. The hold is a result,
// not a question: the drafts stay, the task finishes, and the reply says what is waiting for his word. It never
// loosens anything: it is checked after his standing rules and the Business OS, and only adds holds.
import { doings, onlyShows } from "../brain/command-kind.ts";
import type { TaskOrigin } from "../brain/initiative.ts";
import { actionsOf, type ActionCall, type DirectiveAction, type DirectiveGate, type Hold } from "../directives/store.ts";
import { requested, toReachSomeone } from "../governor-asked.ts";
import { needsTalk } from "../shared/common-sense.ts";
import { ADDRESSED, ADVERBS, BOUNDARY, forbidden, heForbidsOne, SELF, SEND_VERBS, STARTS, tokens, wordsHeAllows } from "../shared/forbids.ts";
import { means, PLAYBOOKS, type Playbook } from "./library.ts";
import type { GoAheadStore } from "./standing.ts";
import { changesIt, clearsIt, meantFor, namesReceiver, onlyRefuses, refusesIt, rulesOutRecipient, takesBackAtEnd } from "./take-back.ts";

/** His words that ask for each kind of action. "Draft" without "send" asks for drafts; "don't send" asks for nothing. */
const GO: Record<DirectiveAction, RegExp> = {
  email: /\b(send|reply|respond|answer|forward|e-?mail (it|them|this|that|these|those|him|her|each|every|all|out|the \w+))\b/,
  bulk_email: /\b(send|e-?mail (them|these|those|each|every|all|out))\b/,
  messages: /\b(send|reply|respond|answer|text (him|her|them|it)|message (him|her|them))\b/,
  posting: /\b(publish|go live|post (it|them|this|that|these|those|now|today|the \w+)|upload (it|them))\b/,
  spending: /\b(pay|buy|purchase|order|spend|transfer|subscribe)\b/,
  deleting: /\b(delete|remove|cancel|trash|clear|unsubscribe)\b/,
};
const NOT = /\b(don'?t|do not|never|without|no need to|not yet|hold off on|before you)\s+(\w+\s+){0,2}?(send|post|publish|pay|reply|answer|e-?mail)/;
const DRAFT_ONLY = /\bdrafts?\b|\bdraft (it|them|a|the|some|replies)\b/;

const VERB: Record<DirectiveAction, string> = {
  email: "send email", bulk_email: "send bulk email", messages: "send messages", posting: "post or publish", spending: "spend money", deleting: "delete",
};

/** Whether these words ask for this kind of action. */
export function wordsAskFor(action: DirectiveAction, words: string): boolean {
  const w = words.toLowerCase().replace(/[’']/g, "'");
  const asks = wordsHeAllows(words); // a list of things not to do lifts no hold (E-1745)
  if (NOT.test(w)) return false;
  if ((action === "email" || action === "bulk_email" || action === "messages") && DRAFT_ONLY.test(w) && !/\bsend\b/.test(asks)) return false;
  return GO[action].test(asks);
}

/** These words keep this task's sends back: "drafts only", "don't send them yet". Not just silence about sending. */
export function wordsHoldBack(words: string): boolean {
  const w = words.toLowerCase().replace(/[’']/g, "'");
  return NOT.test(w) || heForbidsOne(words, SEND_VERBS) || (DRAFT_ONLY.test(w) && !/\b(send|post|publish)\b/.test(w));
}

/** What "don't send" is about when it is all there is to send: "don't send it", "do not send", "don't mail it yet". */
const ALL_OF_IT: ReadonlySet<string> = new Set(["it", "them", "this", "that", "these", "those", "any", "anything", "anyone", "anybody", "yet", "now", "today", "out", "off", "before", "until", "unless", "without", "and", "or", "but"]);
/** Said before he takes it back, so "don't" still starts the clause: "actually dont send it", "on second thought don't" (E-2025). */
const SECOND_THOUGHT = /^(?:actually|h+m+|u+[hm]+|a+h+|o+h+|well|wait|sorry|no|nah|nope|nvm|nevermind|please|pls|on|second|thoughts?)$/;
/**
 * Whether these words keep every send of the task back (E-983). "Email Bob the report, but don't send the photos", "Tell Jane not to send
 * it" and "Email the draft to the client" still ask for a message: a step that sends it is done only when something went out.
 */
export function holdsEverySend(words: string): boolean {
  if (takesBackAtEnd(words, ordersMail)) return true;
  if (!wordsHoldBack(words)) return false;
  const ws = tokens(words), no = forbidden(ws);
  // "Email HR ...", "Write to the school ...": a request to write to somebody, whoever that is.
  const asked = toReachSomeone(words) || ws.some((w, i) => (ADDRESSED.has(w) || (w === "write" && ws[i + 1] === "to")) && !SELF.has(ws[i + 1] ?? "") && requested(ws, i));
  if (!asked || /\b(?:just|only)\s+(?:as\s+)?a\s+draft\b(?!\s+of)|\bdrafts?\s+only\b/i.test(words)) return true;
  /** Said to IMPEX: "but don't ...", "I don't want you to ..."; not "tell Jane not to ..." nor "that he should not ...". */
  const order = (n: number) => {
    let b = n - 1;
    while (b >= 0 && (ADVERBS.has(ws[b]!) || SECOND_THOUGHT.test(ws[b]!))) b--;
    return b < 0 || BOUNDARY.test(ws[b]!) || STARTS.has(ws[b]!) || ws[b] === "you" || /^(?:want|need)$/.test(ws[n + 1] ?? "");
  };
  return ws.some((w, i) => (SEND_VERBS.has(w) || ADDRESSED.has(w)) && no.has(i) && order(no.get(i)!)
    && (ws[i + 1] === undefined || BOUNDARY.test(ws[i + 1]!) || ALL_OF_IT.has(ws[i + 1]!)));
}

/**
 * A "don't" that leaves the mail he orders alone (E-2021): "don't send it to Rita though", "don't reply to that phishing mail", "don't email anyone else",
 * "don't send my address", "why don't you just send it", "we do not send refunds by mail".
 */
const DONT = String.raw`(?:do not|don['’]?t)`, SENDS = "(?:send|e?mail|forward|text|message)", TAIL = String.raw`[^.,;!?\n]*?(?=\s(?:and|but)\b|[.,;!?\n]|$)`;
const OTHER_DONT = new RegExp([
  String.raw`\b${DONT}\s+(?:send|e?mail|forward)\s+(?:it|this|that|them|anything)\s+to\s+(?!(?:him|her|them|any\w*|me)\b)([\p{L}\d@._-]+)${TAIL}`,
  String.raw`\b${DONT}\s+(?:reply|respond|answer)\s+to\s+(?:that|this|the|any)\b${TAIL}`,
  String.raw`\b${DONT}\s+${SENDS}\s+(?:it\s+to\s+)?(?:any(?:one|body)|to\s+any(?:one|body))\s+else\b`,
  String.raw`\b${DONT}\s+(?:send|include|forward|mention)\s+(?:\w+\s+)?(?:my|our)\s+(?!e?mail|message|text|reply|draft)[\p{L}-]+`,
  String.raw`\bwhy\s+${DONT}\s+you\b`, String.raw`\b(?:we|they)\s+${DONT}\s+\w+${TAIL}`,
].join("|"), "giu");
/** "No email yet", "wait, the text is wrong", "hold on, message is too long": the thing, not an order. */
const NOUN = String.raw`(?!\s+(?:is|was|isn['’]?t|looks?|sounds?|reads|seems?|needs?|has|should|address|yet|still|to[o])\b)`;
/** "yes send it", "reply yes", "just email him": an order that names nobody, at the head of a clause. At most eight words lead in: "wait, " 4,000 times took a third of a second. */
const SENDS_IT = new RegExp(String.raw`(?:^|[.,;:!?\n]|\b(?:and|but|then|so))\s*(?:(?:yes|yeah|yep|ok(?:ay)?|sure|please|pls|just|now|no|wait|actually|go ahead and|stop asking and|let['’]?s|(?:can|could|would|will) you|you (?:can|may|could))[\s,]+){0,8}(?:${SENDS}|reply|tell)\b(?!\s+(?:me|us)\b)${NOUN}`, "i");
const ordersMail = (words: string) => toReachSomeone(words) || SENDS_IT.test(words);
/** "1850 but hold off until I talk to him", "let me check with Rita first", "hold the email": he is not done yet. */
const WAITS = new RegExp(String.raw`\bhold (?:off|the (?:e-?mail|message|text|reply))\b|\blet me (?:\w+ ){1,5}?first\b|\bi(?:[\'’]ll| will| need to| have to| want to| must) (?:\w+ ){1,5}?first(?=\s*(?:$|[.,;!?\n]|(?:and|then|before|so|please)\b))|\bnot final\b|\bneed to think\b|\b(?:he|she|they) already (?:has|have|got) (?:it|that|them)\b|\b${DONT}\s+${SENDS}\s+(?:it|that|this|him|her|them)\b`, "i");
/** Said last or of everything (E-2022): "send it? no dont", "dont mail anything out today", "I'll send it myself". An order beside it is taken back. */
const STOPS = new RegExp([
  String.raw`(?:^|[.,;:!?\n] ?|\b(?:no|nope|nah|wait|actually|h+m+|u+[hm]+|a+h+|sorry|well|oh|nvm|never ?mind|ok(?:ay)?|k|yeah|yes|thoughts?|please|pls),? )${DONT}(?: do (?:it|that))?[ .!]*$`, String.raw`\?\s?(?:no|nope|nah)(?:,? not (?:yet|now))?[ .!]*$`,
  String.raw`(?:^|[.,;:!?\n] ?|\b(?:no|nope|nah|wait|actually|please|pls|and|but|so|then|just|yes|yeah|ok|okay) )${DONT} ${SENDS} any(?:thing|one|body)\b(?! (?:else|to)\b)`, String.raw`\bI(?:['’]?ll| will| want to| can)? (?:send|e?mail|forward) (?:it|them|this|that)(?: (?!to\b)\w+){0,2} (?:myself|on my own)\b`,
].join("|"), "i");
/**
 * "Email Bob ..., but show me first", "let me check it before you send it", "run it by me": he wants to see what goes out before it does, whatever he orders
 * beside it. Said to IMPEX, so at the head of a clause: "ask Bob to show me the draft first" is Bob's.
 */
const TO_SEE = "(?:it|this|that|them|everything|(?:(?:the|your|that|this) )?(?:draft|text|(?:e-?)?mail|message|reply|answer|letter|post|wording|version|result)s?)";
const BEFORE = String.raw`(?:first\b(?! (?:how|what|where|which|who|the|my|an?)\b)|before (?:you|it|they|that|this|anything|sending|posting|publishing|mailing|replying|(?:the |that )?(?:(?:e-?)?mail|message|reply|letter|post|text)s?)\b)`, HEAD = String.raw`(?:^|[.,;!?\n(–—] ?|\b(?:but|and|then|please|just|also|so) )`;
const SEES = "(?:see|check|read|review|approve|proofread|go over|look (?:at|over)|have a look at)", SEEN = "(?:seen|read|checked|reviewed|approved|looked at)";
const SEE_FIRST = new RegExp([
  String.raw`${HEAD}show (?:me (?:${TO_SEE} )?|${TO_SEE} to me )${BEFORE}`, String.raw`${HEAD}(?:let me|I(?:['’]d| would| do)?(?: really)? (?:want|like|need|have) to) (?:${SEES} ${TO_SEE}|(?:look|read) ${TO_SEE} over) ${BEFORE}`, String.raw`${HEAD}run ${TO_SEE} (?:by|past) me\b`,
  String.raw`${HEAD}(?:check (?:${TO_SEE} )?with me ${BEFORE}|preview (?:${TO_SEE} )?first\b)`, String.raw`^(?:please )?${SENDS}\b(?:(?! (?:that|I|we|he|she|they)\b)(?:[^.,;:!?\n]|\.(?=\S))){1,80} (?:once|after|when|as soon as) I(?:['’]ve| have) ${SEEN} ${TO_SEE}\b`,
  String.raw`${HEAD}before (?:you|it) (?:send|post|publish|(?:e-?)?mail|reply|goes?|is|gets?)\b[^.!?\n]{0,30}?\b(?:show|let) me\b`,
].join("|"), "i");
/** How often he writes this name: "Dan" once in "don't send it to Dan, send it to Dana". */
const times = (who: string, words: string): number => words.toLowerCase().split(/[^\p{L}\p{N}@._+-]+/u).filter((w) => w.replace(/[._-]+$/, "") === who.toLowerCase().replace(/[._-]+$/, "")).length;
/** "Don't send it to bob smith, send it to bob jones": two people of one first name. */
function twoOfThem(ruledOut: string, who: string, words: string): boolean {
  const surnames = (text: string) => text.toLowerCase().split(`${who.toLowerCase()} `).slice(1).map((after) => /^[\p{L}'’-]+/u.exec(after)?.[0] ?? "").filter((w) => w && !/^(?:yet|now|today|tonight|tomorrow|though|please|again|and|or|but|instead|until|till|without|before|after|because|if|at|the|a|an|that|this|my)$/.test(w));
  const [one] = surnames(ruledOut);
  return one !== undefined && surnames(words).some((other) => other !== one);
}
/** His newest message says that nothing may go out, whatever playbook or none is in force (E-2020). One that also orders a mail keeps that mail. */
function saysNotToSend(message: string, answered?: string, about: { names?: boolean; later?: boolean } = {}): boolean {
  const words = message.replace(/[^\S\n]+/g, " ").replace(/(?: ?\n)+ ?/g, "\n").trim(); // thousands of empty lines took most of a second
  const his = words.replace(/["“][^"”]{0,400}["”]/g, " "); // what he dictates in quotes is no order to IMPEX
  if (STOPS.test(his) || SEE_FIRST.test(his)) return true;
  const rest = words.replace(OTHER_DONT, (all, who: string | undefined) => (who && times(who, words) > 1 && !twoOfThem(all, who, words) ? all : " ")), orders = ordersMail(rest);
  if (refusesIt(words, answered, { ...about, orders: SENDS_IT.test(rest) })) return true; // "not yet, I need to ask Rita" orders no mail
  if (onlyRefuses(words)) return false; // "no, not yet" to "Do they know the address?"
  return holdsEverySend(words) ? rest === words || !orders || holdsEverySend(rest) : WAITS.test(words) && !orders;
}

/** He asked for a draft, or said not to send, in the message before: "1850" or "make it shorter" is no go-ahead (E-2210). `earlier`: what IMPEX had written before that message. */
const stillHeld = (now: string, before: string | undefined, earlier: string | undefined): boolean =>
  before !== undefined && now.length <= 4_000 && !clearsIt(now) && !ordersMail(now) && saysNotToSend(before, earlier, { later: true });

const FEW = 3, TALK = 8;
/**
 * The same over the whole conversation, whatever IMPEX's answers ended with: a draft he asked for, or a mail he wants to see first, stays held through "make it
 * shorter" and "a bit warmer" until he lets it go or orders one. Right after it everything holds that is not plainly something else: a mail held once too often costs
 * him a "send it". Later only a mail to the same person, or words that go on with it.
 */
function heldEarlier(now: string, earlier: TaskOrigin["earlier"], input: unknown): boolean {
  if (now.length > 4_000 || clearsIt(now) || ordersMail(now)) return false;
  const other = OTHER_MATTER.test(now) || (meantFor(now, input) && !/\bsame\b/i.test(now)); // "and the same to Ann": a draft for her too
  let goesOn = !other && goesOnWithIt(now);
  for (const [i, m] of (earlier ?? []).slice(0, TALK).entries()) {
    if (m.text.length > 4_000) return false;
    if (((i ? goesOn : !other) || meantFor(m.text, input)) && saysNotToSend(m.text, m.answered, { later: true })) return true;
    if (clearsIt(m.text) || ordersMail(m.text)) return false;
    goesOn &&= goesOnWithIt(m.text);
  }
  return false;
}
/** Something else he has done now, not another word for the mail: "invite Ann", "order a pizza"; "thank him too" is one. */
const OTHER_MATTER = /^\W*(?:(?:please|pls|ok(?:ay)?|and|now|then|also|(?:can|could) you)\s+)*(?:invite|remind|wish|thank|congratulate|notify|inform|rsvp|book|reserve|order|confirm|cancel|pay|buy|do|run|share|submit|apply|sign up|handle|take care of|deal with|sort out|arrange|set up|follow up|get back|contact|reach out|chase|go through|check my)\b(?!\s+(?:it|this|that|him|her|them|so)\b)/i;
const goesOnWithIt = (text: string): boolean => !OTHER_MATTER.test(text) && (text.trim().split(/\s+/).length <= FEW || /\b(?:too|also|as well)\b/i.test(text) || needsTalk(text) || changesIt(text));

/** The playbook Michael's words name (first match), for a task that has not loaded one. */
export function playbookFor(words: string): Playbook | undefined {
  return PLAYBOOKS.find((p) => means(p, words));
}

/** The playbook in force for a call: the newest one this task loaded with use_skill, else the one his words name. */
export function playbookInForce(words: string, earlier: ActionCall["earlier"] = []): Playbook | undefined {
  for (const s of [...earlier].reverse()) {
    if (s.tool !== "use_skill" || !s.ok) continue;
    const name = (s.input as { name?: unknown } | undefined)?.name;
    const p = PLAYBOOKS.find((x) => x.name === name);
    if (p) return p;
  }
  return playbookFor(words);
}

/** Michael's words for this task: what he wrote, or the request of a scheduled task or goal (made from his words). */
export const wordsOf = (origin: TaskOrigin): string => (origin.unattended ? origin.objective ?? "" : origin.said.join("\n"));

/** His messages, the newest first, each with what IMPEX had written before it. "Wait, don't send it", written while the task runs, is newer than the message that started it: `said` keeps it at the end. */
function newestFirst({ said, wrote, answered, answeredBefore }: TaskOrigin): ReadonlyArray<{ text: string; answered?: string }> {
  const start = wrote?.lastIndexOf(said[0] ?? "") ?? -1, since = start < 0 ? [] : wrote!.slice(start + 1);
  const his = said.filter((s) => !since.includes(s)).map((text, i) => ({ text, ...(i === 0 && answered ? { answered } : i === 1 && answeredBefore ? { answered: answeredBefore } : {}) }));
  return [...since.reverse().map((text) => ({ text })), ...his];
}

/**
 * The words an order for one action may stand in (E-2281): this task's, and the message before it when he goes on with that one ("looks good", "make it
 * shorter and send it"). "Never mind" leaves none, and neither does another request.
 */
export function orderedIn(origin: TaskOrigin): string[] {
  const [now = { text: "" }] = newestFirst(origin);
  if (now.text.length <= 400 && refusesIt(now.text, now.answered, { orders: SENDS_IT.test(now.text) })) return [now.text];
  const goesOn = clearsIt(now.text) || (Object.keys(GO) as DirectiveAction[]).some((a) => wordsAskFor(a, now.text));
  return [...(origin.request?.() ?? []), ...(goesOn ? origin.said : [])];
}

export function playbookHold(call: ActionCall, origin: TaskOrigin | undefined, goAheads?: GoAheadStore): Hold | undefined {
  if (!origin || call.risk === "read_only") return undefined;
  const acts = actionsOf(call);
  if (!acts.size) return undefined;
  const [now = { text: "" }, before, ...older] = newestFirst(origin);
  if (!origin.unattended && (["email", "bulk_email", "messages", "posting"] as const).some((a) => acts.has(a))
    && ((!origin.listed && (saysNotToSend(now.text, now.answered, { names: namesReceiver(now.text, call.input) }) || stillHeld(now.text, before?.text, before?.answered) || heldEarlier(now.text, origin.earlier, call.input))) || rulesOutRecipient(now.text, [before, ...older].flatMap((m) => (m ? [m.text] : [])), call.input))) {
    return { rule: "his own words", text: "Held, not run: his message says not to send it, or not to this person. Keep it as a draft or in your reply, do not retry, and say that it was not sent." };
  }
  const words = wordsOf(origin);
  const p = playbookInForce(words, call.earlier);
  if (!p) return undefined;
  const held = p.holds.filter((a) => acts.has(a) && !wordsAskFor(a, words));
  if (!held.length) return undefined;
  // His standing go-ahead for this playbook lets these run (ADR-0105), within its daily limit; never a payment. Words
  // of this task that hold sends back ("drafts only", "don't send yet") win over it.
  if (!wordsHoldBack(words) && goAheads?.room(p.name, held)) return undefined;
  const what = [...new Set(held.map((a) => VERB[a]))].join(" and ");
  const spent = goAheads?.spent(p.name, held);
  if (spent) {
    return {
      rule: `playbook ${p.name}`,
      text: `Held, not run: Michael's go-ahead ${spent.n} lets the ${p.name} playbook ${what} up to ${spent.perDay} times a day, and today's ` +
        "are used. This is the expected result, not an error to work around: keep the rest as drafts (email_draft for email), do not retry, " +
        "finish the job, and end your reply with one line saying how many are waiting for tomorrow or for his 'send them'.",
    };
  }
  return {
    rule: `playbook ${p.name}`,
    text: `Held, not run: the ${p.name} playbook prepares this but does not ${what} unless Michael's own words ask for it, and they did not. ` +
      "This is the expected result, not an error to work around: keep it as a draft (email_draft for email), do not retry, finish the rest of the job, " +
      "and end your reply with one line saying what is ready and that he can say 'send them' (or 'post them', 'pay it').",
  };
}

/** The gate with the playbooks' holds added after everything it already checks. */
/** The go-ahead a call that ran used: the one that let it past the hold. Counted only once it has really run. */
export function goAheadUsedBy(call: ActionCall, origin: TaskOrigin | undefined): { playbook: string; actions: DirectiveAction[] } | undefined {
  if (!origin || call.risk === "read_only") return undefined;
  const acts = actionsOf(call);
  if (!acts.size) return undefined;
  const words = wordsOf(origin);
  const p = playbookInForce(words, call.earlier);
  if (!p || wordsHoldBack(words)) return undefined;
  const held = p.holds.filter((a) => acts.has(a) && !wordsAskFor(a, words));
  return held.length ? { playbook: p.name, actions: held } : undefined;
}

export function withPlaybookHolds(gate: DirectiveGate, origin: () => TaskOrigin | undefined, goAheads?: GoAheadStore): DirectiveGate {
  return {
    check: (call) => gate.check(call) ?? playbookHold(call, origin(), goAheads) ?? overwriteHold(call, origin()),
    ...(gate.review ? { review: (call: ActionCall) => gate.review!(call) } : {}),
    ran: (call, done) => {
      gate.ran?.(call, done);
      const used = goAheads && done ? goAheadUsedBy(call, origin()) : undefined;
      if (used) goAheads!.use(used.playbook, used.actions);
    },
  };
}

/** Files his words ask to be made, by name ("make overdue.csv with the columns ...", "save it as report.docx"), and data files a program names. */
const ASKED_FILE = /\b(?:make|create|write|build|generate|produce|prepare|save|export|put)\b[^.!?\n]{0,80}?((?:[\w.-]{1,60}[\\/]){0,8}[\w-]{1,80}\.(?:csv|tsv|xlsx?|md|txt|docx?|pdf|html?|json))\b/gi;
const DATA_FILE = /(?<![\w-])[\w-]{1,80}\.(?:csv|tsv|xlsx?|json|txt|db|sqlite3?|pdf)\b/gi;
const baseOf = (f: string) => f.trim().split(/[\\/]/).pop()!.toLowerCase();

/**
 * Whether the files he named are there, worked out by a program (E-1990, live 2026-12-24: asked for overdue.csv and summary.md, a model had
 * made both right from his messy orders.csv; sent back for the playbook's own aging, it wrote wrong figures over them). Every
 * file his words ask for was written in this task, and a program that also names a data file wrote one of them. Figures
 * that were only typed still go through the playbook's tool, and so does a request that names no file.
 */
function madeWhatHeNamed(words: string, steps: ReadonlyArray<{ tool: string; ok: boolean; input: unknown }>): boolean {
  const asked = [...new Set([...words.slice(0, 20_000).matchAll(ASKED_FILE)].map((m) => baseOf(m[1]!)))];
  if (!asked.length) return false;
  const names = (text: string, file: string) => text.toLowerCase().includes(file);
  const programs: Array<{ file: string; text: string }> = [];
  const written = new Set<string>();
  let workedOut = false;
  for (const s of steps) {
    if (!s.ok) continue;
    const i = (s.input ?? {}) as Record<string, unknown>;
    const target = [i.save_as, i.path].find((f): f is string => typeof f === "string" && f.trim() !== "");
    if (typeof i.command === "string") {
      const command = i.command;
      if (onlyShows(command) || !doings(command).some((d) => !/^(?:rm|del|rmdir|remove-item)\b/i.test(d))) continue;
      const text = [command, ...programs.filter((p) => names(command, p.file)).map((p) => p.text)].join("\n");
      const made = asked.filter((f) => names(text, f));
      made.forEach((f) => written.add(f));
      if (made.length && [...text.matchAll(DATA_FILE)].some((m) => !asked.includes(m[0].toLowerCase()))) workedOut = true;
    } else if (target && asked.includes(baseOf(target)) && (typeof i.save_as === "string" || typeof i.content === "string")) {
      written.add(baseOf(target));
      if (typeof i.file === "string") workedOut = true;
    } else if (target && typeof i.content === "string") programs.push({ file: baseOf(target), text: i.content });
  }
  return workedOut && asked.every((f) => written.has(f));
}

// What a document playbook writes, and the other kinds of file his words can name for the same thing (E-491).
const WRITTEN = "(?:quotes?|quotations?|proposals?|invoices?|estimates?|price ?lists?|contracts?|letters?|one-?pagers?|business plans?|statements? of work|sow|reports?|summary|recap)";
const OTHER_FILE = "(?:spread ?sheets?|excel|xlsx|csv|google sheets?|slide ?decks?|slides|presentations?|power ?points?|pptx)";
const FIRST_WRITTEN = new RegExp(`\\b(?:write|draft|make|create|prepare|build|put together|do|give me|send me|need|want)\\b([\\w\\s',-]{0,60}?)\\b${WRITTEN}\\b`, "i");
const NAMES_OTHER = new RegExp(`\\b${OTHER_FILE}\\b`, "i");
const AS_OTHER = new RegExp(`^\\s+(?:for\\s+(?:[\\w']+\\s+){1,2})?(?:as|in)\\s+(?:an?\\s+|my\\s+)?${OTHER_FILE}\\b`, "i");

/**
 * His words ask for that thing as a spreadsheet or slides: "a spreadsheet of Dana's invoices", "the quote as an Excel file".
 * Only the first thing to be written counts, with what stands before it and right after it, so a spreadsheet that is the
 * source ("a quote from the price list in Excel") or a second result changes nothing.
 */
function otherFileAsked(words: string): boolean {
  const said = words.replace(/’/g, "'");
  if (/\b(?:word|docx|pdf)\b/i.test(said)) return false;
  const m = FIRST_WRITTEN.exec(said);
  return !!m && (NAMES_OTHER.test(m[1]!) || AS_OTHER.test(said.slice(m.index + m[0].length)));
}
/** The same document made with the project tools, which check that it opens (E-1730: a delivered Word file was asked for again). */
const madeInProject = (s: { tool: string; input: unknown }): boolean =>
  s.tool === "workspace_make" && /\.(?:docx|pdf|html)$/i.test(String((s.input as { path?: unknown } | undefined)?.path ?? ""));

/**
 * The result check (seen live on free models, 2026-12-03): the task is about to end while the playbook in force names
 * a result that no step even tried to make (the calendar never went through plan_dates, the lead list was never
 * saved). Returns the words that send the model back once; undefined when the result was tried (a failed try is
 * reported by the task's evidence instead), when this playbook names no result for these words, or when it writes a
 * document and his words name another kind of file for it (that file is held to by the deliverables check, ADR-0206).
 */
export function playbookResultMissing(words: string, steps: ReadonlyArray<{ tool: string; ok: boolean; input: unknown }>): string | undefined {
  const p = playbookInForce(words, steps);
  const want = p?.result;
  if (!p || !want || (want.asked && !want.asked.test(words))) return undefined;
  if (want.tools.every((t) => t === "write_document") && otherFileAsked(words)) return undefined;
  const named = (input: unknown) => {
    const i = (input ?? {}) as { save_as?: unknown; path?: unknown };
    return (typeof i.save_as === "string" && i.save_as.trim() !== "") || (typeof i.path === "string" && i.path.trim() !== "");
  };
  if (steps.some((s) => want.tools.includes(s.tool) && (!want.saved || named(s.input)))) return undefined;
  if (madeWhatHeNamed(words, steps)) return undefined;
  if (want.tools.includes("write_document") && steps.some(madeInProject)) return undefined;
  return `[IMPEX verifier - automatic check, not a message from Michael] The ${p.name} playbook is not finished: its result is ${want.what}, ` +
    "and no step has made it yet. Make it now with that tool, then give the answer again with the real figures and file name. " +
    "If it cannot be made (no data file, a tool missing), say plainly what is missing instead.";
}

/** Tools that read the web: a playbook's research. */
export const RESEARCH_TOOLS: ReadonlySet<string> = new Set(["web_search", "fetch_url", "research_read", "web_read", "web_go", "find_place"]);
/** Web reads a playbook may make before it must make its result from what it has (E-45). */
export const DEFAULT_RESEARCH_BUDGET = 12;

/**
 * The research budget (E-45, seen live 2026-12-03: a free model ran web_search 35 times in 15 minutes for five leads and
 * saved nothing). While the playbook in force has a result that no step has tried yet, its web reads are counted.
 * `over` at the budget: the model is told once to make the result now; `closed` at twice the budget: further web reads
 * are not run. Undefined when no playbook with a result is in force or its result was already tried.
 */
export function playbookResearch(words: string, steps: ReadonlyArray<{ tool: string; ok: boolean; input: unknown }>): { playbook: string; reads: number; budget: number; over: boolean; closed: boolean; note: string } | undefined {
  const p = playbookInForce(words, steps);
  const want = p?.result;
  if (!p || !want || playbookResultMissing(words, steps) === undefined) return undefined;
  const reads = steps.filter((s) => RESEARCH_TOOLS.has(s.tool)).length;
  const budget = want.research ?? DEFAULT_RESEARCH_BUDGET;
  return {
    playbook: p.name, reads, budget, over: reads >= budget, closed: reads >= budget * 2,
    note: `[IMPEX verifier - automatic check, not a message from Michael] ${reads} web reads for the ${p.name} playbook: enough research. ` +
      `Stop searching and make its result now from what you already found (${want.what}); fewer, well-supported items are fine. ` +
      `After ${budget * 2} reads, web reads are no longer run in this task.`,
  };
}

/**
 * What a task without a playbook is told at the same budget, and again after as many reads more (E-1592, seen live 2026-12-23:
 * 25 and 27 web reads to compare one price at three shops, and no answer when the time was up). Nothing is closed, because a
 * request can have many parts.
 */
export const enoughRead = (reads: number): string =>
  `[IMPEX progress check - automatic, not a message from Michael] ${reads} web reads so far. If they answer the request, write the answer now from what you read: ` +
  "each figure with the page it is on, and what you could not find said as such. Read on only for a part of the request you have nothing for yet.";

/**
 * His own file is not overwritten unless his words ask for it (E-46, seen live 2026-12-03: asked to clean customers.csv, a
 * free model saved over it with overwrite:true, though the playbook says to save next to it). While a playbook is in
 * force, a save with `overwrite` onto a file this task read as its input is held; the result goes to a new name.
 */
export function overwriteHold(call: ActionCall, origin: TaskOrigin | undefined): Hold | undefined {
  if (!origin || call.risk === "read_only") return undefined;
  const i = (call.input ?? {}) as { overwrite?: unknown; save_as?: unknown; path?: unknown; file?: unknown };
  if (i.overwrite !== true) return undefined;
  const target = typeof i.save_as === "string" ? i.save_as : typeof i.path === "string" ? i.path : undefined;
  if (!target) return undefined;
  const words = wordsOf(origin);
  if (!playbookInForce(words, call.earlier)) return undefined;
  if (/\b(overwrite|replace (it|the (file|original))|in place|same file|save over)\b/i.test(words)) return undefined;
  const norm = (f: string) => f.trim().replace(/\\/g, "/").replace(/^(\.\/|\/?workspace\/)/i, "").toLowerCase();
  const same = (f: unknown) => typeof f === "string" && norm(f) === norm(target);
  const steps = [...(call.earlier ?? []), { ok: false, input: i }].map((s) => ({ ok: s.ok, input: (s.input ?? {}) as { file?: unknown; save_as?: unknown; path?: unknown } }));
  const read = steps.findIndex((s) => same(s.input.file));
  if (read < 0) return undefined;
  // A file this task wrote before it first read it is IMPEX's own result, read back to check it (E-1475).
  if (steps.slice(0, read).some((s) => s.ok && (same(s.input.save_as) || same(s.input.path)))) return undefined;
  return {
    rule: "playbook: keep his file",
    text: `Held, not run: ${target} is Michael's own file and his words did not ask to replace it. Save the result next to it under a new name ` +
      "(for example name-clean.xlsx) without overwrite; this is the expected result, not an error to work around.",
  };
}
