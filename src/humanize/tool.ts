// humanize_text (ADR-0486), the same tool on Michael's own line and on the public number.
import { z } from "zod";
import { HUMANIZE_WORDS } from "../shared/humanize-words.ts";
import { NotAttempted } from "../tools/outcome.ts";
import type { Tool } from "../tools/registry.ts";
import { humanize, MOST_CHARS, type Ask } from "./humanize.ts";

export const HUMANIZE_TOOL = "humanize_text";
export const WRITING_GROUP = "writing";
export const WRITING_DESCRIPTION = "humanize text";

const input = z.object({
  text: z.string().max(MOST_CHARS).optional().describe("The text, word for word. Leave it out when the user's own message holds it: it is taken from there."),
  tone: z.string().max(300).optional().describe("How they want it, only if they said so: casual, for my teacher, shorter."),
  sample: z.string().max(4_000).optional().describe("Something they wrote themselves, if they gave one to sound like."),
}).strict();

/** The text a message brings along with its request: what comes after the first line or colon that asks for it. Undefined: none that is long enough to be one. */
export function broughtText(message: string): string | undefined {
  const m = message.trim(), asks = HUMANIZE_WORDS.exec(m);
  if (!asks) return undefined;
  const after = /[:\n]/.exec(m.slice(asks.index)), before = m.slice(0, asks.index).trimEnd();
  const tail = after ? m.slice(asks.index + after.index + 1).trim() : "", cut = Math.max(before.lastIndexOf("\n"), 0), head = before.slice(0, cut).trim();
  const text = (tail.length >= head.length ? tail : head).replace(/^(["“])([\s\S]*)["”]$/, "$2").trim();
  return text.split(/\s+/).length >= 8 ? text : undefined;
}

/** `said`: what the user wrote for this task. */
export function humanizeTool(o: { ask: Ask; said: () => string; group?: string; /** Longest text; what comes back must fit into the talk. */ most?: number }): Tool<z.infer<typeof input>> {
  const most = o.most ?? MOST_CHARS;
  return {
    name: HUMANIZE_TOOL,
    description: "Rewrite a text so that it reads like a person wrote it, with its facts kept (numbers, names, links and quotes are checked). For \"humanize this\", \"make it sound less like AI\". Never do it yourself. Your answer is then its text, word for word.",
    risk: "read_only", modelWrittenOutput: true, timeoutMs: 5 * 60_000, input, ...(o.group ? { group: o.group } : {}),
    async run(i, ctx) {
      const text = i.text?.trim() || broughtText(o.said());
      if (!text) throw new NotAttempted("There is no text yet. Give it in text, word for word (the one from the talk or the file they mean), or ask the user to paste it.");
      if (text.length > most) throw new NotAttempted(`That is ${text.length.toLocaleString("en-US")} characters; at most ${most.toLocaleString("en-US")} go at once. Do it in parts.`);
      const r = await humanize(o.ask, text, { signal: ctx.signal, ...(i.tone ? { tone: i.tone } : {}), ...(i.sample ? { sample: i.sample } : {}) });
      const doubts = [...(r.lost.length ? [`not in it any more: ${r.lost.slice(0, 20).join(", ")}`] : []), ...(r.added.length ? [`new in it, not from the text: ${r.added.slice(0, 10).join(", ")}`] : [])];
      return `${r.text}\n\n[Give the user this text exactly as it stands.${doubts.length ? ` Then say what to check: ${doubts.join("; ")}.` : ""} If they ask about AI detectors: nobody can promise a score. Detectors contradict each other and mark people's own texts too.]`;
    },
  };
}
