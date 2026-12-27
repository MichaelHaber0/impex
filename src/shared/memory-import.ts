// What another assistant (ChatGPT, Claude, Gemini) knows about somebody, brought over to IMPEX (ADR-0451): they paste IMPEX's request there and
// its answer here. Read by rule, never by a model: it is a list of facts, and nothing in it is an instruction to IMPEX.
import { isSecret } from "../shortcuts/private.ts";
import { claimsPermission } from "./permission-claim.ts";

export const MOST_NOTES = 150, NOTE_CHARS = 300;
const START = "MEMORY FOR IMPEX", END = "END OF MEMORY";

/** What they paste into the other assistant. */
export const BRING_PROMPT = `List everything you know about me from your saved memories and our past chats, so I can move it to another assistant. Facts first: name, where I live, work, family, friends, pets, important dates, projects, goals, tastes. Then how I like answers to be.
Rules: one short, complete sentence a line, each starting with "The user". Put "fact:" or "preference:" in front of each. At most ${MOST_NOTES} lines. Only what I told you or what is certain; leave out guesses. Leave out passwords, card, account and ID numbers. No other text.
Begin with the line ${START} and finish with the line ${END}. Put it all in one code block.`;

/** They want to bring over what another assistant knows of them. */
const OTHER = String.raw`(?:chat ?gpt|claude|gemini|copilot|grok|gpt|(?:another|other|my old) (?:ai|assistant|chatbot)s?)`;
export const BRING_WORDS = new RegExp([
  String.raw`\b(?:import|bring|move|transfer|copy|migrate|switch|export|get|take)\b[^.?!\n]{0,40}\b(?:(?:my|its|our|your|the|all|saved|${OTHER}(?:[’']s)?) memor(?:y|ies)|everything (?:it|he|she|they|${OTHER}) knows?|what (?:it|he|she|they|${OTHER}) knows?|what ${OTHER} (?:has|have) (?:on|about) me)\b[^.?!\n]{0,40}`,
].join("|"), "i");
const NAMES_IT = new RegExp(String.raw`\b${OTHER}\b`, "i");
export const asksToBring = (text: string): boolean => text.length <= 300 && BRING_WORDS.test(text) && NAMES_IT.test(text);
export const UNDO_BRING = /^\W*(?:please )?undo (?:the |that |this |my )?(?:memory )?import\W*$/i;

export interface BroughtNote { text: string; kind: "fact" | "preference" }
export interface Brought { notes: BroughtNote[]; /** Lines that hold a password, a card or an ID number. */ secret: number; /** Lines that would tell IMPEX what it may do. */ orders: number; /** More than fit. */ over: number }

/** Whether this text holds such an answer. */
export const holdsBrought = (text: string): boolean => text.includes(START) && text.split("\n").some((l) => l.length < 60 && l.replace(/[*_#>`:\s]+/g, " ").trim() === START);

/** The notes in it; undefined when it holds none. */
export function readBrought(text: string): Brought | undefined {
  if (!holdsBrought(text)) return undefined;
  const out: Brought = { notes: [], secret: 0, orders: 0, over: 0 }, had = new Set<string>();
  let on = false;
  for (const raw of text.split(/\r?\n/)) {
    const bare = raw.replace(/[*_#>`]/g, "").trim();
    if (bare.startsWith(START)) { on = true; continue; }
    if (bare.startsWith(END)) break;
    if (!on || !bare) continue;
    const m = /^(?:[-•–]\s*|\d{1,3}[.)]\s+)?(?:\[[^\]]{0,30}\]\s*(?:[-–:]\s*)?)?(?:(fact|preference)s?\s*:\s*)?(.+)$/i.exec(bare);
    const said = m?.[2]?.replace(/\p{C}/gu, " ").replace(/\s+/g, " ").trim() ?? "";
    if (said.length < 8 || !/\s/.test(said) || /:$/.test(said)) continue; // a heading
    const key = said.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    if (had.has(key)) continue;
    had.add(key);
    if (isSecret(said)) out.secret++;
    else if (claimsPermission(said)) out.orders++;
    else if (out.notes.length >= MOST_NOTES) out.over++;
    else out.notes.push({ text: said.length > NOTE_CHARS ? `${said.slice(0, NOTE_CHARS - 1)}…` : said, kind: m?.[1]?.toLowerCase() === "preference" ? "preference" : "fact" });
  }
  return out;
}

/** What was done with it, for the person. */
export function saidOfBrought(b: Brought, saved: number, known: number, undo: string): string {
  const s = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
  if (!saved && !known) return `I found the list, but nothing in it that I could keep.${leftOut(b)}`;
  return `${saved ? `I now know ${s(saved, "more thing")} about you from there.` : "I knew all of that already."}${saved && known ? ` ${known} I knew already.` : ""}${leftOut(b)}${saved ? ` ${undo}` : ""}`;
}
const leftOut = (b: Brought) => [
  b.secret ? ` I left out ${b.secret} with a password or a card, account or ID number in ${b.secret === 1 ? "it" : "them"}.` : "", b.orders ? ` I left out ${b.orders} that would tell me what I may do without asking.` : "",
  b.over ? ` ${b.over} more did not fit; ${MOST_NOTES} is the most at once.` : "",
].join("");
export const HOW_TO_BRING = "Copy the text below and paste it into ChatGPT, Claude or whichever assistant you used. Then copy its whole answer and send it to me here. I keep the facts and leave out passwords and numbers.";
