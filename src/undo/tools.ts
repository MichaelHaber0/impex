// "Undo that" in his own words without a model, and the two tools for everything else he may say about it (E-2232).
import { z } from "zod";
import { showsKept } from "../models/private-data.ts";
import { localWhen, localZone } from "../shared/local-time.ts";
import type { Tool } from "../tools/registry.ts";
import type { Change, Changes } from "./changes.ts";

export const UNDO_GROUP = "undo";
export const UNDO_DESCRIPTION = "take back what you changed";

const TAIL = "(?:\\s+(?:please|pls|thanks|thank you|now|again|back))*\\s*[.!]*$", HEAD = "^\\W*(?:(?:please|pls|no|oops|wait|sorry|actually|ok|okay)[\\s,.!]+)*(?:(?:can|could) you )?";
const ANYWAY = new RegExp(`${HEAD}undo (?:it|that|this) anyway${TAIL}`, "i");
const UNDO = new RegExp(`${HEAD}(?:undo|undo (?:it|that|this|the last (?:change|thing))|revert (?:it|that|this|the last change)|(?:put|bring) (?:it|that|them|this) back)${TAIL}`, "i");
const REDO = new RegExp(`${HEAD}(?:redo|redo (?:it|that|this)|undo the undo)${TAIL}`, "i");

const lower = (c: Change) => (c.file ? c.words : c.words[0]!.toLowerCase() + c.words.slice(1));

/**
 * His whole message is "undo that" or "redo", and his last message changed something here: done, and what he is told.
 * `more`: whether that message also did something else, which only a model can speak about; it gets the tools that made these changes.
 */
export async function undoCommand(changes: Changes, session: string, text: string, more: (recorded: ReadonlySet<string>) => boolean = () => false): Promise<string | undefined> {
  if (text.length > 80) return undefined;
  const force = ANYWAY.test(text), redo = REDO.test(text);
  if (!force && !redo && !UNDO.test(text)) return undefined;
  const meant = changes.meant(session, { redo, anyway: force });
  if (!meant) return undefined;
  if (meant.some((c) => !c.undoOf) && more(new Set(meant.map((c) => c.tool)))) return undefined;
  if (!meant.length) return "There is nothing more to undo from this conversation.";
  const { done, failed } = await changes.undo(meant.map((c) => c.id), { force });
  return [
    done.length ? `${redo ? "Done again" : "Undone"}: ${done.map(lower).join("; ")}.${redo ? "" : " It is back as it was before. Say \"redo\" if you want it after all."}` : "",
    ...failed,
  ].filter(Boolean).join("\n");
}

export function undoTools(changes: Changes, o: { now: () => number; inside: (file: string) => boolean }): Tool<any>[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const words = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}.]+/u).filter((w) => w.length > 1 && !["the", "my", "to", "file", "change", "last"].includes(w));
  const about = (list: readonly Change[], what: string) => { const ws = words(what); return list.filter((c) => { const hay = c.words.toLowerCase(); return ws.length > 0 && ws.every((w) => hay.includes(w)); }); };
  const listInput = z.object({
    days: z.number().int().min(1).max(30).optional().describe("Default 1"),
    about: z.string().max(200).optional().describe("Only changes with these words: a file name, an item, a person"),
  }).strict();
  const list: Tool<z.infer<typeof listInput>> = {
    name: "recent_changes", group: UNDO_GROUP, risk: "read_only", input: listInput,
    description: "What IMPEX changed in Michael's files, lists, notes, contacts, skills and reminders in the last days, newest first, with the id of each. Changes made by commands or other programs are not in it.",
    async run({ days = 1, about: what }) {
      const recent = changes.list().filter((c) => o.now() - c.at <= days * 86_400_000), found = (what ? about(recent, what) : recent).slice(0, 40);
      showsKept(...found);
      return found.length ? found.map((c) => `[${c.id}] ${localWhen(c.at, localZone())}: ${c.words}${c.undone ? " (undone since)" : c.undoOf ? " (this was an undo)" : ""}${c.file?.lost ? ` (cannot be undone: ${c.file.lost})` : ""}`).join("\n") : "No such change is recorded.";
    },
  };
  const undoInput = z.object({
    ids: z.array(z.string().max(20)).min(1).max(40).optional().describe("Ids from recent_changes"),
    about: z.string().max(200).optional().describe("Or the newest change with these words, e.g. budget.xlsx"),
    force: z.boolean().optional().describe("Only when he says to do it although it changed again since"),
  }).strict();
  const pick = (i: z.infer<typeof undoInput>): Change[] => {
    const all = changes.list();
    if (i.ids) return all.filter((c) => i.ids!.includes(c.id));
    const open = all.filter((c) => !c.undone && !c.undoOf);
    if (i.about) return about(open, i.about).slice(0, 1);
    return open.length ? open.filter((c) => c.turn === open[0]!.turn) : [];
  };
  const undo: Tool<z.infer<typeof undoInput>> = {
    name: "undo_change", group: UNDO_GROUP, risk: "consequential", input: undoInput,
    noReplay: true, // without ids a second call would take back an older change
    description: "Take back what IMPEX changed: a file gets its old content, an item, note, contact, skill or reminder comes back or goes. Without ids or about: everything the newest message that changed something did. Sent emails and messages cannot be taken back.",
    riskFor: (i) => (pick(i).every((c) => !c.file || o.inside(c.file.path)) ? "reversible" : "consequential"),
    askWhenTainted: () => true, // outside text may not bring back what he took away
    async run(i) {
      const found = pick(i);
      if (!found.length) throw new Error("No such change is recorded, so nothing was undone. recent_changes shows what there is.");
      const { done, failed } = await changes.undo(found.map((c) => c.id), { force: i.force === true });
      if (!done.length) throw new Error(`Nothing was undone. ${failed.join(" ")}`);
      return [`Undone: ${done.map(lower).join("; ")}.`, ...failed.map((f) => `Not undone: ${f}`)].join("\n");
    },
  };
  return [list, undo];
}
