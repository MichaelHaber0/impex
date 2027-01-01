import { linkLines } from "./links.ts";
import { z } from "zod";
import type { Tool } from "../tools/registry.ts";
import { holdPrivate, keptPrivate, taskHoldsPrivate } from "../models/private-data.ts";
import { ownerNames } from "../shared/owner.ts";
import { heldThenNear } from "../shared/recall.ts";
import { noteOnWish } from "../shared/unit-wish.ts";
import { MEMORY_KINDS, type MemoryItem, type MemoryStore } from "./store.ts";
import { FROM_OUTSIDE, type TalkMemory } from "./talk.ts";
import { MEMORY_TOPICS, doubts } from "./topics.ts";

export const MEMORY_TOOL_NAMES = ["remember", "forget"] as const; // reversible: granted by default

export function memoryTools(store: MemoryStore, semantic?: (query: string, items: MemoryItem[], signal: AbortSignal) => Promise<MemoryItem[]>, options: { crossProject?: () => boolean; talk?: TalkMemory; privateOpen?: () => boolean; /** The note holds what his newest message said (learn.ts). */ justSaid?: (id: string) => boolean } = {}): Tool<any>[] {
  const { talk } = options;
  /**
   * E-2916: the unit Michael asked for, as IMPEX read it from his own words: held against every answer as long as this note stands, and not among
   * the notes a prompt shows by their id. So a note about his units says here what it means for that wish.
   */
  const unitWishes = () => store.current().filter((m) => m.dim === "units" && m.value && m.source === "owner" && (m.confidence ?? "confirmed") === "confirmed");
  const stillHeld = (notes: readonly MemoryItem[]) => notes.map((m) => ` His own wish [${m.id}] "${m.text}" still holds for every answer; only if he took it back, forget that one too.`).join("");
  const outdated = (notes: readonly MemoryItem[]) => notes.length ? ` It replaces the older note${notes.length > 1 ? "s" : ""} ${notes.map((m) => `[${m.id}] "${m.text}"`).join(", ")}, now marked outdated; if both are true, save the older one again.` : "";
  const rememberInput = z
    .object({
      text: z.string().trim().min(3).max(500).describe("One self-contained fact, preference or standing instruction, written in third person about Michael."),
      kind: z.enum(MEMORY_KINDS).optional().describe("Default for a new memory: fact. When replacing a memory, defaults to its existing kind."),
      replaces: z.string().optional().describe("Id of an existing memory this corrects or updates."),
      topic: z.enum(MEMORY_TOPICS).optional().describe("Read from the text if left out."),
      expires_in_days: z.number().int().min(1).max(365).optional().describe("Only for what is true for a while: for how many days it is shown."),
    })
    .strict();

  const remember: Tool<z.infer<typeof rememberInput>> = {
    name: "remember",
    description:
      "Save something worth knowing in future sessions: a stable fact about Michael, a preference, or a standing instruction. " +
      "Do not store one-off details, secrets, passwords or API keys. To correct a memory, pass its id in `replaces`. " +
      "Something true only for a while (a trip, a deadline) takes expires_in_days.",
    risk: "reversible",
    // A standing instruction changes every future prompt: always ask.
    riskFor: (i) => (i.kind === "instruction" || (i.replaces && store.get(i.replaces)?.kind === "instruction") ? "consequential" : "reversible"),
    keepsText: true,
    input: rememberInput,
    async run({ text, kind, replaces, topic, expires_in_days }, ctx) {
      const expiresAt = expires_in_days ? new Date(ctx.now() + expires_in_days * 86_400_000).toISOString() : undefined;
      // E-2916: a rewritten note is only its text (store.update), so a free model that "saved" his unit wish again over it switched the check of
      // every later answer off without a word. While its text still says the wish, his note stays and the model's words are a note of their
      // own; so they are in the turn he said it, whatever words repeat it. Any other text corrects the note, as for every other one: he may
      // have taken the wish back in words that only the model understood. So does a text that ends it on any other note, or on a new one.
      const wishes = unitWishes(), says = new Map(wishes.map((m) => [m.id, noteOnWish(text, m.value!, ownerNames())])), others = wishes.filter((m) => m.id !== replaces);
      const over = others.filter((m) => says.get(m.id) === "over"), unclear = stillHeld(others.filter((m) => says.get(m.id) === "unclear"));
      const his = wishes.find((m) => m.id === replaces && (says.get(m.id) === "same" || (says.get(m.id) !== "over" && options.justSaid?.(m.id))));
      const extra = { ...(expiresAt ? { expiresAt } : {}), ...(topic ? { topic } : {}), ...(over.length ? { retires: over.map((m) => m.id) } : {}) };
      if (replaces && !his) {
        const item = store.update(replaces, text, kind, keptPrivate(text).private === true, extra);
        if (!item) throw new Error(`No memory with id ${replaces}.`);
        return `Updated [${item.id}]: ${item.text}${outdated(over)}${unclear}`;
      }
      const { item, created, replaced } = store.add(text, kind ?? his?.kind ?? "fact", { source: "model", ...keptPrivate(text), ...extra });
      const stays = his && !replaced.some((m) => m.id === his.id) ? ` [${his.id}] stays as it is: IMPEX read it from Michael's own words.` : "";
      if (created) return `Remembered [${item.id}]: ${item.text}${outdated(replaced)}${stays}${unclear}`;
      if (over.length) store.update(item.id, item.text, undefined, false, extra); // an old note, said again after the wish it ends
      return `Already remembered as [${item.id}].${outdated(over)}${unclear}`;
    },
  };

  const recallInput = z.object({ query: z.string().min(1).describe("Words, a day, or a c_... id to open whole.") }).strict();
  const recall: Tool<z.infer<typeof recallInput>> = {
    name: "recall",
    description: "Search your notes and everything said in earlier conversations.",
    risk: "read_only",
    // An earlier answer may repeat what a page or a mail said: read again, it is outside text again (ADR-0387).
    ...(talk ? { untrustedOutput: true, trustedResult: (text: string) => !text.includes(FROM_OUTSIDE) } : {}),
    input: recallInput,
    async run({ query }, ctx) {
      const id = /\bc_[0-9a-f]{10}\b/.exec(query)?.[0];
      if (id && talk) {
        const whole = talk.open(id);
        if (whole?.private) holdPrivate();
        return whole?.text ?? `No earlier talk with id ${id}.`;
      }
      let hits = store.search(query, 10);
      if (semantic && hits.length < 10) {
        const related = await semantic(query, store.current(), ctx.signal).catch(() => {
          ctx.signal.throwIfAborted();
          return [];
        });
        // An embedding request can finish after a correction or deletion. Re-run exact
        // search and accept a semantic candidate only if the embedded text still matches.
        hits = store.search(query, 10);
        const exactIds = new Set(hits.map((item) => item.id));
        for (const item of related) {
          if (hits.length >= 10) break;
          const current = !exactIds.has(item.id) && store.get(item.id);
          if (current && current.text === item.text) {
            hits.push(current);
            exactIds.add(item.id);
          }
        }
      }
      // E-93: a note written during a private task may carry private data; reading one makes this task private too.
      if (hits.some((m) => m.private)) holdPrivate();
      // Each hit says how sure the note is and how old: an assumption or an unconfirmed old note is not a fact (ADR-0255).
      const at = typeof ctx.now === "function" ? ctx.now() : Date.now();
      const earlier = talk?.search(query, { most: hits.length ? 6 : 8 }) ?? [];
      // Private words are named, not quoted, while there is something else to go by: quoting them makes this task private.
      const open = taskHoldsPrivate() || options.privateOpen?.() || !hits.length && earlier.every((t) => t.private);
      if (open && earlier.some((t) => t.private)) holdPrivate();
      const said = earlier.length ? ["Earlier talk, the latest last:", ...heldThenNear(earlier.map((t) => ({ line: t.private && !open ? t.hint : t.line, near: t.near, notThen: t.notThen === true })))] : [];
      if (!hits.length) return said.length ? said.join("\n") : talk ? "Nothing in the notes or in earlier conversations. Try other words or the day; if it is not there, say so." : "No matching memories.";
      const lines = hits.map((m) => { const d = doubts(m, at, { assumption: true }); return `[${m.id}] (${m.kind}${d ? `, ${d}` : ""}) ${m.text}`; });
      // ADR-0259: only when the owner switched it on; his own notes only.
      if (options.crossProject?.()) lines.push(...linkLines(hits, store.current(), at));
      return [...lines, ...said].join("\n");
    },
  };

  const forgetInput = z.object({ id: z.string().describe("Its id: m_... (note) or c_... (earlier talk).") }).strict();
  const forget: Tool<z.infer<typeof forgetInput>> = {
    name: "forget",
    description: "Delete a memory that is wrong or that Michael asked you to forget.",
    risk: "reversible",
    riskFor: ({ id }) => store.get(id)?.kind === "instruction" ? "consequential" : "reversible",
    input: forgetInput,
    async run({ id }) {
      if (talk && id.startsWith("c_")) {
        const said = talk.forget(id);
        if (said === undefined) throw new Error(`No earlier talk with id ${id}.`);
        const notes = store.search(said, 2).map((m) => `[${m.id}] ${m.text}`);
        return `Forgot [${id}]: it is not recalled any more. The conversation itself is still in his chats until he deletes it there. If you told him the same in another chat, that answer is a separate one: look for it with recall and forget it too.${notes.length ? ` Notes on the same, to forget too if he meant them: ${notes.join("; ")}` : ""}`;
      }
      const item = store.get(id);
      if (!store.remove(id)) throw new Error(`No memory with id ${id}.`);
      const also = talk?.forgetLike(item?.text ?? "") ?? 0, wish = stillHeld(unitWishes().filter((m) => noteOnWish(item?.text ?? "", m.value!, ownerNames()) === "same"));
      return `Forgot [${id}]: ${item?.text ?? ""}${wish}${also ? ` (${also} earlier message${also > 1 ? "s" : ""} that said it ${also > 1 ? "are" : "is"} not recalled any more either)` : ""}`;
    },
  };

  return [remember, recall, forget];
}
