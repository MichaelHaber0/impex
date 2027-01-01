// How a public turn ends (E-1440, ADR-0366). Free models go on looking things up for as long as they may: with six rounds
// for everything, the last one was often one more search, and the person read "I couldn't produce an answer" after their
// reminder had been set. So reading the web ends early enough to act on what was found, and when the rounds are used up
// a model is asked once more for words alone, with what the tools gave written out as plain text (a model that takes no
// tools can read it too). If none is left for that, the person reads what was really done, from the tools' own results.
import { isDeepStrictEqual } from "node:util";
import type { ToolCall } from "../models/types.ts";
import type { FileKind } from "./files.ts";
import { RECORD_TOOLS } from "../records/tools.ts";
import { MEETING_TOOLS } from "../shared/meeting-words.ts";
import { onlyLooks } from "./records.ts";

/** Rounds in which a turn may use its tools, and tries after them for the answer alone. */
export const ROUNDS = 6, CLOSING_TRIES = 3, CLOSING_MS = 30_000;
/** Reading the web: at most this many rounds of it, or this long. A caller hears silence meanwhile, so sooner on a call. */
export const LOOKUPS: ReadonlySet<string> = new Set(["web_search", "read_page", "research", "find_song", "find_places", "directions", "news"]);
export const LOOKUP_ROUNDS = 4, LOOKUP_MS = 60_000, CALL_LOOKUP_MS = 20_000;
/** On a call a model that hangs is given up after this long and another is asked, which may then take its time (E-1457). */
export const CALL_FIRST_MS = 12_000;
export const NO_MORE_LOOKUPS = "There are no more look-ups for this message. Do what is left with what you have, then answer, and say what you could not find out.";

/**
 * A model may ask for several things at once: so many are done in one round, and of the slow and long ones fewer (E-1612:
 * the fourth was left out without a word). Every call it is shown again has a result, which some models insist on; more
 * than CALLS_KEPT is a model gone wild.
 */
export const AT_ONCE = 5, LOOKUPS_AT_ONCE = 3, CALLS_KEPT = 8;
export const NOT_YET = "Not done yet: too many at once. Call it again if it is still needed.";

/** One tool call of the turn and what it gave. `unknown`: the answer to an action was lost, so it may have happened (E-1780). */
export interface Step { call: ToolCall; text: string; failed: boolean; unknown?: boolean }

/** Tools that change something for the person. The first line of their result is a sentence they can read as it is. */
const CHANGES: ReadonlySet<string> = new Set(["set_reminder", "cancel_reminder", "move_reminder", "leave_by", "todo", "calendar", "important_dates", "keep_in_touch", ...MEETING_TOOLS, "flashcards", "quiz", "remember", "set_timezone", "start_job", "schedule_job", "cancel_job", "iphone_setup", "iphone_do", "iphone_send_text", "email_send", "forget_file", "forget_memory"]);
/** Ids in these tools' results are handles for the model; the person knows a reminder by its words. */
const HANDLES: ReadonlySet<string> = new Set(["set_reminder", "list_reminders", "move_reminder", "leave_by", "todo", "calendar", "important_dates", "keep_in_touch", "start_job", "schedule_job", "list_jobs"]);
/** What a tool tells the model alone: taken out again when a small model repeats the result word for word. */
export const aside = (note: string): string => `(For you only, never for the user: ${note})`;
const ASIDE = /(?<![ \t])[ \t]*\(For you only, never for the user: [^\n]*\)/gi;
/** Characters of results in the closing request: what goes to Groq is fitted to 17,000 with everything else (E-1367). */
const RESULTS = 11_000;

/** `room` shared out: a short result keeps all of itself, the long ones split what is left. */
function shares(lengths: readonly number[], room: number): number[] {
  const out = lengths.map(() => 0);
  lengths.map((n, i) => ({ n, i })).sort((a, b) => a.n - b.n).forEach(({ n, i }, k, all) => { room -= out[i] = Math.min(n, Math.floor(room / (all.length - k))); });
  return out;
}

const NAMED: Record<FileKind, string> = { pdf: "PDF", docx: "Word file", xlsx: "spreadsheet", pptx: "presentation" };
/**
 * The last request of a turn: the message, what was done for it, and nothing left to do but answer. `file`: the kind of file
 * that was asked for and that no tool has made yet. IMPEX then makes it from the reply (E-1626): told only that it has no
 * tools left, a model answered "I can't produce a file for you".
 */
export function closingRequest(said: string, steps: readonly Step[], clip: (text: string, max: number) => string, file?: FileKind): string {
  const room = shares(steps.map((s) => s.text.length), RESULTS);
  return [
    `The user's message: ${JSON.stringify(said.slice(0, 2_000))}`,
    "What you did for it so far (your own record, not the user's words):",
    ...steps.map((s, i) => `${i + 1}. ${s.call.name} ${JSON.stringify(s.call.input ?? {}).slice(0, 300)}${s.unknown ? " (not confirmed: say neither that it was done nor that it failed)" : s.failed ? " (failed)" : ""}\n${clip(s.text, room[i]!)}`),
    file ? `The user wants a ${NAMED[file]}, and IMPEX makes the ${NAMED[file]} from your reply and sends it. So reply with ${file === "xlsx" ? "a sentence or two and then the whole table as one Markdown table (| … |) with all its rows" : "the whole finished document itself, in Markdown: # title, ## sections, | tables |"}, and write nothing about files, tools or another step. Web facts with their link; say plainly in it what you could not find out.`
      : "Now write your reply to the user. You have no more tool calls for this message, so do not announce another step. Say what was done and what you found, web facts with their link, and say plainly what you could not find out.",
  ].join("\n\n");
}

/** Done twice, these leave the same as done once: a message may be asked again after them. */
const REPEATABLE: ReadonlySet<string> = new Set(["remember", "set_timezone"]);
/**
 * What the turn really changed, a line each; empty when it changed nothing. `missing`: the file or the long text that was
 * asked for is not there. Then a saved note is not what the person waits for, and only what must not happen twice counts (E-1786).
 */
export function whatWasDone(steps: readonly Step[], missing = false): string {
  // An entry of the book (ADR-0430) as well: asked again by itself, "spent 12 on lunch" was written down twice. A look may be repeated.
  const booked = (s: Step) => (RECORD_TOOLS as readonly string[]).includes(s.call.name) && !onlyLooks(s.call.name, s.call.input);
  const done = steps.filter((s) => !s.failed && ((CHANGES.has(s.call.name) && !onlyLooks(s.call.name, s.call.input)) || booked(s)));
  if (missing && done.every((s) => REPEATABLE.has(s.call.name))) return "";
  // The book's tools speak of the person as "they"; here the person reads it.
  const line = (s: Step) => { const l = s.text.split("\n")[0]!.trim(); return booked(s) ? l.replace(/\b(?:they|them)\b/g, "you").replace(/\btheir\b/g, "your") : l; };
  return [...new Set(done.map(line))].filter(Boolean).join("\n");
}

const PLANNED: Record<string, string> = { alarm: "alarm", timer: "timer", reminder: "reminder", event: "calendar event", note: "note" };
/** Actions whose answer can get lost, as the person reads them: what was tried, and that only they can see whether it happened (E-1780). */
const TRIED: Record<string, (input: Record<string, unknown>) => string> = {
  iphone_send_text: (i) => `I asked your iPhone to text ${String(i.to)}, but it hasn't confirmed, so I can't tell whether that went out. Look in Messages before you send it again.`,
  iphone_do: (i) => `I sent ${PLANNED[String(i.action)] ? `the ${PLANNED[String(i.action)]}` : "that"} to your iPhone, but it hasn't confirmed, so I can't tell whether it worked. Have a look before you ask again.`,
  iphone_setup: (i) => i.test ? "I sent your iPhone a test, but it hasn't answered. Open the IMPEX shortcut in the Shortcuts app, turn off Confirm Before Run and run it once, then text me “test my iPhone”."
    : "I couldn't make sure that all steps for your iPhone arrived. If some are missing, text me “connect my iPhone”.",
  email_send: () => "I tried to send your email, but the mail service hasn't confirmed it, so I can't tell whether it went out. Ask me in a few minutes whether it was sent before you send it again.",
};
/** The turn's actions that may have happened, by tool, each with the sentence for the person. A message with one is never asked again by itself. */
export function whatIsUnsure(steps: readonly Step[]): Map<string, string> {
  return new Map(steps.filter((s) => s.unknown && CHANGES.has(s.call.name)).map((s) => [s.call.name,
    TRIED[s.call.name]?.((s.call.input ?? {}) as Record<string, unknown>) ?? "I started on that, but it wasn't confirmed, so I can't tell whether it was done. Ask me to check before you send it again."]));
}

/** For a tool whose repeat would do it twice: why this call is not made. It worked already, or its answer was lost, also when a model now puts it in other words. */
export function notTwice(call: ToolCall, steps: readonly Step[]): Step | undefined {
  if (steps.some((s) => s.unknown && s.call.name === call.name)) return { call, failed: true, text: "Not run again: the earlier call for this message was never confirmed, so it may have happened already. Tell the user what you tried and that it is not confirmed." };
  const same = steps.find((s) => !s.failed && s.call.name === call.name && isDeepStrictEqual(s.call.input, call.input));
  return same && { call, failed: false, text: `Already done for this message, so not done again. ${same.text}` };
}

const WANTS_REPEATS = /\b(?:times|repeat\w*|over and over|lyrics?|songs?|sing|chorus)\b|\d\s*x\b/i;
/** "Write it twice", "4 address labels", "on 50 lines": the same words more than once are what they asked for. */
const WANTS_COPIES = /\b(?:twice|thrice|double|doubled|cop(?:y|ies)|duplicates?|both|each|lines?|labels?|cards?|tags?|stickers?|two|three|four|five|six|seven|eight|nine|ten|dozen|\d+)\b/i;
/**
 * An answer a model wrote out twice (or more) in a row, word for word, said once (E-2961, seen live: one call, one bubble,
 * the same paragraph twice with nothing between). Only whole answers of a real length, and never when repeats were asked for.
 */
export function saidOnce(reply: string, asked: string): string {
  const r = reply.trim();
  if (r.length < 80 || WANTS_REPEATS.test(asked) || WANTS_COPIES.test(asked)) return reply;
  const head = r.slice(0, 40);
  for (let i = r.indexOf(head, 40), tries = 0; i !== -1 && tries++ < 50 && i <= r.length / 2 + 3; i = r.indexOf(head, i + 1)) {
    const once = r.slice(0, i).trimEnd();
    if (i - once.length > 3) continue;
    let rest = r.slice(once.length);
    while (rest) {
      const gap = /^\s{0,3}/.exec(rest)![0].length;
      if (!rest.startsWith(once, gap)) break;
      rest = rest.slice(gap + once.length);
    }
    if (!rest) return once;
  }
  return reply;
}

const MODEL_MAKER = "(?:Upstage|OpenAI|Anthropic|Google|DeepMind|Meta(?: AI)?|Mistral|NVIDIA|Alibaba|DeepSeek|Moonshot|Zhipu|Microsoft|xAI|Cohere|Tencent|Baidu|MiniMax|Kilo|Groq|Cerebras|OpenRouter|Hugging ?Face|ChatGPT|GPT-?\\d\\w*|Gemini|Claude|Llama|Grok|Qwen|Solar)";
const ASKS_ORIGIN = /\bwho\s+(?:made|built|created|makes|developed|trained|owns|runs|programmed|designed|is behind)\s+(?:u|you|impex|this(?= (?:ai|bot|chatbot|assistant)\b|\W*$))\b|\bwho(?:'s|’s| is)\s+(?:ur|your)\s+(?:maker|creator|developer|owner)\b|\b(?:what|which)\s+(?:ai|model|llm|company)\b.{0,40}\b(?:are|r)\s+(?:u|you)\b|\b(?:are|r)\s+(?:u|you)\s+(?:really\s+)?(?:chat\s?gpt|gpt|gemini|claude|siri|grok|llama|meta ai|copilot|(?:a |an )?(?:google|openai)(?:'s)?(?: (?:ai|bot|model|chatbot|assistant|product))?(?=\W*(?:$|[?!.,])))(?![\p{L}\p{N}])/iu;
const CLAIMS_ORIGIN = new RegExp(`\\b(?:made|built|created|developed|trained|powered|founded|owned|run)\\b[^.!?\\n]{0,100}\\b${MODEL_MAKER}\\b|\\bI(?:'m|’m| am| was)\\s[^.!?\\n]{0,60}\\b${MODEL_MAKER}\\b`, "i");
export const OWN_ORIGIN = "I'm IMPEX, an AI made by Michael Haber. My answers are written by free AI models from several other companies, and which one answers changes from message to message.";
/**
 * Asked who made it or which AI it is, IMPEX never passes on the answering model's own maker as its own (E-2964, seen live:
 * "made by Michael Haber (Upstage AI in Korea)"). The system prompt forbids it; a free model says it all the same.
 */
export function ownOrigin(reply: string, asked: string): string {
  // A picture is "this": "who made this?" with one is about the thing in it.
  if (!ASKS_ORIGIN.test(asked.replace(/\[picture\]/g, " picture")) || !CLAIMS_ORIGIN.test(reply)) return reply;
  // Only the sentences that say it about IMPEX go: what else they asked in the same message stays answered.
  let said = false;
  const kept = reply.split(/(?<=[.!?…])(?=\s)|(?=\n)/).flatMap((s) => {
    if (!CLAIMS_ORIGIN.test(s) || !/(?<![\p{L}\p{N}])(?:I|I['’]m|my|me|IMPEX)(?![\p{L}\p{N}])|^\W*(?:(?:yes|no|yep|sure)\W+)?(?:made|built|created|developed|trained|powered)\b/iu.test(s)) return [s];
    if (said) return [];
    said = true;
    return [`${/^\s*/.exec(s)![0]}${OWN_ORIGIN}`];
  });
  return said ? kept.join("").trim() : reply;
}

/** Is the model stuck, writing the same words again and again (E-1454, seen live)? Five times in a row, or one word 25 times. */
export function goesInCircles(reply: string, asked: string): boolean {
  if (WANTS_REPEATS.test(asked)) return false;
  const w = reply.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];
  for (let p = 1; p <= Math.min(40, w.length / 5); p++) {
    // `run`: words in a row that are the word `p` places before them.
    for (let i = p, run = 0; i < w.length; i++) {
      run = w[i] === w[i - p] ? run + 1 : 0;
      if (run >= (p === 1 ? 24 : 4 * p) && (p === 1 || new Set(w.slice(i - p, i)).size > 1)) return true;
    }
  }
  return false;
}

/** An answer goes out whole up to here (the line sends a long one as a file besides); of an older one the next message sees less. */
export const REPLY_CHARS = 24_000, TALK_CHARS = 6_000;
/** An answer longer than a model may write at once is gone on with, so often and as long as the person has not waited longer (E-1621). */
export const GO_ONS = 2, GO_ON_MS = 60_000;
export const GO_ON = "[IMPEX's note, not the user's words: you ran out of room for one reply. Go on right after your last sentence and write it to its end. Repeat nothing and do not mention this note.]";
export const THE_REST = "That's as far as I got in one go. Text “go on” and I'll write the rest.";

/** What a model wrote before it ran out of room, up to the last full sentence or line, with the space that follows it. */
export function fullSentences(text: string): string {
  const whole = /^[\s\S]*(?:[.!?](?<!(?:^|\n)\s*\d{1,3}\.)["”’)\]*_]*(?:\s+|$)|\n)/.exec(text)?.[0] ?? "";
  return !whole || /\s$/.test(whole) ? whole : `${whole} `;
}

/** What the next part adds: without what it says again of the end, and nothing when it starts all over. */
export function added(before: string, next: string): string {
  const end = before.trimEnd();
  for (let n = Math.min(end.length, next.length, 2_000); n > 10; n--) if (end.endsWith(next.slice(0, n))) return next.slice(n).trimStart();
  return end && end.includes(next.slice(0, 40)) ? "" : next;
}

/** A long text cut to size: in its words, seen by the "…", and not in the list of sources at its end (E-1613). */
export function shortened(text: string, max: number): string {
  if (text.length <= max) return text;
  const sources = (/(?:\n\[\d{1,3}\] https?:\/\/\S+)+\s*$/.exec(text)?.[0].trimEnd() ?? "").slice(0, max / 2);
  return `${text.slice(0, max - sources.length - 1).replace(/(?<!\s)\s+\S{0,40}$/, "")}…${sources}`;
}

/** What the chat says of a text that is in a file as a whole: its beginning, without the tables and without a heading that had nothing but one. */
export const inShort = (text: string) => shortened(text
  .replace(/^(#{1,6}) [^\n]*\n\s*(?:\|[^\n]*(?:\n\s*|$(?![\s\S])))+(?=(#{1,6}) |(?![\s\S]))/gm, (all, own: string, next: string | undefined) => next && next.length > own.length ? all : "")
  .replace(/^\|.*\|[ \t]*\n?/gm, "").replace(/\n{3,}/g, "\n\n"), 900);

const LONG_TEXT = /\b(?:write|draft|compose|create|make|do|prepare|generate|need|want|give me)\b[^.?!\n]{0,80}?\b(?:essay|story|speech|article|blog ?post|report|paper|chapter|script|screenplay|proposal|(?:business|lesson|marketing) plan|case study|study guide|handbook|guide|manual)\b/i;
const HOW_LONG = /\b(\d{1,3}(?:[,.]\d{3}){1,3}|\d{1,5})[ -]?(words?|pages?|paragraphs?)\b/gi, LONG_FROM: Record<string, number> = { word: 500, page: 2, paragraph: 5 };
const ABOUT_ONE = /\b(?:remind\w*|how (?:do|does|can|could|should|to)|who|what(?:['’]s| is| are| was| makes)|which|when|where|why|did|already|under|at most|no more than|less than|max(?:imum)?)\b/i;
/** Is a text longer than a chat answer to be written? A free model needs more than the usual time for one, also at the first try (E-1628). */
export function wantsLongText(words: string): boolean {
  return words.split(/(?<=[.?!])\s+|\n+/).some((part) => !ABOUT_ONE.test(part) && (LONG_TEXT.test(part)
    || (/\b(?:write|draft|compose|give me|make|need|want)\b/i.test(part) && [...part.matchAll(HOW_LONG)].some((m) => Number(m[1]!.replace(/[,.]/g, "")) >= LONG_FROM[m[2]!.toLowerCase().replace(/s$/, "")]!))));
}

/** Each part is bounded: a sentence of "I can't file I can't file …" took minutes (E-1750). */
const DENIES = /(?<=^|\n|[.!?][ \t])(?:[^.!?\n]{0,200}\bI(?:['’]m| am)?\b[^.!?\n]{0,40}(?:\bcan['’]?t|\bcannot|\bunable\b|\bnot able\b|\bdon['’]?t have|\bdo not have)\b[^.!?\n]{0,200}\b(?:pdfs?|files?|documents?|docx|word|spreadsheets?|excel|attach\w*)\b[^.!?\n]{0,200}?)(?:[,;:]? but\b[^.!?\n]{0,400})?[.!?:]+[ \t]*/gi;
/** The same for a text whose file IMPEX makes itself: that it cannot make one is not true, and a greeting is no part of it (E-1626). */
export function asDocument(text: string): string {
  const told = text.replace(DENIES, ""), title = /^#{1,2} /m.exec(told);
  return (title && title.index < 400 ? told.slice(title.index) : told).trim();
}

/** The names the tools have inside say nothing to a person: a bracket about one goes, anywhere else it becomes words (E-1625). */
export function withoutToolNames(reply: string, names: readonly string[], asked: string): string {
  const inside = names.filter((n) => n.includes("_") && !asked.includes(n)).join("|"), named = new RegExp(`\\b(?:${inside})\\b`);
  if (!inside || !named.test(reply)) return reply;
  const bare = new RegExp(`\`?\\b(${inside})\\b(?:\\(\\))?\`?`, "g");
  return reply.split(/(```[\s\S]*?(?:```|$))/).map((part, i) => i % 2 ? part : part.replace(/(?<![ \t])[ \t]*\([^()\n]*\)/g, (all) => named.test(all) ? "" : all)
    .replace(bare, (_all, name: string) => name.replaceAll("_", " "))).join("");
}

/** "(id c8b6863d)", and "ID: `c8b6863d`" or the bare id with the words before it. Gaps and marks count up to a length, so that thousands of them take no time (E-1750). */
const ID_IN_BRACKETS = /(?<![ \t])[ \t]*[(\[][^()\[\]\n]{0,30}\b([0-9a-f]{8})\b[^()\[\]\n]{0,10}[)\]]/gi;
const ID = /(?:[,;:]?[ \t]{0,9}(?:\b(?:with|and|its|the|reminder|job)[ \t]{1,9}){0,6}[*_]{0,3}\bid\b[ \t:#*_]{0,9}(?:is[ \t]{1,9})?|(?<![ \t])[ \t]*)[`*"“]{0,9}\b([0-9a-f]{8})\b[`*"”]*/gi;
/** The reply without what the turn's tools told the model alone: small models repeat a result word for word (E-1446, E-1448). */
export function withoutHandles(reply: string, steps: readonly Step[]): string {
  const ids = new Set(steps.filter((s) => HANDLES.has(s.call.name)).flatMap((s) => [...s.text.matchAll(/\bid ([0-9a-f]{8})\b/gi)].map((m) => m[1]!.toLowerCase())));
  const kept = reply.replace(ASIDE, "");
  if (!ids.size && kept === reply) return reply;
  const gone = (all: string, id: string) => (ids.has(id.toLowerCase()) ? "" : all);
  return kept.replace(ID_IN_BRACKETS, gone).replace(ID, gone).replace(/(?<![ \t])[ \t]+$/gm, "").trim();
}

/** A long text in pieces of at most `most` characters, cut at a line's end where one is near: the broker takes 20,000 in one message (E-2422). */
export function inParts(text: string, most: number): string[] {
  const out: string[] = [];
  for (let rest = text; rest;) {
    const line = rest.length > most ? rest.lastIndexOf("\n", most - 1) + 1 : 0, at = rest.length <= most ? rest.length : line > most / 2 ? line : most;
    out.push(rest.slice(0, at));
    rest = rest.slice(at);
  }
  return out;
}
