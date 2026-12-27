// Reading Michael's own message for standing rules (ADR-0090). Plain code, run before any model sees the message, so a
// rule he texts is saved even when the model is a small free one that would only have said "OK". Only clear cases are
// handled here; anything else is left to the rule tools, which check his words the same way.
import { ACTIONS, isActive, type Directive, type DirectiveAction, type DirectiveStore } from "./store.ts";
import { ownerName } from "../shared/owner.ts";

/** He forbids something. "Never mind" takes back one request and forbids nothing (E-2213). */
export const FORBIDS = /\b(?:don'?t|dont|do not|never(?![ -]*mind\b)|stop|no more|hold off|quit|pause|not allowed to|must not|mustn'?t|no (?:bulk |cold |mass )?(?:e-?mails?|e-?mailing|texts?|texting|messages?|sms|posts?|posting|spending|purchases?|outreach|campaigns?))\b/i;
/** ...and means it to last: one-off instructions ("don't email Bob that") are not rules. */
const STANDING = /\b(?:until (?:i|you hear|further notice|i'?ve|we)\b|until (?:tomorrow|tonight|next week|next month|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b|for (?:now|the time being|\d+ (?:days?|weeks?))\b|from now on|going forward|anymore|any more|no more|never(?![ -]*mind\b)|hold off|until (?:it'?s|everything is) (?:ready|fixed|done))/i;
/** He allows it again, naming what. */
const PERMITS = /\b(?:you can|you may|go ahead|ok(?:ay)? to|allowed to|resume|start (?:\w+ing )?again|restart|unpause|carry on|turn (?:\w+ )?back on)\b/i;
/** He ends a rule by calling it one. */
const ENDS = /\b(?:lift|cancel|remove|drop|delete|end|forget|undo|scrap)\b/i;
const RULE_WORD = /\b(?:rules?|directives?|instructions?|restrictions?|bans?|block|hold)\b/i;

const WORDS: Array<[DirectiveAction, RegExp]> = [
  ["bulk_email", /\b(?:bulk|mass|cold|outreach|campaigns?|blasts?|newsletters?)\b/i],
  ["email", /\b(?:e-?mails?|e-?mailing|mail(?:ing|s)?)\b/i],
  ["messages", /\b(?:texts?|texting|sms|whatsapps?|dms?|messag(?:es?|ing))\b/i],
  ["posting", /\b(?:post(?:s|ing)?|publish(?:ing)?|tweet(?:s|ing)?)\b/i],
  ["spending", /\b(?:spend(?:ing)?|buy(?:ing)?|purchas\w*|pay(?:ing|ments?)?|charg(?:e|ing)|orders?)\b/i],
  ["deleting", /\b(?:delet\w*|remov(?:e|ing)|trash(?:ing)?|wip(?:e|ing))\b/i],
];

// What he dictates to somebody is no rule for IMPEX (E-2026): 'tell him "don't send anything until Monday"', "tell Jane not to email anyone until
// Friday", "email Bob that we don't ship until Monday". A rule too many is lifted with one message, a rule missed lets something out: so only
// words to somebody who is surely not IMPEX count as dictated (a name with a capital, an address, him, my brother), and only up to the next thought.
const NOT_FORBIDDEN = "(?<!\\b(?:don['’]?t|do not|not|never|or|nor|to|stop|the|this|that|your|any|each|every|no|have to|gonna|will|must) )";
const TELL = "(?:tell|ask|remind|inform|warn)";
const NO_NAME = "(?:Me|You|Yourself|Us|No|Any|Every|Some|All|Impex|Yes|Never|First|Before|Also|The|My|Our|Your|This|That|Systems?|Schedulers?|Bots?|Agents?|Jobs?|Assistants?|Threads?|Campaigns?|Newsletters?|Computer|App|Server|Messages?|Customers?|Clients?|People|If|When|Until|Don|Do|Not|Stop|It|Outreach|Sales|Marketing|Support|Billing|Claude|Codex|Gmail|Outlook|Hermes|Groq|Gemini|Siri|Everything)(?:one|body|thing)?";
const NAME = `(?-i:(?!${NO_NAME}\\b)[A-Z][a-z][\\w'’-]{0,40}(?: (?!${NO_NAME}\\b)[A-Z][a-z][\\w'’-]{0,40})?)`;
const KIN = "(?:my|our|the) (?:brother|sister|mom|mum|mother|dad|father|wife|husband|partner|son|daughter|cousin|uncle|aunt|friend|boss|lawyer|accountant|landlord|tenant|neighbou?r|team|staff|manager|plumber|contractor|client|customer|supplier)";
const TO_WHOM = `(?:to )?(?:him|her|[\\w.%+-]{1,60}@[\\w.-]{1,60}|${KIN}|${NAME})`;
const DICTATED_END = "(?=[.!?;,:(&\\n]|$| [-–—] | (?:and|but|then|so|also|plus|because|no (?:more )?(?:e-?mails?|texts?|messages?|posts?|orders?|payments?)|(?<!\\b(?:I|we|he|she|they|it|to) )(?:don['’]?t|do not|never|stop|pause|hold off)|please|you can|you may)\\b)";
const DICTATED = [
  new RegExp(`${NOT_FORBIDDEN}\\b(?:${TELL}|say|write|e-?mail|text|message|reply|send) ${TO_WHOM}(?: (?:that|saying|this))?[:,]? ?["“][^"“”\\n]{1,400}["”]`, "gi"),
  new RegExp(`${NOT_FORBIDDEN}\\b${TELL} ${TO_WHOM} (?:that|to|not|don['’]?t|do not|never|no|stop|hold|we|I)\\b[^.!?;,:(&\\n]*?${DICTATED_END}`, "gi"),
  new RegExp(`${NOT_FORBIDDEN}\\b(?:e-?mail|text|message|write|let) ${TO_WHOM} (?:know )?that (?:I|we|he|she|they|it|the|our|my)\\b[^.!?;,:(&\\n]*?${DICTATED_END}`, "gi"),
];
const toBusiness = (part: string, businesses: readonly string[]): boolean => businesses.some((b) => new RegExp(`^\\S+ (?:to )?${b.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(part));
/** "Tell Saunders to resume emails" and nothing else in the message: only words on this list, so no "don't", no "why would I", no person of that name, no later day. */
const RESUMES = String.raw`(resume|restart|start(?= .*\bagain\b))((?: (?:sending|e-?mails?|e-?mailing|mails?|mailing|texts?|texting|messages?|messaging|posts?|posting|outreach|campaigns?|newsletters?|orders?|and|to|with|for|the|its|their|his|her|all|customers?|clients?|people|leads?|everyone|everybody|again|now|please)){1,12})`;
const resumedFor = (said: string, business: string): string | undefined => {
  const m = new RegExp(`^\\W*(?:(?:ok(?:ay)?|yes|yeah|please|now|hey|hi|impex)\\b[\\s,.!]*)*(?:tell|ask) ${business.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} to (?:please )?${RESUMES}(?:, please)?[\\s.!]*$`, "i").exec(said);
  return m ? `resume${m[2]} for ${business}` : undefined;
};
const without = (text: string, dictated: RegExp, businesses: readonly string[]): string => text.replace(dictated, (part) => (toBusiness(part, businesses) ? part : " "));
/** His message without what he dictates in it. Words to one of his businesses are for IMPEX, which does its mail: "Tell Saunders to stop emailing customers until I say so". */
export const saidToImpex = (text: string, businesses: readonly string[] = []): string =>
  DICTATED.reduce((t, re) => without(t, re, businesses), text);
/** For lifting a rule the doubt goes the other way: whatever may be said to somebody ("tell bob you can email me again") lifts nothing. */
const MAYBE_DICTATED = /\b(?:tell|ask|remind|inform|let|e-?mail|text|message|write(?: to)?) (?!me\b|us\b|you\b)[\w@.'’+-]{1,60}(?: [\w'’-]{1,40})?[,;–—-]? ?(?:\b(?:know|that|to|you|he|she|they)\b|["“'‘:])[^.!?;\n]*?(?=[.!?;\n]|$| (?:and|so) you (?:can|may)\b)/gi;

/** The actions his words name. "Bulk email" is bulk email, not all email. */
export function actionsIn(text: string): DirectiveAction[] {
  const found = WORDS.filter(([, re]) => re.test(text)).map(([a]) => a);
  return found.includes("bulk_email") ? found.filter((a) => a !== "email") : found;
}

export function businessIn(text: string, known: readonly string[]): string | undefined {
  const t = text.toLowerCase();
  return known.find((b) => t.includes(b.toLowerCase()))?.toLowerCase();
}

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
/** When it ends: undefined = until he says so (or nothing he said gives a time); local midnight of the day named. */
export function untilIn(text: string, now: number): string | undefined {
  const t = text.toLowerCase();
  const midnight = (days: number) => {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() + days);
    return d.toISOString();
  };
  if (/\buntil tomorrow\b/.test(t)) return midnight(1);
  if (/\buntil next week\b/.test(t)) return midnight(7 - new Date(now).getDay() + 1); // next Monday
  const wd = /\buntil (sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/.exec(t);
  if (wd) return midnight(((WEEKDAYS.indexOf(wd[1]!) - new Date(now).getDay() + 7) % 7) || 7);
  const n = /\bfor (\d+) (day|week)s?\b/.exec(t);
  if (n) return new Date(now + Number(n[1]) * (n[2] === "week" ? 7 : 1) * 86_400_000).toISOString();
  return undefined;
}

/** His words name this rule: its number, or (for permits) what it covers. */
export function namesRule(text: string, d: Directive): boolean {
  if (new RegExp(`(?:#|\\brules? |\\bnumber |\\bno\\.? ?)${d.n}\\b`, "i").test(text)) return true;
  const t = text.toLowerCase();
  if (d.business && !t.includes(d.business)) return false;
  const named = new Set(actionsIn(text));
  const covers = d.actions.some((a) => named.has(a) || (a === "bulk_email" && named.has("email")) || (a === "email" && named.has("bulk_email")));
  return covers || Boolean(d.business && RULE_WORD.test(text)) || (d.tools ?? []).some((x) => t.includes(x));
}

/** Can these words lift that rule? Read by plain code from Michael's own message only. */
export function liftsRule(said: string, d: Directive): boolean {
  const text = (d.business && resumedFor(said, d.business)) || saidToImpex(said).replace(MAYBE_DICTATED, " ");
  // A message that also forbids something for good is a new or changed rule ("you can email them, but no bulk email until
  // I say so"): not read as a lift; rule_set with replaces changes the rule instead.
  if (FORBIDS.test(text) && STANDING.test(text)) return false;
  return (PERMITS.test(text) || (ENDS.test(text) && RULE_WORD.test(text))) && namesRule(text, d);
}

/** "You can email again, but not for Saunders": the business he names is the one that stays shut. */
const NOT_FOR_IT = /\b(?:not|never|no|except|excluding|without|besides|other than|apart from|rather than|instead|but(?! (?:only|just)\b))\b|n['’]t\b|\b(?:dont|cant)\b/i;
/**
 * What his words open of this rule: all of it, or, when they name a business and the rule is about everything, those businesses only (E-2029:
 * "resume emails for Saunders" had let mail to everybody out). Undefined: nothing, also when the business is what he leaves out.
 */
export function opens(said: string, d: Directive, businesses: readonly string[]): "all" | string[] | undefined {
  if (d.business) return liftsRule(said, d) ? "all" : undefined;
  const ordered = businesses.filter((b) => namesRule(resumedFor(said, b) ?? "", d));
  if (ordered.length) return ordered;
  if (!liftsRule(said, d)) return undefined;
  const text = saidToImpex(said).replace(MAYBE_DICTATED, " ");
  const named = businesses.filter((b) => new RegExp(`(?<![\\w])${b.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w])`, "i").test(text));
  return !named.length ? "all" : NOT_FOR_IT.test(text) ? undefined : named;
}

/** Do these words set a rule (the tool's check: he forbade something, about this business if one is named)? */
export function setsRule(text: string, business?: string): boolean {
  return FORBIDS.test(saidToImpex(text, business ? [business] : [])) && (!business || text.toLowerCase().includes(business.toLowerCase()));
}

export type OwnerChange =
  | { kind: "set"; rule: Directive }
  /** `rules`: ended. `opened`: still in force, except for the businesses it now allows. */
  | { kind: "lift"; rules: Directive[]; opened?: Directive[] };

/**
 * Michael's message, before the task runs: a clear new rule is saved, a clear lift is applied. Returns what changed, or
 * undefined (most messages). Called only for messages he wrote himself, never for a scheduled or background run.
 */
export function applyOwnerMessage(store: DirectiveStore, text: string, o: { businesses: readonly string[]; now: number }): OwnerChange | undefined {
  const words = text.trim();
  if (!words || words.length > 600) return undefined;
  const active = store.active().filter((d) => isActive(d, o.now));
  const rules: Directive[] = [], opened: Directive[] = [];
  for (const d of active) {
    const open = opens(words, d, o.businesses);
    const done = open === "all" ? store.lift(d.id, words) : open && store.allow(d.id, open);
    if (done) (open === "all" ? rules : opened).push(done);
  }
  if (rules.length || opened.length) return { kind: "lift", rules, ...(opened.length ? { opened } : {}) };
  const own = saidToImpex(words, o.businesses);
  if (!FORBIDS.test(own) || !STANDING.test(own)) return undefined;
  const actions = actionsIn(own);
  if (!actions.length) return undefined; // the rule tools can still record it with the model's help
  const business = businessIn(words, o.businesses);
  const until = untilIn(own, o.now);
  const same = active.find((d) => d.business === business && d.actions.length === actions.length && actions.every((a) => d.actions.includes(a)));
  if (same) return { kind: "set", rule: (same.allows?.length ? store.allow(same.id, []) : undefined) ?? same };
  return { kind: "set", rule: store.add({ said: words, actions, ...(business ? { business } : {}), ...(until ? { until } : {}) }) };
}

/** A rule he opened for some businesses only, in words for the task and the rule tool. */
export const openedNote = (d: Directive): string =>
  `Standing rule ${d.n} is open only for ${(d.allows ?? []).join(" and ")} now and stays in force for everybody else; "lift rule ${d.n}" ends it for all.`;

/** What the task is told about the change, so the reply confirms it (Michael's own words, and rule numbers only). */
export function changeNote(c: OwnerChange): string {
  if (c.kind === "set") {
    return `[IMPEX rules - automatic note] ${ownerName()}'s message set standing rule ${c.rule.n}. It is saved and enforced by code from now on ` +
      `(blocks ${c.rule.actions.join(", ")}${c.rule.business ? ` for ${c.rule.business}` : ""}${c.rule.until ? ` until ${c.rule.until.slice(0, 10)}` : " until he lifts it"}). ` +
      `Confirm it to him in one short line, and say he can lift it any time with "lift rule ${c.rule.n}".`;
  }
  const ended = c.rules.length ? `lifted standing rule ${c.rules.map((d) => d.n).join(" and ")}. What it held back may go ahead now. ` : "";
  const open = (c.opened ?? []).map((d) => `${openedNote(d)} `).join("");
  return `[IMPEX rules - automatic note] ${ownerName()}'s message ${ended || "opened a standing rule in part. "}${open}Confirm it to him in one short line${open ? ", with what stays shut" : ""}.`;
}

export { ACTIONS };
