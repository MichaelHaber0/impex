// Notes of meetings and calls (ADR-0439, GitHub 318) for a public account: the same two tools as the owner's IMPEX, over one sealed row of the
// account's own. What is decided comes from what the person wrote or from a file of this chat, and their actions go on their own to-do list.
import { NotAttempted } from "../tools/outcome.ts";
import type { Tool } from "../tools/registry.ts";
import { heAsksTo } from "../shared/asks-change.ts";
import { meetingNoteTools, type MeetingNote, type Source } from "../shared/meeting-notes.ts";
import type { PlanDesk } from "./plans.ts";
import type { WebTurn } from "./web.ts";

/** What one account may keep: some hundreds of meetings. */
export const MEETINGS_MOST = 400_000;

export function publicMeetingTools(o: {
  account: string; desk: PlanDesk; userText: string; web: Pick<WebTurn, "tainted" | "wrap" | "addPrivate">;
  /** What they wrote before in this chat, newest first. */ said: readonly string[];
  /** The files of this message and the ones kept in this chat, newest first. */ files: () => readonly { name: string; text: string }[];
}): Tool<any>[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const { account, desk, web } = o;
  const t = meetingNoteTools({
    now: () => desk.now(), zone: () => desk.dayZone(account) ?? "UTC", // the desk's clock: a tool's own is the machine's
    read: () => desk.meetings(account), write: (all) => desk.writeMeetings(account, all), most: MEETINGS_MOST,
    sources: (): Source[] => [...new Set([o.userText, ...o.said])].map((text): Source => ({ text })).concat(o.files().map((f) => ({ text: f.text, from: f.name, outside: true }))),
    said: () => o.userText, tainted: () => web.tainted, his: "The user", me: [],
    asked(act, names) {
      const not = web.tainted ? names.find((n) => !heAsksTo(act, o.userText, n)) : undefined;
      if (not !== undefined) throw new NotAttempted(`Nothing changed: I read web pages, mail or files in this message, and in it the user did not ask for this about “${not}”. Say that they can ask for it.`);
    },
    todo: {
      add: async (text, due) => desk.putTodo(account, text, due),
      done: (text) => desk.offList(account, text), tick: (text) => desk.tickTodo(account, text),
    },
    // The web tools have to know what a result here may name: none of it goes out in a search (E-2243).
    shows: (notes) => web.addPrivate(notes.map(wordsOfNote).join("\n")),
    wrap: (text) => { web.tainted = true; return web.wrap("the user's meeting notes", text); },
  });
  return [t.save, t.notes];
}

const wordsOfNote = (n: MeetingNote): string => [n.title, n.summary, n.file, ...n.with.map((g) => g.name), ...n.decisions.flatMap((d) => [d.text, d.quote]), ...n.actions.flatMap((a) => [a.text, a.quote, a.owner])].filter(Boolean).join("\n");
