// Flashcards on the public number (ADR-0437): the same two tools as the owner's IMPEX, over one sealed row of the account's own.
import { randomUUID } from "node:crypto";
import type { Tool } from "../tools/registry.ts";
import { toCsv, type Table } from "../tools/builtin/data.ts";
import { studyTools } from "../study/tools.ts";
import { safeName, type TurnFiles } from "./files.ts";
import type { PlanDesk } from "./plans.ts";
import type { WebTurn } from "./web.ts";

/** What one account may keep: about two thousand cards. */
export const CARDS_MOST = 500_000;

export function publicStudyTools(o: { account: string; desk: PlanDesk; userText: string; asked?: string | undefined; files: TurnFiles; web: Pick<WebTurn, "tainted" | "wrap" | "addPrivate"> }): Tool<any>[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const { account, desk, web } = o;
  return studyTools({
    load: () => desk.cards(account), save: (b) => desk.keepCards(account, b), most: CARDS_MOST, forGood: true,
    dayZone: () => desk.dayZone(account) ?? "UTC", said: () => o.userText, turn: randomUUID(), asked: () => o.asked, tainted: () => web.tainted,
    shows: (cs) => web.addPrivate(cs.map((c) => `${c.front} ${c.back}`).join("\n")),
    wrap: (text) => { web.tainted = true; return web.wrap("the user's flashcards", text); },
    file(name, table) { const text = toCsv(table as Table); return o.files.add({ name: safeName(name.replace(/\.csv$/, ""), "csv"), mime: "text/csv", bytes: Buffer.from(text), text }); },
  }).map((t) => ({ ...t, run: (input: unknown, ctx: Parameters<typeof t.run>[1]) => t.run(input, { ...ctx, now: () => desk.now() }) }));
}
