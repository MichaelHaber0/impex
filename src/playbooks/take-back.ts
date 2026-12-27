// What he takes back (E-2210, E-2211; GitHub issues 302, 305, 317, 321). "not yet", "alright dont", "scratch that", "keep it as a draft" have no
// "don't send" in them, so the list of refusals in gate.ts let the mail he had just taken back go out. Read here by how a refusal is built, not by
// whole phrases: a clause made of nothing but refusing words and small talk is one. A held mail waits for one word of his; a sent one never comes back.
import { recipientsOf } from "../governor-recipients.ts";

/** Puts it off, whatever was asked. */
const PUT_OFF = String.raw`(?:later(?: (?:today|tonight|this week))?|another time|some other time|in a (?:bit|while|minute|moment)|when i(?:['’]m| am) (?:ready|back|done))`;
/** A day or a time: it puts off a mail he was asked about, and it is the plain answer to "What day works for you?". */
const DAY = String.raw`(?:(?:on |this |next )?(?:tomorrow|tonight|(?:mon|tues|wednes|thurs|fri|satur|sun)day)|(?:next|this) (?:week|month|weekend)|in (?:an?|\d+|two|three) (?:minutes?|hours?|days?|weeks?))(?: (?:morning|afternoon|evening|night))?`;
const LATER = `(?:${PUT_OFF}|${DAY})`;
const IT = String.raw`(?:it|that|this|them|the (?:e-?mail|mail|message|draft|reply|text|quote))`;
/** Refuses whatever was asked before it. */
const FIRM = [
  String.raw`not (?:just )?(?:yet|now|right now|so fast|this time|at the moment|quite)`, "wait(?: up)?", "h[ao](?:ng|ld) (?:on|up|off)", "(?:please|pls) hold", "stand by", String.raw`(?:give me |gimme )?(?:a|one|1) (?:sec|second|moment|minute|min)`,
  String.raw`(?:(?:it|this|that)(?:['’]s| is) |i(?:['’]m| am) )?not (?:ready|done|finished)`, "let me think(?: (?:about|over) (?:it|this|that))?", String.raw`(?:i )?take (?:it|that) back`, "undo (?:it|that)", String.raw`(?:cancel|forget|hold) the e-?mail`, String.raw`not (?:un)?till? ${LATER}`,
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
const SOFT = [String.raw`no+|nope?s?|nah|naw|non|nein|nee`, "no (?:thanks|thank you|way|need)", "(?:absolutely|definitely|certainly|of course|probably) not", "(?:hell|i said) no", String.raw`(?:maybe|rather|better|let['’]?s|i['’]?d rather) not`, String.raw`(?:leave|skip|drop|forget)(?: about)? ${IT}`, PUT_OFF];
const DAYS = [DAY, String.raw`not (?:on )?(?:this )?(?:today|tonight|tomorrow|(?:mon|tues|wednes|thurs|fri|satur|sun)day)`];
/** Says nothing by itself. Taken only beside a refusal. */
const SMALL = [String.raw`ok(?:ay)?|kk?|al(?:l )?right|cool|sure|fine|right|yeah|yep|yes|good|great|well|oh|ah+|hm+|um+|uh+m?|er+m?|actually|sorry|thanks|thank you|thx|please|pls|just|but|and|so|then|maybe|perhaps|for now|now|yet|first|instead|though|anymore|after all|(?:on|in) second thoughts?|i think|i guess|bro|man|dude|impex|hey`];
const units = (list: readonly string[]) => new RegExp(String.raw`(?:${list.join("|")})(?![\p{L}\p{N}'’])`, "iuy");
// Longest first is not needed: every kind is tried at each place and the longest match is taken, so "no need" is not read as "no".
const FIRM_AT = FIRM.map((f) => units([f])), SOFT_AT = SOFT.map((f) => units([f])), DAY_AT = DAYS.map((f) => units([f])), SMALL_AT = SMALL.map((f) => units([f]));

type Kind = "firm" | "soft" | "day" | "small" | undefined;
/** Has a refusing word in it and hurries the mail on: "don't wait", "by 5, no later". */
const HURRIES = /^(?:(?:no|nope|nah|please|pls|and|but|just|so|ok(?:ay)?|yes) )*(?:(?:do not|don['’]?t|no need to|never|not) (?:wait|hold (?:it|off|on|back))|(?:no|not) later)\b/i;
const RANK = { small: 0, day: 1, soft: 2, firm: 3 };
/** What a clause is made of: a refusal when nothing else is in it. Undefined when it says something of its own. */
function kindOf(clause: string): Kind {
  const s = clause.trim();
  if (!s || s.length > 120) return s ? undefined : "small";
  if (HURRIES.test(s)) return undefined;
  let at = 0, kind: NonNullable<Kind> = "small";
  while (at < s.length) {
    if (/\s/.test(s[at]!)) { at++; continue; }
    let best = 0, found: NonNullable<Kind> = "small";
    for (const [k, list] of [["firm", FIRM_AT], ["soft", SOFT_AT], ["day", DAY_AT], ["small", SMALL_AT]] as const) for (const re of list) {
      re.lastIndex = at;
      const n = re.exec(s)?.[0].length ?? 0;
      if (n > best) { best = n; found = k; }
    }
    if (!best) return undefined;
    if (RANK[found] > RANK[kind]) kind = found;
    at += best;
  }
  return kind;
}
const clausesOf = (text: string) => text.replace(/[^\p{L}\p{N}\s.,;:!?@'’$%&()+/-]/gu, " ").split(/[.,;:!?\n]+(?=\s|$)|\s[-–—]+\s/).map((c) => c.trim()).filter(Boolean);

/** What IMPEX's last question proposes: that the mail goes, a moment for it, a fact it needs, or something else beside it. */
type Asked = "send" | "when" | "fact" | "else" | "nothing";
const SENDS = String.raw`(?:send(?:ing)?|sent|e?mail(?:ing)? (?:it|this|that|him|her|them)|go(?:es)? (?:ahead|out|off)|proceed|do (?:it|that|this))`;
/** "Before I send it", "until Rita answers", "if you like": when or whether, not what the question proposes. */
const BESIDE = /\b(?:before|until|till|after|once|when|while|unless|if|so that)\b[^,?]*/gi;
/** "Should I wait to send it?", "Should I hold off on sending it?": the sending in it is what would wait. */
const WAITS_TO = /\b(?:wait|hold|delay|pause|postpone)\b[^,?]{0,60}?\b(?:to send|sending|with it)\b/gi;
function askedFor(answered: string | undefined): Asked {
  const q = (answered ?? "").slice(-2_000).match(/[^.!?\n]*\?/g)?.at(-1)?.trim();
  if (!q) return "nothing";
  if (/^\W*(?:(?:and|so|ok(?:ay)?|great|sure|got it|also)[ ,]+)*(?:for |by |on |at |in |to )?(?:what|which|who|whom|whose|when|where|why|how)\b/i.test(q)) {
    return /\b(?:when|what (?:time|day)|which day|how soon)\b/i.test(q) && new RegExp(String.raw`\b${SENDS}\b`, "i").test(q) ? "when" : "fact";
  }
  const rest = q.replace(/\bok(?:ay)? (?:if i|to|for me to) (?=\w)/gi, "should I ").replace(/^\W*(?:if|once|when|after)\b[^,?]*,/i, " ").replace(WAITS_TO, " ").replace(BESIDE, " ");
  // "Should I also send it to Rita?", "Should I send it to Rita too?": the mail to him is not in question.
  if (/\balso (?:send|e?mail)\b|\b(?:too|as well)\W*$/i.test(rest)) return "else";
  if (new RegExp(String.raw`\b${SENDS}\b`, "i").test(rest) || /^\W*(?:shall|should|may|can) I\W*$/i.test(rest)) return "send";
  return /^\W*(?:(?:is|are|does|do|did|all)\b|(?:ready|look|sound|good|ok(?:ay)?|right|correct|happy)\b).*\b(?:right|correct|ok(?:ay)?|good|great|fine|ready|accurate|set|approve|happy)\b/i.test(rest) || /\bready\W*$/i.test(rest) ? "send" : "else";
}
/** "No, now", said to "Should I send it tomorrow instead?". */
const AT_ONCE = /^(?:(?:just|please|pls|right|do it|send it) )*(?:now|right away|asap|immediately|at once)(?: (?:please|pls))?$/i;

/** His whole message, or the head of it, takes back what was to go out: "not yet", "ok leave it", "wait, the price is wrong". `orders`: it also orders a mail. */
export function refusesIt(message: string, answered: string | undefined, orders: boolean): boolean {
  if (message.length > 400) return false;
  if (NO_SIGN.test(message)) return true;
  const clauses = clausesOf(message), kinds = clauses.map(kindOf), asked = askedFor(answered);
  if (!kinds.length) return false;
  if (kinds.every((k) => k !== undefined)) {
    if (kinds.includes("firm")) return true;
    if (clauses.some((c) => AT_ONCE.test(c))) return false;
    if (kinds.includes("day")) return asked === "send" || asked === "when" || asked === "nothing";
    return kinds.includes("soft") && asked !== "else";
  }
  const head = kinds.find((k) => k !== "small");
  return !orders && (head === "firm" || (asked === "send" && (head === "soft" || NOT_THIS.test(message))));
}
/** To "Should I send it?" only: "wait til friday", "hold it til I say so", "not without my ok", "bad idea", "hmm not sure yet". */
const NOT_THIS = /^\W*(?:(?:hm+|um+|uh+|well|oh|ok(?:ay)?|i['’]?m|i am)[\s,]+)*(?:wait|hold|bad idea|too (?:early|soon)|not (?!(?:a (?:problem|bad)|bad|at all)\b))\b/i;
const NO_SIGN = /^[^\p{L}\p{N}]*(?:👎|🛑|✋|❌|🚫)[^\p{L}\p{N}]*$/u, YES_SIGN = /👍|✅|👌|💯|🆗/u;

/** Go-aheads, and praise that stands for one. */
const CLEARS = [String.raw`y(?:es|eah|ep|up|ea|a)|ok(?:ay)?|kk?|sure(?: thing)?|absolutely|definitely|certainly|of course|by all means|exactly|affirmative|correct|confirm(?:ed)?|approved?|lgtm|al(?:l )?right|cool|perfect|great|good|fine|awesome|excellent|nice|amazing|s[ií]|oui|ja`,
  String.raw`(?:(?:that|it|this|all|everything)(?:['’]?s| is)? |all )?(?:looks?|sounds?|reads?|seems?)? ?(?:very |really |so |just |all |pretty )?(?:good|great|fine|perfect|right|correct|nice|ok(?:ay)?|ready|set)(?: (?:to me|by me|with me|to go|as is|now|enough))?`, String.raw`(?:(?:that|it|this) )?works(?: for me)?`, "(?:i )?(?:love|like) (?:it|that|this)", "no changes|nothing(?: else)?|that['’]?s (?:all|it)",
  String.raw`go(?: (?:ahead|on|for it|right ahead))?|proceed|do (?:it|that|so)|(?:ship|fire|send|mail|e-?mail|shoot|post) (?:it|that|this|them|away)(?: (?:off|out|over|to (?:him|her|them)))?|send|sent|ship|out it goes|be my guest`];
const CLEAR_AT = [...CLEARS, ...SMALL].map((f) => units([f]));
const FIRST_YES = /^(?:(?:hm+|oh|ah|well|and|so|then) )*(?:y(?:es|eah|ep|up|ea)|ok(?:ay)?|sure|absolutely|definitely|of course|s[ií]|oui)\b/i;
/** He is not done with it: "yes but shorter", "ok let me read it", "perfect, one more thing: add the date". */
const NOT_DONE = /\b(?:but|except|change|make (?:it|that|this)|add|remove|include|put|mention|fix|use (?!(?:it|this|that)\b)|short(?:en|er)|long(?:er)?|more|less|instead|first|again|rewrite|rephrase|let me|lemme|one (?:more )?thing|wait|about|start|(?:i['’]?ll|i will|i want to|i need to|i have to) (?:just )?(?:look|check|read|review|see|think|get back|go over|let you know))\b/i;
/** A go-ahead for a draft: a clause made of nothing but such words, or one that begins with "yes"; nothing in it asks for another version. */
export function clearsIt(message: string): boolean {
  if (NOT_DONE.test(message) || /\?\W*$/.test(message)) return false;
  if (/^\W*(?:please|pls|plz)\W*$/i.test(message)) return true;
  if (YES_SIGN.test(message) && !/👎/u.test(message)) return true;
  return clausesOf(message).some((c) => FIRST_YES.test(c) || (madeOf(c, CLEAR_AT) && !madeOf(c, SMALL_AT)) || /^(?:y(?:es|eah|ep|up)|ok(?:ay)?|kk?|cool|sure|fine|right|good|great|al(?:l )?right)(?:\W+(?:thanks|thank you|thx|please|pls))*$/i.test(c));
}
/** The clause holds these words and no other. */
function madeOf(clause: string, list: readonly RegExp[]): boolean {
  let at = 0;
  while (at < clause.length) {
    if (/\s/.test(clause[at]!)) { at++; continue; }
    const n = Math.max(0, ...list.map((re) => { re.lastIndex = at; return re.exec(clause)?.[0].length ?? 0; }));
    if (!n) return false;
    at += n;
  }
  return clause.length > 0;
}

/** "Tell bob, never mind": the words after the comma are for him. */
const dictates = (before: string) => /\b(?:tell|say|saying|says|ask)\b/i.test(before.split(/[.!?]\s|\n/).at(-1)!);
/** "... that I pay on Friday, not now": what follows "that" and a comma is for him too, unless it turns to IMPEX. */
const REPORTS = (before: string) => /\b(?:that|whether|if|because)\b/i.test(before.split(/[.!?]\s|\n/).at(-1)!);
/** Said to IMPEX, not in a mail: "scratch that", "don't send it", "oh wait no". */
const TURNS = /\b(?:scratch|cancel|abort|nix|scrap|drafts?|(?:do not|don['’]?t)(?: \w+)? (?:send|e?mail)|wait|hold (?:on|off|it)|actually|second thoughts?)\b/i, NEVER_MIND = /\b(?:never ?mind|nvm|changed my mind)\b/i;
/** "... and keep it as a draft", "... but don't bother sending it": a refusal inside the sentence that orders the mail. */
const INSIDE = new RegExp(String.raw`(?:^|[.,;!?\n]|\b(?:and|but|then|so|just|please|actually))\s*(?:(?:just|please|only|then|actually)\s+)*(?:(?:keep|leave|save|store) ${IT} (?:as|in) (?:a |my |the )?drafts?\b(?! of)|(?:do not|don['’]?t) bother (?:sending|to send|e?mailing) ${IT}\b)`, "gi");
/** "... but show me first", "... once I say so", "... wait no": the last words of the order make it wait for him. */
const AT_LAST = new RegExp(String.raw`(?:^|[.,;!?\n(–—-]|\b(?:and|but|then))\s*(?:just |please |only )*(?:not yet|hold (?:it|off)|wait for (?:me|my (?:ok(?:ay)?|word|go(?:[- ]ahead)?|approval))|(?:check with|ask|show|run it by) me(?: it)? first|(?:show|read) (?:it|that|me) to me first|let me (?:see|read|check|approve)(?: it| that)? first)[\s.!)]*$|\s(?:oh |no |ah )?(?:wait,? no|no,? wait|jk|just kidding|as a draft)[\s.!)]*$|\b(?:once|when|after|until) i (?:say (?:so|go|ok(?:ay)?|yes)|confirm|approve(?: it)?|give (?:you )?the (?:ok(?:ay)?|go(?:[- ]ahead)?))[\s.!)]*$|\b(?:ask|check with|show (?:it|that) to|show) me before (?:you )?send(?:ing)?\b(?: it| that)?[\s.!)]*$`, "i");
/**
 * The end of a message that orders a mail takes it back (E-2211): "Email bob the quote. scratch that". A bare "no" there is not enough, nor are words
 * after a colon or in quotes, which are for the reader of the mail. `orders`: whether some words order a mail.
 */
export function takesBackAtEnd(message: string, orders: (words: string) => boolean): boolean {
  if (message.length > 4_000) return false;
  const words = message.replace(/["“][^"”]{0,400}["”]/g, " ");
  const inside = [...words.matchAll(INSIDE)].at(-1);
  if (inside && !orders(words.slice(inside.index + inside[0].length))) return true;
  const last = AT_LAST.exec(words);
  if (last && !/:\s/.test(words.slice(0, last.index)) && !dictates(words.slice(0, last.index)) && !REPORTS(words.slice(0, last.index))) return true;
  // The refusal at the end, with the small talk before it: "... towels, oh wait no".
  const cut = [...words.matchAll(/[.,;:!?\n]+(?=\s|$)|\s[-–—]+\s/g)];
  if (/\b(?:thanks|thank you|thx|cheers)\W+(?:talk )?later\W*$/i.test(words)) return false; // that is goodbye
  let end = words.length, firm = false;
  for (const c of cut.reverse()) {
    const part = words.slice(c.index + c[0].length, end), kind = kindOf(part.replace(/[^\p{L}\p{N}\s'’]/gu, " "));
    if (kind === undefined) break;
    if (part.trim() && kind !== "small") {
      const before = words.slice(0, c.index), comma = c[0].includes(",");
      if (c[0].includes(":") || (comma && dictates(before))) return false;
      if (/:\s/.test(before) && !TURNS.test(part)) break; // the mail itself: "Email bob: thanks for the offer. Not this time."
      if (comma && REPORTS(before) && !TURNS.test(part) && !NEVER_MIND.test(part)) break;
      if (kind === "day") { if (comma || /\?\W*$/.test(words)) break; firm = true; }
      else firm ||= kind === "firm" || !/^\W*(?:no|nope|nah|naw|non|nein|nee|no (?:thanks|thank you|need))\W*$/i.test(part);
    }
    end = c.index;
  }
  return firm;
}

const NAME = String.raw`((?!(?:me|him|her|them|us|it|that|this|the|a|an|any\w*|every\w*|my|our|his|their)\b)[\p{L}\d][\p{L}\d@._+'’-]*)`, WHOM = `(?:to )?${NAME}`;
/** "Don't send it to bob", "instead of bob", "everyone except bob", "leave bob out". */
const RULED_OUT = new RegExp([
  String.raw`\b(?:do not|don['’]?t)\s+(?:send|e?mail|forward|text|message)\s+(?:(?:it|this|that|them|anything)\s+)?${WHOM}`, String.raw`\b(?:instead of|rather than|except(?: for)?|(?:everyone|everybody|all of them) but)\s+${WHOM}`,
  String.raw`\bleave\s+${NAME}\s+out\b`, String.raw`\b${NAME}\s+(?:should not|shouldn['’]?t|must not|mustn['’]?t)\s+(?:get|see|have|receive)\b`,
].join("|"), "giu");
/** "To me, not to bob". Only the whole name with nothing behind it: "not all of the boxes" is not Allison, "I am not rich" not Rich. */
const NOT_HIM = new RegExp(String.raw`(?<!\b(?:is|are|was|were|am|be|been|do|does|did|have|has|had|will|would|can|could|may|might|should|must|just|why|if|or|['’]s|['’]m|['’]re)\s)(?<![\p{L}\p{N}])not\s+${WHOM}(?=\s*(?:$|[.,;!?)\n]|(?:or|and|but|please|pls|though|this time|anymore)\b))`, "giu");
const AND_WHOM = new RegExp(String.raw`^\s*(?:,|,?\s*\b(?:or|and|nor)\b)\s*${WHOM}`, "iu");
/** The mail itself is to come to him: "send it to me", "send me the mail". Not "text me when he answers", "send me the tracking number". */
const MAILS = "(?:it|this|that|them|(?:the|that) (?:e-?mail|mail|message|draft|quote|text|reply|invoice))";
const TO_ME = new RegExp(String.raw`\b(?:send|forward|e?mail|text)\s+(?:${MAILS}\s+(?:only |just )?to\s+me|me\s+${MAILS})\b(?![^.!?\n]*\b(?:when|whenever|if|once|as soon as|after)\b)`, "i");
/** "Only to rita", "to rita only". */
const ONLY_TO = new RegExp(String.raw`\b(?:only|just)\s+to\s+${NAME}|\bto\s+${NAME}\s+(?:only|alone)\b`, "iu");
const partsOf = (recipient: string) => recipient.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const bare = (who: string) => who.toLowerCase().replace(/['’]s$|[.'’-]+$/g, "");
/** Whether a name or address he wrote means this recipient: "bob" is bob@example.com, bob.smith@... and "Bob Smith <rs@...>". `whole`: not the start of a name. */
function meansOne(who: string, recipient: string, whole = false): boolean {
  const name = bare(who), to = recipient.toLowerCase();
  if (name.includes("@")) return to.includes(name);
  const local = to.replace(/@[^\s>]*/g, "");
  return partsOf(local).some((p) => p === name || (!whole && name.length >= 3 && p.startsWith(name)));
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
  for (const [list, whole] of [[RULED_OUT, false], [NOT_HIM, true]] as const) for (const m of words.matchAll(list)) {
    let who = m.slice(1).find(Boolean), after = words.slice(m.index + m[0].length);
    for (let n = 0; who && n < 10; n++) { // "don't send it to bob or rita"
      const name = who, last = /^\s+([\p{L}][\p{L}'’-]*)/u.exec(after)?.[1]?.toLowerCase();
      for (const r of to.filter((r) => meansOne(name, r, whole))) {
        // "Not to bob smith, to bob jones": the surname tells them apart.
        const both = last !== undefined && partsOf(r).includes(last), rest = partsOf(after), first = partsOf(name)[0];
        if (both ? !rest.some((p, k) => k > 0 && p === first && rest[k + 1] === last) : !rest.includes(first!)) return true;
      }
      const next = AND_WHOM.exec(after);
      who = next?.[1];
      after = next ? after.slice(next[0].length) : after;
    }
  }
  const address = (r: string) => /[^\s<>,;"]+@[^\s<>,;"]+/.exec(r)?.[0]?.toLowerCase();
  /** The order before it named this address, and this message neither writes it nor says "to bob". */
  const named = (r: string) => { const a = address(r); return Boolean(a) && before.some((b) => b.toLowerCase().includes(a!)) && !words.toLowerCase().includes(a!) && ![...words.matchAll(new RegExp(String.raw`\bto\s+${NAME}`, "giu"))].some((m) => meansOne(m[1]!, r)); };
  if (/\b(?:and|also|too|as well|copy|cc|bcc)\b/i.test(words)) return false;
  return (TO_ME.test(words) || ONLY_TO.test(words)) && to.some(named);
}
