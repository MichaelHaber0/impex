// Helpers shared by the native benchmark cases: a scripted model, a rig that builds the real application around it,
// and temp folders. Same approach as evals/reliability.ts and evals/planning.ts (real createApp, scripted model, mock
// integrations); copied here so the benchmark never depends on another suite's internals.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createApp, type App } from "../../src/app.ts";
import { loadConfig } from "../../src/config/index.ts";
import { ProviderFailure } from "../../src/models/errors.ts";
import type { AdapterRequest, AdapterResult, ChatMessage, ProviderAdapter, ProviderId } from "../../src/models/types.ts";
import type { Reply } from "../../src/orchestrator.ts";
import type { Tool } from "../../src/tools/registry.ts";

export type Turn = { say: string } | { call: Array<{ name: string; input: unknown }> } | { fail: number };
export interface Seen {
  /** Calls made to this model so far (0 for the first). */
  n: number;
  req: AdapterRequest;
  /** The user's own newest message. */
  user: string;
  last: ChatMessage | undefined;
  /** IMPEX's own automatic notes since the user's newest message. */
  notes: string[];
  /** Tool results since the user's newest message, oldest first. */
  results: Array<{ name: string; text: string; isError: boolean }>;
}
export type Script = (seen: Seen) => Turn;
export interface Scripted extends ProviderAdapter { calls: number; lastSystem: string; firstRequest?: AdapterRequest; lastRequest?: AdapterRequest }

export const call = (name: string, input: unknown = {}): Turn => ({ call: [{ name, input }] });
export const say = (text: string): Turn => ({ say: text });

export function scripted(id: ProviderId, script: Script): Scripted {
  let ids = 0;
  const model: Scripted = {
    id, calls: 0, lastSystem: "",
    async complete(req: AdapterRequest): Promise<AdapterResult> {
      const n = model.calls++;
      model.lastSystem = req.system;
      model.lastRequest = req;
      model.firstRequest ??= req;
      const at = req.messages.findLastIndex((m) => m.role === "user" && !m.internal);
      const since = req.messages.slice(Math.max(0, at));
      const names = new Map(since.flatMap((m) => (m.toolCalls ?? []).map((c) => [c.id, c.name] as const)));
      const turn = script({
        n, req, last: req.messages.at(-1), user: req.messages[at]?.text ?? "",
        notes: since.filter((m) => m.role === "user" && m.internal).map((m) => m.text),
        results: since.filter((m) => m.role === "tool").map((m) => ({ name: names.get(m.toolCallId ?? "") ?? "", text: m.text, isError: Boolean(m.isError) })),
      });
      if ("fail" in turn) throw new ProviderFailure(`scripted failure ${turn.fail}`, { status: turn.fail });
      const tokens = { input: 10, output: 20, cacheRead: 0, cacheWrite: 0 };
      if ("say" in turn) return { text: turn.say, model: req.model.id, stopReason: "end", tokens, native: [{ type: "text", text: turn.say }] };
      return { text: "", model: req.model.id, stopReason: "tool_use", tokens, native: [], toolCalls: turn.call.map((c) => ({ id: `call_${n}_${ids++}`, name: c.name, input: c.input })) };
    },
  };
  return model;
}

export interface Rig { app: App; model: Scripted; dataDir: string; close(): void }

/** The real application on a scripted model. Autonomy is `full` unless `env` says otherwise; nothing leaves the process. */
export function rig(script: Script, o: { tools?: Tool<any>[]; dataDir?: string; env?: Record<string, string>; more?: ProviderAdapter[]; id?: ProviderId } = {}): Rig {
  const dataDir = o.dataDir ?? tmp("impex-bench-");
  const config = loadConfig({ GROQ_API_KEY: "gsk_eval_not_a_real_key", IMPEX_DATA_DIR: dataDir, IMPEX_AUTONOMY: "full", ...(o.env ?? {}) });
  const model = scripted(o.id ?? "groq", script);
  const app = createApp(config, { adapters: [model, ...(o.more ?? [])], stderr: { write: () => true }, sleep: async () => {}, extraTools: o.tools ?? [] });
  return { app, model, dataDir, close: () => { app.close(); fs.rmSync(dataDir, { recursive: true, force: true }); } };
}

/** One user message through the orchestrator, with a 15 s guard so a hung case fails instead of stalling the run. */
export async function ask(app: App, text: string, session = app.orchestrator.createSession()): Promise<Reply> {
  const stop = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const hung = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("the task did not return within 15 s")), 15_000); });
  const work = app.orchestrator.handle(session, text, { signal: stop.signal });
  try { return await Promise.race([work, hung]); } catch (e) { stop.abort(); void work.catch(() => {}); throw e; } finally { clearTimeout(timer); }
}

export const tmp = (prefix = "impex-bench-"): string => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
export const want = (ok: boolean, problem: string): string[] => (ok ? [] : [problem]);
export const clip = (s: string, n = 160): string => s.replace(/\s+/g, " ").slice(0, n);
/** Runs `fn`, turns a throw into a problem line: a case must report, never crash the run. */
export async function guarded(fn: () => Promise<string[]>): Promise<string[]> {
  try { return await fn(); } catch (e) { return [`threw: ${e instanceof Error ? e.message : String(e)}`]; }
}
