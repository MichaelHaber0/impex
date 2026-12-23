// "Each with the exact words of the page in quotes" (E-1756, ADR-0391). A small free model works from the last results it was sent; the
// text of a page it read twenty calls ago is cut out of its next request, and it then writes, in quotation marks, what such a page
// usually says. Live, that was a fee of 2.9% where the page says 3.3%. So the passages a document puts in quotation marks are looked up
// in everything the conversation was given, by code and in no model call, and the answer to the call names the ones nobody said. A note
// to the model that wrote them, never a refusal: it can read the page again, and only it knows whether they were meant as quotes.
import type { ChatMessage } from "../models/types.ts";
import type { ResultSource } from "../governor-recipients.ts";
import { isPlainObject } from "../tools/registry.ts";

/** Documents people read. Quotation marks in code, tables of data and web pages are syntax. */
const DOCUMENT = /\.(?:md|markdown|txt|docx|pdf)$/i;
/** Said in the request or in the document itself: these words are somebody's own. */
const EXACT = /\b(?:verbatim|word[- ]for[- ]word|exact (?:words?|wording|text|phras\w+|quot\w+)|direct quot\w+|quotations?|quotes? from (?:the|each|every|its|their)\b)/i;
const NAMED = 5; // passages named in one note
const PASSAGE = 120; // characters of each

/** Letters, digits and money signs in a row: the same words however a page, a tool or a model sets them. The address behind a link is no text. */
const squeeze = (s: string): string => s.normalize("NFKC").toLowerCase().replace(/\]\([^)\s]*\)/g, "")
  .replace(/[^\p{L}\p{N}.$£€¢%]+/gu, "").replace(/(?<!\p{N})\.|\.(?!\p{N})/gu, "");

const wordsOf = (s: string): number => s.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
/** Four words, or a figure with a word or a second figure: "Get started free" is a wording, "2.9% + 30¢" is a claim. */
const says = (s: string): boolean => wordsOf(s) >= (/\p{N}/u.test(s) ? 2 : 4);

/** The passages a text puts in quotation marks, code left out. A line with an odd number of straight marks opens nothing for certain. */
function quotedIn(text: string): string[] {
  const prose = text.replace(/^[ \t]*(```|~~~)[\s\S]*?^[ \t]*\1.*$/gm, "").replace(/`[^`\n]*`/g, "").replace(/\\"/g, "'");
  const curly = [...prose.matchAll(/“([^“”\n]+)”|„([^„“”\n]+)[“”]|«([^«»\n]+)»/g)].map((m) => m[1] ?? m[2] ?? m[3]!);
  const straight = prose.replace(/“[^“”\n]+”/g, "").split("\n").flatMap((line) => {
    const parts = line.split("\"");
    return parts.length % 2 ? parts.filter((_, i) => i % 2) : [];
  });
  return [...new Set([...curly, ...straight].map((q) => q.trim()))].filter(says);
}

const pathOf = (input: unknown): string | undefined => {
  if (!isPlainObject(input)) return undefined;
  const p = [input.path, input.file_path, input.file].find((v) => typeof v === "string") as string | undefined;
  return p?.replace(/^(?:\.\/)?(?:w-[a-z0-9]{12}\/+)?/, "");
};
const whole = (input: unknown): boolean => isPlainObject(input) && typeof input.content === "string";

/** Everything the conversation was given: his messages, IMPEX's own notes, and the results of tools that read the world. Not what it wrote itself, also when it reads its own file again. */
function given(messages: readonly ChatMessage[], fromWorld: ResultSource): string[] {
  const calls = new Map<string, { name: string; input: unknown }>();
  const own = new Set<string>();
  const out: string[] = [];
  for (const m of messages) {
    if (m.role === "assistant") for (const c of m.toolCalls ?? []) calls.set(c.id, c);
    else if (m.role === "user") out.push(m.text);
    else if (!m.isError) {
      const call = calls.get(m.toolCallId ?? "");
      const file = pathOf(call?.input);
      if (file && whole(call?.input)) own.add(file);
      else if (fromWorld(call?.name) && !(file && own.has(file))) out.push(m.text);
    }
  }
  return out;
}

/** What the answer to a call that wrote a document adds: the passages in quotation marks that nothing in the conversation says. "" for any other call. */
export function unreadQuotes(o: { input: unknown; request: string; system: string; messages: readonly ChatMessage[]; fromWorld: ResultSource }): string {
  if (!isPlainObject(o.input) || !DOCUMENT.test(pathOf(o.input) ?? "")) return "";
  const text = [o.input.content, o.input.replace].find((v) => typeof v === "string") as string | undefined;
  if (!text || !(EXACT.test(o.request) || EXACT.test(text))) return "";
  const quotes = quotedIn(text);
  if (!quotes.length || o.messages.some((m) => m.images?.length)) return ""; // words in a picture cannot be looked up
  const said = [o.system, ...given(o.messages, o.fromWorld)].map(squeeze);
  const missing = quotes.filter((q) => {
    const parts = q.split(/\.{3}|…|\[[^\]]*\]/).map(squeeze).filter((p) => p.length > 3); // "Send estimates ... when you pay": each part is there
    return !parts.every((p) => said.some((s) => s.includes(p)));
  });
  if (!missing.length) return "";
  const names = missing.slice(0, NAMED).map((q) => `"${q.length > PASSAGE ? `${q.slice(0, PASSAGE)}...` : q}"`).join("; ");
  return `\n[IMPEX looked up the words in quotation marks in everything this conversation has read. Not found: ${names}${missing.length > NAMED ? `; and ${missing.length - NAMED} more` : ""}. `
    + "Words in quotation marks have to be exact: read the page again and copy them, or say it without quotation marks.]";
}
