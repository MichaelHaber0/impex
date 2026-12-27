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
/** What became of it at its time. `held`: a rule of his stands against it now. */
export type LaterResult = { state: "sent" | "held"; text: string };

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

/** Where the mail's own words begin: a time behind it may be what the mail is about. */
const ITS_WORDS = /["“:]|\b(?:that|about|saying|to say|and say|say|asking|ask|telling|tell|if|whether|because|regarding|re|to (?:let|remind|confirm|invite))\b/i;
const MAILS = /\b(?:send|e-?mail|mail|forward|reply|respond|write)\b/i;
const DAY = "(?:mon|tues|wednes|thurs|fri|satur|sun)day";
const TIME = new RegExp(String.raw`(?<!\b(?:for|of|from|about|until|by|to|since) (?:the )?)\b(?:tomorrow|tonight|later(?! than)|(?:on|this|next) (?:${DAY}|week|weekend)|in the (?:morning|afternoon|evening)|at (?:\d{1,2}(?::\d\d)? ?(?:[ap]\.?m\b)?|noon|midnight)|in (?:an?|half an|\d{1,3}|two|three|a few) (?:minutes?|mins?|hours?|days?|weeks?))\b`, "i");
/**
 * His order names a time: "email Dana the agenda tomorrow at 8", "tomorrow morning, send it to Bob". Whether the mail goes then or only
 * speaks of it, the model has to say (`at`), since a mail that went too early never comes back.
 */
export function namesATime(words: string): string | undefined {
  const order = words.slice(0, 1_000).split(/[.!?\n]+(?=\s|$)/).find((s) => MAILS.test(s));
  if (!order) return undefined;
  const verb = MAILS.exec(order)!, head = order.slice(0, verb.index), rest = order.slice(verb.index + verb[0].length), end = ITS_WORDS.exec(rest)?.index ?? rest.length;
  return (TIME.exec(rest.slice(0, end)) ?? TIME.exec(head))?.[0];
}

export interface Delivery { accounts: MailAccounts; ledger: SentLedger; /** His rules as they are now: why this mail may not go. */ held?: (m: LaterMail) => string | undefined; now: () => number }

/**
 * Sends it at its time, at most once: the ledger says "sending" before it goes, and after a crash the SENT folder says whether it went.
 * `ordered`: when he ordered it. `look`: only find out whether it went; undefined when it did not.
 */
export async function deliverLater(m: LaterMail, d: Delivery, o: { ordered: number; signal: AbortSignal; look?: boolean }): Promise<LaterResult | undefined> {
  const { mail } = m, key = mailKey({ from: m.address, to: mail.to, ...(mail.cc ? { cc: mail.cc } : {}), subject: mail.subject, body: mail.body, ...(mail.replyTo ? { thread: mail.replyTo.threadId } : {}) });
  const went: LaterResult = { state: "sent", text: `Sent: ${laterLabel(m)}, from ${m.address}.` };
  const prior = d.ledger.get(key);
  if (prior?.state === "sent" && Date.parse(prior.at) >= o.ordered) return went;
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
