// Offline performance benchmarks for IMPEX. No network, no keys, no cost.
//
//   node --import ./test/temp-sandbox.ts test/benchmarks/benchmarks.ts
//   ... -- --json  machine-readable JSON on stdout (nothing else)
//
// What is measured, and why:
// - Fixed payload: the system prompt plus the tool schemas sent with the FIRST request of a turn. That is what
//   every call pays before Michael's words. The router trims to a provider's ceiling, so the smallest ceiling in
//   the free catalog (src/models/free-providers.ts) is the number that matters, not the best provider's.
// - Tool schemas: the whole registry versus what a turn actually sends, and the largest individual schemas.
// - Latency: orchestrator.handle() with a scripted provider that answers immediately, so the number is IMPEX's own
//   overhead (prompt assembly, memory recall, persistence), and with a 25 ms provider delay to show the split.
// - Memory: heap and RSS growth over 200 one-turn sessions on one app, so a leak per task shows up.
// - Request efficiency: provider requests and characters per turn for a chat turn and for a one-tool turn.
//
// The numbers are environment-dependent; compare runs on the same machine, not across machines.
import { performance } from "node:perf_hooks";
import os from "node:os";
import { testApp } from "../unit/helpers.ts";
import { FREE_PROVIDERS } from "../../src/models/free-providers.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";

const json = process.argv.includes("--json");
const CHARS_PER_TOKEN = 3.5; // the router's own default until it learns the provider's real ratio (src/models/limits.ts:258)
const chars = (v: unknown) => JSON.stringify(v).length;
const pct = (value: number, total: number) => `${((value / total) * 100).toFixed(1)}%`;
const n = (value: number) => value.toLocaleString("en-US");

type Payload = { label: string; prompt: string; system: number; tools: number; toolCount: number; messages: number; fixed: number };

async function firstPayload(label: string, prompt: string): Promise<Payload> {
  const t = testApp({ gemini: [{ reply: "An answer." }] });
  await t.app.orchestrator.handle(t.app.orchestrator.createSession(), prompt);
  const call = t.gemini.calls[0];
  t.app.close();
  if (!call) throw new Error(`no request was made for ${label}`);
  const system = call.system.length;
  const tools = chars(call.tools ?? []);
  return { label, prompt, system, tools, toolCount: call.tools?.length ?? 0, messages: chars(call.messages), fixed: system + tools };
}

const labels: Array<[string, string]> = [
  ["chit-chat", "Hi"],
  ["question", "What is the capital of France?"],
  ["file read", "Read the file notes.txt"],
  ["schedule", "Schedule a reminder for tomorrow at 9am"],
];

const payloads = await Promise.all(labels.map(([label, prompt]) => firstPayload(label, prompt)));

// --- tool schemas ------------------------------------------------------------------------------------------------
const probe = testApp({});
const allSpecs = probe.app.tools.specs();
const totalSpecChars = chars(allSpecs);
const biggest = allSpecs
  .map((s) => ({ name: s.name, chars: chars(s) }))
  .sort((a, b) => b.chars - a.chars)
  .slice(0, 10);
probe.app.close();

// --- latency -----------------------------------------------------------------------------------------------------
const latencyTurns = 30;
const noDelaySteps: FakeStep[] = Array.from({ length: latencyTurns }, () => ({ reply: "ok" }));
const slowSteps: FakeStep[] = Array.from({ length: latencyTurns }, () => ({ delayMs: 25, then: { reply: "ok" } }));

function stats(samples: number[]) {
  const sorted = [...samples].sort((a, b) => a - b);
  const at = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!;
  return { mean: samples.reduce((a, b) => a + b, 0) / samples.length, p50: at(0.5), p95: at(0.95), min: sorted[0]!, max: sorted.at(-1)! };
}

async function measureLatency(steps: FakeStep[], prompt: string) {
  const t = testApp({ gemini: steps });
  const samples: number[] = [];
  for (let i = 0; i < latencyTurns; i++) {
    const started = performance.now();
    await t.app.orchestrator.handle(t.app.orchestrator.createSession(), prompt);
    samples.push(performance.now() - started);
  }
  t.app.close();
  return stats(samples);
}

const fastLatency = await measureLatency(noDelaySteps, "Hi");
const providerLatency = await measureLatency(slowSteps, "Hi");

// --- memory ------------------------------------------------------------------------------------------------------
const memoryTurns = 200;
const memorySteps: FakeStep[] = Array.from({ length: memoryTurns }, () => ({ reply: "ok" }));
const mem = testApp({ gemini: memorySteps });
const gc = (globalThis as { gc?: () => void }).gc;
gc?.();
const before = process.memoryUsage();
for (let i = 0; i < memoryTurns; i++) await mem.app.orchestrator.handle(mem.app.orchestrator.createSession(), "Hi");
gc?.();
const after = process.memoryUsage();
mem.app.close();
const heapPerTurn = (after.heapUsed - before.heapUsed) / memoryTurns;
const rssPerTurn = (after.rss - before.rss) / memoryTurns;

// --- request cost for a one-tool turn ----------------------------------------------------------------------------
const toolTurn = testApp({
  gemini: [
    { reply: "", stopReason: "tool_use", toolCalls: [{ id: "b1", name: "calculate", input: { expression: "6 * 7" } }] },
    { reply: "42." },
  ],
});
await toolTurn.app.orchestrator.handle(toolTurn.app.orchestrator.createSession(), "What is 6 times 7?");
const toolTurnRequests = toolTurn.gemini.calls.length;
const toolTurnChars = toolTurn.gemini.calls.reduce((sum, c) => sum + c.system.length + chars(c.tools ?? []) + chars(c.messages), 0);
toolTurn.app.close();

const chatTurn = testApp({ gemini: [{ reply: "Hello." }] });
await chatTurn.app.orchestrator.handle(chatTurn.app.orchestrator.createSession(), "Hi");
const chatRequests = chatTurn.gemini.calls.length;
const chatChars = chatTurn.gemini.calls.reduce((sum, c) => sum + c.system.length + chars(c.tools ?? []) + chars(c.messages), 0);
chatTurn.app.close();

const ceiling = Math.min(...FREE_PROVIDERS.map((p) => p.requestChars));
const smallest = FREE_PROVIDERS.find((p) => p.requestChars === ceiling)!;

const report = {
  environment: { node: process.version, platform: `${process.platform} ${os.release()}`, cpus: os.cpus().length },
  payloads,
  schemas: { registryTools: allSpecs.length, totalChars: totalSpecChars, estTokens: Math.round(totalSpecChars / CHARS_PER_TOKEN), biggest },
  ceiling: { provider: smallest.id, requestChars: ceiling },
  latencyMs: { importerOverhead: fastLatency, withProvider25ms: providerLatency },
  memory: { turns: memoryTurns, heapBefore: before.heapUsed, heapAfter: after.heapUsed, heapBytesPerTurn: heapPerTurn, rssBytesPerTurn: rssPerTurn },
  requestCost: {
    chat: { requests: chatRequests, chars: chatChars },
    oneTool: { requests: toolTurnRequests, chars: toolTurnChars },
  },
};

if (json) {
  console.log(JSON.stringify(report, null, 2));
} else {
  const line = (s: string) => console.log(s);
  line(`IMPEX benchmarks — Node ${report.environment.node}, ${report.environment.platform}, ${report.environment.cpus} cpus`);
  line("");
  line("Fixed payload of the first request (system + tool schemas), in characters");
  line("turn        system   tools  tools#  message      fixed   tokens~   of ceiling");
  for (const p of payloads) {
    line(
      `${p.label.padEnd(11)} ${n(p.system).padStart(7)} ${n(p.tools).padStart(7)} ${String(p.toolCount).padStart(7)} ${n(p.messages).padStart(8)} ${n(p.fixed).padStart(10)} ${String(Math.round(p.fixed / CHARS_PER_TOKEN)).padStart(9)} ${pct(p.fixed, ceiling).padStart(11)}`,
    );
  }
  line(`ceiling: ${ceiling.toLocaleString("en-US")} chars (${smallest.name}, the smallest in the free catalog)`);
  line("");
  line(`Tool schemas: ${allSpecs.length} registered, ${n(totalSpecChars)} chars (~${n(Math.round(totalSpecChars / CHARS_PER_TOKEN))} tokens) if all were sent`);
  line("largest: " + biggest.map((b) => `${b.name} ${n(b.chars)}`).join(", "));
  line("");
  line(`Latency per turn (${latencyTurns} turns): p50 ${fastLatency.p50.toFixed(1)} ms, p95 ${fastLatency.p95.toFixed(1)} ms`);
  line(`  with a 25 ms provider: p50 ${providerLatency.p50.toFixed(1)} ms, p95 ${providerLatency.p95.toFixed(1)} ms (so provider wait accounts for ~${(providerLatency.p50 - fastLatency.p50).toFixed(1)} ms)`);
  line("");
  line(`Memory over ${memoryTurns} one-turn sessions: heap ${(heapPerTurn / 1024).toFixed(1)} KiB/turn, RSS ${(rssPerTurn / 1024).toFixed(1)} KiB/turn`);
  line("");
  line(`Requests per turn: chat ${chatRequests} (${n(chatChars)} chars), one tool ${toolTurnRequests} (${n(toolTurnChars)} chars)`);
  line(`Chat turn sends ${pct(payloads[0]!.fixed, ceiling)} of the smallest provider ceiling before its first word.`);
}
