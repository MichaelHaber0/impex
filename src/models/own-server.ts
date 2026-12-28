// The owner's own model server (ADR-0416, deploy/model-host): what it offers, and the tool that asks one of its models by
// name. The router asks its best models by itself only when nobody else can answer.
import fs from "node:fs";
import { z } from "zod";
import type { Tool } from "../tools/registry.ts";
import { MODEL_HOST_PATIENCE_MS } from "./free-providers.ts";
import { MODELS_GROUP } from "./tools.ts";

export interface HostModel { id: string; verdict: string; tools: boolean; installed: boolean; sizeGB: number; license: string }

/** One entry of the server's list, or nothing when it is not one. */
export function hostModel(m: Record<string, unknown>): HostModel[] {
  if (typeof m.id !== "string") return [];
  return [{ id: m.id, verdict: String(m.verdict ?? ""), tools: m.tools === true, installed: m.installed === true, sizeGB: Number(m.sizeGB) || 0, license: String(m.license ?? "") }];
}

/** A name as he says it ("granite 4.1 8b") found in the list; the exact name first, else the only one that holds all its words. */
export function findHostModel(list: readonly HostModel[], said: string): HostModel | HostModel[] {
  const plain = (s: string) => s.toLowerCase().replace(/^hf\.co\//, "").replace(/-gguf\b|:q4_k_m$/g, "");
  const exact = list.find((m) => m.id.toLowerCase() === said.trim().toLowerCase());
  if (exact) return exact;
  const split = (s: string) => plain(s).split(/[\s:/_-]+/).filter(Boolean);
  const words = split(said);
  if (!words.length) return [];
  // "qwen3 8b" is qwen3:8b, not qwen3-vl:8b: a model whose name is just these words goes before one that only holds them.
  for (const fits of [
    (m: HostModel) => { const own = split(m.id); return own.length === words.length && words.every((w) => own.includes(w)); },
    (m: HostModel) => words.every((w) => plain(m.id).includes(w)),
  ]) {
    const hits = list.filter(fits);
    if (hits.length) return hits.length === 1 ? hits[0]! : hits;
  }
  return [];
}

const input = z.object({
  model: z.string().max(120).optional().describe("The model's name from this tool's list. Leave it out to get the list."),
  question: z.string().min(1).max(20_000).optional().describe("The whole question with the context it needs: the model sees nothing else."),
}).strict();

export interface OwnModelOptions {
  on(): boolean;
  list(): Promise<readonly HostModel[]>;
  ask(model: string, question: string, ctx: { signal: AbortSignal; sessionId?: string }): Promise<string>;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function ownModelTools(o: OwnModelOptions): Tool<any>[] {
  const ask: Tool<z.infer<typeof input>> = {
    name: "ask_own_model",
    description: "The open models on the owner's own free model server: without a model, the list of them with what each one showed in its test; with a model and a question, that model's answer. Private and without limits, but small models on a slow machine: an answer takes a minute or more. Use it when he names one of them or wants to compare them, not to help your own work.",
    risk: "read_only",
    group: MODELS_GROUP,
    modelWrittenOutput: true,
    timeoutMs: MODEL_HOST_PATIENCE_MS + 60_000,
    input,
    async run(i, ctx) {
      if (!o.on()) throw new Error("There is no model server of his own yet. docs/model-host.md says how to get one: one line pasted in Oracle's Cloud Shell, free.");
      const list = await o.list();
      if (!list.length) throw new Error("His model server does not answer or offers no model right now.");
      if (!i.model || !i.question) {
        const line = (m: HostModel) => `- ${m.id}: ${m.verdict}${m.tools ? ", uses tools" : ""}, ${m.sizeGB} GB${m.installed ? "" : ", not on the disk (fetched when asked, a few minutes more)"}`;
        return [`${list.length} open models on his own server, ${list.filter((m) => m.installed).length} on its disk now. "useful" passed every test task, "answers" most of them:`, ...list.map(line)].join("\n");
      }
      const found = findHostModel(list, i.model);
      if (Array.isArray(found)) throw new Error(found.length ? `Several models fit "${i.model}": ${found.slice(0, 8).map((m) => m.id).join(", ")}. Name one of them exactly.` : `No model on the server fits "${i.model}". Call this tool without a model for the list.`);
      return `${found.id} says:\n${(await o.ask(found.id, i.question, ctx as { signal: AbortSignal; sessionId?: string })).trim().slice(0, 12_000)}`;
    },
  };
  return [ask];
}

/** Where the program that asks Oracle for the free server says how it stands (deploy/model-host/ask.mjs); only on the owner's server. */
export const ASK_STATE = "/var/lib/impex-model-ask.json";
/** What to tell him about it, or undefined: nothing yet, or told already (`told` is a file, so a restart does not tell it again). */
export function askNews(file: string, told: string, connected: boolean): string | undefined {
  let s: Asked, was = "";
  try { s = JSON.parse(fs.readFileSync(file, "utf8")) as Asked; } catch { return undefined; }
  try { was = fs.readFileSync(told, "utf8"); } catch { /* nothing told yet */ }
  const news = connected ? undefined : newsOf(s);
  if (!news || news.key === was) return undefined;
  fs.writeFileSync(told, news.key);
  return news.text;
}
type Asked = { state?: unknown; id?: unknown; why?: unknown; denied?: unknown };
function newsOf(s: Asked): { key: string; text: string } | undefined {
  if (s.state === "made") return { key: String(s.id), text: "Oracle gave you the free server for your own AI models. It sets itself up now. In about 10 minutes, paste the same line as before into Oracle's Cloud Shell; it prints one last line. Paste that one in IMPEX, Settings, Models, \"Your own model server\"." };
  if (s.state === "refused" || s.state === "ended") return { key: String(s.why), text: `I am not asking Oracle for the free server for your own AI models at the moment: ${String(s.why).slice(0, 200)}. Nothing costs money.` };
  if (s.state === "asking" && Number(s.denied) > 0 && Date.now() - Number(s.denied) > 86_400_000) return { key: `denied ${Number(s.denied)}`, text: `For a day now I could not ask Oracle for the free server for your own AI models: ${String(s.why).slice(0, 200)}. The permission may be missing. Paste the line with --unattended into Oracle's Cloud Shell once more. Nothing costs money.` };
  return undefined;
}
