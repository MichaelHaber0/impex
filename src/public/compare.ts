// compare_files on the public number (ADR-0436): what exactly changed between two files of the chat, or two texts they pasted.
import { z } from "zod";
import { compareTexts, sayChanges, sayTracked } from "../shared/compare-text.ts";
import { fits } from "../shared/convert.ts";
import { fold } from "../shared/passages.ts";
import { redlineBlocks } from "../tools/builtin/compare.ts";
import { toDocx } from "../tools/builtin/docs.ts";
import { NotAttempted } from "../tools/outcome.ts";
import type { Tool } from "../tools/registry.ts";
import { MIME, safeName, type TurnFiles } from "./files.ts";
import { GOES_ON } from "./media.ts";
import { KEPT_FILES, plainName } from "./kept-files.ts";
import type { Tenant } from "./tenant-store.ts";
import type { WebTurn } from "./web.ts";

/** So many characters of both take a megabyte while they are compared (measured 2026-12-27: 40 for twice 100,000). */
const CHARS_A_MB = 5_000;
const input = z.object({
  older: z.string().max(120).optional().describe("Name of the older file in this chat. Leave both out when there are only two."),
  newer: z.string().max(120).optional().describe("Name of the newer file."),
  older_text: z.string().max(60_000).optional().describe("Instead of a file: the older text they pasted, word for word."),
  newer_text: z.string().max(60_000).optional(),
  redline: z.boolean().optional().describe("Also make a Word file with the changes marked. Only when they want one."),
}).strict();

export function compareFilesTool(o: { tenant: Tenant; conversation: string | undefined; web: WebTurn; files: TurnFiles; hidden?: ReadonlySet<string> }): Tool<z.infer<typeof input>> {
  return {
    name: "compare_files",
    description: "What exactly changed between two files of this chat or two pasted texts: every changed word, numbers first, worked out by code. Never compare texts yourself.",
    risk: "read_only", untrustedOutput: true, input,
    async run(i) {
      // The kept text is the whole file; what came with this message is there too, unless there was no room to keep it.
      const kept = (o.conversation ? o.tenant.files(o.conversation) : []).filter((f) => !o.hidden?.has(f.id) && !/\.shortcut$/i.test(f.name)).reverse(); // oldest first
      const all: Array<{ name: string; text: () => string | undefined }> = [...kept.map((f) => ({ name: f.name, text: () => o.tenant.fileText(f.id) })), ...o.files.sent.filter((s) => s.whole !== false && !kept.some((f) => f.name === s.name)).map((s) => ({ name: s.name, text: () => s.text }))];
      const names = () => all.map((f) => `“${plainName(f.name)}”`).join(", ");
      const pick = (want: string) => { const w = fold(want).trim(), hits = all.filter((f) => fold(f.name) === w), near = hits.length ? hits : all.filter((f) => fold(f.name).includes(w) || w.includes(fold(f.name).replace(/\.\w{1,5}$/, ""))); return near.length === 1 ? near[0] : undefined; };
      const side = (file: string | undefined, text: string | undefined, which: "older" | "newer") => {
        if (text?.trim()) return { name: `the ${which} text`, text, cut: false };
        const other = which === "older" ? i.newer ?? i.newer_text : i.older ?? i.older_text;
        const f = file?.trim() ? pick(file) : !other && all.length === 2 ? all[which === "older" ? 0 : 1] : undefined;
        if (!f) throw new NotAttempted(all.length ? `Say which file is the ${which} one, or give ${which}_text. The files in this chat, oldest first: ${names()}.` : "There are no files in this chat. Ask the user to send both, or to paste both texts.");
        const words = f.text();
        if (!words?.trim()) throw new NotAttempted(`“${plainName(f.name)}” is gone or holds no text. Ask the user to send it again.`);
        const goesOn = words.endsWith(GOES_ON);
        return { name: `“${plainName(f.name)}”`, text: goesOn ? words.slice(0, -GOES_ON.length) : words, cut: goesOn || words.length >= KEPT_FILES.chars, file: f };
      };
      const older = side(i.older, i.older_text, "older"), newer = side(i.newer, i.newer_text, "newer");
      if (older.file && older.file === newer.file) throw new NotAttempted(`That is the same file twice. The files in this chat: ${names()}. A file sent again under the same name takes the place of the one before; ask for the other version.`);
      if (!fits(Math.ceil((older.text.length + newer.text.length) / CHARS_A_MB))) throw new NotAttempted("There is no room to compare these two at this moment. Nothing is wrong with them: tell the user to ask again in a minute.");
      if (older.file || newer.file) o.web.tainted = true;
      const c = compareTexts(older, newer), cut = [older, newer].filter((s) => s.cut).map((s) => s.name);
      const made = i.redline && !c.same ? `\n${o.files.add({ name: safeName(`changes ${newer.file?.name ?? "marked"}`, "docx"), mime: MIME.docx, bytes: toDocx(redlineBlocks(c, { older: older.name, newer: newer.name }), "What changed"), text: c.redline.map((p) => p.map((x) => (x.mark === "del" ? `[taken out: ${x.text}]` : x.mark ? `[put in: ${x.text}]` : x.text)).join("")).join("\n") })}` : "";
      const says = sayChanges(c, { older: older.name, newer: newer.name }, { most: 7_000, part: cut.length > 0, more: "redline: true makes a Word file with all of them" });
      const guessed = older.file && newer.file && !i.older && !i.newer ? "\n[The file sent first was taken as the older one. If it is the other way round, call again with older and newer.]" : "";
      return { text: `${o.web.wrap("a comparison of the two texts", says)}${sayTracked([older, newer])}${guessed}${cut.length ? `\n[Only the beginning of ${cut.join(" and ")} is kept here: a file's first ${KEPT_FILES.chars.toLocaleString("en-US")} characters, a PDF's first 40 pages. Only that was compared; what comes after it may have changed too. Say so.]` : ""}${made}` };
    },
  };
}
