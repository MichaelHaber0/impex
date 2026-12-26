// The process under test for scripts/load-imessage.ts: the public iMessage line assembled exactly as index.ts does it
// (accounts, platform, seats, conversation layer, HTTP server) on files, with two things replaced: Photon is the load
// test's local stand-in, and the model is a fake that waits and answers with the markers it was shown. It is its own
// process so its memory is measured alone and it can be killed. Nothing here can reach the internet.
import { join } from "node:path";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { brokerSpeech } from "../src/billing/model-broker-client.ts";
import type { AdapterRequest } from "../src/models/types.ts";
import { Accounts } from "../src/public/accounts.ts";
import { PublicAssistant } from "../src/public/assistant.ts";
import { createIMessageLine } from "../src/public/imessage-line.ts";
import { createPlatform } from "../src/public/platform.ts";
import { publicServer } from "../src/public/server.ts";

export interface ServerConfig {
  dir: string; port: number; photonPort: number; accountKey: string; projectId: string; secret: string; seats: number;
  /** Mean model time in ms (between half and twice that), and how many calls each fake model takes a minute (0: no limit). */
  modelMs: number; models: number; modelRpm: number;
  /** Calls one provider takes at once before it answers 429 "busy, 2 s", as the model broker does (4); 0: no limit. */
  providers: number; atOnce: number;
  /** Clock offset in ms (the seeding step moves it so the sign-up limits of one window do not stop 100 sign-ups). */
  clock: number;
  verbose?: boolean;
}

export const TOKEN = /u\d{3}m\d{5}/g;
const c = JSON.parse(process.env.LOAD_SERVER ?? "null") as ServerConfig;
let offset = c.clock;
const now = () => Date.now() + offset;
const photon = `http://127.0.0.1:${c.photonPort}`;

const request = (async (resource: Request | string | URL, init?: RequestInit) => {
  const req = new Request(resource, init);
  const url = new URL(req.url);
  if (url.origin !== "https://api.photon.codes") throw new Error("The load test only knows Photon's address.");
  const body = req.method === "GET" || req.method === "HEAD" ? undefined : await req.arrayBuffer();
  return fetch(photon + url.pathname, { method: req.method, headers: req.headers, ...(body?.byteLength ? { body } : {}), signal: req.signal });
}) as typeof fetch;

// Every marker in the request names its owner (u017...), so an answer shows whose texts the model was given.
let calls = 0, inFlight = 0, peak = 0, limited = 0;
const busy = new Map<string, number>();
const minute = new Map<string, number[]>();
async function complete(req: AdapterRequest) {
  calls++;
  if (c.modelRpm) {
    const mine = (minute.get(req.model.id) ?? []).filter((t) => t > Date.now() - 60_000);
    minute.set(req.model.id, mine);
    if (mine.length >= c.modelRpm) { limited++; throw Object.assign(new Error("rate limit"), { status: 429, retryAfterMs: mine[0]! + 60_000 - Date.now() }); }
    mine.push(Date.now());
  }
  const provider = req.model.provider, mine = busy.get(provider) ?? 0;
  if (c.atOnce && mine >= c.atOnce) { limited++; throw Object.assign(new Error("model broker: busy"), { status: 429, retryAfterMs: 2000 }); }
  busy.set(provider, mine + 1);
  peak = Math.max(peak, ++inFlight);
  try {
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(resolve, c.modelMs * (0.5 + 1.5 * Math.random()));
      req.signal?.addEventListener("abort", () => { clearTimeout(t); reject(new Error("aborted")); }, { once: true });
    });
  } finally { inFlight--; busy.set(provider, busy.get(provider)! - 1); }
  const last = req.messages.at(-1)!.text;
  const all = [req.system ?? "", ...req.messages.map((m) => m.text)].join("\n");
  const owners = [...new Set((all.match(TOKEN) ?? []).map((t) => t.slice(0, 4)))].sort();
  return { text: `re:${(last.match(TOKEN) ?? []).join(",")} saw:${owners.join(",")}.`, toolCalls: [], model: req.model.id, stopReason: "end" as const, tokens: { input: 300, output: 40, cacheRead: 0, cacheWrite: 0 }, native: null };
}

const accounts = new Accounts(join(c.dir, "accounts.sqlite"), Buffer.from(c.accountKey, "hex"));
const platform = createPlatform({
  accounts, dataDir: c.dir, memoryLimit: 180 * 1024 * 1024, now,
  policies: Array.from({ length: c.providers }, (_, i) => ({ provider: `mock${i}`, endUsers: "allowed" as const, trainsOnPrompts: false, pool: { requestsPerDay: 10_000_000, tokensPerDay: 1e12 } })),
  candidates: Array.from({ length: c.models }, (_, i) => ({ provider: `mock${i % c.providers}`, model: `m${i}`, price: { input: 0, output: 0 }, tier: "efficient" as const, context: 64_000, tools: true, vision: true })),
  providers: () => ({ complete }) as never,
  // The real client of the broker's speech engine, sending over a real connection to the load test's stand-in, so that a
  // voice note costs the memory it really costs; the answer is made up.
  speech: brokerSpeech({ provider: "mock0", url: photon }), hearsADay: 1_000_000,
  log: (m) => { if (c.verbose) console.error(m); },
});
platform.control.update("load", { userRequestsPerDay: 1_000_000, userTokensPerDay: 1e12 });
const events = new Map<string, number>();
const line = createIMessageLine({
  mode: "public", projectId: c.projectId, apiKey: "load-test-key-0123456789", webhookSecret: c.secret, capacity: c.seats, seatCeiling: c.seats,
  accounts, platform, dbFile: join(c.dir, "imessage-os.sqlite"), cardUrl: "https://public.example", callOrigin: "https://public.example", request, now,
  log: (event) => { events.set(event, (events.get(event) ?? 0) + 1); if (c.verbose) console.error(event); },
});
const { server, drained } = publicServer({ accounts, assistant: new PublicAssistant(accounts), origin: "https://public.example", platform: platform.api, trustProxy: true, imessage: line.imessage, imessageOs: line.imessageOs, ...(line.callRoutes ? { calls: line.callRoutes } : {}), now, log: (m) => { events.set(m, (events.get(m) ?? 0) + 1); } });
const loop = monitorEventLoopDelay({ resolution: 10 });
loop.enable();
server.listen(c.port, "127.0.0.1", () => process.send?.({ type: "ready", port: (server.address() as { port: number }).port }));

const report = () => {
  (globalThis as { gc?: () => void }).gc?.();
  const m = process.memoryUsage(), cpu = process.cpuUsage();
  const out = { type: "stats", rss: m.rss, heap: m.heapUsed, external: m.external + m.arrayBuffers, cpuMs: (cpu.user + cpu.system) / 1000, loopP99Ms: loop.percentile(99) / 1e6, loopMaxMs: loop.max / 1e6, calls, peakTurns: peak, inFlight, limited, seats: line.imessage.counts(), layer: line.imessageOs.stats(), events: Object.fromEntries(events) };
  loop.reset();
  return out;
};
process.on("message", (m: { type: string; ms?: number }) => {
  if (m.type === "clock") { offset += m.ms ?? 0; process.send?.({ type: "clocked" }); }
  if (m.type === "stats") process.send?.(report());
  if (m.type === "stop") server.close(async () => { await drained(); accounts.close(); process.exit(0); });
});
process.on("disconnect", () => process.exit(0));
