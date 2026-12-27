// Tests open models on an Ollama of our own, one after the other, through the adapter IMPEX uses (ADR-0416):
//   node scripts/probe-own-models.ts --url http://127.0.0.1:11434 --out results.jsonl [--delete] [--models a:1b,b:2b | --list file.json]
// With --gateway the address is a finished model server (deploy/model-host): it fetches by itself, and takes MODEL_HOST_KEY.
// Each model is fetched, given four short tasks with one right answer, and (with --delete) removed again. A line per
// model is added to --out as it finishes, and a model that already has a line there is not tested again.
import fs from "node:fs";
import { OllamaProvider } from "../src/models/providers/ollama.ts";
import { probeOwnModel } from "../src/models/own-probe.ts";

const arg = (name: string): string | undefined => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const url = (arg("url") ?? "http://127.0.0.1:11434").replace(/\/+$/, "");
const key = process.env.MODEL_HOST_KEY;
const out = arg("out") ?? "own-models.jsonl";
const gateway = process.argv.includes("--gateway");
const wipe = !gateway && process.argv.includes("--delete");
const listFile = arg("list");
const names: string[] = arg("models")?.split(",") ?? (listFile ? (JSON.parse(fs.readFileSync(listFile, "utf8")) as Array<string | { name: string }>).map((m) => (typeof m === "string" ? m : m.name)) : []);
if (!names.length) { console.error("Name models with --models or --list."); process.exit(1); }

const done = new Set(fs.existsSync(out) ? fs.readFileSync(out, "utf8").split("\n").filter(Boolean).map((l) => (JSON.parse(l) as { model: string }).model) : []);
const headers = { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) };
const call = (path: string, body: unknown, method = "POST") => fetch(`${url}${path}`, { method, headers, body: JSON.stringify(body) });
const adapter = new OllamaProvider({ baseUrl: url, noThinking: true, maxContextTokens: 8_192, ...(key ? { apiKey: key } : {}) });

// A server that is still starting is waited for; one that is not there is no verdict on the models (GitHub, 2026-12-27: four
// runs wrote "failed" for 58 good models in a second, because Ollama was not up yet).
const up = async (): Promise<boolean> => {
  for (let n = 0; n < 60; n++) {
    if (await fetch(`${url}${gateway ? "/health" : "/api/version"}`).then((r) => r.ok, () => false)) return true;
    await new Promise((r) => setTimeout(r, 1_000));
  }
  return false;
};

let tested = 0;
for (const model of names) {
  if (done.has(model)) continue;
  if (!(await up())) { console.error(`${url} does not answer. Stopped after ${tested} models.`); process.exit(1); }
  tested++;
  const pull = gateway ? '{"status":"success"}' : await call("/api/pull", { model, stream: false }).then((r) => r.text(), (e: unknown) => String(e));
  const pulled = /"status":\s*"success"/.test(pull);
  const result = pulled ? await probeOwnModel(adapter, model) : { model, verdict: "failed" as const, passed: [], loadMs: 0, answerMs: 0, detail: `pull: ${pull.slice(0, 160)}` };
  const loaded = gateway ? { models: [] as Array<{ size?: number }> } : await fetch(`${url}/api/ps`, { headers }).then((r) => r.json() as Promise<{ models?: Array<{ size?: number }> }>, () => ({ models: [] }));
  const memoryGB = Math.round(((loaded.models?.[0]?.size ?? 0) / 1e9) * 10) / 10;
  fs.appendFileSync(out, `${JSON.stringify({ ...result, memoryGB, at: new Date().toISOString() })}\n`);
  console.log(`${result.verdict.padEnd(8)} ${model.padEnd(30)} ${result.passed.join("+").padEnd(20)} ${memoryGB} GB ${result.tokensPerSecond ?? "-"} tok/s ${result.detail ?? ""}`);
  if (!gateway) await call("/api/chat", { model, messages: [], keep_alive: 0 }).catch(() => undefined);
  if (wipe) await call("/api/delete", { model }, "DELETE").catch(() => undefined);
}
