// Multi-step web research for public accounts (ADR-0170): a small planner in the spirit of ADR-0125. One model call
// (the user's question only: no saved memory, no tools) splits the question into at most 4 searches; code then runs
// each search, reads the best distinct pages and hands the model a source pack to answer or write a report from.
// The steps are fixed by code, not by the model, so a free model cannot skip them or loop, and page text never
// chooses the next step.
import { z } from "zod";
import type { Tool, ToolContext, ToolOutput } from "../tools/registry.ts";
import { webTools, type WebTurn } from "./web.ts";

/** Five pages of this size fit what a turn keeps of a result (16,000 characters): six with their links did not (E-1627). */
export const RESEARCH_LIMITS = { queries: 4, pages: 5, perQuery: 3, pageChars: 2_900, deadlineMs: 120_000 };

/** The planner's answer, made safe: one query per line, numbering stripped, deduplicated, capped. */
export function parsePlan(text: string, question: string): string[] {
  const lines = text.split("\n").map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").replace(/^["']|["']$/g, "").trim()).filter((l) => l.length >= 3 && l.length <= 200);
  const seen = new Set<string>();
  const out = lines.filter((l) => { const k = l.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, RESEARCH_LIMITS.queries);
  return out.length ? out : [question.slice(0, 200)];
}

const input = z.object({
  question: z.string().trim().min(3).max(600).describe("The research question, in the user's words, with any constraints (place, time, number of items)."),
}).strict();

/**
 * `plan` asks a model, through the $0 gate, for search queries for the question (no memory, no tools); it may fail,
 * and research then searches the question itself.
 */
export function researchTool(turn: WebTurn, plan: (question: string, signal: AbortSignal) => Promise<string>, fetchImpl?: typeof fetch): Tool<z.infer<typeof input>> {
  const web = webTools(turn, fetchImpl);
  return {
    name: "research",
    description: "Research a question on the web in several steps (plans searches, reads the best pages) and get a pack of sources to answer from. Use for anything needing current facts, comparisons, competitors, prices or a report.",
    risk: "read_only", untrustedOutput: true, vouchesForUrls: true, timeoutMs: RESEARCH_LIMITS.deadlineMs + 5_000, input,
    async run({ question }, ctx): Promise<ToolOutput> {
      const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(RESEARCH_LIMITS.deadlineMs)]);
      const c: ToolContext = { ...ctx, signal };
      const why = turn.leaks(question);
      if (why) throw new Error(why);
      let queries: string[];
      try { queries = parsePlan(await plan(question, signal), question); } catch { queries = [question.slice(0, 200)]; }
      // A planner's query is model-written: after web text was read it must not carry saved-memory words either.
      queries = queries.filter((q) => !turn.leaks(q));
      if (!queries.length) queries = [question.slice(0, 200)];
      const sources: { url: string; text: string }[] = [];
      const seen = new Set<string>();
      const notes: string[] = [];
      for (const [i, q] of queries.entries()) {
        if (signal.aborted || sources.length >= RESEARCH_LIMITS.pages) break;
        const share = Math.min(RESEARCH_LIMITS.perQuery, Math.ceil((RESEARCH_LIMITS.pages - sources.length) / (queries.length - i))); // the last search gets a page too
        let urls: string[] = [];
        try { urls = (await web.find({ query: q }, c)).urls; } catch (e) { notes.push(`Search "${q}" failed: ${(e as Error).message.slice(0, 160)}`); continue; }
        let taken = 0;
        for (const u of urls) {
          if (taken >= share || signal.aborted) break;
          let host: string;
          try { host = new URL(u).host; } catch { continue; }
          if (seen.has(host)) continue; // distinct sites give a fairer picture than three pages of one
          seen.add(host);
          try {
            const page = await web.pageText(u, c, { chars: RESEARCH_LIMITS.pageChars, find: `${q} ${question}` });
            if (page.failed) continue;
            sources.push({ url: page.href, text: page.text });
            taken++;
          } catch { /* a page that fails is skipped; the others still count */ }
        }
      }
      turn.tainted = true;
      if (!sources.length) {
        return { text: `Research found no readable pages (${queries.length} searches). ${notes.join(" ")} Tell the user plainly and answer from what you know, saying it is not checked against the web.`, failed: true };
      }
      const pack = turn.wrap("research", sources.map((s) => `[${turn.number(s.url)}] ${s.url}\n${s.text}`).join("\n\n"));
      return {
        text: `Searched: ${queries.map((q) => `"${q}"`).join(", ")}. Read ${sources.length} pages.${notes.length ? ` ${notes.join(" ")}` : ""}\nCite sources as [n] with their URL. Say what you could not verify.\n\n${pack}`,
        urls: sources.map((s) => s.url),
      };
    },
  };
}
