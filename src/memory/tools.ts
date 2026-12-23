import { linkLines } from "./links.ts";
import { z } from "zod";
import type { Tool } from "../tools/registry.ts";
import { holdPrivate, taskHoldsPrivate } from "../models/private-data.ts";
import { MEMORY_KINDS, type MemoryItem, type MemoryStore } from "./store.ts";
import { MEMORY_TOPICS, doubts } from "./topics.ts";

export const MEMORY_TOOL_NAMES = ["remember", "forget"] as const; // reversible: granted by default

export function memoryTools(store: MemoryStore, semantic?: (query: string, items: MemoryItem[], signal: AbortSignal) => Promise<MemoryItem[]>, options: { crossProject?: () => boolean } = {}): Tool<any>[] {
  const rememberInput = z
    .object({
      text: z.string().trim().min(3).max(500).describe("One self-contained fact, preference or standing instruction, written in third person about Michael."),
      kind: z.enum(MEMORY_KINDS).optional().describe("Default for a new memory: fact. When replacing a memory, defaults to its existing kind."),
      replaces: z.string().optional().describe("Id of an existing memory this corrects or updates."),
      topic: z.enum(MEMORY_TOPICS).optional().describe("Read from the text if left out."),
      expires_in_days: z.number().int().min(1).max(365).optional().describe("For something true only for a while (a trip, a deadline, a plan for this week): after this many days the note is no longer shown. Leave out for lasting facts."),
    })
    .strict();

  const remember: Tool<z.infer<typeof rememberInput>> = {
    name: "remember",
    description:
      "Save something worth knowing in future sessions: a stable fact about Michael, a preference, or a standing instruction. " +
      "Do not store one-off details, secrets, passwords or API keys. To correct a memory, pass its id in `replaces`. " +
      "Something true only for a while (a trip, a deadline) takes expires_in_days, so it is not shown as a fact after that.",
    risk: "reversible",
    // A standing instruction changes every future prompt: always ask.
    riskFor: (i) => (i.kind === "instruction" || (i.replaces && store.get(i.replaces)?.kind === "instruction") ? "consequential" : "reversible"),
    keepsText: true,
    input: rememberInput,
    async run({ text, kind, replaces, topic, expires_in_days }, ctx) {
      const expiresAt = expires_in_days ? new Date(ctx.now() + expires_in_days * 86_400_000).toISOString() : undefined;
      if (replaces) {
        const item = store.update(replaces, text, kind, taskHoldsPrivate(), expiresAt || topic ? { ...(expiresAt ? { expiresAt } : {}), ...(topic ? { topic } : {}) } : undefined);
        if (!item) throw new Error(`No memory with id ${replaces}.`);
        return `Updated [${item.id}]: ${item.text}`;
      }
      const { item, created, replaced } = store.add(text, kind ?? "fact", { source: "model", ...(taskHoldsPrivate() ? { private: true } : {}), ...(expiresAt ? { expiresAt } : {}), ...(topic ? { topic } : {}) });
      const retired = replaced.length ? ` It replaces the older note${replaced.length > 1 ? "s" : ""} ${replaced.map((m) => `[${m.id}] "${m.text}"`).join(", ")}, now marked outdated; if both are true, save the older one again.` : "";
      return created ? `Remembered [${item.id}]: ${item.text}${retired}` : `Already remembered as [${item.id}].`;
    },
  };

  const recallInput = z.object({ query: z.string().min(1).describe("Words to search for.") }).strict();
  const recall: Tool<z.infer<typeof recallInput>> = {
    name: "recall",
    description: "Search long-term memory for things remembered in earlier sessions.",
    risk: "read_only",
    input: recallInput,
    async run({ query }, ctx) {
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
      if (!hits.length) return "No matching memories.";
      const lines = hits.map((m) => { const d = doubts(m, at, { assumption: true }); return `[${m.id}] (${m.kind}${d ? `, ${d}` : ""}) ${m.text}`; });
      // ADR-0259: only when the owner switched it on; his own notes only.
      if (options.crossProject?.()) lines.push(...linkLines(hits, store.current(), at));
      return lines.join("\n");
    },
  };

  const forgetInput = z.object({ id: z.string().describe("Id of the memory to delete, e.g. m_1a2b3c4d.") }).strict();
  const forget: Tool<z.infer<typeof forgetInput>> = {
    name: "forget",
    description: "Delete a memory that is wrong or that Michael asked you to forget.",
    risk: "reversible",
    riskFor: ({ id }) => store.get(id)?.kind === "instruction" ? "consequential" : "reversible",
    input: forgetInput,
    async run({ id }) {
      const item = store.get(id);
      if (!store.remove(id)) throw new Error(`No memory with id ${id}.`);
      return `Forgot [${id}]: ${item?.text ?? ""}`;
    },
  };

  return [remember, recall, forget];
}
