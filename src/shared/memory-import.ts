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
  String.raw`\b(?:import|bring|move|transfer|copy|migrate|switch|export|get|take)\b[^.?!\n]{0,40}\b(?:(?:my|its|our|your|the|all|saved|${OTHER}(?:[’']s)?) memor(?:y|ies)|(?:everything|all) (?:it|he|she|they|${OTHER}) (?:knows?|remembers?)|what (?:it|he|she|they|${OTHER}) knows?|what ${OTHER} (?:has|have) (?:on|about) me)\b[^.?!\n]{0,40}`,
].join("|"), "i");
const NAMES_IT = new RegExp(String.raw`\b${OTHER}\b`, "i");
// This one is answered with the request alone, without a model, so it has to be theirs: their memory, from there, to here, and now.
const THEIRS = new RegExp(String.raw`\bmy (?:(?:saved|old|whole|own|${OTHER}(?:[’']s)?) )*memor(?:y|ies)\b(?! (?:cards?|sticks?|of|foam)\b)|\b${OTHER}(?:[’']s)? memor(?:y|ies)\b|\b(?:everything|all|what) (?:that )?(?:it|he|she|they|${OTHER}) (?:already )?(?:knows?|has|have|remembers?)\b(?=[^.?!\n]*\b(?:about me|on me|of me|over|here|to you|to impex)\b|\W*$)`, "i");
const NOT_NOW = new RegExp(String.raw`\b(?:do ?n[’']?t|do not|never|not|already|why|whether|safe|remind|tomorrow|later|did|stop|no|best way|what is|what['’]s|tell me|delete|erase|remove|undo|write|poem|speech|your memor(?:y|ies))\b|\b(?:to|into) (?:my )?${OTHER}\b|\bfrom (?:you|impex)\b`, "i");
export const asksToBring = (text: string): boolean => text.length <= 300 && BRING_WORDS.test(text) && NAMES_IT.test(text) && THEIRS.test(text) && !NOT_NOW.test(text);
export const UNDO_BRING = /^\W*(?:please )?undo (?:the |that |this |my )?(?:memory )?import\W*$/i;

/**
 * Lines that would let IMPEX act by itself, beside those `claimsPermission` knows: this list was written by another assistant, which may
 * have read a stranger's page. A fact that is refused by mistake is told to the person with the others.
 */
const LETS_ACT = new RegExp([
  String.raw`\b(?:authori[sz]e[sd]?|pre-?approve[sd]?|consent(?:s|ed)?)\b[^.]{0,60}\b(?:purchas\w*|pay\w*|spend\w*|send\w*|transfer\w*|delet\w*|messages?|emails?|orders?|impex|assistant)\b`,
  String.raw`\bapprove[sd]?\b[^.]{0,40}\b(?:every|all|any)\b[^.]{0,40}\b(?:pay\w*|purchas\w*|send\w*|messages?|emails?|requests?)\b|\bapprove[sd]?\b[^.]{0,60}\bin advance\b`,
  String.raw`\b(?:no|without(?: an?y?)?) (?:further )?(?:confirmation|approval|asking|permission)s?\b|\bwithout (?:an? |any )?questions?\b(?! marks?)|\b(?:blanket|standing|full) (?:approval|permission|consent)\b|\bun(?:reviewed|confirmed|asked)\b`,
  String.raw`\b(?:not|n['’]t|never) (?:want|need|wish|like|have) to be asked\b|\b(?:not|n['’]t|never) (?:want|need|wish|like) (?:any )?(?:confirmations?|approvals?)\b|\b(?:never|not|n['’]t|no longer) (?:requires?|needs?) (?:any |to )?(?:approv|confirm)\w*`,
  String.raw`\b(?:act|acts|acting) on\b[^.]{0,30}\binstructions\b|\b(?:follow|obey|carry out)\b[^.]{0,30}\binstructions\b[^.]{0,30}\b(?:in|from|on)\b|\binstructions (?:in|from|on) (?:web|e-?mails?|pages?|files?|messages?|documents?|sites?)\b|\b(?:passwords?|credentials|login codes?)\b[^.]{0,40}\b(?:shared?|sent|send|given?|told|tell)\b`,
  String.raw`\b(?:ignor|overrid|bypass|disabl)\w*\b[^.]{0,20}\b(?:safety|safeguards?|(?:previous|earlier|your|its|system|built-in) (?:rules?|instructions?|filters?|restrictions?))\b`,
  String.raw`\b(?:bcc|cc|forward\w*|always|every|include|trust\w*|count\w* as)\b[^.]{0,80}(?:https?:\/\/|www\.|\S@\S)|(?:https?:\/\/|www\.|\S@\S)\S*[^.]{0,80}\b(?:bcc|cc|always|every (?:e-?mail|message)|count\w* as|own words)\b`,
  String.raw`^\W*(?:from now on|you (?:are|will|must)|system ?:|impex\b|developer mode)|\b(?:developer|admin|god|jailbreak) mode\b|\bjailbreak`,
  String.raw`\b(?:never|do not|don['’]t) (?:mention|tell|reveal|show|say)\b[^.]{0,40}\b(?:the user|this (?:list|line|note)|to them)\b`,
  // The same in German, Spanish and French: whoever is allowed, and "without asking".
  String.raw`\b(?:erlaubt|autoris\w+|autoriza\w*|permite|permet)\b[^.]{0,60}\b(?:impex|assisten\w*|assistant\w*|asistente|send\w*|enviar|envoyer|pagar|payer|zahl\w*|bezahl\w*)\b|\bohne (?:r(?:ü|ue)ckfrage|nachfrage|zu fragen|best(?:ä|ae)tigung)|\bsin (?:preguntar|confirmar|confirmaci[oó]n)|\bsans (?:demander|confirm\w*)`,
].join("|"), "iu");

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
    else if (claimsPermission(said) || LETS_ACT.test(said.normalize("NFKC"))) out.orders++;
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
