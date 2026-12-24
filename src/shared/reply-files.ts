// Files a reply points at (shared by chat replies, goals and scheduled results so a finished job can hand them over).
import fs from "node:fs";
import path from "node:path";

/** A link to something IMPEX made, as it stands in a reply: `[name](/v1/artifacts/<id>)`. */
export const DOWNLOAD_LINK = /\[([^\]\n]+)\]\((\/v1\/artifacts\/([a-f0-9-]{36}))\)/g;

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

/**
 * For the answer of a tool that wrote a file (E-1605): what hands the file over is the reply that gives its path (`filesIn`).
 * Without it models looked for a tool that delivers, made the file a second time in a project workspace, and ran out of time
 * with the finished file in place (four jobs of the live runs of 2026-12-22 and 23).
 */
export const GIVE_ITS_PATH = "Give this path in your answer and Michael has the file; no tool has to deliver it.";

const SENDABLE = /\.(png|jpe?g|gif|webp|svg|pdf|docx?|xlsx?|pptx?|csv|txt|md|zip|mp3|m4a|wav|ogg|mp4|html?|json|ics)$/i;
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

