// A second opinion from ChatGPT through Michael's own official sign-in on his PC (ADR-0356). OpenAI's terms forbid a program
// to work the ChatGPT website; its Codex program, signed in with his ChatGPT account, is the way they offer, on his own
// computer and for him only. So: never for the public line, never in unattended work, never with private data, never an API
// key (that bills), and a few questions a day, because the same allowance serves his own use.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import type { AgentPort } from "../../executive/agents.ts";
import { taskHoldsPrivate } from "../../models/private-data.ts";
import { jsonFile, objectOf } from "../../shared/json-store.ts";
import type { Tool } from "../registry.ts";
import { textMayCarryOut } from "./exfil.ts";

export const SECOND_OPINION_TOOL = "second_opinion";
export const OPINIONS_PER_DAY = 10;

export type OpinionSource = Pick<AgentPort, "probe" | "ask">;
interface Used { day: string; count: number; restUntil: number }

const input = z.object({ question: z.string().min(2).max(6000).describe("The whole question with the context it needs. No private or customer data.") }).strict();

export function secondOpinionTool(o: { source: OpinionSource; file: string; unattended: () => boolean }): Tool<z.infer<typeof input>> {
  const store = jsonFile<Used>(o.file, {
    empty: () => ({ day: "", count: 0, restUntil: 0 }), holds: "count of questions to ChatGPT",
    parse: (data) => { const d = objectOf(data); return { day: String(d.day ?? ""), count: Number(d.count) || 0, restUntil: Number(d.restUntil) || 0 }; },
  });
  return {
    name: SECOND_OPINION_TOOL,
    description: `Ask ChatGPT, through Michael's own ChatGPT sign-in on this PC, for a second opinion: when he asks for it, or on a hard question your own work could not settle. Costs nothing extra; ${OPINIONS_PER_DAY} a day. It sees only what you write here and can open nothing.`,
    risk: "reversible",
    group: "world",
    modelWrittenOutput: true,
    repeatSafe: true,
    timeoutMs: 5 * 60_000,
    askWhenTainted: (i) => textMayCarryOut(String((i as { question?: unknown })?.question ?? "")),
    input,
    async run(i, ctx) {
      if (o.unattended()) throw new Error("ChatGPT is asked only for a message Michael is waiting on, not in scheduled or background work. Answer with your own models.");
      if (taskHoldsPrivate()) throw new Error("This task has read private data (mail, customers, business records), which does not go to ChatGPT. Answer with your own models.");
      const now = ctx.now();
      const day = new Date(now).toISOString().slice(0, 10);
      const usedToday = (): number => {
        const used = store.read();
        const count = used.day === day ? used.count : 0;
        if (used.restUntil > now) throw new Error(`ChatGPT's allowance for this account is used up until ${new Date(used.restUntil).toISOString()}.`);
        if (count >= OPINIONS_PER_DAY) throw new Error(`Today's ${OPINIONS_PER_DAY} questions to ChatGPT are used; there are new ones after 00:00 UTC.`);
        return count;
      };
      usedToday();
      // The sign-in is looked at every time: an API key there would bill each question.
      const ready = await o.source.probe();
      if (!ready.ok) throw new Error(`ChatGPT cannot be asked: ${ready.detail.slice(0, 200)}`);
      const count = usedToday() + 1; // counted in the same step as it is read: another question may have been asked meanwhile (E-1693)
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-opinion-"));
      try {
        store.write({ day, count, restUntil: 0 });
        const r = await o.source.ask({ cwd: dir, prompt: `Answer this question directly, in plain text. You have no tools and no files here; use only what is written below.\n\n${i.question}`, timeoutMs: 4 * 60_000, scratch: (name) => path.join(dir, name), now: () => new Date(ctx.now()), signal: ctx.signal });
        if (r.ok) return `ChatGPT says:\n${r.text.trim().slice(0, 12_000)}`;
        if (r.kind === "usage_limit") store.write({ ...store.read(), restUntil: r.restUntil?.getTime() ?? now + 3_600_000 });
        throw new Error(r.kind === "signed_out" ? "ChatGPT is signed out on this PC: Michael has to sign in to Codex again." : `ChatGPT did not answer (${r.kind}): ${r.error.slice(0, 200)}`);
      } finally {
        // Windows can hold the folder for a moment after the program has ended: that must not cost the answer (E-1693).
        try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* the system clears its temp folder */ }
      }
    },
  };
}
