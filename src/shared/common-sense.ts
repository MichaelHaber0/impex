// How to read what a person writes, the same on the owner's line and the public line (ADR-0379, owner 2026-12-22: "Give IMPEX
// common sense so it could know what somone is talking about if they mess up when talking about it").
//
// The words for the model are here; what code can settle by itself is settled in code: a mistyped command word (typos.ts), a
// line of a song (song-words.ts), a name in a list. A guess is never used for who gets something or what goes away.

/** Part of the system prompt on both lines. Kept short: it goes with every request. */
export const COMMON_SENSE = "Common sense: people mistype, misquote and mix up names. Answer what they most likely mean, read with the talk before it, and say briefly what you read differently "
  + "(\"Sapiens is by Harari, so...\"). Ask only when two meanings are equally likely. Never guess who gets a message or money, or what is deleted or cancelled: name the one you think they mean and ask. "
  + "A line from a song or film is a quote, not news about them. Never make up a fact, name, price, link, quote or lyrics: look it up or say you're unsure.";

/** The same for a model whose allowance per minute cannot take the whole prompt (ADR-0282). */
export const COMMON_SENSE_SHORT = "- People mistype and mix up names: answer what they most likely mean and say what you read differently. Never guess who gets a message or money, or what is deleted: ask. "
  + "Never make up facts, quotes or lyrics. \"No\" or \"wrong\" means your last answer was wrong: answer differently.";

/** Said for one message that turns the last answer down, so that a small model does not defend it, repeat it or apologise for nothing. */
export const LAST_ANSWER_WRONG = "This message says that your last answer was wrong. Do not repeat or defend it. Read again what they asked before it and what they add now, work out what else they could mean, check it with a tool where one can, and answer that. "
  + "If nothing else fits, say what you understood and ask one short question.";

/** Said for one message that only tells something (E-2903): a free model looked a told hotel up and planned a "trip brief". */
export const TOLD_ONLY = "This message tells you something and asks for nothing. Answer it briefly from what you know, and remember what will matter later. Look nothing up and start nothing he did not ask for.";

/** A wish, a question or an order anywhere in it, or something to work on (a link, a file, code, an error). */
const WANTS = /\?|\b(?:please|pls|plz|can (?:you|u)|could (?:you|u)|would (?:you|u)|will (?:you|u)|help|needs?|want|wanna|would like|['’]d like|wish|looking for|have to|has to|got to|gotta|must|should|let me know|remind|remember|(?:keep|save|store|note|log|add|put|write) (?:it|that|this|them)|don['’]?t forget|wonder|curious|any (?:idea|chance|tips?)|from now on|always|never|so (?:find|book|add|check|get|tell|make|send|set)|how|what|why|which|who|errors?|fails?|failed|broken|bug|crash\w*)\b|https?:\/\/|\b[\w-]+\.(?:ts|js|py|json|csv|pdf|docx?|xlsx?|txt|md|html|css)\b|[`{};=]|\n/i;
/** What may be a job although nobody orders it (E-2907): a word to IMPEX, a wish, a "not", a trouble, or news about something IMPEX keeps for him. */
const MAY_BE_A_JOB = new RegExp([
  String.raw`\b(?:you|u|ur|your|impex|would|could|might|hop(?:e|es|ing)|prefer|appreciate|(?:love|like) (?:an?|to|some)|try(?:ing)?|look(?:ing)?|search\w*|think(?:ing)?|consider\w*|decid\w*|mood|ready|wait(?:ing)?|after (?:an?|some))\b|['’]d\b`,
  String.raw`\b(?:no|not|nothing|nobody|none|cannot|without|(?:do|does|did|is|are|was|were|wo|ca|have|has)nt)\b|n['’]t\b`,
  String.raw`\b(?:stuck|lost|late|slow|down|dead|died|dying|jammed|leak\w*|missing|wrong|problems?|issues?|trouble|hurts?|pain|sick|ill|sad|depress\w*|anxious|scared|worried|afraid|stress\w*|upset|alone|lonely|tired|hate|struggl\w*|emergency|accident|stolen|hacked|locked|expired|due|owe\w*|hungry|bored|off|out of|stop\w*|forg[eo]t\w*|again|twice|noises?|sticks|hint(?:ed|ing)?|mention(?:ed|ing)|(?:want|need|prefer|miss)ing)\b`,
  String.raw`\b(?:paid|done|finished|completed|cancel\w*|moved (?:my|our|the|it)|reschedul\w*|postponed|now|instead|changed|bills?|rent|taxes|lists?|reminders?|appointments?|meetings?|calendar|tasks?|to-?dos?|goals?|budget|subscriptions?|files?|documents?|reports?|e-?mails?|inbox|messages?|texts?|orders?|invoices?|photos?|pills?|attached)\b`,
].join("|"), "i");
/** A doing word with its object: "find me", "book a table", "tell Dan". Behind a comma or a place it is an order. */
const DOES_IT = /\b(?:find|get|give|show|tell|ask|make|bring|grab|pick|check|write|draft|create|build|fix|change|update|open|close|start|stop|run|let|book|buy|call|text|send|set|move|turn|play|put|add|delete|schedule|plan|recommend|suggest) (?:me|us|him|her|them|it|my|our|his|their|the|an?|some\w*|two|three|\d+|up|\p{Lu}\p{Ll}+)\b/u;
const HIM = /^(?:i|we|he|she|they|it|there|that|this)(?:['’](?:m|s|ve|re|ll))?(?![\p{L}\p{N}'’])/iu, HIS = /^(?:my|our|his|her|their|the)\s.*(?:\b(?:is|are|was|were|will|has|have|had|got|\p{Ll}{2,}(?:ed|[^\Ws]s))\b|\p{L}['’](?:s|re|ll|ve)\s)/iu;
/** A time or a place, set apart or in front of who it is about: "on Friday", "In June we ...". */
const WHERE = /^(?:today|yesterday|tomorrow|tonight|on|in|at|from|until|till|since|for|with|near|next|last)\b/i;
/** Behind "and" the same person goes on: "and fly back on May 23", "and works at a bank". Nobody words an order so. */
const GOES_ON = /^(?:am|is|are|was|were|will|have|has|had|fly|come|go|drive|leave|land|arrive|return|head|stay|live|flew|came|went|drove|left|met|saw|ate|got|\p{Ll}{2,}(?:ed|[^\Ws]s))\b/u;
const BY_THE_WAY = /^(?:(?:btw|fyi|oh|ah|so|well|also|ok(?:ay)?|hey|heads up|by the way|guess what|finally|that['’]?s all)(?:[\s,!]+|$))+/i;

/**
 * The message only tells something: each part of it states a thing about him or his day ("My flight lands at 6", "We're moving to
 * Denver"), and nothing in it asks, wishes, orders or is in trouble. Anything unclear is not told apart: a wrong no costs nothing
 * here, and a wrong yes tells the model to leave his order undone ("I'm in Boston, find me a good ramen place").
 */
export function onlyTells(text: string): boolean {
  const t = text.trim().replace(/\bjust so you know\b/gi, "fyi");
  if (t.length < 12 || t.length > 300 || WANTS.test(t) || MAY_BE_A_JOB.test(t) || DOES_IT.test(t)) return false;
  const parts = t.split(/[.!…:,]+(?:\s+|$)|\s+[-–—]+\s+|\s+(?=(?:and|but|because)\s)/u).map((p) => p.trim().replace(BY_THE_WAY, "")).filter(Boolean);
  let who = false;
  const told = parts.every((part, i) => {
    const and = /^(?:and|but|because)\s+/i.exec(part), p = and ? part.slice(and[0].length).replace(BY_THE_WAY, "") : part;
    if (HIM.test(p) || HIS.test(p) || (WHERE.test(p) && /\b(?:i|we|he|she|they)\b/i.test(p))) return (who = true);
    return !p || (i > 0 && (and !== null && GOES_ON.test(p) || /^(?!(?:br|r|s|p)ing\b)\p{Ll}+ing\b/u.test(p))) || (WHERE.test(p) && p.split(/\s+/).length <= 5);
  });
  return told && who;
}

const NO = "(?:no+|nope|nah|wrong|incorrect|false)";
const NOT_IT = "(?:(?:that|this|it)(?:'?s| is| was)? ?(?:wrong|incorrect|false|not|isn'?t|ain'?t|wasn'?t|the wrong)|(?:that|this|it) (?:isn'?t|ain'?t|wasn'?t)|you(?:'?re| are) wrong)";
/** The whole message is the no: "no", "wrong", "that's not it", "not that one", "try again". */
const BARE = new RegExp(`^(?:(?:${NO}|${NOT_IT}(?: (?:it|this|that|right|correct|true|one|(?:the (?:right )?|that )(?:one|answer)|what i (?:meant|asked|said|wanted)(?: for)?))?|it (?:isn'?t|is not)|not (?:it|this|that|right|correct|true)(?: one)?|not what i (?:meant|asked|said|wanted)(?: for)?|try again)[\\s,.!?]*)+$`, "i");
/** The no comes with what was meant: "no i meant the one by drake", "wrong song", "that's not the song", "not that one, the second". */
const WITH_MORE = new RegExp(`^(?:${NO}[\\s,.!]+(?:i (?:meant|mean|said|asked|wanted|was (?:asking|talking|thinking))\\b|(?:it|that|this|he|she|they)(?:'?s| is| was|'?re| are| isn'?t)\\b(?! (?:all|it|fine|ok(?:ay)?|good|great|alright|all right|cool|perfect|enough|everything|nothing)\\b)|the (?:other|one|first|second|third|last|next|song|movie|film|book|show|band|singer|guy|person)\\b|not\\b(?! (?:now|yet|today|tonight|tomorrow|really|necessary|needed|at all|for now|right now|sure|this time)\\b))`
  + `|(?:i meant|i was (?:asking|talking) about)\\b(?! to\\b)|${NOT_IT} (?:the|a|what|who|where|when|how|by|from)\\b|(?:that'?s |that is |you (?:got|have|gave me) )?(?:the )?wrong (?:one|song|movie|film|book|show|band|singer|artist|guy|person|name|answer|city|place|day|date|time|year|language|thing)(?=\\s*(?:$|[,.!?]|(?:i|it|its|it's|not|try|again|bro|man|dude|mate|impex)\\b))|not (?:that|this) one\\b)`, "i");

/** The message says that the last answer was not right: a bare "no" or "that's not it", or a no together with what was meant. */
export function rejectsAnswer(text: string): boolean {
  const t = text.trim().replace(/[’`]/g, "'");
  return t.length > 0 && (t.length <= 80 && BARE.test(t) || t.length <= 200 && WITH_MORE.test(t));
}

/** The whole message is a no: it does not say what else was meant. */
const bareNo = (text: string) => { const t = text.trim().replace(/[’`]/g, "'"); return t.length <= 80 && BARE.test(t); };
const GO_ON = /^(?:continue|go on|keep going|and|more|ok(?:ay)?|yes|yeah|please|thanks?(?: you)?)[.!?]*$/i;

/** What a bare "no" is about: the last thing the person wrote that says something by itself, or "". `said`: their messages, oldest first. */
export function askedBefore(said: readonly string[]): string {
  return said.findLast((t) => t.trim() !== "" && !bareNo(t) && !GO_ON.test(t.trim())) ?? "";
}

const LEANS = /^\s*(?:(?:and|also|but|or|then|so|instead|same|what about|how about)\b|(?:make|do|say|write|send|explain|translate|change|shorten|fix|finish|read|open|show|give me|tell me|try) (?:it|that|this|them|those|these|more|me more)\b|in (?:english|spanish|french|german|hebrew|italian|arabic|russian)[.!?]*$)/i;
const EMPTY = new Set(("a an the i it its that thats this these those them they he she him her his is are was were do does did done can could would will should what whats why how who when where which "
  + "one ones first second third fourth last next previous other another again more less shorter longer same yes yeah yep ok okay no not nope sure please pls now then and or but so go on keep going continue proceed finish "
  + "me my mean meant said for of to in on about with explain come").split(" "));

/** The message says nothing without the talk before it: "continue", "the second one", "what about tomorrow", "make it shorter", "no". */
export function needsTalk(text: string): boolean {
  if (rejectsAnswer(text) || LEANS.test(text)) return true;
  const words = text.toLowerCase().match(/[\p{L}\p{N}'’]+/gu) ?? [];
  return words.length > 0 && words.length <= 12 && words.every((w) => EMPTY.has(w.replace(/['’]/g, "")));
}

const LEAD = /^(?:(?:and|also|but|or|then|so|ok(?:ay)?|hey|oh|wait|actually|btw|by the way|please|pls)[\s,]+)+/i;
const POLITE = /^(?:can|could|would|will) (?:you|u) (?:(?:please|pls|just|also|maybe) )*/i;
const ASKS = /^(?:who|what|when|where|why|how|which|whose|whom|is|are|was|were|do|does|did|am|has|have|had|should|would|could|can|will)(?:['’]?s|['’]re|n['’]t)?\b/i;
/** Says how the work at hand is to be: "make it shorter", "in spanish", "shorter", "add bob". */
const ORDERS = new RegExp("^(?:(?:make|do|say|write|send|explain|translate|change|shorten|fix|finish|read|open|show|give|tell|try|put|keep|turn|redo|rewrite) (?:me )?(?:it|that|this|them|those|these|more|another)"
  + "|add|remove|include|leave out|take out|use|skip|mention|instead|not|don['’]?t|with|without|only|just|in|(?:a (?:bit|little) |much )?(?:more|less|shorter|longer|simpler|bigger|smaller|faster|better|funnier|nicer))\\b", "i");

/**
 * Sent while an answer is being written, the message asks for something more ("and 3+3?", "what about tomorrow", "who sings it")
 * instead of changing what was asked ("can you make it shorter?", "in spanish?"): it gets an answer of its own.
 */
export function asksMore(text: string): boolean {
  const t = text.trim().replace(LEAD, ""), wish = t.replace(POLITE, "");
  if (!t || rejectsAnswer(text) || ORDERS.test(wish)) return false;
  return /\?\s*$/.test(t) || ASKS.test(t);
}

/** The reply before it asked something or offered to do something: then "no" answers that, and nothing was wrong. */
export function askedSomething(reply: string): boolean {
  const t = reply.trim().slice(-2_000).replace(/[\s"”')\]*_\p{Extended_Pictographic}\u{FE0F}\u{200D}]+$/u, "");
  return /\?$/.test(t) || /\b(?:want me to|shall I|should I|would you like|do you want|let me know if)\b[^\n]*$/i.test(t);
}
