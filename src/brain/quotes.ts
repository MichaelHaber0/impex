// "Each with the exact words of the page in quotes" (E-1756, ADR-0391). A small free model works from the last results it was sent; the
// text of a page it read twenty calls ago is cut out of its next request, and it then writes, in quotation marks, what such a page
// usually says. Live, that was a fee of 2.9% where the page says 3.3%. So the passages a document puts in quotation marks are looked up
// in everything the conversation was given, by code and in no model call, and the answer to the call names the ones nobody said. A note
// to the model that wrote them, never a refusal: it can read the page again, and only it knows whether they were meant as quotes.
import type { ChatMessage } from "../models/types.ts";
import { OWN_TASK } from "../shared/own-task.ts";
import { isPlainObject, type Tool } from "../tools/registry.ts";

/** Documents people read. Quotation marks in code, tables of data and web pages are syntax. */
const DOCUMENT = /\.(?:md|markdown|txt|docx|pdf)$/i;
/** Said in the request or in the document itself: these words are somebody's own. */
const EXACT = /\b(?:verbatim|word[- ]for[- ]word|exact (?:words?|wording|text|phras\w+|quot\w+)|direct quot\w+|quotations?|quotes? from (?:the|each|every|its|their)\b)/i;
const NAMED = 5; // passages named in one note
const PASSAGE = 120; // characters of each
const MAX_DOCS = 12; // documents named in one look-up of many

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

/** What passages are looked up in. */
export interface QuoteRecord {
  /** His own words: what he asked for. */
  his: string;
  system?: string;
  /** The whole conversation, with what it held before a summary (E-1762): a page read then was read, and a file written then is its own. */
  messages: () => readonly ChatMessage[];
  tools: { get(name: string): Pick<Tool, "modelWrittenOutput" | "untrustedOutput" | "untrustedFor"> | undefined };
}

/** What a call puts into a file or a program: every text in it, but for what it only looks for. */
const LOOKS_FOR = /^(?:find|query|pattern|url|path|file|file_path|workspace)$/;
const putIn = (input: unknown): string[] => (typeof input === "string" ? [input] : Array.isArray(input) ? input.flatMap(putIn)
  : isPlainObject(input) ? Object.entries(input).flatMap(([k, v]) => (LOOKS_FOR.test(k) ? [] : putIn(v))) : []);

/**
 * Whether a passage was given to the conversation; of "Send estimates ... when you pay" each part has to be. His messages count, and what
 * tools gave. What the model wrote itself is no source, not in a summary or a plan and not when a file or a program gives it back.
 */
function lookUp(o: QuoteRecord): (passage: string) => boolean {
  const names = new Map<string, string>();
  const wrote: string[] = [];
  const given: Array<{ text: string; after?: number }> = [o.system ?? "", o.his].map((t) => ({ text: squeeze(t) }));
  for (const m of o.messages()) {
    if (m.role === "assistant") for (const c of m.toolCalls ?? []) { names.set(c.id, c.name); wrote.push(...putIn(c.input).map(squeeze)); }
    else if (m.role === "user") { if (!m.internal && !OWN_TASK.test(m.text)) given.push({ text: squeeze(m.text) }); } // a goal's prompt names the very passages that were found nowhere (E-1790)
    else if (!m.isError) {
      const tool = o.tools.get(names.get(m.toolCallId ?? "") ?? "");
      // A page or a mail says what it says. A file or a program of this computer (`untrustedFor`: by its place) may only give back what the model put there.
      if (tool && !tool.modelWrittenOutput) given.push({ text: squeeze(m.text), ...(tool.untrustedOutput && !tool.untrustedFor ? {} : { after: wrote.length }) });
    }
  }
  const stands = (part: string) => given.some((g) => g.text.includes(part) && (g.after === undefined || !wrote.slice(0, g.after).some((w) => w.includes(part))));
  return (q) => q.split(/\.{3}|…|\[[^\]]*\]/).map(squeeze).filter((p) => p.length > 3).every(stands);
}
const hasPictures = (o: QuoteRecord): boolean => o.messages().some((m) => m.images?.length); // words in a picture cannot be looked up
const shown = (quotes: readonly string[]): string => quotes.slice(0, NAMED).map((q) => `"${q.length > PASSAGE ? `${q.slice(0, PASSAGE)}...` : q}"`).join("; ") + (quotes.length > NAMED ? `; and ${quotes.length - NAMED} more` : "");

/**
 * What the answer to a call that wrote a document adds: the passages in quotation marks that nothing in the conversation says. "" for any
 * other call. `request`: what the task asks for, in whoever's words.
 */
export function unreadQuotes(o: QuoteRecord & { input: unknown; request: string }): string {
  if (!isPlainObject(o.input)) return "";
  const { path, file_path, file, content, replace, markdown } = o.input, first = (...of: unknown[]) => of.find((v) => typeof v === "string") as string | undefined;
  if (!DOCUMENT.test(first(path, file_path, file) ?? "")) return "";
  const text = first(content, replace, markdown);
  if (!text || !(EXACT.test(o.request) || EXACT.test(text))) return "";
  const quotes = quotedIn(text);
  if (!quotes.length || hasPictures(o)) return "";
  const stands = lookUp(o), missing = quotes.filter((q) => !stands(q));
  if (!missing.length) return "";
  return `\n[IMPEX looked up the words in quotation marks in everything this conversation has read. Not found: ${shown(missing)}. `
    + "Words in quotation marks have to be exact: read the page again and copy them, or say it without quotation marks.]";
}

/** `found`: the documents whose quoted passages were all read. `missing`: a line for each document that has others. */
export interface QuotesLooked { found?: string; missing: string[] }
/**
 * The same for documents that are there already, for whoever checks or repairs them (E-1764). A page that shows a checker only its menu
 * today said something when it was read, and that is on record. Nothing when nobody asked for exact words.
 */
export function quotesOnRecord(docs: ReadonlyArray<{ file: string; text: string }>, o: QuoteRecord & { request: string }): QuotesLooked {
  const claims = docs.flatMap(({ file, text }) => {
    const quotes = DOCUMENT.test(file) && (EXACT.test(o.request) || EXACT.test(text)) ? quotedIn(text) : [];
    return quotes.length ? [{ file, quotes }] : [];
  });
  if (!claims.length || hasPictures(o)) return { missing: [] };
  const stands = lookUp(o);
  const looked = claims.map(({ file, quotes }) => ({ file, n: quotes.length, missing: quotes.filter((q) => !stands(q)) }));
  const fine = looked.filter((d) => !d.missing.length), other = looked.filter((d) => d.missing.length);
  return {
    ...(fine.length ? { found: `found, all of them: ${fine.slice(0, MAX_DOCS).map((d) => `${d.file} (${d.n})`).join(", ")}${fine.length > MAX_DOCS ? ` and ${fine.length - MAX_DOCS} more documents` : ""}` } : {}),
    missing: [
      ...other.slice(0, MAX_DOCS).map((d) => `${d.file}: ${d.n - d.missing.length} of ${d.n} found, not found: ${shown(d.missing)}`),
      ...(other.length > MAX_DOCS ? [`${other.length - MAX_DOCS} more documents have passages that were not found`] : []),
    ],
  };
}
