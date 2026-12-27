// Files a reply points at (shared by chat replies, goals and scheduled results so a finished job can hand them over).
import fs from "node:fs";
import path from "node:path";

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

