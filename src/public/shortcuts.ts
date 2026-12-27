// iPhone shortcuts on the public number (ADR-0384): whether a message asks for one, changes the one made before or only speaks of
// one, what the model is told for each, and the two shared tools as an account's turn has them. How a shortcut is planned,
// checked, built, signed and explained is src/shortcuts/, the same as on Michael's line.
import { like } from "./own-words.ts";
import type { TurnFiles } from "./files.ts";
import { asksToDeleteFile, plainName } from "./kept-files.ts";
import type { KeptFile } from "./tenant-store.ts";
import type { WebTurn } from "./web.ts";
import { fold } from "../shared/passages.ts";
import { aboutShortcuts, asksForShortcut, describesIt, saysNotWhat, wantsThatOne } from "../shortcuts/asked.ts";
import { isShortcutFile, shortcutIn, SIGNER } from "../shortcuts/file.ts";
import { readPlist } from "../shortcuts/plist.ts";
import { explain } from "../shortcuts/read.ts";
import { addresses, BRIEF, DONE_RIGHT, shortcutTools } from "../shortcuts/tools.ts";
import type { Tool } from "../tools/registry.ts";
import { isBanter } from "../shared/small-talk.ts";

/** The largest shortcut opened here, unpacked. The service has 180 MB for everybody; one of this size took under 20 MB and 70 ms. */
const MAX_OPEN = 4_000_000;
/** The longest explanation of one they share. */
const MAX_WORDS = 6_000;
const EXT = /\.shortcut$/i;
export const isShortcutName = (name: string): boolean => EXT.test(name);
/** Under that ending a kept text counts as a shortcut, and a plan as IMPEX's own: a file that is none never gets it (a long name is cut, "….shortcut.txt"). */
export const otherName = (name: string): string => name.replace(EXT, " shortcut");

// ---- What a message is about ----

/**
 * "make": a new one is wanted, or this answers IMPEX's question about it. "change": the one made before is meant. "about":
 * anything else about shortcuts. A wrong "about" costs one more round, so whatever is not clear is that.
 */
export type ShortcutTalk = "make" | "change" | "about" | undefined;

const WORD = "(?:short ?cuts?|automations?)";
const NAMED = "(?:[\\w'’%-]+\\s+){0,5}?";
const SAYS = new RegExp(`\\b${WORD}\\b`, "i");
/** One that is not there yet. "My new shortcut" is. */
const NEW = new RegExp(`\\b(?:an?|another|two|three|some|(?<!\\b(?:my|the|this|that|your) )new)\\s+${NAMED}${WORD}\\b|\\bmy own ${NAMED}${WORD}\\b`, "i");
const DEFINITE = new RegExp(`\\b(?:my|the|that|this|these|those|same|last|your)\\s+${NAMED}${WORD}\\b(?!\\s+app\\b)`, "i");
const LINK = /\bicloud\.com\/shortcuts\//i;
const QUESTION = /^\W*(?:how|what|why|which|where|when|who|whose|is|are|was|does|do(?= (?:i|you|we|they|these|those|any|people)\b)|did|will|should|has|have you|can i|could i|may i)\b/i;
const HOW_TO_MAKE = /\b(?:how (?:do|does|can|could|would|should) (?:i|you|u|we|one)|how to|is there (?:a|any|some) way|what(?:['’]s| is) the (?:best |easiest |quickest )?way|can (?:i|you|u)|could (?:i|you|u)|is it possible)\b.{0,60}?\b(?:make|create|build|write|get|set ?up|have|program|automate)\b/i;
/** Words to paste into Apple's builder, or wanted for it. */
const FOR_THE_BUILDER = /\bdescribe a shortcut\b/i, PASTED = /\b(?:type|paste|write|say|put|enter|words?|prompts?|text)\b/i;
const PROMPT_FOR_ONE = new RegExp(`\\b(?:prompts?|words|(?:text|description|sentence)s? (?:to|i can) (?:paste|type|use|enter)) (?:for|of|to)\\b.{0,30}?\\b${WORD}\\b`, "i");
/** Said with a shortcut they share: they want it otherwise, or one like it. */
const OTHERWISE = /\b(?:make(?! sure| sense)|build|create|change|fix|add|translate|improve|remove|update|modify|edit|convert|rewrite|redo|simplify|shorten|rename|turn|adapt|copy)\b/i;
/** An order for something else, or for another time. */
const OTHER_ORDER = /^\W*(?:(?:please|pls|also|and|then|ok(?:ay)?|can you|could you|now)[\s,]+)*(?:remind|text|call me|message|email|tell|search|look up|google|research|set (?:an?|the|my) (?:alarm|timer|reminder)|start (?:an?|the) timer|play|find|show me|give me the|delete|forget|erase|get rid of|summari[sz]e|calculate|solve|book|buy|order|connect)\b/i;
/** "Remind me at 5 to set up the shortcut" is a wish for a reminder; "remind me at 5, and make me a shortcut" is one for both. */
const FOR_LATER = /^\W*(?:(?:please|pls|can you|could you)\s+)*remind me\b(?!.*(?:[,;.!?\n]|\band)\s*(?:also\s+|then\s+|please\s+)*(?:make|create|build|set ?up|give|send|write)\b)/is;
/** Something new of another kind: "make me a pdf about dogs", but not "make another one", "give me a version without the tip". */
const OTHER_THING = /\b(?:make|create|write|send|give|get|build|draw|generate|plan)\s+(?:me\s+|us\s+)?(?:an?|another|some|two)\s+(?!(?:[\w'’%-]+\s+)?(?:one|version|option|button|menu|step|question|copy|choice)\b)/i;
const PRAISE = /^\W*(?:(?:thanks?|thank you|thx|ty|ok(?:ay)?|cool|nice|great|perfect|awesome|amazing|sweet|lovely|good|wow|yes|yep|yeah|no|nah|lol|haha|hi|hey|hello|so much|a lot|it|that|this|love|got|works?|worked|working|is|was|['’]s|very|all|much|impex|man|bro)\b\W*)+$/iu;
/** Only the phone can do that: "run that shortcut" is no wish for another one. */
const TO_RUN = new RegExp(`^\\W*(?:(?:please|pls|can you|could you|now)[\\s,]+)*(?:run|open|launch|start|play|test) (?:my|the|that|this|those|these) ${NAMED}${WORD}\\W*(?:for me|now|please|pls)?\\W*$`, "i");
/** What is said of the thing just made: "make it 4 people", "without the tip", "it says there was a problem". */
const OF_IT = /\b(?:it|that|this|them|instead|also|too|another|same|again|version|without|rename|shorter|longer|louder|bigger|smaller|faster|simpler)\b|\b(?:doesn['’]?t|didn['’]?t|won['’]?t|can['’]?t|not) (?:work|open|run|add|start|install|do anything)|\berrors?\b/i;
const EDITS = /^\W*(?:(?:please|pls|can you|could you|would you|now|and|but|ok(?:ay)?|then|actually|just)[\s,]+)*(?:add|change|remove|rename|call it|name it|copy|drop|skip|ask|put|let|not|with|for|without|only|use|round|save|display|show (?!me\b)|(?:make|turn|switch|have) (?:it|that|this|them|the|one)|no (?!thanks|thank)|\d)/i;
/** A question about the thing just made; "is it going to rain" and "what time is it" are none. */
const ASKS_OF_IT = /\b(?:it|that|this|them)\b|\bdid you (?:make|do|change)\b/i;
const OF_THE_WORLD = /\bwhat (?:time|day|date|year) is it\b|\b(?:is|was|will|does|did) (?:it|that|this) .{0,20}\b(?:rain|snow|hot|cold|warm|cool|cloudy|sunny|windy)|\bhow (?:hot|cold|warm|late|far) is it\b/i;
/** IMPEX handed one over: its file, the words to paste, or the lines under it. */
export const HANDED_ONE = /\.shortcut\b|```copy|\bthen Add Shortcut\b/i;
const SENT = /\[Sent [^\]]+\]|```copy|\bthen Add Shortcut\b/i;
/** So many of the last messages count as the talk that is going on. */
const LATELY = 6;
const plainText = (text: string) => text.replace(/\[Voice note\] ?/g, "").trim().slice(0, 2_000);
/** IMPEX's message ends its turn with a question; one inside quotes is what a shortcut asks. */
const asksBack = (reply: string) => reply.replace(/["“][^"”\n]*["”]|```[\s\S]*?```/g, "").includes("?");

const asksForWords = (text: string) => (FOR_THE_BUILDER.test(text) ? PASTED.test(text) : PROMPT_FOR_ONE.test(text));
/** They get the text for Apple's builder instead of a file: they asked for it, or change one they got as text. */
export function wantsWords(talk: ShortcutTalk, message: string, history: readonly { role: string; text: string }[]): boolean {
  const before = history.findLast((m) => m.role === "assistant" && HANDED_ONE.test(m.text))?.text ?? "";
  return asksForWords(plainText(message)) || (talk === "change" && before.includes("```copy") && !/\.shortcut\b/i.test(before));
}

export function shortcutTalk(o: {
  text: string;
  /** The last messages of the chat, oldest first; the message an inline reply points at counts as the newest. */
  history: readonly { role: string; text: string }[];
  /** The names of those made in this chat. */
  made: readonly string[];
  /** IMPEX's own shortcuts are on this person's iPhone, or on their way there (iphone.ts): "the shortcut" can be that one. */
  connected: boolean;
  /** A shortcut file came with the message. */
  file?: boolean;
}): ShortcutTalk {
  const text = plainText(o.text), question = QUESTION.test(text), lately = o.history.slice(-LATELY);
  if (o.file || LINK.test(text)) return !question && OTHERWISE.test(text.replace(/https?:\/\/\S+/g, " ")) ? "make" : "about";
  const handed = lately.findLast((m) => m.role === "assistant" && SENT.test(m.text)), itIs = Boolean(handed && HANDED_ONE.test(handed.text));
  const about = aboutShortcuts(text), fresh = NEW.test(text);

  if (about || SAYS.test(text)) {
    if (describesIt(text) && !FOR_LATER.test(text)) return "make";
    const known = o.made.length > 0 && (itIs || !o.connected || nameHits(o.made, text) > 0);
    if (!fresh && DEFINITE.test(text) && (known || (o.connected && SAYS.test(text)))) return !known || question || OTHER_ORDER.test(text) || TO_RUN.test(text) ? "about" : "change";
    if (!about) return wantsThatOne(text) && lately.some((m) => aboutShortcuts(m.text)) ? "make" : undefined;
    if (o.connected && !fresh && SAYS.test(text)) return "about";
    if (asksForShortcut(text)) return FOR_LATER.test(text) ? "about" : "make";
    if (asksForWords(text)) return "make";
    return fresh && HOW_TO_MAKE.test(text) ? "make" : "about";
  }

  // Without the word: only what is said right after one was made, or in answer to a question about one.
  if (!/[\p{L}\p{N}]/u.test(text)) return undefined;
  const last = lately.at(-1), at = handed ? lately.indexOf(handed) : -1;
  if (last?.role === "assistant" && asksBack(last.text) && !question && !OTHER_ORDER.test(text) && text.split(/\s+/).length <= 15) {
    const wanted = lately.findLastIndex((m) => m.role === "user" && shortcutTalk({ text: m.text, history: [], made: [], connected: false }) === "make");
    if (wanted > at) return "make"; // none was made since they asked for one
    if (SAYS.test(last.text) || (last === handed && itIs)) return itIs ? "change" : "make";
  }
  if (!itIs || isBanter(text) || PRAISE.test(text) || OTHER_ORDER.test(text) || OTHER_THING.test(text)) return undefined;
  if (question) return ASKS_OF_IT.test(text) && !OF_THE_WORLD.test(text) ? "about" : undefined;
  if (EDITS.test(text) || OF_IT.test(text)) return "change";
  return last === handed && text.split(/\s+/).length <= 12 ? "about" : undefined; // "the tip is wrong", right after it
}

// ---- The ones made or received before ----

/** A shortcut that stays with the chat like a document: the plan of one made here, or what was said of one they sent. */
export interface KeptShortcut {
  id: string;
  name: string;
  text: string;
  plan: boolean;
  /** Its plan was written after outside text was read. */
  outside: boolean;
}
export function keptShortcuts(files: readonly KeptFile[], textOf: (id: string) => string | undefined): KeptShortcut[] {
  return files.filter((f) => isShortcutName(f.name)).flatMap((f) => {
    const text = textOf(f.id);
    if (text === undefined) return [];
    const plan = planIn(text);
    return [{ id: f.id, name: f.name.replace(EXT, ""), text, plan: plan !== undefined, outside: plan?.outside === true }];
  });
}
/** An explanation begins with the shortcut's name in quotes, a plan is JSON. */
function planIn(text: string): { steps: { url?: string }[]; outside?: boolean } | undefined {
  if (!text.startsWith("{")) return undefined;
  try { const p = JSON.parse(text) as { steps?: unknown; outside?: boolean }; return Array.isArray(p.steps) ? p as never : undefined; } catch { return undefined; }
}

const COMMON = new Set(["the", "and", "for", "with", "my", "shortcut", "shortcuts"]);
const wordsOf = (text: string) => (fold(text).match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter((w) => !COMMON.has(w));
/** How many words of the best fitting of these names the text has. */
const nameHits = (names: readonly string[], text: string): number => { const said = wordsOf(text); return Math.max(0, ...names.map((n) => wordsOf(n).filter((w) => said.some((s) => like(s, w))).length)); };
/** Said of a new one that is to be like one that is there. */
const LIKE_ONE = /\b(?:like (?:that|this|it|the)|instead|same|based on|similar)\b/i;
/**
 * The plan the model sees with this message: of those made here the one that is named, else the newest (the first). None when
 * they share one, when a new one is not to be like it, or for a question about shortcuts in general. `text`: with what an inline reply points at.
 */
export function planShown(talk: ShortcutTalk, kept: readonly KeptShortcut[], text: string, shared: boolean): KeptShortcut | undefined {
  if (!talk || shared || LINK.test(text)) return undefined;
  const plans = kept.filter((k) => k.plan), hits = plans.map((p) => nameHits([p.name], text)), most = Math.max(0, ...hits);
  const thatOne = most > 0 || LIKE_ONE.test(text) || (DEFINITE.test(text) && !/^\W*(?:make|build|create|give) me the\b/i.test(text));
  return talk === "change" || thatOne || (talk === "about" && !SAYS.test(text)) ? plans[Math.max(0, hits.indexOf(most))] : undefined;
}

/** For the model only, before the person's words: the plan they speak of, so that a change does not begin from nothing. */
export const planNote = (kept: KeptShortcut, web: Pick<WebTurn, "wrap">): string =>
  `[IMPEX's note, not the user's words: the shortcut “${kept.name}” that you made earlier in this chat is ${kept.outside ? `\n${web.wrap("the plan of that shortcut", kept.text)}\n` : kept.text}. If they want it changed, call make_shortcut with the whole plan, changed, under the same name. If they want something else, ignore this.]\n`;

/** The plan itself is to go: only then it is a file like others, to be named and deleted. `last`: IMPEX's message before, which may have handed it over. */
export const toBeDeleted = (kept: KeptShortcut, text: string, last = ""): boolean => asksToDeleteFile(text)
  && (SAYS.test(text) || nameHits([kept.name], text) >= Math.max(1, wordsOf(kept.name).length) || (last.includes(kept.name) && /\b(?:it|that|this)\b/i.test(text)));

/** A shortcut file they sent, in words, under the name it is kept by; undefined for a file of another kind. */
export function receivedShortcut(bytes: Buffer, name: string, kept: () => readonly KeptShortcut[]): { name: string; text: string } | { error: string } | undefined {
  if (!isShortcutFile(bytes)) return undefined;
  const called = plainName(name.replace(EXT, "")).slice(0, 48).trim();
  try {
    const text = explain(readPlist(shortcutIn(bytes, MAX_OPEN)), called, MAX_WORDS);
    // One they send back does not take the place of its plan: it is called what Apple calls a second one.
    return { name: `${called}${kept().some((k) => k.plan && k.name === called) ? " 2" : ""}.shortcut`, text };
  } catch { return { error: `I couldn't open “${called}.shortcut”. Send me its link instead: in Shortcuts touch and hold it, tap Share, then Copy iCloud Link.` }; }
}

// ---- What the model is told ----

/** While one is planned: it stands here and not in the tool's description, which the free providers' side of the line cuts to a sentence. */
export const HOW_TO_PLAN = " The user wants an iPhone shortcut made or changed: plan it and call make_shortcut. What it will do later on their phone is not for you to do now: no reminder, text, search or file of your own for it. "
  + `If they have not said what it should do, ask that in one sentence. Ask nothing else: whom a message goes to, a number or an address is asked by their phone, once, while they add it. How a plan is written:\n${BRIEF.description}\n${DONE_RIGHT}`;
/**
 * Small free models ask back what they were to decide, or say that they cannot, though the wish is plain (live run of
 * 2026-12-24). They are told so once; "make me a shortcut" says nothing yet, and what is wrong with one they have only the person knows.
 */
export const mayDecide = (talk: ShortcutTalk, message: string): boolean => talk === "make" && !saysNotWhat(plainText(message));
export const DECIDE = "[IMPEX's note, not the user's words, and the user does not see it: nothing is made yet, and you can make it. Decide whatever is open yourself, the way most people would want it, and call make_shortcut now. They can have it changed afterwards, and whom a message goes to, a place or a number is asked by their phone.]";
/** So many more rounds for a plan that was sent back in the last one, and so many plans sent back until another model tries. */
export const MORE_ROUNDS = 2, PLANS_BACK = 2;
export const aboutShortcutsHint = (connected: boolean): string => " This is about iPhone shortcuts (Apple's Shortcuts app). You can make one that they add with one tap (make_shortcut) and explain one they share (read_shortcut, with its icloud.com/shortcuts link or the name of the file). "
  + "To explain one: in one or two sentences what they get and how to start it, then what they should know before adding it (what it sends and where, what it deletes or runs). "
  + "A good name is 2 to 4 words that say what it does; a good description is one sentence with what the person gets."
  + (connected ? " \"The shortcut\" can also mean the one that connects their iPhone to you (iphone_setup)." : "");

const MAKE_ABOUT = "Make an iPhone shortcut or automation for Apple's Shortcuts app from a plan, as a file the user adds with one tap or as the words for \"Describe a Shortcut\". It checks the plan and tells you what to put right.";

/** The service that signs, by the setting both lines share; none: people get the words for Apple's own builder. */
export function signerFrom(env: Readonly<Record<string, string | undefined>>): string | undefined {
  const set = env.IMPEX_SHORTCUT_SIGNER?.trim() || SIGNER;
  if (!/^(?:https:\/\/\S+|off)$/.test(set)) throw new Error("IMPEX_SHORTCUT_SIGNER must be an https URL or off.");
  return set === "off" ? undefined : set;
}

const PRIVATE = "Private mode is on, so nothing was sent to the service that signs shortcuts, and there is no file.";

/** Addresses count as given in the form they were written in and in the one the web tools keep. */
class Given extends Set<string> {
  override has(url: string): boolean { return super.has(url) || super.has(URL.parse(url)?.href ?? url); }
}

export interface MadeShortcut { name: string; text: string }
/** Both tools for one turn. `made` gets the plan of each one, to be kept with the chat. `private`: nothing goes to the signer. `words`: they asked for text. `wish`: their message, when it asks for a new one. */
export function publicShortcutTools(o: {
  signer: string | undefined; private: boolean; words?: boolean; wish?: string; web: WebTurn; files: TurnFiles; zone: () => string | undefined; kept: readonly KeptShortcut[]; made: MadeShortcut[]; fetch: typeof fetch;
}): { make: Tool<Record<string, unknown>>; read: Tool<{ shortcut: string }> } {
  const [make, read] = shortcutTools({
    signer: () => (o.signer && o.private ? { off: PRIVATE } : o.signer), zone: () => o.zone(), words: () => o.words === true, wish: () => o.wish, fetch: o.fetch, max: MAX_WORDS, maxOpen: MAX_OPEN,
    deliver(name, bytes) { o.files.add({ name, mime: "application/octet-stream", bytes }); return { text: "The file goes to the user with your reply." }; },
    keep(name, plan) {
      const at = o.made.findIndex((m) => m.name === `${name}.shortcut`), one = { name: `${name}.shortcut`, text: o.web.tainted ? plan.replace(/^\{/, '{"outside":true,') : plan };
      if (at < 0) o.made.push(one); else o.made[at] = one;
    },
    known: () => (o.web.tainted ? new Given([...o.web.vouched, ...o.kept.flatMap((k) => (k.plan ? addresses(planIn(k.text)!.steps).flatMap((a) => [a.written, a.bare]) : []))]) : undefined),
    open(name) {
      const want = fold(name.replace(EXT, "")).trim();
      return (o.kept.find((k) => fold(k.name) === want) ?? o.kept.find((k) => want.length > 2 && fold(k.name).includes(want)) ?? (o.kept.length === 1 ? o.kept[0] : undefined))?.text;
    },
    outside(source, text) { o.web.tainted = true; return o.web.wrap(source, text); },
  });
  const { brief: _full, ...short } = make!;
  return { make: { ...short, description: MAKE_ABOUT, jsonSchema: BRIEF.jsonSchema }, read: read! };
}
