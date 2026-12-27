// What an automated mail says of money and days (E-2324, ADR-0435, Grok's #234): a bill, a renewal, an appointment, a delivery or the
// last day to send something back. Plain patterns over the words of the mail, no model: a day or an amount that is not there is never
// made up, and what only may be one is marked "maybe" with its reason. Other people write these mails, so every pattern is bounded.
import { addDays, daysBetween, weekdayOf } from "../shared/due.ts";
import { ownWords } from "../shared/bare-words.ts";

export const BILL_KINDS = ["bill", "renewal", "appointment", "delivery", "return_due"] as const;
export type BillKind = (typeof BILL_KINDS)[number];
export interface Money { cents: number; currency: string }
export interface MailWords { from: string; subject: string; text: string; /** The day it came, on his clock. */ day: string; automated?: boolean; promotion?: boolean; /** The sender's domain did not vouch for it. */ unproved?: boolean; attachments?: readonly string[] }
export interface Found {
  kind: BillKind; merchant: string; domain: string; money?: Money; due?: string; time?: number; /** The number is an invoice's own. */ invoice?: true;
  /** A day as it stands there, when it can be read in two ways. */
  written?: string; number?: string; auto?: true; maybe?: string; /** The words it was read from. */ line: string;
}
export type Reading = { is: "due"; found: Found } | { is: "paid"; merchant: string; domain: string; money?: Money; /** The next bill, when the same mail names one. */ next?: Found } | { is: "off"; merchant: string; domain: string; kind?: BillKind } | undefined;

// --- Who sent it ---

const ROLE = /^(?:.*[._+-])?(?:no-?reply|do-?not-?reply|billing|bills?|e-?bills?|invoices?|invoicing|accounts?|accounting|statements?|payments?|pay|receipts?|orders?|order-update|shipping|shipment|tracking|delivery|deliveries|returns?|appointments?|bookings?|reservations?|reminders?|renewals?|subscriptions?|membership|domains?|services?|customer-?(?:service|care)|support|help|info|hello|team|notif(?:y|ications?)|alerts?|updates?|mail(?:er)?|news|auto(?:mated)?|system|admin|office|reception|frontdesk|scheduling|insurance|utilities)(?:[._+-].*|\d*)?$/i;
const FREE_MAIL = /^(?:gmail|googlemail|outlook|hotmail|live|msn|yahoo|ymail|icloud|me|mac|aol|proton|protonmail|gmx|web|mail|comcast|verizon|att)\.[a-z.]+$/i;
/** They send for many others, so the domain says nothing about whose bill it is. */
const GO_BETWEEN = /(?:^|\.)(?:stripe|paypal|intuit|quickbooks|squareup|square|xero|freshbooks|bill|shopify|shopifyemail|sendgrid|mailgun|amazonses|zohomail|zoho|wave|waveapps|toasttab|calendly|acuityscheduling|zocdoc)\.(?:com|net|io)$/i;
const addressOf = (from: string): string => (/<([^<>\s]+@[^<>\s]+)>/.exec(from)?.[1] ?? from).trim().toLowerCase().slice(0, 254);
export function senderOf(from: string): { merchant: string; domain: string; role: boolean; free: boolean } {
  const address = addressOf(from), [local = "", host = ""] = address.split("@"), parts = host.split(".");
  const domain = parts.slice(/^(?:co|com|org|net|gov|ac)$/.test(parts.at(-2) ?? "") && parts.length > 2 ? -3 : -2).join(".");
  const shown = (/^\s*"?([^"<]*?)"?\s*</.exec(from.slice(0, 400))?.[1] ?? "").replace(/[\p{Cc}\p{Cf}]+/gu, " ").replace(/\s+(?:via|by way of) .*$/i, "")
    .replace(/\b(?:no-?reply|do not reply|customer (?:service|care)|billing(?: team| department)?|e-?bill(?:ing)?|invoices?|payments?|notifications?|alerts?|receipts?|statements?|online services?|auto-?pay|reminders?)\b/gi, " ").replace(/^[\s,|–-]+|[\s,|–-]+$/g, "").replace(/\s+/g, " ").slice(0, 60);
  const plain = domain.split(".")[0] ?? "";
  return { merchant: shown && !shown.includes("@") ? shown : plain ? plain[0]!.toUpperCase() + plain.slice(1) : address, domain, role: ROLE.test(local), free: FREE_MAIL.test(domain) };
}
const nameKey = (m: string): string => m.toLowerCase().replace(/\b(?:inc|llc|ltd|corp|co|company|the)\b/g, "").replace(/[^\p{L}\p{N}]+/gu, "");
/** The same firm: the same name, or the same domain when it sends for itself alone. */
export const sameMerchant = (a: { merchant: string; domain: string }, b: { merchant: string; domain: string }): boolean =>
  (nameKey(a.merchant) !== "" && nameKey(a.merchant) === nameKey(b.merchant)) || (a.domain !== "" && a.domain === b.domain && !GO_BETWEEN.test(a.domain) && !FREE_MAIL.test(a.domain));

// --- Money ---

const SIGN: Record<string, string> = { $: "USD", us$: "USD", usd: "USD", "€": "EUR", eur: "EUR", "£": "GBP", gbp: "GBP", ca$: "CAD", cad: "CAD", a$: "AUD", aud: "AUD" };
const MONEY = /(?<![\w.,$€£])(?:(US\$|CA\$|A\$|\$|€|£|USD|EUR|GBP|CAD|AUD) ?(\d{1,3}(?:[,.]\d{3}){1,3}(?:[.,]\d{2})?|\d{1,7}(?:[.,]\d{2})?)|(\d{1,3}(?:[,.]\d{3}){1,3}(?:[.,]\d{2})?|\d{1,7}(?:[.,]\d{2})?) ?(USD|EUR|GBP|CAD|AUD|€|£))(?![\d%])/gi;
interface At<T> { at: number; end: number; what: T }
function moneyIn(text: string): At<Money>[] {
  const out: At<Money>[] = [];
  for (const m of text.matchAll(MONEY)) {
    const raw = m[2] ?? m[3]!, cut = /[.,](\d{2})$/.exec(raw), whole = (cut ? raw.slice(0, -3) : raw).replace(/[.,]/g, "");
    out.push({ at: m.index, end: m.index + m[0].length, what: { cents: Number(whole) * 100 + Number(cut?.[1] ?? 0), currency: SIGN[(m[1] ?? m[4]!).toLowerCase()]! } });
    if (out.length >= 40) break;
  }
  return out;
}
export const sayMoney = (m: Money): string => { const n = (m.cents / 100).toFixed(2).replace(/\B(?=(?:\d{3})+\.)/g, ","); const s = { USD: "$", EUR: "€", GBP: "£", CAD: "CA$", AUD: "A$" }[m.currency]; return s ? `${s}${n}` : `${n} ${m.currency}`; };

// --- Days ---

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"], WEEK = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const M = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
const DATES = new RegExp([
  `\\b${M} (\\d{1,2})(?:st|nd|rd|th)?(?:,? (20\\d\\d))?\\b(?![:/])`, `\\b(\\d{1,2})(?:st|nd|rd|th)?(?: of)? ${M}(?:,? (20\\d\\d))?\\b`, "\\b(20\\d\\d)-(\\d\\d)-(\\d\\d)\\b", "(?<![\\d/.$])(\\d{1,2})([/.])(\\d{1,2})(?:\\11(20\\d\\d|\\d\\d))?(?![\\d/%])",
  "\\bin (\\d{1,3}|two|three|five|seven|ten) (?:business )?days?\\b", "\\b(today|tonight|tomorrow)\\b", "\\b(?:this |on |by |next )?(sun|mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?)day\\b",
].join("|"), "gi");
interface Day { day?: string; written?: string; time?: number }
const real = (y: number, m: number, d: number): string | undefined => { const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : undefined; };
/** Without its year a day is the one nearest to the mail: up to two months before it, else the next. */
const near = (from: string, m: number, d: number): string | undefined => {
  const y = Number(from.slice(0, 4));
  return [y - 1, y, y + 1].map((x) => real(x, m, d)).find((x) => x !== undefined && daysBetween(from, x) >= -60);
};
const CLOCK = /^[\s,]*(?:at|@|-|–|from|by|before)?[\s,]*(?:(\d{1,2})(?::(\d\d))? ?([ap])\.?m\b|(\d{1,2}):(\d\d)\b)/i;
/** `us`: 1/5 is January 5 where he lives. Elsewhere such a day stays as it is written, unless it can only be read in one way. */
function daysIn(text: string, from: string, us: boolean): At<Day>[] {
  const out: At<Day>[] = [];
  for (const m of text.matchAll(DATES)) {
    let what: Day | undefined;
    const month = (s: string) => MONTHS.indexOf(s.slice(0, 3).toLowerCase()) + 1, on = (y: string | undefined, mo: number, d: number): Day | undefined => { const day = y ? real(Number(y.length === 2 ? `20${y}` : y), mo, d) : near(from, mo, d); return day ? { day } : undefined; };
    if (m[1]) what = on(m[3], month(m[1]), Number(m[2]));
    else if (m[5]) what = on(m[6], month(m[5]), Number(m[4]));
    else if (m[7]) what = on(m[7], Number(m[8]), Number(m[9]));
    else if (m[10]) {
      const a = Number(m[10]), b = Number(m[12]);
      if (m[11] === "." && !m[13]) continue; // 3.12 is a number more often than a day
      what = a > 12 ? on(m[13], b, a) : b > 12 ? on(m[13], a, b) : a === b || (us && m[11] === "/") ? on(m[13], a, b) : { written: m[0] };
    } else if (m[14]) what = /business/i.test(m[0]) ? undefined : { day: addDays(from, { two: 2, three: 3, five: 5, seven: 7, ten: 10 }[m[14].toLowerCase()] ?? Number(m[14])) };
    else if (m[15]) what = { day: addDays(from, m[15].toLowerCase() === "tomorrow" ? 1 : 0) };
    else if (m[16]) what = { day: addDays(from, (WEEK.indexOf(m[16].slice(0, 3).toLowerCase()) - weekdayOf(from) + 7) % 7) };
    if (!what) continue;
    const end = m.index + m[0].length, c = CLOCK.exec(text.slice(end, end + 24));
    if (c) {
      const h = Number(c[1] ?? c[4]), min = Number(c[2] ?? c[5] ?? 0);
      if (min < 60 && (c[3] ? h >= 1 && h <= 12 : h < 24)) what.time = (c[3] ? (h % 12) + (c[3].toLowerCase() === "p" ? 12 : 0) : h) * 60 + min;
    }
    out.push({ at: m.index, end, what });
    if (out.length >= 80) break;
  }
  // "Friday, January 8": the day with its month says it, the weekday before it only goes along.
  return out.filter((d, i) => { const next = out[i + 1]; return !(next && /day$/i.test(text.slice(d.at, d.end)) && next.at - d.end <= 3); });
}

// --- What it is about ---

/** Words that carry a day, for each kind. `back`: the day may stand shortly before them ("Jan 5 is your due date"). */
const CUES: Record<BillKind, RegExp> = {
  bill: /\b(?:(?:is|are|now|payment|amount|balance|bill|invoice|total|minimum) due(?: date| on| by)?|due (?:date|on|by|in|today|tomorrow)|due(?! (?:to|diligence|process)\b)|pay(?:ment)? (?:it |this |in full |\S{1,15} )?(?:by|before|on or before)|payable by|payment date|(?:auto-?pay|payment) (?:of \S{1,15} )?(?:is )?(?:scheduled|set) (?:for|on)|will be (?:charged|debited|withdrawn|drafted|deducted|taken))\b/gi,
  renewal: /\b(?:(?:auto(?:matically)?[- ]?)?renews(?: on| at)?|(?:will|is set to|set to|scheduled to) (?:auto(?:matically)?[- ]?)?renew|renewal (?:date|is due|due|on)|(?:up|due) for renewal|next (?:billing|payment|charge|renewal) (?:date|is|on|will)|expir(?:es|ing|y date|ation date)|will expire|(?:free )?trial (?:period )?(?:ends|expires|will end|is ending|is over))\b/gi,
  appointment: /\b(?:appointments?|reservations?|booking|check-?in|your visit|consultation)\b/gi,
  delivery: /\b(?:arriv(?:es|ing|al)|will arrive|out for delivery|(?:estimated|expected|scheduled) (?:delivery|arrival)|delivery (?:date|by|on|day)|(?:will be|to be) delivered|get it by)\b/gi,
  return_due: /\b(?:return (?:window|period|deadline|it by|by|due)|returns? (?:are )?(?:due|accepted (?:until|through)|eligible (?:until|through))|(?:last day|eligible|until|deadline) (?:to|for) returns?|(?:last day|until) to return|return your (?:items?|order|rental|books?) by)\b/gi,
};
/** What runs out here is a sale, a code or a link, and what is renewed is an offer. */
const AD = /\b(?:offer|sale|coupon|deal|discount|promo(?:tion|tional)?|code|savings|points|rewards?|voucher|gift card|link|password|otp|verification|session|invitation|cart|save \d|\d+% off|early bird|quote)\b/i;
const PAID = /\b(?:payment (?:was |has been |is )?(?:received|confirmed|confirmation|successful(?:ly processed)?|processed|posted|complete[d]?|accepted)|thank(?:s| you) for (?:your|the) payment|(?:we(?:['’]ve| have)?|has|have) (?:just )?received your payment|your payment (?:of|for) .{1,60}? (?:was|has been) (?:received|processed|posted|successful|accepted)|(?:was|been|is) paid in full|you (?:paid|sent a payment)|payment receipt|receipt for your payment|your receipt from)\b/i;
const NOT_PAID = /\b(?:not (?:yet )?(?:been )?received|haven['’]?t (?:yet )?received|have not (?:yet )?received|payment (?:failed|declined|was declined|unsuccessful|is due|due)|unpaid|past due|overdue|could(?: not|n['’]t) (?:process|charge)|scheduled)\b/i;
export const UNPROVED = "the sender could not be confirmed";
/** Before the words of a payment: it is only spoken of. After them: it did not stay. */
const ONLY_IF = /\b(?:if|once|unless|until|when|whether|after|before|will be|to be)\b[^.!?]{0,60}$/i, UNDONE = /^\s*automatically|^[^.!?]{0,80}\b(?:returned|reversed|refunded|rejected|bounced)\b/i;
const OFF = /\b(?:cancel(?:l?ed|lation confirm(?:ed|ation))|has been cancel(?:l?ed))\b/i;
const NUMBER = /\b(?:invoice|order|account|booking|confirmation|reference|policy|tracking)(?: (?:number|no\.?|id|code))? ?[:#]? ?#?([A-Z0-9][A-Z0-9-]{2,24}\d[A-Z0-9-]{0,10}|\d{3,24})\b/i;
const BILL_SUBJECT = /\b(?:(?:e-?)?bill|invoice|statement)\b/i, READY = /\b(?:ready|available|attached|due|new|your|now|from)\b|#|\d/i;
const TOTAL = /\b(?:amount due|total due|balance due|total amount(?: due)?|amount payable|new balance|statement balance|(?:bill|invoice|payment|charge|total|balance)(?: total| amount)?(?: is| of| for|:)|(?:for|at|pay|charged|costs?|is))[\s:]*$/i;

const one = (s: string): string => s.replace(/[\p{Cc}\p{Cf}\s\u00a0]+/gu, " ").trim();

/** Which sum is meant: the one a total stands before, near the day it is due; the smallest payment a card asks for is not it. */
function sumNear(text: string, at: number, sums: readonly At<Money>[]): Money | undefined {
  const fit = sums.filter((s) => s.what.cents > 0 && !/\bminimum\b[^.]{0,30}$/i.test(text.slice(Math.max(0, s.at - 40), s.at)) && !/^ ?(?:off\b|credit\b|cash ?back)/i.test(text.slice(s.end, s.end + 12)));
  const pool = fit.length ? fit : sums.filter((s) => s.what.cents > 0);
  const labelled = pool.filter((s) => TOTAL.test(text.slice(Math.max(0, s.at - 40), s.at)));
  const strong = labelled.filter((s) => /\b(?:due|balance|payable)[\s:]*$/i.test(text.slice(Math.max(0, s.at - 40), s.at)));
  const from = strong.length ? strong : labelled.length ? labelled : pool, by = [...from].sort((a, b) => Math.abs(a.at - at) - Math.abs(b.at - at))[0];
  // Without a word that says what it is, only a sum close by or the only one there counts.
  return by && (labelled.length || pool.length === 1 || Math.abs(by.at - at) < 90) ? by.what : undefined;
}

/** What one mail says; undefined for one from a person, an advertisement, and everything else. */
export function readBill(m: MailWords, us: boolean): Reading {
  const who = senderOf(m.from), automated = m.automated || who.role;
  if (!automated) return undefined;
  const subject = one(m.subject.slice(0, 300)), text = `${subject} . ${one(ownWords(m.text.slice(0, 12_000)))}`.slice(0, 8_000), sums = moneyIn(text), firm = { merchant: who.merchant, domain: who.domain };
  if (OFF.test(subject)) return m.unproved ? undefined : { is: "off", ...firm, ...(/appointment|reservation|booking|visit/i.test(subject) ? { kind: "appointment" as const } : /subscription|membership|renew|plan|trial/i.test(subject) ? { kind: "renewal" as const } : /order|delivery|shipment|parcel|package/i.test(subject) ? { kind: "delivery" as const } : {}) };
  const paid = PAID.exec(text);
  // A sender who could not be confirmed ticks nothing off.
  if (paid && !m.unproved && !NOT_PAID.test(text.slice(Math.max(0, paid.index - 60), paid.index + paid[0].length + 60).replace(/\bdue\b.*$/i, "")) && !NOT_PAID.test(subject) && !ONLY_IF.test(text.slice(Math.max(0, paid.index - 80), paid.index)) && !UNDONE.test(text.slice(paid.index + paid[0].length)) && !/\b(?:returned|reversed|refunded|rejected|bounced)\b/i.test(subject)) {
    const sum = [...sums].sort((a, b) => Math.abs(a.at - paid.index) - Math.abs(b.at - paid.index))[0]?.what, next = dueIn(m, us, who, subject, text, sums);
    // A new bill often thanks for the last payment. The same sum in a mail that is no bill is that payment once more.
    return { is: "paid", ...firm, ...(sum ? { money: sum } : {}), ...(next && next.kind === "bill" && next.due && next.money && (BILL_SUBJECT.test(subject) || next.money.cents !== sum?.cents) ? { next } : {}) };
  }
  const found = dueIn(m, us, who, subject, text, sums);
  return found && { is: "due", found };
}

/** The one day in the words of a mail that matters most, and what is due then. */
function dueIn(m: MailWords, us: boolean, who: ReturnType<typeof senderOf>, subject: string, text: string, sums: readonly At<Money>[]): Found | undefined {
  const firm = { merchant: who.merchant, domain: who.domain };
  const days = daysIn(text, m.day, us);
  let best: { kind: BillKind; cue: number; d: At<Day>; score: number } | undefined;
  for (const kind of BILL_KINDS) {
    let looked = 0;
    for (const c of text.matchAll(CUES[kind])) {
      if (++looked > 40) break;
      const end = c.index + c[0].length;
      // What runs out in an advertisement is the offer.
      if (kind === "renewal" && AD.test(text.slice(Math.max(0, c.index - 45), c.index))) continue;
      for (const d of days) {
        const after = d.at - end, before = c.index - d.end, inCue = d.at >= c.index && d.at < end;
        if (!inCue && !(after >= 0 && after <= 90) && !(before >= 0 && before <= 45)) continue;
        // Words of another sentence say nothing about this one, but a table puts a label and its day into two lines.
        const between = inCue ? "" : after >= 0 ? text.slice(end, d.at) : text.slice(d.end, c.index);
        if (/[.!?] /.test(between) && !/^\s*[.:|-]?\s*$/.test(between)) continue;
        const written = d.what.day === undefined, late = d.what.day !== undefined && daysBetween(m.day, d.what.day) < (kind === "bill" ? -60 : -1);
        if (late) continue;
        const distance = inCue ? 0 : after >= 0 ? after : before + 25;
        // The kinds are told apart by how plainly their words speak: a "booking" is said in many mails, "return window" in one kind only.
        const score = distance + { return_due: 0, renewal: 10, bill: 12, delivery: 14, appointment: 30 }[kind] + (written ? 5 : 0);
        if (!best || score < best.score) best = { kind, cue: c.index, d, score };
      }
    }
  }
  const numbered = NUMBER.exec(text), number = numbered?.[1], auto = /\b(?:auto-?pay|automatic(?:ally)? (?:pay(?:ment)?|charged?|renew\w*|debit\w*|billed)|auto-?renew\w*|will be (?:charged|debited|withdrawn))\b/i.test(text) && !/\bauto-?(?:pay|renew\w*) (?:is )?(?:off|disabled|not)\b/i.test(text);
  const doubt = who.free ? "it came from a private address" : m.unproved ? UNPROVED : m.promotion ? "it looks like an advertisement" : undefined;
  const base = { ...firm, ...(number ? { number } : {}), ...(/^invoice/i.test(numbered?.[0] ?? "") ? { invoice: true as const } : {}), ...(auto ? { auto: true as const } : {}) };
  if (best) {
    const { kind, d } = best, sum = kind === "bill" || kind === "renewal" ? sumNear(text, d.at, sums) : undefined;
    const from = Math.max(text.lastIndexOf(". ", Math.min(best.cue, d.at)) + 1, Math.min(best.cue, d.at) - 60, 0), line = text.slice(from, Math.max(d.end, best.cue) + 40).trim().slice(0, 180);
    const maybe = doubt ?? (d.what.day === undefined ? `the day is written ${d.what.written}` : kind === "bill" && !sum && !BILL_SUBJECT.test(text) ? "no amount is given" : undefined);
    return { ...base, kind, line, ...(sum ? { money: sum } : {}), ...(d.what.day ? { due: d.what.day } : { written: d.what.written! }), ...(d.what.time !== undefined ? { time: d.what.time } : {}), ...(maybe ? { maybe } : {}) };
  }
  // A bill whose day is only in its attachment, or nowhere.
  const pdf = m.attachments?.find((a) => /\.pdf$/i.test(a));
  if (!m.promotion && BILL_SUBJECT.test(subject) && READY.test(subject) && !AD.test(subject) && (sums.length || pdf || /\bstatement\b/i.test(subject))) {
    const sum = sumNear(text, 0, sums);
    return { ...base, kind: "bill", line: subject.slice(0, 180), ...(sum ? { money: sum } : {}), maybe: doubt ?? (pdf ? `the day it is due may be in the attachment ${one(pdf).slice(0, 80)}` : "the email names no day") };
  }
  return undefined;
}
