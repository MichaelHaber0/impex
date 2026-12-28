// Who is told to delete (E-1880)? How much goes is decided by the person's own words (forget.ts), and only by those that tell
// IMPEX to delete: "tell me everything you know about me and then forget my birthday" is about the birthday, and "write to my
// bank and ask them to delete my data" is about the bank. A part of a message tells IMPEX when it starts with the word for it,
// after a please or a "can you". "Ask them to", "remind me to", "I always" and "they" make it somebody else's. The rest is open
// (people leave out full stops): enough to forget one thing that is named, never enough for all of it.

const VERB = "(?:(?:forget|delete|erase|remove|wipe|clear|trash|get rid of|vergiss)\\b|(?:borra|elimina|olvida|supprime|oublie|efface|l[öo]sch)\\p{L}*)";
const FIRST_VERB = new RegExp(`(?<![\\p{L}\\p{N}'-])${VERB}`, "iu");
const STRONGER = "(?:purge|nuke|scrub|shred|expunge|destroy)\\s+(?=(?:all|any|everything|my|our|your|it|this|that|these|those)\\b)";
/** Other ways to say it: "I want all my data deleted", "I request the deletion of my data", "reset your memory"; and "under the GDPR", which names no part. */
const OTHER_WORDS: [RegExp, string][] = [
  [/\b(?:i(?:'?d| would)? (?:want|need|like)(?: to (?:have|get))?|(?:please|pls|plz|(?:can|could|would|will) (?:you|u|ya)) (?:have|get))\s+((?:my|our|all|everything|anything|this|that|these|those|what)\b[^.!?;,\n]{0,80}?)\s+(?:to be\s+)?(?:deleted|erased|removed|wiped|forgotten|gone)\b/gi, "delete $1"],
  [/\bi (?:hereby )?(?:request|want|demand|need|ask for) (?:the )?(?:(?:complete|full|immediate) )?(?:deletion|erasure|removal) of\b/gi, "delete"],
  [/\breset (?=(?:(?:your|the|this|our) )?(?:memory|chat|conversation|history)\b)/gi, "clear "],
  [/,? ?\b(?:under|as per|per|according to|pursuant to) (?:the )?(?:gdpr|ccpa|dsgvo|(?:eu |data protection |privacy )?laws?)\b,?/gi, ""],
  [new RegExp(`\\b${STRONGER}`, "gi"), "delete "],
  [/\ball of it\b/gi, "it all"], [/\bevery (?:single |last |little )?(?:thing|bit|detail)\b/gi, "everything"],
];
/** The user's own words ask to have something deleted. */
export const ASKS_TO_DELETE = new RegExp(`${FIRST_VERB.source}|\\b(?:deleted|erased|removed|wiped|forgotten|deletion|erasure|reset (?:(?:your|the|this|our) )?(?:memory|chat|conversation|history))\\b|\\b${STRONGER}`, "iu");

/** Nothing but these words and signs. One character or one phrase at a time: linear, as long as no word stands in the list twice. One that does is tried both ways each time it comes: 40 "ok" in a line took hours (E-2350). */
const only = (words: string): RegExp => new RegExp(`^(?:[^\\p{L}\\p{N}]|(?:${words})(?![\\p{L}\\p{N}]))*$`, "iu");
/** Said before the word for it, and IMPEX is still the one who is told. */
const TO_YOU = [
  "ok(?:ay)?|k+|hey|hi|hello|yo|oh|impex|ye(?:s|ah|a|p)|yup|sure|no|nah|nope|right|alright|cool|great|good|fine|perfect|nice|thanks|thank you|thx|ty|bro|dude|man|ugh|omg|wait|um+|uh+|hm+",
  "now|then|and|but|so|also|just|well|actually|first|finally|next|instead|please|pls|plz|kindly|simply|immediately|go ahead|make sure (?:to|you|u)|be sure to|feel free to|do me a favou?r",
  "(?:can|could|would) (?:you|u|ya)|will (?:you|u|ya) (?:please|pls|plz)|(?:can|could) we|(?:you|u|ya) (?:can|could|should|must|may|need to|have to|gotta|better)|(?:(?:i|we)(?: would|'?d)?(?: just| really)? )?(?:want|need|like|love) (?:you|u|ya|impex) to",
  "i (?:said|(?:told|asked) (?:you|u) to|(?:hereby )?(?:request|demand|insist)(?: that)? (?:you|u)(?: to)?)",
  "por favor|puedes|podr[ií]as|quiero que|ahora|s'il (?:te|vous) pla[iî]t|stp|svp|peux[ -]tu|pouvez[ -]vous|tu peux|veuillez|maintenant|bitte|kannst du|k[öo]nntest du|du kannst|jetzt|mal",
].join("|"), LEAD = only(TO_YOU);
/** Said right before the word for it, it makes it somebody else's, or a thing that happens, or not to be done. */
const THEIRS = new RegExp([
  "(?<!\\b(?:(?:you|u|ya)(?: have| need| ought| got)?|impex|(?:i|we)(?: would|'?d)?(?: just| really)? (?:want(?:ed)?|need|like|love)|help me|sure|free|try))\\s+to(?:\\s+(?:just|also|finally|please|even))?\\s+$", // "ask them to", "remind me to", "how to"
  "\\b(?:i|we|he|she|they|who|people|everyone|everybody|someone|somebody|nobody)(?:'?(?:ll|d|m|re|ve|s))?(?:\\s+(?:always|never|often|sometimes|usually|just|even|still|also|then|really|totally|probably|almost|mostly|easily|completely|might|may|will|would|could|can|cannot|can'?t|won'?t|don'?t|didn'?t|doesn'?t|should|must|do|did|does|gotta|gonna)){0,4}\\s+$",
  "\\b(?:you|u|ya)\\s+(?:always|never|often|sometimes|keep|still|did|do|even|already)\\s+$",
  "\\b(?:let|lets|makes?|made|have|has|had|saw|watch|helps?|helped)\\s+(?:(?!me\\b)(?:him|her|them|us|people)|(?<!help )me|(?:my|the|your|his|her|our|their)\\s+\\p{L}+)\\s+$",
  "(?:\\b(?:do not|don'?t|never|didn'?t|won'?t|not)(?:\\s+(?:you|u|ever|even))*\\s+|\\bn')$",
  "\\b(?:de|zu)\\s+$|(?:^|\\s)(?:à|d')\\s*$",
].join("|"), "iu");
/** The part before it in the same sentence has a verb that "and delete" goes on from: "ask them to close my account and delete my data". */
const TO_DO = /\bto\s+(?!(?:me|you|u|my|the|an?|your|his|her|our|their|this|that|it|him|them|us)\b)\p{L}{2}/iu, DOER = /\b(?:i|we|he|she|they|it|who)\b/i, TO_IMPEX = /\b(?:you|u|ya|impex|puedes|peux|pouvez|kannst|k[öo]nntest)\b/iu;

/** A new part of a sentence, and not one more thing of the same kind: "forget my name, my birthday and where I live" is one part. */
const SAME = "(?!(?:my|your|his|her|our|their|the|an?|any|all|every|some|where|what|when|how|who|that|which|was|que|lo|ce|les?|la|mis?|mes|ma|mon|meine?n?)\\b)";
const NEXT_PART = new RegExp(`,\\s+${SAME}|\\s+(?=(?:and|then|so(?! far\\b)|but|because|cause|y|et|und)\\s+${SAME})`, "iu");
/** Words that end an order and change nothing about it: those that `TO_YOU` does not have, and with them those that it has too. */
const AT_THE_END = "right away|rn|asap|at once|for good|once and for all|forever|completely|permanently|i mean it|i'?m serious|seriously|really|for real|fr|tysm";
const POLITE = `(?:${AT_THE_END}|please|pls|plz|now|right now|immediately|thanks|thank you|thx|ty|ok|okay|impex|bro|man|dude)`;
const POLITE_END = new RegExp(`(?:[ ,(–—-]{1,3}(?:and )?${POLITE}(?![\\p{L}\\p{N}])){1,6}$`, "iu"), ONLY_POLITE = new RegExp(`^(?:[^\\p{L}\\p{N}]|(?:and|${POLITE})(?![\\p{L}\\p{N}]))*$`, "iu");
/** Without the signs at its end; a question mark stays. */
function trimmed(s: string): string {
  let end = s.length;
  while (end > 0 && !/[\p{L}\p{N}?]/u.test(s[end - 1]!)) end--;
  return s.slice(0, end);
}

export interface Deletion {
  /** IMPEX is told to, it is somebody else's, or the words leave it open. */
  who: "impex" | "others" | "open";
  /** From the word for deleting on, without a please at its end: "forget my birthday". */
  what: string;
  /** More comes after it: in the same sentence, or anywhere but for a thanks. */
  goesOn: boolean;
  /** Nothing else is in the message, but for a greeting and a thanks. */
  alone: boolean;
  /** It ends with a question mark and does not begin with "can you". */
  asks: boolean;
  /** The message before and after this part. */
  prior: string; next: string;
  /** A quotation mark stands open before it, or its line begins with ">": it is shown, not given (E-1886). */
  quoted: boolean;
  /** Another line of the message is no greeting, no thanks and no order to delete: this one may stand in a text they pasted. */
  beside: boolean;
  /** What stands before and after it on its own line, without other orders to delete. */
  lead: string; rest: string;
}

const HELLO = only(`${TO_YOU}|there|again|everyone|bye|goodbye|good (?:morning|afternoon|evening|night)|(?:thanks|thank you|thx|ty) for \\p{L}+(?: \\p{L}+){0,3}|${AT_THE_END}`);
/** A greeting, a thanks, or nothing. */
export const isHello = (words: string): boolean => words.length <= 160 && HELLO.test(words);
/** A quotation mark opens and closes; an apostrophe within a word does neither. */
function inQuotes(before: string): boolean {
  if (/^\s*[>*]/.test(before.slice(before.lastIndexOf("\n") + 1))) return true;
  let double = false, curly = 0, angle = false, single = false;
  for (const { 0: mark, index } of before.matchAll(/["“”„«»']/g)) {
    if (mark === '"') double = !double;
    else if (mark === "«" || mark === "»") angle = !angle;
    else if (mark === "'") { if (/[\s(]/.test(before[index - 1] ?? " ")) single = !/^(?:\s|cause\b|cuz\b|til\b|em\b)/i.test(before.slice(index + 1, index + 7)); else if (!/[\p{L}\p{N}]/u.test(before[index + 1] ?? " ")) single = false; }
    else curly = mark === "”" ? 0 : curly + 1;
  }
  return double || angle || single || curly > 0;
}

/** Every part of a message that speaks of deleting. */
export function deletions(message: string): Deletion[] {
  const out: Deletion[] = [], where: { from: number; to: number }[] = [];
  let text = message.replace(/[’‘`]/g, "'").replace(/[^\S\n]+/g, " "), at = 0;
  for (const [said, as] of OTHER_WORDS) text = text.replace(said, as);
  for (const raw of text.split(/((?<=[.!?;])\s+|\n+)/u)) {
    const from = at;
    at += raw.length;
    if (!FIRST_VERB.test(raw)) continue;
    const full = trimmed(raw), asks = full.endsWith("?"), sentence = trimmed(asks ? full.slice(0, -1) : full).replace(POLITE_END, ""), parts = sentence.split(NEXT_PART);
    let pos = 0;
    for (const [i, part] of parts.entries()) {
      if (out.length > 12) break;
      const start = sentence.indexOf(part, pos), verb = FIRST_VERB.exec(part);
      pos = start + part.length;
      if (!verb) continue;
      const before = part.slice(0, verb.index), earlier = sentence.slice(Math.max(0, start - 400), start), next = text.slice(from + pos);
      // After "ask them to close it and" the word is theirs as well, unless IMPEX is spoken to again.
      const shared = i > 0 && !TO_IMPEX.test(before) && (TO_DO.test(earlier) || (/^\W*(?:and|y|et|und)\b/i.test(before) && DOER.test(earlier)));
      const who = before.length <= 160 && LEAD.test(before) ? (shared ? "open" : "impex") : THEIRS.test(before.slice(-90)) ? "others" : "open";
      out.push({ who, what: part.slice(verb.index, verb.index + 300).trim(), goesOn: !ONLY_POLITE.test(next.slice(0, 200)), alone: ONLY_POLITE.test(next.slice(0, 200)) && isHello(text.slice(0, from + start + verb.index)), asks: asks && !TO_IMPEX.test(before), prior: text.slice(0, from + start), next, quoted: inQuotes(text.slice(0, from + start + verb.index)), beside: false, lead: "", rest: "" });
      where.push({ from: from + start, to: from + pos });
    }
    if (out.length > 12) return out.slice(0, 12).map((d) => ({ ...d, who: "open" })); // a long text about deleting is no order
  }
  if (!out.length) return out;
  // Quick texts one after the other arrive as lines of one message, and so does a pasted letter.
  let end = 0;
  const lines = text.split("\n").map((line) => { const from = end; end += line.length + 1; return { from, to: from + line.length, orders: where.filter((x, i) => out[i]!.who === "impex" && x.from >= from && x.from < end) }; });
  const without = (from: number, to: number, orders: readonly { from: number; to: number }[]): string => { let said = "", at = from; for (const o of orders) if (o.from >= from && o.to <= to) { said += text.slice(at, o.from); at = o.to; } return said + text.slice(at, to); };
  const others = lines.filter((l) => !l.orders.length && !isHello(text.slice(l.from, l.to)));
  return out.map((d, i) => {
    const own = where[i]!, line = lines.find((l) => own.from >= l.from && own.from <= l.to)!;
    return { ...d, beside: others.some((l) => l !== line), lead: without(line.from, own.from, line.orders), rest: without(own.to, line.to, line.orders) };
  });
}
/**
 * The words tell IMPEX to delete something it keeps, so they are no fact about the person (E-2032). "My trash day is tuesday",
 * "don't forget my daughter is allergic to nuts" and "i want my tattoo removed" have a word for it too, and are facts.
 */
export const ordersDeletion = (text: string): boolean => deletions(text).some((d) => d.who === "impex" && (FIRST_VERB.test(text) || /\b(?:data|info\w*|everything|all|notes?|memor\w*|messages?|chats?|history|account)\b/i.test(d.what)));
