// Files a reply points at (shared by chat replies, goals and scheduled results so a finished job can hand them over).
import fs from "node:fs";
import path from "node:path";

/** A link to something IMPEX made, as it stands in a reply: `[name](/v1/artifacts/<id>)`. */
export const DOWNLOAD_LINK = /\[([^\]\n]{1,300})\]\((\/v1\/artifacts\/([a-f0-9-]{36}))\)/g;

/** For a chat that gets the file itself: a download link alone on its line goes, one inside a sentence leaves the file's name. */
export const withoutDownloadLinks = (reply: string): string => reply
  .replace(new RegExp(`^[ \\t]*${DOWNLOAD_LINK.source}[ \\t]*(?:\\n|$)`, "gm"), "")
  .replace(DOWNLOAD_LINK, "$1").replace(/\n{3,}/g, "\n\n").trim();

/**
 * A reply cut at its "```copy" blocks (ADR-0384). What stands in one is to be pasted elsewhere, so it goes out as a message of
 * its own: a long press on a phone copies a whole message, and this one holds nothing else.
 */
export function atCopyBlocks(reply: string): { text: string; copy: boolean }[] {
  return reply.split(/^[ \t]*```copy[^\n]*\n([\s\S]*?)\n?^[ \t]*```[ \t]*$/m)
    .map((text, i) => ({ text: i % 2 ? text : text.trim(), copy: i % 2 === 1 })).filter((p) => p.text.trim());
}

/** What of a tool's own words for the person (its card, ADR-0384) a reply does not say itself: line by line, a block to copy as a whole. */
export const notSaid = (card: string, reply: string): string => (card.match(/```[\s\S]*?```|[^\n]+/g) ?? []).filter((line) => !reply.includes(line)).join("\n");

const FILLER = new Set("the and you your for with that this its will can has have was were are from into then when just also here now not but our out all any one let".split(" "));
const stem = (w: string) => (w.length > 4 ? w.replace(/(?:ing|ed|es|s)$/, "") : w.replace(/(?<=..)s$/, ""));
const contentOf = (text: string) => [...new Set((text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => (w.length > 2 || /\d/.test(w)) && !FILLER.has(w)).map(stem))];
/** A sentence at its dashes, semicolons and colons, but not inside brackets or quotes. `sep`: what stood before the part. */
function partsOf(sentence: string): { sep: string; text: string }[] {
  const out = [{ sep: "", text: "" }];
  let depth = 0, quoted = false;
  for (let i = 0; i < sentence.length; i++) {
    const c = sentence[i]!;
    if (c === '"') quoted = !quoted;
    else if ("([“".includes(c)) depth++;
    else if (")]”".includes(c)) depth = Math.max(0, depth - 1);
    const sep = depth || quoted ? undefined : /^(?:\s+[—–-]\s+|[;:]\s+|—)/.exec(sentence.slice(i))?.[0];
    if (sep) { out.push({ sep, text: "" }); i += sep.length - 1; } else out.at(-1)!.text += c;
  }
  return out;
}

/**
 * A reply without what the cards under it say (ADR-0384). Small models told a card once more in their own words, so nearly
 * every line reached the person twice. A part goes when most of its words stand in a card; questions and whatever is about
 * something else stay, and so do the first words, unless nothing else is left and they too are the card's: then it is empty,
 * because the cards say it all.
 */
export function besideCard(reply: string, cards: readonly string[]): string {
  const card = cards.join("\n");
  if (!card) return reply;
  const plain = (line: string) => line.replace(/[*_#>]+/g, "").trim();
  const lines = new Set(card.split("\n").map(plain)), said = new Set(contentOf(card));
  const share = (text: string) => { const w = contentOf(text), n = w.filter((x) => said.has(x)).length; return { n: w.length, part: w.length ? n / w.length : 0 }; };
  const repeats = (text: string) => { const { n, part } = share(text); return !/\?["”')*]*\s*$/.test(text) && (n > 3 ? part > 0.65 : n > 1 && part === 1); };
  let gone = false, first = true;
  const drop = () => { gone = true; return []; };

  // Its own version of the words to paste, as a block or as a quotation.
  const text = card.includes("```copy") ? reply.replace(/^[ \t]*```[^\n]*\n[\s\S]*?^[ \t]*```[ \t]*$|(?:^[ \t]*>[^\n]*(?:\n|$))+/gm, (block) => (share(block).part > 0.5 ? (drop(), "") : block)) : reply;
  const kept = text.split(/(^[ \t]*```[\s\S]*?^[ \t]*```[ \t]*$)/m).flatMap((block, i) => {
    if (i % 2) { first = false; return [block]; }
    const out: string[] = [];
    let before = 0; // lines dropped since the last one that stayed
    const close = () => { if (before && /:\W*$/.test(out.at(-1) ?? "") && out.length > 1) out.pop(); before = 0; }; // a heading over nothing
    for (const line of block.split("\n")) {
      const [, mark = "", rest = ""] = /^(\s*(?:[-•]\s+|\*\s+|\d+[.)]\s+)?)(.*)$/s.exec(line)!;
      if (!rest.trim()) { close(); out.push(line); continue; }
      if (lines.has(plain(rest))) { drop(); before++; continue; }
      const sentences = rest.split(/(?<=[.!?]["”)*]*)\s+(?=[\p{Lu}\p{N}"“(*])/u).flatMap((sentence) => {
        const parts = partsOf(sentence), stay = parts.filter((p, k) => (first && k === 0) || !repeats(p.text));
        const opening = first;
        first = false;
        if (stay.length === parts.length) return [sentence];
        gone = true;
        const left = stay.map((p, k) => (k ? p.sep : "") + p.text).join("").trim();
        if (!opening && contentOf(left).length <= 3) return [];
        return [`${left[0]?.toUpperCase() ?? ""}${left.slice(1)}${/[.!?:]["”)*]*$/.test(left) ? "" : "."}`];
      });
      if (sentences.length) { close(); out.push(mark + sentences.join(" ")); } else before++;
    }
    close();
    return [out.join("\n")];
  }).join("");
  const left = gone ? kept.replace(/\n{3,}/g, "\n\n").trim() : reply, one = left.trim();
  const alone = !one.includes("\n") && partsOf(one).length === 1 && !/[.!?]["”)*]*\s+\S/.test(one);
  const names = cards.map((c) => new Set(contentOf(/^[^:\n]*/.exec(c)![0])));
  const onlyName = (words: string[]) => words.length > 0 && names.some((n) => words.every((w) => n.has(w)));
  return alone && (repeats(one) || onlyName(contentOf(one))) ? "" : left;
}

/**
 * For the answer of a tool that wrote a file (E-1605): what hands the file over is the reply that gives its path (`filesIn`).
 * Without it models looked for a tool that delivers, made the file a second time in a project workspace, and ran out of time
 * with the finished file in place (four jobs of the live runs of 2026-12-22 and 23).
 */
export const GIVE_ITS_PATH = "Give this path in your answer and Michael has the file; no tool has to deliver it.";

const SENDABLE = /\.(png|jpe?g|gif|webp|svg|pdf|docx?|xlsx?|pptx?|csv|txt|md|zip|mp3|m4a|wav|ogg|mp4|html?|json|ics|vcf)$/i;
/** Files a reply points at that exist on this computer: sent along so Michael gets them, not just their path. */
export function filesIn(text: string, exists: (p: string) => boolean = fs.existsSync): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(/(?:[A-Za-z]:[\\/]|\/)(?:[^\s"'<>|*?`()\[\]]+[\\/])*[^\s"'<>|*?`()\[\]]+/g)) {
    const p = m[0].replace(/[.,;:!]+$/, "");
    // Never IMPEX's own state or anything that looks like a secret, even though the chat is Michael's own.
    if (/[\\/]data[\\/](?!screenshots[\\/])|[\\/](\.git|node_modules)[\\/]|key|secret|token|credential|password|\.env/i.test(p.replace(/^.*impex-core/i, "")) && /impex-core/i.test(p)) continue;
    if (/(secret|token|credential|password|\.env)/i.test(path.basename(p))) continue;
    if (SENDABLE.test(p) && exists(p)) found.add(path.normalize(p));
  }
  return [...found].slice(0, 5);
}

