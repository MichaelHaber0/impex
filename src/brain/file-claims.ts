// An answer that hands over a file nobody made (E-1495): "Your spreadsheet is ready: budget.xlsx", "[Download](sandbox:/mnt/data/budget.xlsx)".
// Whether one can have been made is in the record of the task (agent.ts). Here only the words are read, and what makes them certain is the name: no
// message of his, no tool result and nothing else in the conversation holds it, so the model thought it up. The sentence also has to say that the file is
// there. A name in advice ("save it as budget.csv"), in an answer about how something works, or above the content itself hands over nothing.
import type { DeliverableKind } from "./deliverables.ts";

const EXT = "xlsx?|csv|pptx?|docx?|pdf|odt|ods|odp|rtf|zip|ics|epub|png|jpe?g|svg|gif|mp3|wav|m4a|mp4";
const NAME = new RegExp(`[\\p{L}\\p{N}_][\\p{L}\\p{N}_()+&%'’.-]{0,80}\\.(?:${EXT})(?![\\p{L}\\p{N}_]|\\.[\\p{L}\\p{N}])`, "giu");
/** A link that opens nothing on his side: to the model's own disk, to a bare file name, or a "download" that leads nowhere. */
const DEAD_LINK = new RegExp(`\\]\\(\\s*<?(?:(?:sandbox|attachment|file):[^)\\s]*|(?:\\.{0,2}/)?[^)\\s:#]{1,200}\\.(?:${EXT}))>?\\s*\\)|\\[[^\\]\\n]{0,80}\\b(?:download|file|spreadsheet|pdf|document)\\b[^\\]\\n]{0,80}\\]\\(#?\\)`, "i");
const THERE = /\b(?:ready|attached|enclosed|saved|created|made|built|generated|exported|prepared|compiled|written|produced|put (?:[\w'’]+ ){0,4}?together|finished|done|completed?|download(?:ed|able)?|available)\b/i;
const HERE_IS = /\bhere(?:['’]s|\s+(?:is|are|you go|it is))(?![\p{L}\d])/iu;
/** Not there, only perhaps, his own, or somebody else's. */
const NO_CLAIM = /\b(?:not|never|no|none|without|cannot|unless|until|if|once|when(?:ever)?|should|would|could|might|may|must|e\.g|for example|for instance|such as)\b|n['’]t\b|\byou(?:['’]ve| have| had| just)*\s+(?:saved|created|made|sent|attached|uploaded|shared|downloaded|exported|gave|have|had|mentioned|named|called|got|wrote|built)\b|\b(?:web ?site|site|portal|store|page)\b|\b[\w-]+\.(?:com|org|net|gov|edu|io|co|us|uk|de)\b/i;
/** He is to make or name it himself. */
const HE_MAKES = /(?:^|[.:;,!\n]|\b(?:and|then|to|or|please|can|you)\s)\W{0,6}(?:save|store|name|rename|call|export|copy|paste|create|make|put|type|run|write|convert)\s+(?:it|this|that|these|those|them|the|your|a|an|everything|each|all)\b/i;
const HOW = /^\W*(?:(?:hey|hi|hello|ok(?:ay)?|so|please|impex)\W+)*(?:how|what|why|which|when|where|who|is|are|does|did|do (?:i|you|we|they)|can i|could i|should)\b|\bhow (?:do|does|can|could|would|should|to)\b/i;
const THINGS: Record<DeliverableKind, string> = {
  spreadsheet: "spread ?sheet|excel (?:file|sheet)|workbook|google sheet|sheet|tracker", presentation: "presentation|slides|slide ?deck|deck|slide ?show|power ?point",
  website: "web ?site|site|landing page|web ?page|home ?page|page", app: "app|application|tool|calculator|program|game|dashboard|script|widget", document: "document|pdf|word (?:file|doc)|file|flyer|report",
  shortcut: "short ?cuts?|automation",
};
const MADE = "(?:ready|done|finished|attached|created|made|saved|built|live|generated|prepared|completed?|set up|put together)";

/** Sentences and what stands between them: [sentence, space, sentence, ...]. A dot inside a file name ends none. */
const split = (text: string): string[] => text.split(/((?<=[.!?:])\s+|\n+)/);
const words = (s: string): boolean => /[\p{L}\d]{2}/u.test(s);

/**
 * The sentences of `answer` that hand over a file which nothing names but the answer itself. `known`: the name stands in his words, the conversation or a
 * tool result. `may`: the kinds his words may have asked for: "Your spreadsheet is ready." with nothing beside it hands over one of these.
 */
export function filesClaimed(answer: string, o: { asked: string; known: (name: string) => boolean; may?: readonly DeliverableKind[] }): string[] {
  if (!/[\](]|\.[a-z]/i.test(answer) && !o.may?.length) return [];
  const code = /```|~~~/.test(answer), parts = split(answer), out: string[] = [];
  const unknown = (s: string) => [...s.replace(/https?:\/\/\S+/gi, " ").matchAll(NAME)].map((m) => ({ name: m[0], at: m.index })).filter((m) => !o.known(m.name.toLowerCase()));
  const asksHow = HOW.test(o.asked), table = /^[ \t]*\|.*\|/m.test(answer);
  const told = new Set<string>(); // names he is told to give a file of his own
  for (const [i, s] of parts.entries()) if (!(i % 2) && HE_MAKES.test(s)) for (const { name } of unknown(s)) told.add(name.toLowerCase());
  for (const [i, s] of parts.entries()) {
    if (i % 2 || !words(s)) continue;
    const link = DEAD_LINK.exec(s.replace(/`[^`\n]*`/g, " "))?.[0];
    if (link !== undefined && !code && (unknown(link).length || link.search(NAME) < 0)) { out.push(s); continue; }
    if (code || asksHow || /\?\W*$/.test(s)) continue;
    const { name, at } = unknown(s).find((m) => !told.has(m.name.toLowerCase())) ?? {};
    if (name === undefined || at === undefined) continue;
    if (/\.csv$/i.test(name) && (answer.match(/^[^\n,;\t]+(?:[,;\t][^\n,;\t]*)+$/gm)?.length ?? 0) >= 3) continue; // its lines stand in the answer
    // "Your budget is ready:" on the line above belongs to the name; "let me know if ..." behind it does not.
    const before = `${/:\s*$/.test(parts[i - 2] ?? "") ? parts[i - 2] : ""} ${s.slice(0, at)}`, about = `${before} ${s.slice(at + name.length).split(/[,;]|\s[-–—]\s/)[0]}`;
    if ((THERE.test(about) || (HERE_IS.test(about) && !table)) && !NO_CLAIM.test(about.replace(/https?:\/\/\S+/gi, " link.com "))) out.push(s);
  }
  if (out.length || !o.may?.length || code || table || asksHow) return out;
  const thing = `(?:${o.may.map((k) => THINGS[k]).join("|")})`;
  const says = new RegExp(`\\b(?:your|the|this)\\s+(?:[\\w'’&-]+\\s+){0,5}?${thing}\\s+(?:is|are|has been|have been)\\s+(?:(?:now|all|already|fully|successfully)\\s+)*${MADE}\\b|\\b(?:I|we)(?:['’]ve| have)?\\s+(?:(?:just|now|already|also|successfully)\\s+)*(?:made|built|created|generated|prepared|designed|set up|put together|finished|completed)\\s+(?:you\\s+)?(?:a|an|the|your|this)\\s+(?:[\\w'’&-]+\\s+){0,5}?${thing}\\b`, "i");
  const claims = parts.filter((s, i) => !(i % 2) && says.test(s) && !NO_CLAIM.test(s.replace(/\b(?:web ?site|site|page)\b/gi, "")) && !/\?\W*$/.test(s));
  // What he asked for stands there as text: that is an answer.
  return claims.length && parts.filter((s, i) => !(i % 2) && words(s) && !claims.includes(s)).length < 3 ? claims : [];
}

/** The answer without those sentences; "" when nothing of use is left. */
export function withoutClaims(answer: string, claims: readonly string[]): string {
  const left = split(answer).filter((s, i, all) => !claims.includes(i % 2 ? all[i - 1]! : s)).join("").trim();
  return (left.match(/[\p{L}\d]+/gu)?.length ?? 0) >= 6 ? left : "";
}
