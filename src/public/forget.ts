// "Forget that" in the chat (E-1611): the web page can delete notes, but someone who texts got "I don't have a way to delete
// saved memories". A note alone is not enough: the same words are in the stored chat, which is searched and sent again
// (E-1456), so the messages that say it go too, and the request itself is kept without the fact. How much is deleted is
// decided by the person's own words, never by a model's or a page's: everything, the chat, the thing they name, or, for
// "that", what the last exchange was about. The answer is this tool's own sentence, so it says exactly what is gone.
import { z } from "zod";
import type { Tool } from "../tools/registry.ts";
import { NotAttempted } from "../tools/outcome.ts";
import { aside } from "./closing.ts";
import { ASKS_TO_DELETE } from "./kept-files.ts";
import { like, SHORT } from "./own-words.ts";
import type { Tenant } from "./tenant-store.ts";

/** How the request and the answer are kept in the chat: what was deleted must not come back through them. */
export const ASKED = "(The user asked IMPEX to forget something it knew.)", DONE = "I deleted what you asked me to forget.";
/** Of this turn: `mine` is the user's message as it is stored, `lines` say what was deleted, `says` whether a text would bring it back. */
export interface Forgot { conversation: string; mine: number | undefined; lines: string[]; says?: (text: string) => boolean }

/** Words that name nothing. */
const EMPTY = new Set(("a an and all also am any anything are as at be been but by can chat clear conversation could data delete deleted details did do dont erase ever every everything fact facts for forget from get give had has have he her him his history how "
  + "i if im in info information is it its ive just keep kept know knew known knows me memories memory message messages mind mine my name named nah never nevermind no not note notes now nvm of off ok okay on or our out please pls plz "
  + "really remember remembered remove rid said saved say she so some something stored stuff tell that thats the their them then there these they thing things this those thx thanks to told trash u up ur us user users was we were "
  + "what whatever when where which who wipe with would you your yours").split(" "));
const named = (t: string): string[] => [...new Set((t.normalize("NFKC").toLowerCase().replace(/['’]/g, "").match(/[\p{L}\p{N}]+/gu) ?? []).map((w) => SHORT[w] ?? w))].filter((w) => !EMPTY.has(w) && (w.length > 1 || /\d/.test(w)));
/** How much of `a` is said in `b`, from 0 to 1. */
const within = (a: readonly string[], b: readonly string[]): number => (a.length ? a.filter((w) => b.some((x) => like(x, w))).length / a.length : 0);
const ENOUGH = 0.6;

const DELETE = "(?:forget|delete|erase|remove|wipe|clear|get rid of)", YOU = "(?:that\\s+)?(?:you|u|ya)(?:'?ve|\\s+have|\\s+already|\\s+currently)*", END = "(?:\\s+(?:please|pls|plz|now|thx|thanks))*\\s*[.!]*$";
const OF = "(?:\\s+(?:all|of|the|that|this|things?|stuff|facts?|info|data|what|everything|from|in|and|any|whole|entire|personal|old|saved))*";
/** All of it: "forget everything", "delete all you know about me", "wipe your memory". */
const WHOLE = new RegExp([
  `\\b${DELETE}\\s+(?:everything|it all|all)${END}`,
  `\\b(?:everything|anything|whatever|all|what)${OF}\\s+${YOU}\\s+(?:know|knew|have|got|saved?|stored?|remember\\w*|learned|kept|keep)\\b`,
  "\\b(?:everything|anything|all)(?:\\s+[\\p{L}']+){0,4}\\s+about me\\b",
  `\\b${DELETE}${OF}\\s+(?:my\\s+(?:(?:personal|saved|whole)\\s+)?(?:data|info(?:rmation)?|memor(?:y|ies))|your\\s+(?:(?:whole|entire)\\s+)?(?:memor(?:y|ies)|notes))\\b`,
  "\\b(?:olvida|borra|elimina)\\p{L}*\\s+todo(?:\\s+lo que (?:sabes|tienes|guardaste))?(?:\\s+(?:de|sobre) m[ií])?\\s*[.!]*$",
  "\\b(?:oublie|efface|supprime)\\p{L}*\\s+tout(?:\\s+ce que tu sais)?(?:\\s+(?:de|sur) moi)?\\s*[.!]*$",
  "\\b(?:vergiss|l[öo]sch\\p{L}*)\\s+alles(?:,?\\s+was du(?: [üu]ber mich)? wei(?:ß|ss)t)?(?:\\s+[üu]ber mich)?\\s*[.!]*$",
].join("|"), "iu");
/** "Delete all", with no word of what: that is what was just talked about, perhaps a list of reminders (E-1782). Only "forget everything" is always IMPEX's knowledge. */
const ALL = new RegExp([
  `\\b(?:delete|erase|remove|wipe|clear|get rid of)\\s+(?:everything|it all|all)${END}`, `\\bforget\\s+(?:it all|all)${END}`,
  "\\b(?:borra|elimina)\\p{L}*\\s+todo\\s*[.!]*$", "\\b(?:efface|supprime)\\p{L}*\\s+tout\\s*[.!]*$", "\\bl[öo]sch\\p{L}*\\s+alles\\s*[.!]*$",
].join("|"), "iu");
/** The message before it asked what IMPEX knows, or IMPEX's answer named the words for all of it. */
const ABOUT_THEM = new RegExp(["\\b(?:you|u|ya)\\b[^.?!\\n]{0,20}\\b(?:know|remember|saved?|stored?|have|got|keep|kept|collect\\w*|learned)\\b[^.?!\\n]{0,30}\\b(?:about|on|of) me\\b",
  "\\b(?:known|saved|stored|kept)\\b[^.?!\\n]{0,20}\\b(?:about|on|of) me\\b", "\\bmy (?:personal )?(?:data|info(?:rmation)?|privacy)\\b", "\\byour (?:memory|memories|notes)\\b"].join("|"), "i");
const NAMED_IT = /\bforget everything\b/i;
/** These have tools of their own: "that" after a talk about one is not a note. */
const OTHERS = /\b(?:remind(?:ers?|s|ed)?|alarms?|timers?|jobs?|files?|documents?|docs?|pdfs?|spreadsheets?|short ?cuts?|e-?mails?|drafts?)\b/i;
const REMINDER_ITSELF = new RegExp(`\\b${DELETE}\\s+(?:[\\p{L}']+\\s+){0,4}?(?:reminders?|alarms?|timers?)\\b`, "iu");
/** Every chat, not only this one. */
const CHATS = new RegExp(`\\b${DELETE}${OF}\\s+(?:all|every|both)\\s+(?:of\\s+)?(?:(?:my|our|the|these|those)\\s+)?(?:chats?|conversations?)\\b`, "iu");
/** The chat, and not what is noted: "clear this chat". */
const CHAT = new RegExp(`\\b${DELETE}${OF}\\s+(?:(?:my|our|this|the|all|whole|entire)\\s+)+(?:chat\\s+)?(?:chats?|conversations?|history|messages)\\b`, "iu");
/** Something in it is named: "everything about my sister", "the messages from yesterday". */
const PART_OF_IT = /\b(?:about|regarding|except|besides|with|from|since|where|before|after|between|on|for|in|under)\s+(?!me\b|myself\b|us\b|here\b|file\b|record\b|(?:your|this|the|our)\s+(?:memory|notes|chat|system|servers?|database|records|conversation)\b)[\p{L}\d]|\b(?:today|yesterday|last|first|only|but)\b/iu;
/** "Never mind": nothing is deleted for it. */
const NEVER_MIND = /\bforget\s+(?:it\b|about\s+(?!me\b|my\b|myself\b)\p{L})/iu;
/** "Don't forget ...", and a question about deleting. */
const KEEP = /\b(?:do not|don'?t|never|didn'?t|did you|won'?t)\s+(?:you\s+)?(?:ever\s+)?(?:forget|delete|erase|remove)\b/i;
const ASKS_ABOUT_IT = /^\W*(?:how|is it|is there|are|do you|does|will|when|where|why|can i|could i|should i|what (?:if|happens))\b/i;
/** How much the person's own words ask to have deleted. `before`: their message before this one and IMPEX's answer to it. */
export function scopeOf(text: string, before: readonly (string | undefined)[] = []): "everything" | "unclear" | "chats" | "chat" | "never mind" | "part" {
  if (!PART_OF_IT.test(text)) {
    const rest = text.replace(ALL, "");
    if (WHOLE.test(rest)) return "everything";
    if (rest !== text) return ABOUT_THEM.test(before[0] ?? "") || NAMED_IT.test(before[1] ?? "") ? "everything" : "unclear";
    if (CHATS.test(text)) return "chats";
    if (CHAT.test(text)) return "chat";
  }
  return NEVER_MIND.test(text) ? "never mind" : "part";
}
const POINTS = /\b(?:that|this|those|these|them|it|all|what i|the (?:info|data|notes?|details|stuff)|last|eso|esto|[cç]a|cela|das|dies)\b/iu;
/** Nothing else in the message: the answer needs no model. */
export const onlyForgets = (text: string): boolean => text.length <= 160 && !/[?\n]|\b(?:and|then|also|but|y|et|und)\b|[,;.!]\s+\S/iu.test(text.replace("[Voice note]", "").trim());

const input = z.object({ about: z.string().trim().min(2).max(500).optional().describe("What to forget, in the user's words (\"my birthday\"). Leave it out for everything.") }).strict();
const quote = (all: readonly string[]) => `${all.slice(0, 5).map((x) => `“${x.length > 140 ? `${x.slice(0, 139).trimEnd()}…` : x}”`).join(", ")}${all.length > 5 ? ` and ${all.length - 5} more` : ""}`;
/** A text without spaces, signs and Markdown: a bubble is a piece of the message as it is stored. */
const letters = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const list = (all: readonly string[]) => (all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all.at(-1)}` : all[0] ?? "");

export function forgetTool(o: {
  tenant: Tenant; userText: string; tainted: () => boolean; forgot: Forgot; now: () => number;
  /** The user's message before this one and IMPEX's answer to it: what "that" is. */
  before: readonly (string | undefined)[];
  /** Forgets the time zone; true when there was one. */
  zone: () => boolean;
  /** What has tools of its own and stays, such as "1 reminder". */
  stays: () => string[];
  /** Told at once what was deleted, for copies kept elsewhere: whether a text says it, or stood in a message that is gone. */
  gone: (says: (text: string) => boolean) => void;
}): Tool<z.infer<typeof input>> {
  const { tenant, forgot } = o, userText = o.userText.replace(/\[Voice note\]\s*/g, "");
  const no = (why: string) => new NotAttempted(`Nothing was deleted: ${why}`);
  /** The request is kept without what it names. `lost`: the messages that were deleted. */
  const done = (line: string, says: (text: string) => boolean, lost: readonly string[] = []): string => {
    const all = lost.map(letters);
    o.gone((t) => says(t) || (letters(t) !== "" && all.some((m) => m.includes(letters(t)))));
    if (forgot.mine !== undefined) tenant.erase([], [forgot.mine]);
    forgot.mine = tenant.addMessage(forgot.conversation, "user", ASKED, o.now());
    forgot.lines.push(line);
    const before = forgot.says;
    forgot.says = (t) => says(t) || Boolean(before?.(t));
    return `${line}\n${aside("the user reads this above your reply, so do not say it again and never write down what was deleted. Do what else they asked, or answer in a few words.")}`;
  };
  return {
    name: "forget_memory",
    description: "Delete what you know about the user, from your notes and from the stored chat, when they ask you to forget or delete it. Not for reminders, jobs or files.",
    risk: "consequential", input,
    async run({ about }) {
      if (!ASKS_TO_DELETE.test(userText) || KEEP.test(userText)) throw no("the user did not ask for that.");
      if (ASKS_ABOUT_IT.test(userText)) throw no("they ask about it. Tell them that they can say “forget everything”, or “forget” and what.");
      if (o.tainted()) throw no("in a message where I read web pages or files I delete nothing. Ask the user to say it again on its own.");
      const notes = tenant.allMemories(), scope = scopeOf(userText, o.before);
      if (scope === "unclear") throw no("it is not clear what “all” is: what you two just talked about (reminders, jobs and files have tools of their own: cancel_reminder, cancel_job, forget_file), or everything you know about them. If the chat does not make it plain, ask them in one sentence, and say that “forget everything” deletes all your notes, our messages and their files.");
      if (scope === "part" && REMINDER_ITSELF.test(userText)) throw no("reminders have a tool of their own: find it with list_reminders, then cancel_reminder.");
      if (scope === "everything" || scope === "chat" || scope === "chats") {
        const all = scope === "everything", others = scope === "chat" && tenant.conversations().length > 1, zone = all && o.zone(), { files } = tenant.eraseAll(all, others ? forgot.conversation : undefined);
        const kept = [...(all || !notes.length ? [] : [`my ${count(notes.length, "note")} about you (say “forget everything” for that too)`]), ...(others ? ["your other chats"] : []), ...o.stays()];
        const gone = [...(all && notes.length ? [`my ${count(notes.length, "note")} about you`] : []), `my copy of our messages${others ? " in this chat" : ""}`, ...(files ? [`the text of ${count(files, "file")}`] : []), ...(zone ? ["your time zone"] : [])];
        return done(`Deleted: ${list(gone)}.${kept.length ? ` Still here: ${list(kept)}.` : ""}`, () => true);
      }
      if (scope === "never mind") throw no("they most likely mean “never mind”. If they want something deleted from your notes, ask what.");
      const messages = tenant.allMessages().filter((m) => m.id !== forgot.mine), theirs = messages.filter((m) => m.role === "user");
      const asked = named(about ?? ""), words = asked.length ? asked : named(userText);
      let hit = notes, facts: string[][] = [], gone = new Set<number>();
      if (words.length) {
        const exact = notes.filter((m) => about?.toLowerCase().includes(m.text.toLowerCase()));
        hit = exact.length ? exact : notes.filter((m) => { const n = named(m.text); return Math.max(within(words, n), within(n, words)) >= ENOUGH; });
        // One that only shares a word with what they named may be somebody else's birthday.
        if (!exact.length && hit.length > 1 && hit.some((m) => within(named(m.text), words) < ENOUGH)) throw no(`${hit.length} notes fit: ${quote(hit.map((m) => m.text))}. Call again with \`about\` set to the exact words of the one they mean.`);
        facts = hit.length ? hit.map((m) => named(m.text)) : [words];
        if (!hit.length) gone = new Set(theirs.filter((m) => within(words, named(m.text)) === 1).map((m) => m.id));
      } else if (POINTS.test(userText)) {
        if (OTHERS.test(o.before[0] ?? "")) throw no("“that” is most likely the reminder, job, file or mail they just wrote about, which have tools of their own (cancel_reminder, cancel_job, forget_file). If they mean something you know about them, call again with `about` set to it.");
        const last = named(o.before.join("\n")), meant = (t: string, least: number) => { const n = named(t); return n.length >= least && within(n, last) >= ENOUGH; };
        hit = notes.filter((m) => meant(m.text, 1));
        const lost = theirs.filter((m) => meant(m.text, 2));
        gone = new Set(lost.map((m) => m.id));
        facts = [...hit, ...lost].map((m) => named(m.text));
      } else throw no("it is not clear what they mean. Ask them what to forget, or whether they mean everything.");
      if (!hit.length && !gone.size) throw no(`I have nothing saved about that.${notes.length ? ` My notes: ${quote(notes.map((m) => m.text))}.` : ""} If they said it in this chat, call again with their words as they wrote them. Reminders, jobs and files have tools of their own.`);
      const says = (t: string) => { const n = named(t); return facts.some((f) => f.length > 0 && (within(f, n) >= ENOUGH || (n.length > 1 && within(n, f) >= ENOUGH))); };
      for (const m of messages) if (says(m.text)) gone.add(m.id);
      for (const [i, m] of messages.entries()) if (m.role === "user" && gone.has(m.id) && messages[i + 1]?.role === "assistant") gone.add(messages[i + 1]!.id); // the answer to it
      tenant.erase(hit.map((m) => m.id), [...gone]);
      return done(hit.length ? `Deleted: ${quote(hit.map((m) => m.text))}. ${hit.length > 1 ? "They are" : "It is"} gone from my notes, and so are the messages that said it.`
        : "Deleted: the messages in which you said that, and my answers to them. I had no note of it.", says, messages.filter((m) => gone.has(m.id)).map((m) => m.text));
    },
  };
}
