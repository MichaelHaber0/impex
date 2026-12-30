// Reading Michael's own message for standing rules (ADR-0090). Plain code, run before any model sees the message, so a
// rule he texts is saved even when the model is a small free one that would only have said "OK". Only clear cases are
// handled here; anything else is left to the rule tools, which check his words the same way.
import { ACTIONS, ACTION_WORDS, isActive, nameOf, plain, type Directive, type DirectiveAction, type DirectiveStore } from "./store.ts";
import { ownerName } from "../shared/owner.ts";
import { refusesIt, takesBackAtEnd } from "../playbooks/take-back.ts";

/** He forbids something. "Never mind" takes back one request and forbids nothing (E-2213). */
export const FORBIDS = /\b(?:don['’]?t|do not|never(?![ -]*mind\b)|stop|no more|hold off|quit|pause|not allowed to|must not|mustn['’]?t|no (?:bulk |cold |mass )?(?:e-?mails?|e-?mailing|texts?|texting|messages?|sms|posts?|posting|spending|purchases?|outreach|campaigns?))\b/i;
/** ...and means it to last: one-off instructions ("don't email Bob that") are not rules. */
const STANDING = /\b(?:until (?:i|you hear|further notice|i'?ve|we)\b|until (?:tomorrow|tonight|next week|next month|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b|for (?:now|the time being|\d+ (?:days?|weeks?))\b|from now on|going forward|anymore|any more|no more|never(?![ -]*mind\b)|hold off|until (?:it'?s|everything is) (?:ready|fixed|done))/i;
/** He allows it again, naming what. */
const PERMITS = /\b(?:you can|you may|go ahead|ok(?:ay)? to|allowed to|resume|(?:start|allow)\b(?=.*\bagain)|restart|unpause|carry on|turn (?:[\w'’-]+ ){0,4}(?:back on|on again))\b/i;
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
const toBusiness = (part: string, businesses: readonly string[]): boolean => businesses.some((b) => new RegExp(`^\\S+ (?:to )?${nameOf(b).source}`, "i").test(plain(part)));
/** "Tell Saunders to resume emails" and nothing else in the message: only words on this list, so no "don't", no "why would I", no person of that name, no later day. */
const RESUMES = String.raw`(resume|restart|start(?= .*\bagain\b))((?: (?:sending|e-?mails?|e-?mailing|mails?|mailing|texts?|texting|messages?|messaging|posts?|posting|outreach|campaigns?|newsletters?|orders?|and|to|with|for|the|its|their|his|her|all|customers?|clients?|people|leads?|everyone|everybody|again|now|please)){1,12})`;
const resumedFor = (said: string, business: string): string | undefined => {
  const m = new RegExp(`^\\W*(?:(?:ok(?:ay)?|yes|yeah|please|now|hey|hi|impex)\\b[\\s,.!]*)*(?:tell|ask) ${nameOf(business).source} to (?:please )?${RESUMES}(?:, please)?[\\s.!]*$`, "i").exec(plain(said));
  return m ? `resume${m[2]} for ${business}` : undefined;
};
const without = (text: string, dictated: RegExp, businesses: readonly string[]): string => text.replace(dictated, (part) => (toBusiness(part, businesses) ? part : " "));
/** His message without what he dictates in it. Words to one of his businesses are for IMPEX, which does its mail: "Tell Saunders to stop emailing customers until I say so". */
export const saidToImpex = (text: string, businesses: readonly string[] = []): string =>
  DICTATED.reduce((t, re) => without(t, re, businesses), text);
/** For lifting a rule the doubt goes the other way: whatever may be said to somebody ("tell bob you can email me again") lifts nothing. The order to write stays: "you can email my wife that im late". */
const MAYBE_DICTATED = /(\b(?:tell|ask|remind|inform|let|e-?mail|text|message|write(?: to)?) (?!me\b|us\b|you\b|(?:whoever|any(?:one|body)|every(?:one|body)) you (?:want|like|need)\b)[\w@.'’+-]{1,60}(?: [\w'’-]{1,40})?)[,;–—-]? ?(?:\b(?:know|that|to|you|he|she|they)\b|["“'‘:])[^.!?;\n]*?(?=[.!?;\n]|$| (?:and|so) you (?:can|may)\b)/gi;

// "Build a tip splitter. It must never show NaN: show a short message instead" describes the app (E-2650): saved as "never send messages", it stood in every
// prompt, and Dive built the app again at every start. So in an order to make something a bare "never" about that thing, or about how it looks, is no rule.
// Everything else stays one: a rule missed lets something out. A time of his ("until I say so") makes it a rule whatever it is about.
const THING = "(?:app|application|web ?site|site|web ?page|page|game|tool|script|program|software|widget|extension|plug-?in|dashboard|calculator|form|bot|prototype|component|api|spreadsheet|sheet|presentation|slide|tracker|poster|document|chart|table|field|screen|menu|[\\w-]{1,60}\\.(?:html?|jsx?|tsx?|py|css|exe))s?";
const MAKES = new RegExp("(?<!(?:n['’]?t|\\bnot|\\bnever|\\bstop|\\bno) )\\b(?:(?:re)?build|create|make(?! sure)|code|program|design|develop|generate|write|draw) (?=\\w)"
  + `|(?<!(?:n['’]?t|\\bnot|\\bnever|\\bstop|\\bno) )\\b(?:fix|improve|update|change|redo|finish) [^.!?\\n]{0,120}?\\b${THING}\\b`, "i");
const TIMED = /\buntil (?:i|you hear|further notice|we)\b|\buntil (?:i['’]?ve|tomorrow|tonight|next (?:week|month)|(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b|\bfor (?:now|the time being)\b|\bfrom now on\b|\bgoing forward\b/i;
const EACH_BAN = new RegExp(FORBIDS.source, "gi");
/** "It must never ...", "the page should not ...", "an app that never ...": about the thing he wants made. */
const OF_THE_THING = new RegExp(`\\b(?:it|they|this|that|which|users?|buttons?|${THING})(?: (?:must|should|shall|can|may|will|would|does|do|has to|needs to|also)){0,3} $`, "i");
/** "Never show ...", "never overlap ...", "no more than 3 messages", "a stop button": how it looks and works, whoever is meant. */
const OF_LOOKS = /^ (?:(?:ever|again|just|even) ){0,2}(?:show|display|print|overlap|cut|crash|freez|lag|break|hid|los|repeat|clip|contain|look|forget|miss|skip|render|flash|cover|wrap|truncat|round|fail|than\b|buttons?\b|signs?\b)/i;
/** "Don't stop until it's done" keeps him working and forbids nothing. */
const GO_ON = /^ (?:ever )?stop(?:ping)?\b/i;
/** `orders`: the words that forbid IMPEX something, up to the end of the sentence. `kinds`: where they name what. `rest`: his message without what he says about the thing. */
interface Forbidding { orders: string; kinds: string; rest: string }
function forbidding(text: string): Forbidding {
  if (!MAKES.test(text)) return { orders: text, kinds: text, rest: text };
  const orders: string[] = [], kinds: string[] = [], rest: string[] = [];
  for (const sentence of text.split(/(?<=[.!?])\s+|\n+/)) {
    const bans = [...sentence.matchAll(EACH_BAN)].filter((m, i, all) => {
      const after = sentence.slice(m.index + m[0].length, m.index + m[0].length + 40), before = sentence.slice(Math.max(0, m.index - 80), m.index);
      if (GO_ON.test(after) || (i > 0 && GO_ON.test(sentence.slice(all[i - 1]!.index + all[i - 1]![0].length, m.index + m[0].length)))) return false;
      return TIMED.test(sentence) || !(OF_THE_THING.test(before) || OF_LOOKS.test(after));
    });
    if (!bans.length) { if (!FORBIDS.test(sentence)) rest.push(sentence); continue; }
    const order = MAKES.test(sentence.slice(0, bans[0]!.index)) ? sentence.slice(bans[0]!.index) : sentence;
    orders.push(order.trim());
    rest.push(sentence);
    kinds.push(actionsIn(order).length ? order : sentence);
  }
  return { orders: orders.join(" "), kinds: kinds.join(" "), rest: rest.join(" ") };
}
/** The words of his message that are the rule: all of it, or only the order to IMPEX in a message that also asks for an app or a page. */
export const ruleWords = (text: string): string => forbidding(text).orders;

/** The actions his words name. "Bulk email" is bulk email, not all email. */
export function actionsIn(text: string): DirectiveAction[] {
  const found = WORDS.filter(([, re]) => re.test(text)).map(([a]) => a);
  return found.includes("bulk_email") ? found.filter((a) => a !== "email") : found;
}

export function businessIn(text: string, known: readonly string[]): string | undefined {
  return known.find((b) => nameOf(b).test(plain(text)))?.toLowerCase();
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

const byNumber = (text: string, d: Directive): boolean => new RegExp(`(?:#|\\brules? |\\bnumber |\\bno\\.? ?)${d.n}\\b`, "i").test(text);
/** His words name this rule: its number, or (for permits) what it covers. */
export function namesRule(text: string, d: Directive): boolean {
  if (byNumber(text, d)) return true;
  const t = text.toLowerCase();
  if (d.business && !nameOf(d.business).test(plain(text))) return false;
  const named = new Set(actionsIn(text));
  const covers = d.actions.some((a) => named.has(a) || (a === "bulk_email" && named.has("email")) || (a === "email" && named.has("bulk_email")));
  return covers || Boolean(d.business && RULE_WORD.test(text)) || (d.tools ?? []).some((x) => t.includes(x));
}

/** Words that say "everybody" or nothing about whom and what: "you can email people again". Anything else names one job (E-2281): "you can email Kim now". */
const FOR_ALL = /^(?:\W|§\d+;(?:['’]s?\b)?|\b(?:again|now|please|pls|thanks?|out|back|up|and|or|to|for|from|on|the|my|our|your|all|any|me|us|as|like|before|usual|normal|normally|freely|too|also|just|only|both|daily|weekly|regular|bulk|mass|cold|e-?mails?|e-?mailing|mails?|mailing|texts|texting|sms|dms|messages|messaging|posts|posting|newsletters?|campaigns?|outreach|orders|things|stuff|money|supplies|files|photos|accounts?|online|instagram|facebook|twitter|linkedin|tiktok|text|post|tweet|lists?|but|without asking|people|folks|customers|clients|leads|prospects|stores|shops|retailers|buyers|suppliers|vendors|members|subscribers|business(?:es)?|every(?:one|body|thing)|any(?:one|body|thing)|whoever|you (?:want|like|need)|sending|send)\b)*$/i;

/** "You can email people again without asking me": a group and "again" say it is for all, whatever else follows; "but don't write to Kim" takes that back. */
const GROUP_AGAIN = /^\s*(?:(?:to|the|my|our|all|any|out|new|old|§\d+;(?:['’]s?\b)?)\s+)*(?:people|folks|them|customers|clients|leads|prospects|stores|shops|retailers|buyers|suppliers|vendors|members|subscribers|every(?:one|body)|any(?:one|body)|whoever)\b(?=.*\bagain\b)(?!.*\bbut (?:do(?:n['’]?t)?|not|never|no)\b)/i;
/** One thing lying there: "you can send the email", "go ahead with that text". */
const ONE_THING = /\b(?:the|that|this|my|your|our|his|her|their)\s+(?:e-?mail|mail|text|message|sms|dm|post|tweet|newsletter|campaign|order|payment|file|draft)\b(?!\s+(?:rules?|again|campaigns?|customers|clients|people|list))/i;
/** His words are about a mail's text, an inbox filter or alerts, not about IMPEX's rule; or he takes them back in the same breath. */
const NOT_THE_RULE = /\b(?:in|from|of|inside) (?:that|this|the|my|his|her|their|your) (?:\w+ )?(?:e-?mail|mail|inbox|message|text|letter|file|doc(?:ument)?|draft|attachment|pdf|page)\b|\b(?:notifications?|alerts?)\b|\brule ?book\b/i;
const TAKEN_BACK = /\b(?:hold on|hang on|never ?mind(?=\W*$)|scratch that|(?:nvm|jk|kidding|no|nope|nah|don['’]?t|(?<!\bwhy )not)(?=\W*$)|(?:and|then) (?:pause|stop|hold|block)\b.*\b(?:again|at|after)|at (?:noon|midnight))\b|\b(?:right|correct|huh|or not) ?\?/i;

/** Those of these kinds that the rule forbids. Bulk mail and mail stand for each other here, as in namesRule. */
const forbidden = (kinds: readonly DirectiveAction[], d: Directive): DirectiveAction[] => {
  const mail = kinds.includes("email") || kinds.includes("bulk_email");
  return d.actions.filter((a) => kinds.includes(a) || (mail && (a === "email" || a === "bulk_email")));
};
/** "You can email people again and keep the texts off", "... and text me when it is done": what follows is not what he allows. */
const ASIDE = /\b(?:and|but|then|while) (?:keep|leave|hold|pause|stop|skip|block|(?:tell|let|send|show|give|remind|e-?mail|text|message|call) me)\b/i;
/** The kinds this rule forbids that his order names, up to the first "no" or "keep": "resume emails but no texts", "resume emails, texts stay off". */
const namedOf = (text: string, d: Directive): DirectiveAction[] => {
  const orders = clausesOf(text).filter((c, i, all) => ALLOWS.test(c) || (all.slice(0, i).some((b) => ALLOWS.test(b)) && FOR_ALL.test(c))).join(",") || text;
  const before = actionsIn(orders.split(NOT)[0]!.split(ASIDE)[0]!);
  return forbidden(before.length ? before : actionsIn(orders), d);
};
/** The kinds that stay forbidden: "resume emails" and "lift the email rule" say nothing about texts (E-2282). "Lift rule 1" ends all of it. */
const staysOf = (text: string, d: Directive): DirectiveAction[] => {
  const named = namedOf(text, d);
  return !named.length || byNumber(text, d) ? [] : d.actions.filter((a) => !named.includes(a));
};

const forLifting = (said: string): string => saidToImpex(said.replace(/["“][^"“”\n]{1,400}["”]/g, " ").replace(MAYBE_DICTATED, (_all, order: string) => (/^(?:e-?mail|text|message|write)/i.test(order) ? `${order} dictated` : " "))).replace(/\bgo ahead\s*[,–—-]\s*(?=\w)/gi, "go ahead and ");
/** Can these words lift that rule? Read by plain code from Michael's own message only. */
export function liftsRule(said: string, d: Directive): boolean {
  const text = (d.business && resumedFor(said, d.business)) || forLifting(said);
  // A message that also forbids something for good is a new or changed rule ("you can email them, but no bulk email until
  // I say so"): not read as a lift; rule_set with replaces changes the rule instead.
  if (FORBIDS.test(text) && STANDING.test(text)) return false;
  return (PERMITS.test(text) || (ENDS.test(text) && RULE_WORD.test(text))) && namesRule(text, d);
}

// What ends a rule, or lets one business out of it, is an order that starts by allowing what the rule forbids: "go ahead and check my email" had ended "don't
// email anyone". A list of words that leave a business out never ends ("stays off", "skip", "waits", "isnt ready"), so the order has to lead to the name and
// whatever else he says about it opens nothing: in doubt the rule holds, and "lift rule 1" or "lift rule 1 for Saunders" is sure.
const KIND = "(?:e-?mail|mail|text|messag|sms|dm|post|publish|tweet|spend|buy|pay|order|purchas|charg|delet|remov|trash|wip|(?:re-?)?send|sent|repl|answer|forward|outreach|campaign|newsletter|place(?= (?:the|that|this|my|our|an) order\\b))\\w*";
const POLITE = "(?:ok(?:ay)?|yes|yeah|yep|yo|sure|al ?right|please|pls|just|now|so|and|then|also|hey|hi|impex|thanks|(?:can|could|would|will) you|i (?:want|need) you to)";
/** "resume the bulk emails", not "restart the server and email me". */
const WHAT = `(?:(?:the|all|my|our|your|of|sending|bulk|mass|cold|normal|regular|daily|weekly|§\\d+;(?:['’]s?)?)[ -])*${KIND}`;
/** The clause starts by allowing: "ok you can email ...", "please resume emails ...", "lift rule 1 ...". Not "you can check my email", "Rita says you can", "should we resume". */
const ALLOWS = new RegExp(`^\\W*(?:${POLITE}\\b\\W*)*(?:(?:you (?:can|may)|go ahead(?: and)?|(?:it['’]?s )?ok(?:ay)? to|you(?:['’]?re| are) allowed to|go ahead with|carry on(?: with)?)(?: (?:now|please|also|again|just|start|resume|restart|unpause|do|make|run|continue|(?:go|get) back to|go ahead and|carry on with))* (?:the |all |an? )*(?:bulk[ -]|mass[ -]|cold[ -])?(?:(${KIND})|(?=§))|(?:you can )?(?:(?:resume|restart|unpause)(?= ${WHAT}|\\W*$)|(?:start|allow)(?= ${WHAT}.*\\bagain\\b)|turn(?= (?:back on )?${WHAT})(?=.*\\b(?:back on|on again)\\b)|(?:lift|cancel|remove|drop|delete|end|forget|undo|scrap)(?= (?:\\S+ ){0,4}?(?:rules?|directives?|instructions?|restrictions?|bans?|block|hold)\\b)))`, "i");
const RESUMED = new RegExp(`^ ${WHAT}`, "i"), ENDS_RULE = /\b(?:lift|cancel|remove|drop|delete|end|forget|undo|scrap)$/i;
/** What may stand right before the name, and a second thought between the two ("and stop the Saunders ones"). */
const LEADS_TO = new RegExp(`(?:(?<!\\b(?:save|aside|apart) )\\b(?:for|to|from|at|with|about|in|on)(?: (?:only|just|both|all))?(?: (?:the|my|our))?|\\b(?:the|my|our|all|any|bulk|mass|cold|only|just|resume|restart|unpause|start|turn|allow|${KIND})(?: (?:old|new|last|latest|whole))?)\\s+(?:§\\d+;)*$`, "i");
const AND_THEN = new RegExp(`\\b(?:and|then|or|while|so|as|that|off|(?:keep|leav|hold|skip|stop|paus|block)\\w*)\\b(?! (?:the |all )?${KIND})`, "i");
const STAYS = /^(?:§\d+;)*(?:['’]s?)?\s*(?:(?!and\b)\w+\s+){0,2}?(?:stays?|is|are|remains?|waits?|can (?:wait|stay)|has to|needs?|still|keeps?|goes|off|out)\b/i;
const NOT = /\b(?:not|never|no|none|nothing|nope|cannot|except\w*|exclud\w*|excl|without|besides|minus|outside|other than|apart from|aside from|rather than|instead|but(?! (?:only|just)\b))\b|\b(?:do|does|did|is|are|was|were|wo|ca|could|should|would|have|has|had)n['’]?t\b|\bw\/o\b/i;
const NOT_NOW = /\b(?:(?:tomorrow|tonight|(?:mon|tues|wednes|thurs|fri|satur|sun)days?)\b(?!['’]s)|later|soon|eventually|next (?:week|month|year|time)|when|once|if|after|(?<!\b(?:as|like) )before|unless|until|till|(?<!\bthe )wait|yet|maybe|might|in (?:a|an|\d+|a few|two|three) (?:min|hour|day|week|month)\w*|at \d+)\b/i;
const NOBODY_ELSE = /[,.]?\s*\b(?:and |but )?(?:(?:not (?:for |to )?(?:anyone|anybody)|nobody|no one) else|not (?:for |to )?(?:the )?(?:others|rest))\b/gi;
/** "Saunders is ready, resume emails for Saunders": why, not what stays shut. */
const IS_READY = /^\W*(?:(?:ok(?:ay)?|and|so|now)\W+)*(?:§\d+;)+(?:['’]s)? (?:is |are )?(?:all |now )?(?:ready|fixed|done|back|live|open)(?: now| again)?\W*$/i;
/** He stops it once more: "stop the emails again", "pause the Saunders emails". Only sending, and for everybody or a business: not "stop the timer and email Bob again". */
const SHUTS = new RegExp(`^\\W*(?:${POLITE}\\b\\W*)*(?:stop|pause|hold|block|(?:do not|don['’]?t)(?=.*(?:§|\\b(?:people|customers|clients|any(?:one|body)|every(?:one|body)|them)\\b))|turn off) (?!(?:\\w+ )?(?:delet|remov|trash|wip))${WHAT}(?! (?:me|us)\\b)|^\\W*(?:${POLITE}\\b\\W*)*turn ${WHAT}(?: back)? off\\b`, "i");
/** "§0;" stands for a business he names, the longest name first ("Maple Bakery" is not also "Maple"). */
const longestFirst = (businesses: readonly string[]): string[] => [...new Set(businesses)].sort((a, b) => b.length - a.length);
const withNames = (text: string, names: readonly string[]): string => names.reduce((t, b, i) => t.replace(new RegExp(nameOf(b).source, "gi"), `§${i};`), plain(text));
const clausesOf = (text: string): string[] => text.split(/(?<=[.!?])(?=\s|$)|(?<=\n)|(?<!§\d+);|[,()]|\s[–—-]\s|\s(?=so you (?:can|may)\b)/);
/** Closed again (E-2283): with "again", or without it where he had let that business out of a rule. */
const shutsAgain = (own: string, businesses: readonly string[], active: readonly Directive[]): boolean => {
  const names = longestFirst(businesses), out = names.flatMap((b, i) => (active.some((d) => d.allows?.includes(b)) ? [`§${i};`] : []));
  return clausesOf(withNames(own, names)).some((c) => { const m = SHUTS.exec(c); return Boolean(m && FOR_ALL.test(c.slice(m[0].length)) && (/\bagain\b/i.test(c) || out.some((b) => c.includes(b)))); });
};
/** "You can email again, but not for Kim": somebody no rule can hold, so the whole rule stays. */
const BUT_ONE = new RegExp(`\\b(?:except\\w*|exclud\\w*|besides|apart from|aside from|other than|all but|(?:every|any) ?(?:one|body) but|skip|leave (?:\\w+ ){1,3}out|never(?! ?mind)|(?:just|but) not|not (?:for|to|the|my|at|with)|without (?!\\w+ing\\b)\\w+|off limits)\\b|n['’]?t (?:bulk |cold |mass )?(?:${KIND}|write\\b)`, "i");
/** "Resume emails for Kim", or for a business whose name IMPEX does not know: not for everybody. */
const FOR_ONE = new RegExp(`\\b(?:(?!pay|charg)${KIND}|spending|rule(?: \\d+)?|again|on|resume|restart|unpause) (?:but )?(?:only |just )*for (?!(?:now|me|us|good|real|sure|all|any\\w*|every\\w*|people|(?:the |my |our )?(?:customers?|clients?|leads?|stores?|shops?|retailers?|buyers?|business(?:es)?)|work)\\b)|\\bonly\\b`, "i");

/**
 * What his words open of this rule: all of it, or, when they name a business and the rule is about everything, those businesses only (E-2029:
 * "resume emails for Saunders" had let mail to everybody out). Undefined: nothing, also when the business is what he leaves out.
 */
export function opens(said: string, d: Directive, businesses: readonly string[]): "all" | "once" | string[] | undefined {
  if (TAKEN_BACK.test(said)) return undefined;
  const ordered = (d.business ? [d.business] : businesses).filter((b) => namesRule(resumedFor(said, b) ?? "", d));
  if (ordered.length) return d.business ? "all" : ordered;
  if (!liftsRule(said, d)) return undefined;
  // "§0; and §1;" are one place, "..., only §0;" one clause.
  const byLength = longestFirst([...businesses, ...(d.business ? [d.business] : [])]);
  const text = withNames(forLifting(said), byLength)
    .replace(/(?<=§\d+;)\s*(?:,\s*(?:and\s+)?|(?:and|or|plus|&)\s+)(?:(?:for|also|the)\s+)*(?=§\d+;)/gi, "").replace(NOBODY_ELSE, "")
    .replace(/[,(:–—-]+\s*(?=(?:but )?(?:only|just) (?:for |to )?§|(?:§\d+;)+ only\b)/gi, " ");
  const clauses = clausesOf(text).filter((c) => !IS_READY.test(c));
  /** "You can email people again?" asks; "can you resume emails?" and "lift rule 1 ok?" order. */
  const asks = (clause: string): boolean => clause.includes("?") && !/\b(?:can|could|would|will) you\b|\b(?:ok(?:ay)?|please|pls|al ?right|thanks)\W*\?/i.test(clause);
  /** Where the clause orders something this rule forbids: the end of those words. */
  const starts = (clause: string): number | undefined => { const m = asks(clause) ? null : ALLOWS.exec(clause); return m && (!actionsIn(m[1] ?? "").length || namesRule(`${m[1]} ${d.business ?? ""}`, d)) ? m[0].length : undefined; };
  if (NOT_NOW.test(text) || NOT_THE_RULE.test(text)) return undefined;
  const order = clauses.findIndex((c) => starts(c) !== undefined);
  if (order < 0 || takesBackAtEnd(said, () => false) || clauses.slice(order + 1).some((c) => refusesIt(c, undefined))) return undefined; // "..., actually no", "... cancel that"
  /** "Go ahead and email Bob the invoice", "order the paper towels again": an order for one job, not the end of the rule. */
  const oneJob = (clause: string): boolean => {
    const m = starts(clause) === undefined ? null : ALLOWS.exec(clause);
    if (!m || (!m[1] && ENDS_RULE.test(m[0]))) return false;
    if (ONE_THING.test(clause)) return true;
    const after = clause.slice(m[0].length).split(ASIDE)[0]!, rest = m[1] ? after : after.replace(RESUMED, "").replace(/§\d+;.*$/, ""); // "resume emailing Bob"; "resume emails for §0; today"
    if (/^spend/i.test(m[1] ?? "") && /\bagain\b/i.test(rest) && !/(?<!§\d*)\d/.test(rest)) return false; // "you can spend on ads again", not "order the towels again"
    return !FOR_ALL.test(rest) && !GROUP_AGAIN.test(rest);
  };
  if (!text.includes("§")) return FOR_ONE.test(text) || BUT_ONE.test(text) ? undefined : clauses.some((c) => starts(c) !== undefined && !oneJob(c)) ? "all" : "once";
  if (NOT.test(text)) return undefined;
  // "Go ahead and email Kim the Saunders price list" is one mail too: the business stays shut for its campaigns.
  if (clauses.every((c) => !c.includes("§") || oneJob(c))) return "once";
  const allowed = (clause: string, name: string): boolean => {
    const at = clause.indexOf(name), after = clause.slice(at), from = starts(clause);
    if (from === undefined || STAYS.test(after)) return false;
    return !AND_THEN.test(clause.slice(from, at)) && (LEADS_TO.test(clause.slice(0, at)) || /^(?:§\d+;)+ only\b/i.test(after));
  };
  const open = byLength.filter((_, i) => text.includes(`§${i};`) && clauses.every((c) => !c.includes(`§${i};`) || allowed(c, `§${i};`)));
  return d.business ? (open.includes(d.business) ? "all" : undefined) : open.length ? businesses.filter((b) => open.includes(b)) : undefined;
}

/** "Don't email anyone except Saunders until I say so": a rule about everybody else. */
export const sparedIn = (text: string, businesses: readonly string[]): string[] => businesses.filter((b) =>
  new RegExp(`(?:\\b(?:except|excluding|besides|other than|apart from|aside from)\\b(?: [\\w,]+){0,3}?|\\b(?:any|every|no) ?(?:one|body) but(?: for| the){0,2}) ${nameOf(b).source}`, "i").test(plain(text)));

/** Do these words set a rule (the tool's check: he forbade something, about this business if one is named)? */
export function setsRule(text: string, business?: string): boolean {
  return FORBIDS.test(forbidding(saidToImpex(text, business ? [business] : [])).orders) && (!business || nameOf(business).test(plain(text)));
}

export type OwnerChange =
  | { kind: "set"; rule: Directive }
  /** `rules`: ended. `opened`: still in force, except for the businesses it now allows. `narrowed`: still in force for the kinds he did not name.
   *  `once`: in force, with one action let through. */
  | { kind: "lift"; rules: Directive[]; opened?: Directive[]; narrowed?: Directive[]; once?: Directive[] };

/** Carries out what `opens` read. */
export function applyOpening(store: DirectiveStore, d: Directive, words: string, open: "all" | "once" | string[]): { kind: "all" | "once" | "narrowed" | "opened"; rule: Directive } | undefined {
  const result = <K extends string>(kind: K, rule: Directive | undefined) => (rule ? { kind, rule } : undefined);
  if (open === "once") {
    // What the verb does ("go ahead and text Bob about the emails" is a text), else what he names; bulk mail only when he says so.
    const verb = clausesOf(plain(forLifting(words))).flatMap((c) => actionsIn(ALLOWS.exec(c)?.[1] ?? "")), kinds = verb.length ? forbidden(verb, d) : namedOf(words, d);
    return result("once", store.allowOnce(d.id, kinds.filter((x) => x !== "bulk_email" || actionsIn(plain(words)).includes(x)), words));
  }
  const named = staysOf(words, d).length ? namedOf(words, d) : undefined;
  if (open === "all") return named ? result("narrowed", store.narrow(d.id, named, false)) : result("all", store.lift(d.id, words));
  const own = named ? store.narrow(d.id, named, true) : d;
  return result("opened", own && store.allow(own.id, open));
}

/**
 * Michael's message, before the task runs: a clear new rule is saved, a clear lift is applied. Returns what changed, or
 * undefined (most messages). Called only for messages he wrote himself, never for a scheduled or background run.
 */
export function applyOwnerMessage(store: DirectiveStore, text: string, o: { businesses: readonly string[]; now: number }): OwnerChange | undefined {
  const words = text.trim();
  if (!words || words.length > 600) return undefined;
  const active = store.active().filter((d) => isActive(d, o.now));
  const rules: Directive[] = [], opened: Directive[] = [], narrowed: Directive[] = [], once: Directive[] = [];
  for (const d of active) {
    const open = opens(words, d, o.businesses);
    if (!open) continue;
    const done = applyOpening(store, d, words, open);
    if (done) (done.kind === "all" ? rules : done.kind === "narrowed" ? narrowed : done.kind === "once" ? once : opened).push(done.rule);
  }
  if (rules.length || opened.length || narrowed.length || once.length) {
    return { kind: "lift", rules, ...(opened.length ? { opened } : {}), ...(narrowed.length ? { narrowed } : {}), ...(once.length ? { once } : {}) };
  }
  const { orders, kinds, rest: own } = forbidding(saidToImpex(words, o.businesses));
  if (!(FORBIDS.test(orders) && STANDING.test(own)) && !shutsAgain(own, o.businesses, active)) return undefined;
  const making = orders !== own; // the rule is a part of his message: the rest of it is no rule
  const actions = actionsIn(kinds);
  if (!actions.length) return undefined; // the rule tools can still record it with the model's help
  const spared = sparedIn(making ? orders : own, o.businesses), business = businessIn(making ? orders : words, o.businesses.filter((b) => !spared.includes(b)));
  const allow = (d: Directive, but: string[]): Directive => store.allow(d.id, but) ?? d;
  const until = untilIn(own, o.now);
  const same = active.find((d) => d.business === business && d.actions.length === actions.length && actions.every((a) => d.actions.includes(a)));
  if (same?.once) store.allowOnce(same.id, [], ""); // he says it once more: no mail waits behind it
  if (same) { const shut = same.allows?.length ? allow(same, []) : same; return { kind: "set", rule: business || !spared.length ? shut : allow(shut, spared) }; }
  const rule = store.add({ said: making && orders ? orders : words, actions, ...(business ? { business } : {}), ...(until ? { until } : {}) });
  return { kind: "set", rule: business || !spared.length ? rule : allow(rule, spared) };
}

/** A rule he opened for some businesses only, in words for the task and the rule tool. */
export const openedNote = (d: Directive): string =>
  `Standing rule ${d.n} is open only for ${(d.allows ?? []).join(" and ")} now and stays in force for everybody else; "lift rule ${d.n}" ends it for all.`;

/** He ordered one job a rule forbids: it goes, the rule stays. */
export const onceNote = (d: Directive): string =>
  `Standing rule ${d.n} stays in force; his message lets one action through it now, the one he ordered. "Lift rule ${d.n}" ends the rule.`;

/** What the task is told about the change, so the reply confirms it (Michael's own words, and rule numbers only). */
export function changeNote(c: OwnerChange): string {
  if (c.kind === "set") {
    return `[IMPEX rules - automatic note] ${ownerName()}'s message set standing rule ${c.rule.n}. It is saved and enforced by code from now on ` +
      `(blocks ${c.rule.actions.join(", ")}${c.rule.business ? ` for ${c.rule.business}` : ""}${c.rule.allows?.length ? `, except for ${c.rule.allows.join(" and ")},` : ""}${c.rule.until ? ` until ${c.rule.until.slice(0, 10)}` : " until he lifts it"}). ` +
      `Confirm it to him in one short line, and say he can lift it any time with "lift rule ${c.rule.n}".`;
  }
  const kinds = (d: Directive) => d.actions.map((a) => ACTION_WORDS[a]).join(" and ");
  const part = [...(c.narrowed ?? []).map((d) => `Standing rule ${d.n} still blocks ${kinds(d)}; "lift rule ${d.n}" ends that too. `),
    ...(c.once ?? []).map((d) => `${onceNote(d)} `)].join("");
  const ended = c.rules.length ? `lifted standing rule ${c.rules.map((d) => d.n).join(" and ")}. What it held back may go ahead now. ` : "";
  const open = (c.opened ?? []).map((d) => `${openedNote(d)} `).join("") + part;
  return `[IMPEX rules - automatic note] ${ownerName()}'s message ${ended || "opened a standing rule in part. "}${open}Confirm it to him in one short line${open ? ", with what stays shut" : ""}.`;
}

export { ACTIONS };
