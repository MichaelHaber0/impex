// What he takes back (E-2210, E-2211; GitHub issues 302, 305, 317, 321). "not yet", "alright dont", "scratch that", "keep it as a draft" have no
// "don't send" in them, so the list of refusals in gate.ts let the mail he had just taken back go out. Read here by how a refusal is built, not by
// whole phrases: a clause made of nothing but refusing words and small talk is one. A held mail waits for one word of his; a sent one never comes back.
import { recipientsOf } from "../governor-recipients.ts";

const LATER = String.raw`(?:later|tomorrow|tonight|another time|some other time|(?:on |this |next )?(?:mon|tues|wednes|thurs|fri|satur|sun)day|next (?:week|month)|in (?:a|an|\d+) (?:bit|while|minutes?|hours?|days?)|when i(?:['’]m| am) (?:ready|back|done))(?: (?:morning|afternoon|evening|night))?`;
const IT = String.raw`(?:it|that|this|them|the (?:e-?mail|mail|message|draft|reply|text|quote))`;
/** Refuses whatever was asked before it. */
const FIRM = [
  String.raw`not (?:just )?(?:yet|now|today|tonight|right now|so fast|this time|at the moment)`, "wait(?: up)?", "h[ao](?:ng|ld) (?:on|up|off)", String.raw`(?:give me )?(?:a|one|1) (?:sec|second|moment|minute|min)`,
  String.raw`(?:cancel|scratch|nix|scrap|abort|hold|pause|park|shelve|ditch|kill|stop) ${IT}`, String.raw`(?:cancel|abort|pause|stop|halt)`, String.raw`never ?mind(?: (?:that|it|then))?`, "nvm",
  String.raw`(?:i(?:['’]ve| have)? )?changed my mind`, String.raw`(?:do not|don['’]?t)(?: (?:do|send|e?mail|bother(?: with)?)(?: (?:it|that|this))?)?`, String.raw`(?:do not|don['’]?t) bother (?:sending|to send|e?mailing|with) ${IT}`,
  String.raw`(?:keep|hold) ${IT} (?:for now|a (?:bit|while|minute)|until (?:later|tomorrow))`, String.raw`(?:i['’]?ll |i will |i want to |just )?keep (?:it|that|this) to myself`,
  String.raw`(?:i['’]?ll|i will|i want to|i need to|i have to|i['’]?d like to|let me|lemme) (?:just )?(?:re-?read|review|check|read|look at|look over|think about|see|go over|proofread|sleep on) ${IT}(?: over)?`,
  String.raw`(?:show me|let me see)(?: ${IT})? first`, String.raw`(?:send|e?mail) ${IT} ${LATER}`, String.raw`wait (?:before (?:sending|you send)(?: ${IT})?|(?:until|till) ${LATER}(?: (?:to send|before sending)(?: ${IT})?)?)`,
  String.raw`(?:just )?(?:keep|leave|save|store) (?:${IT} )?(?:as|in) (?:a |my |the )?drafts?(?: folder)?`, "just (?:keep|leave|save) the draft", "(?:keep|leave|save) the draft", "(?:just (?:as )?a|only a) draft", "drafts? only", "why don['’]?t you",
  // The few other languages his first line of testers wrote in: "non, ne l'envoie pas", "no lo envíes", "noch nicht".
  String.raw`(?:non[ ,]+)?ne (?:l['’]|le |la |les )?envo(?:ie|ies|yez) (?:pas|rien)`, "pas encore", String.raw`no (?:lo |la |los |las |le )?(?:env[ií]es|mandes)(?: nada)?`, "(?:todav[ií]a|a[uú]n) no", "noch nicht", "schicke? (?:es|sie|das) nicht",
];
/** Refuses too, but is also the answer to another question: "Should I cc Rita?" "no". */
const SOFT = [String.raw`no(?:pe|pes)?|nah|naw|non|nein|nee`, "no (?:thanks|thank you|way|need)", String.raw`(?:maybe|rather|better|let['’]?s|i['’]?d rather) not`, String.raw`(?:leave|skip|drop|forget)(?: about)? ${IT}`, String.raw`${LATER}`];
/** Says nothing by itself. Taken only beside a refusal. */
const SMALL = [String.raw`ok(?:ay)?|kk?|al(?:l )?right|cool|sure|fine|right|yeah|yep|yes|good|great|well|oh|ah+|hm+|um+|uh+m?|er+m?|actually|sorry|thanks|thank you|thx|please|pls|just|but|and|so|then|maybe|perhaps|for now|now|today|yet|first|instead|though|anymore|after all|(?:on|in) second thoughts?|i think|i guess|bro|man|dude|impex|hey`];
const units = (list: readonly string[]) => new RegExp(String.raw`(?:${list.join("|")})(?![\p{L}\p{N}'’])`, "iuy");
// Longest first is not needed: every kind is tried at each place and the longest match is taken, so "no need" is not read as "no".
const FIRM_AT = FIRM.map((f) => units([f])), SOFT_AT = SOFT.map((f) => units([f])), SMALL_AT = SMALL.map((f) => units([f]));

type Kind = "firm" | "soft" | "small" | undefined;
/** What a clause is made of: a refusal when nothing else is in it. Undefined when it says something of its own. */
function kindOf(clause: string): Kind {
  const s = clause.trim();
  if (!s || s.length > 120) return s ? undefined : "small";
  let at = 0, kind: Kind = "small";
  while (at < s.length) {
    if (/\s/.test(s[at]!)) { at++; continue; }
    let best = 0, found: Kind;
    for (const [k, list] of [["firm", FIRM_AT], ["soft", SOFT_AT], ["small", SMALL_AT]] as const) for (const re of list) {
      re.lastIndex = at;
      const n = re.exec(s)?.[0].length ?? 0;
      if (n > best) { best = n; found = k; }
    }
    if (!best) return undefined;
    if (found === "firm" || (found === "soft" && kind === "small")) kind = found;
    at += best;
  }
  return kind;
}
const clausesOf = (text: string) => text.replace(/[^\p{L}\p{N}\s.,;:!?@'’$%&()+/-]/gu, " ").split(/[.,;:!?\n]+(?=\s|$)|\s[-–—]+\s/).map((c) => c.trim()).filter(Boolean);

/** IMPEX's last question that "no" answers without meaning the mail: "Should I cc Rita?", "Anything else to add before I send it?". */
function asksOfSomethingElse(answered: string): boolean {
  const q = answered.slice(-2_000).match(/[^.!?\n]*\?/g)?.at(-1)?.trim();
  if (!q || /^\W*(?:what|which|who|whom|whose|when|where|why|how)\b/i.test(q)) return false; // no answer to these is "no"
  return /\b(?:cc|bcc|copy|attach\w*|include|also|else|any(?:thing|one|body)?|more|add|change\w*|another)\b/i.test(q) || !/\b(?:send|sent|sending|go(?:es)? (?:ahead|out)|proceed|ready|e?mail (?:it|this|that)|look(?:s)? (?:good|right|ok(?:ay)?|fine)|approve|happy with|do (?:it|that|this)|shall i|draft)\b/i.test(q);
}

/** His whole message, or the head of it, takes back what was to go out: "not yet", "ok leave it", "wait, the price is wrong". `orders`: it also orders a mail. */
export function refusesIt(message: string, answered: string | undefined, orders: boolean): boolean {
  if (message.length > 400) return false;
  const kinds = clausesOf(message).map(kindOf);
  if (!kinds.length) return false;
  if (kinds.every((k) => k !== undefined)) return kinds.includes("firm") || (kinds.includes("soft") && !asksOfSomethingElse(answered ?? ""));
  return !orders && kinds.find((k) => k !== "small") === "firm";
}

/** "Tell bob, never mind": the words after the comma are for him. */
const dictates = (before: string) => /\b(?:tell|say|saying|says|ask)\b/i.test(before.split(/[.!?]\s|\n/).at(-1)!);
/** "... and keep it as a draft", "... but don't bother sending it": a refusal inside the sentence that orders the mail. */
const INSIDE = new RegExp(String.raw`(?:^|[.,;!?\n]|\b(?:and|but|then|so|just|please|actually))\s*(?:(?:just|please|only|then|actually)\s+)*(?:(?:keep|leave|save|store) ${IT} (?:as|in) (?:a |my |the )?drafts?\b(?! of)|(?:do not|don['’]?t) bother (?:sending|to send|e?mailing) ${IT}\b)`, "gi");
/**
 * The end of a message that orders a mail takes it back (E-2211): "Email bob the quote. scratch that". A bare "no" there is not enough, nor are words
 * after a colon or in quotes, which are for the reader of the mail. `orders`: whether some words order a mail.
 */
export function takesBackAtEnd(message: string, orders: (words: string) => boolean): boolean {
  if (message.length > 4_000) return false;
  const words = message.replace(/["“][^"”]{0,400}["”]/g, " ");
  const inside = [...words.matchAll(INSIDE)].at(-1);
  if (inside && !orders(words.slice(inside.index + inside[0].length))) return true;
  // The refusal at the end, with the small talk before it: "... towels, oh wait no".
  const cut = [...words.matchAll(/[.,;:!?\n]+(?=\s|$)|\s[-–—]+\s/g)];
  let end = words.length, firm = false;
  for (const c of cut.reverse()) {
    const part = words.slice(c.index + c[0].length, end), kind = kindOf(part.replace(/[^\p{L}\p{N}\s'’]/gu, " "));
    if (kind === undefined) break;
    if (part.trim() && kind !== "small") {
      if (c[0].includes(":") || (c[0].includes(",") && dictates(words.slice(0, c.index)))) return false;
      firm ||= kind === "firm" || !/^\W*(?:no|nope|nah|naw|non|nein|nee)\W*$/i.test(part);
    }
    end = c.index;
  }
  return firm;
}

const WHOM = String.raw`(?:to )?((?!(?:me|him|her|them|us|it|that|this|the|a|an|any\w*|my|our|his|their)\b)[\p{L}\d][\p{L}\d@._+'’-]*)`;
const RULED_OUT = new RegExp([
  String.raw`\b(?:do not|don['’]?t)\s+(?:send|e?mail|forward|text|message)\s+(?:(?:it|this|that|them|anything)\s+)?${WHOM}`, String.raw`(?:^|[\s,;(])not\s+${WHOM}`, String.raw`\b(?:instead of|rather than)\s+${WHOM}`,
].join("|"), "giu");
const TO_ME = /\b(?:send|forward|e?mail|text)\s+(?:(?:it|this|that|them|the \w+)\s+(?:only |just )?to\s+me|me)\b/i;
const partsOf = (recipient: string) => recipient.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** Whether a name or address he wrote means this recipient: "bob" is bob@example.com, bob.smith@... and "Bob Smith <rs@...>". */
function meansOne(who: string, recipient: string): boolean {
  const name = who.toLowerCase().replace(/['’]s$|[.'’-]+$/g, ""), to = recipient.toLowerCase();
  if (name.includes("@")) return to.includes(name);
  const local = to.replace(/@[^\s>]*/g, "");
  return partsOf(local).some((p) => p === name || (name.length >= 3 && p.startsWith(name)));
}
/**
 * Someone this call writes to is the one his newest message rules out (E-2212): "don't send it to bob, send it to me instead", "send it to me, not to
 * bob". His last word about a person counts. A mail he wants himself does not go to the one the order before it named.
 */
export function rulesOutRecipient(message: string, before: readonly string[], input: unknown): boolean {
  if (message.length > 4_000) return false;
  const i = (input ?? {}) as Record<string, unknown>;
  const to = [...new Set([...recipientsOf({}, input), ...[i.to, i.cc, i.bcc].flat().filter((x): x is string => typeof x === "string")])];
  if (!to.length) return false;
  const words = message.replace(/["“][^"”]{0,400}["”]/g, " ");
  for (const m of words.matchAll(RULED_OUT)) {
    const who = m.slice(1).find(Boolean)!, after = words.slice(m.index + m[0].length);
    if (to.some((r) => meansOne(who, r)) && !partsOf(after).some((p) => p === partsOf(who)[0])) return true;
  }
  if (!TO_ME.test(words) || /\b(?:and|also|too|as well|copy|cc|bcc)\b/i.test(words)) return false;
  return to.some((r) => { const a = /[^\s<>,;"]+@[^\s<>,;"]+/.exec(r)?.[0]?.toLowerCase(); return Boolean(a) && before.some((b) => b.toLowerCase().includes(a!)) && !words.toLowerCase().includes(a!); });
}
