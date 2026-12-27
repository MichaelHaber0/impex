// What a message means while a task of this chat waits for his answer (E-1410). Most messages are the answer. A command is not:
// "/help" and "pause" came back to the task as "Michael answered: /help".
import type { HisAnswer } from "../tools/registry.ts";
import type { Attachments } from "./hub.ts";
import { bareWords } from "../shared/bare-words.ts";

/** Commands that only show something: shown at once, and the question goes on waiting. */
const SHOWS = /^\/(?:start|help|lists?|todo|today|automations|schedules|chats|deleted|restore(?: \d+)?|history(?: .*)?)$/i;
/** Commands that leave the talk the question belongs to, or restart IMPEX: the question is over. */
const LEAVES = /^\/(?:new|reset|restart|switch\s+\d+)$/i;
const TIME = "(?:sec(?:ond)?s?|min(?:ute)?s?|moments?|hours?|bit)";
/** The whole message only asks for time. */
const LATER = new RegExp(`^(?:(?:ok(?:ay)?|yes|sure|sorry|please|pls)[\\s,.!]+)*(?:(?:wait|hold on|hold up|hang on)(?: (?:for )?(?:a|one) ${TIME})?|(?:just )?(?:a|one) ${TIME}`
  + `|(?:please )?(?:give me|i need|need) (?:a|an|one|two|a few|a couple(?: of)?|some|half an|\\d{1,3})(?: more)? (?:${TIME}|time)|(?:let me|i(?:['’]?ll| will| have to| need to)) (?:check|look|see|think)(?: (?:first|it up|about it|that))?`
  + "|brb|be right back|(?:עוד )?(?:רגע|שנייה|שניה|דקה))[\\s,.!…]*(?:please|pls)?[\\s.!…]*$", "i");

/** `shows`, `leaves`: a command. `later`: he needs a moment. undefined: his answer. */
export function duringQuestion(text: string): "shows" | "leaves" | "later" | undefined {
  const word = text.trim(), said = bareWords(word).trim();
  return SHOWS.test(word) ? "shows" : LEAVES.test(word) ? "leaves" : said.length <= 60 && LATER.test(said) ? "later" : undefined;
}

/** How a request or an answer names the files he sent with it. */
export const filesNote = (files: readonly string[] | undefined): string =>
  files?.length ? `(Michael sent ${files.length === 1 ? "a file" : "files"}, saved at: ${files.join(", ")})` : "";

/** His message as the answer of a tool: his words, where his files are, and his pictures to look at. */
export function answerOf(text: string, sent: Attachments | undefined): HisAnswer {
  const note = filesNote(sent?.files) || (sent?.images?.length ? "(he sent a picture)" : "");
  return { text: [text.trim(), note].filter(Boolean).join("\n\n"), ...(sent?.images?.length ? { images: sent.images } : {}) };
}
