// A mail that goes out later (GitHub 332, E-2229): frozen when he orders it, kept in the schedule like a reminder, and sent by code at
// its time, without a model. This file holds what is kept, when it is due, and the words that tell a mail for later from one for now.
import { momentSaid } from "../shared/due.ts";
import { localWhen, localZone } from "../shared/local-time.ts";
import { NotAttempted } from "../tools/outcome.ts";
import type { MailAccounts } from "./accounts.ts";
import type { OutgoingMail } from "./gmail.ts";
import { mailKey, UNCLEAR_FOR_MS, type SentLedger } from "./sent-ledger.ts";

/** Exactly what goes out, and from where. `address`: the mailbox it was ordered for; no other one sends it. */
export interface LaterMail { address: string; mail: OutgoingMail; resend?: true }
/** What became of it at its time. `held`: a rule of his stands against it now. `off`: he called it off or moved it while it was being made ready. */
export type LaterResult = { state: "sent" | "held" | "off"; text: string };
/** `ordered`: when he ordered it. `look`: only find out whether it went; undefined when it did not. `still`: whether it is to go now, asked last of all. */
export interface LaterRun { ordered: number; signal: AbortSignal; look?: boolean; still?: () => boolean }

export const laterLabel = (m: LaterMail): string => `Email to ${m.mail.to}, "${m.mail.subject}"`;

/** `at` of a mail that is not for later. */
export const isNow = (at: string): boolean => /^\s*(?:now|immediately|right away)?\s*$/i.test(at);
const YEAR = 366 * 86_400_000;
/** "2027-01-08T08:00", "tomorrow morning", "Monday" (then nine o'clock); undefined for a mail that goes now. */
export function laterThan(at: string | undefined, now: number): number | undefined {
  if (at === undefined || isNow(at)) return undefined;
  const said = at.trim(), zone = localZone(), when = momentSaid(said, now, zone, { minutes: 9 * 60 });
  if (when === undefined) throw new NotAttempted(`Not sent and not scheduled: "${said.slice(0, 60)}" is no time I can read. Use his local time, like 2027-01-08T08:00.`);
  if (when <= now) throw new NotAttempted(`Not sent and not scheduled: ${localWhen(when, zone)} is over, it is now ${localWhen(now, zone)}. Ask him whether it should go now.`);
  if (when > now + YEAR) throw new NotAttempted("Not sent and not scheduled: at most a year ahead.");
  return when;
}

// --- Does his order name a time for the mail itself? ---

const DAY = "(?:mon|tues|wednes|thurs|fri|satur|sun)day", PART = "(?:morning|afternoon|evening|night)", CLOCK = String.raw`(?:\d{1,2}(?::\d\d)? ?[ap]\.?m\b|noon|midday|midnight)`;
const HOUR = "(?:(?:half|quarter) (?:past|to) )?(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?: (?:thirty|fifteen|forty.five|o.?clock))?";
const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
const SPAN = "(?:an?|half an|\\d{1,3}|two|three|four|five|six|ten|twenty|thirty|a few|a couple(?: of)?) (?:min(?:ute)?s?|h(?:ou)?rs?|days?|weeks?|months?)";
/** Nothing stands behind it that it belongs to: "the Tuesday report", "the 8 am slot". */
const ENDS = String.raw`(?=\s*(?:$|[,;:)]|(?:at|around|on|and|so|with|then|to|please|instead|first|sharp|tomorrow|${DAY}|${PART}|${CLOCK})\b))`;
const WHEN = [
  "tom+or+ow|tmrw?|tmw|2mor+ow?|tonight|later(?! than)|first thing|eod|in a (?:bit|while)", `(?:on|this|next|every) (?:${DAY}|(?:mon|tue|wed|thu|fri|sat|sun)s?\\b)`,
  "(?:next|every) (?:week|weekend|month|day|weekday|morning|evening)", "(?:this|over the|on the) weekend", `(?:in the|this) ${PART}`, `(?:${DAY}|(?:mon|tues?|wed|thurs?|fri|sat|sun) (?=${PART}|at ))${ENDS}`,
  `(?:at|around|not before|not until) (?:about |around )?(?:${CLOCK}|\\d{1,2}(?::\\d\\d)?(?! ?(?:%|percent|dollars|euros))|${HOUR}${ENDS})`, `${CLOCK}${ENDS}`,
  `(?:on )?(?:${MONTH} \\d{1,2}(?:st|nd|rd|th)?|\\d{1,2}(?:st|nd|rd|th)? (?:of )?${MONTH}|\\d{1,2}/\\d{1,2}(?:/\\d{2,4})?)${ENDS}`, "on the \\d{1,2}(?:st|nd|rd|th)",
  `in ${SPAN}|${SPAN} from (?:now|today)`, "(?:at |the )*end of (?:the )?(?:day|week|month|business)", `after (?:lunch|dinner|breakfast|work|hours|school|${CLOCK}|\\d{1,2}\\b)`,
].join("|");
/** A time in the order. "The agenda for tomorrow", "the notes from Monday", "by Friday" and "Monday's numbers" are none. */
const TIME = new RegExp(`(?<!\\b(?:for|of|from|about|until|till|by|to|since|last|than|between|before|the) (?:the )?)\\b(?:${WHEN})\\b(?!['’]s\\b)`, "i");
/** Any time: before the order ("wait until 8, then ..."), alone ("Tomorrow at 8.") and in "schedule a mail for Friday". */
const ANY = new RegExp(`\\b(?:${WHEN}|(?:until|till) (?:${CLOCK}|\\d{1,2}(?::\\d\\d)?))\\b(?!['’]s\\b)`, "gi");
/** Where the mail's own words begin: a time behind it may be what the mail is about. */
const ITS_WORDS = new RegExp([
  "[\"“”]|:(?!\\d)", "\\b(?:that|about|saying|says|to say|and say|say|asking|ask|telling|tell|if|whether|because|regarding|re|wishing|thanking)\\b",
  "\\bto (?:let|remind|confirm|invite|thank|schedule|book|arrange|plan|move|cancel|change|meet|discuss|join|come|see|pick|bring|get|call|ask|wish|explain|order|pay|sign|check|help|wait|take|give|make|be|review)\\b",
  "\\b(?:is|are|was|were|will|has|have|needs?|wants?|due|I|we|he|she|they|(?:I|we|he|she|they|you|it|there|here|what|who)['’](?:m|s|re|ll|ve|d))\\b",
].join("|"), "i");
const TOLD = new RegExp(`${ITS_WORDS.source}|\\bto\\b`, "i"); // "tell her to bring it on Friday"
const MAILS = /\b(?:send|e-?mail|mail|forward|reply|respond|write|answer|schedule|queue)\b/i;
const SEND_IT = /^\W*(?:(?:and|but|please|now|also)\s+)*(?:send|schedule|e-?mail|mail) (?:it|this|that|them)\b/i;
const AROUND_IT = /\b(?:and|but|then|please|pls|ok|okay|yes|yep|sure|no|not|now|do|don['’]t|it|this|that|should|go|goes|out|send|make|only|just|hold|off|wait|until|till|before|after|for|at|on|by|around|about|sometime|thanks|thank you|instead|sharp)\b|[^\p{L}\d]+/giu;

/**
 * His order names a time: "email Dana the agenda tomorrow at 8", "tomorrow morning, send it to Bob". Whether the mail goes then or only
 * speaks of it, the model has to say (`at`), since a mail that went too early never comes back.
 */
export function namesATime(words: string): string | undefined {
  // Of a long dictated mail its beginning, and its end: "... send it tomorrow at 8".
  const text = (words.length > 1_300 ? `${words.slice(0, 1_000)}\n${words.slice(-300).replace(/^[^.!?\n]*[.!?\n]+/, "")}` : words).replace(/\b(?:can|could|would|will) you\b/gi, " "), mails = MAILS.test(text);
  let dictates = false; // after a colon or a quotation mark all is the mail's text, but for "send it tomorrow"
  for (const sentence of text.split(/[.!?\n]+(?=\s|$)/)) {
    let its = dictates;
    for (const part of sentence.split(/[,;]|\bthen\b/i)) {
      if (its && !SEND_IT.test(part)) continue;
      const verb = MAILS.exec(part);
      if (!verb && mails) {
        const alone = part.match(ANY);
        if (alone && part.replace(ANY, " ").replace(AROUND_IT, "") === "") return alone[0];
        continue;
      }
      // His word for it may be another one ("tell Bob tomorrow at 8 that ...", "yes, at 5"): a mail is what it became.
      const tells = verb ? null : /^\W*(?:tell|ask|let|remind|invite)\b/i.exec(part), head = part.slice(0, verb?.index ?? 0);
      const rest = part.slice(verb ? verb.index + verb[0].length : tells?.[0].length ?? 0).replace(/^\s*(?:it|this|that|them)\b/i, " "), end = (tells ? TOLD : ITS_WORDS).exec(rest), order = rest.slice(0, end?.index);
      const time = TIME.exec(order) ?? (/^(?:schedule|queue)$/i.test(verb?.[0] ?? "") ? order.match(ANY) : null) ?? (ITS_WORDS.test(head) ? null : head.match(ANY));
      if (time) return time[0];
      if (end) { its = true; dictates ||= /["“:]/.test(end[0]); }
    }
  }
  return undefined;
}

export interface Delivery { accounts: MailAccounts; ledger: SentLedger; /** His rules as they are now: why this mail may not go. */ held?: (m: LaterMail) => string | undefined; now: () => number }

/** Sends it at its time, at most once: the ledger says "sending" before it goes, and after a crash the SENT folder says whether it went. */
export async function deliverLater(m: LaterMail, d: Delivery, o: LaterRun): Promise<LaterResult | undefined> {
  const { mail } = m, key = mailKey({ from: m.address, to: mail.to, ...(mail.cc ? { cc: mail.cc } : {}), subject: mail.subject, body: mail.body, ...(mail.replyTo ? { thread: mail.replyTo.threadId } : {}) });
  const went: LaterResult = { state: "sent", text: `Sent: ${laterLabel(m)}, from ${m.address}.` };
  const prior = d.ledger.get(key);
  if (prior?.state === "sent" && Date.parse(prior.at) >= o.ordered) return { ...went, text: `${went.text} It went out ${localWhen(Date.parse(prior.at), localZone())} already.` };
  if (o.look && prior?.state !== "sending") return undefined;
  const { account } = await d.accounts.resolve({ account: m.address, purpose: "send" }, o.signal);
  if (prior?.state === "sending") {
    const first = (mail.to.toLowerCase().match(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/) ?? [""])[0];
    const found = await account.client.listIds(`in:sent to:${first} after:${Math.floor(Date.parse(prior.at) / 1000) - 120} subject:"${mail.subject.replace(/["\\]/g, "").slice(0, 100)}"`, 1, o.signal);
    if (found.length) { d.ledger.sent(key, found[0]!); return went; }
    if (d.now() - Date.parse(prior.at) < UNCLEAR_FOR_MS) throw new Error("Whether an earlier try went out is not known yet.");
    d.ledger.drop(key);
  }
  if (o.look) return undefined;
  const why = d.held?.(m);
  if (why) return { state: "held", text: why };
  const from = await d.accounts.verify(account, o.signal);
  if (from !== m.address) throw new Error(`Refused: that account now opens ${from}, not ${m.address}.`);
  if (o.still && !o.still()) return { state: "off", text: "" };
  d.ledger.begin(key);
  try {
    d.ledger.sent(key, (await account.client.send(mail, o.signal)).id);
  } catch (e) {
    if (REFUSED.test(e instanceof Error ? e.message : String(e))) d.ledger.drop(key); // nothing went out
    throw e;
  }
  return went;
}
const REFUSED = /failed: HTTP 4\d\d\b/;
/** Trying again helps against a busy or unreachable Gmail, not against a refusal. */
export const worthAnotherTry = (e: unknown): boolean => { const why = e instanceof Error ? e.message : String(e); return !/^Refused\b|invalid_grant/.test(why) && (!REFUSED.test(why) || /HTTP 4(?:08|29)\b/.test(why)); };
