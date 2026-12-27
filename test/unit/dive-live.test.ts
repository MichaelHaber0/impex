// The live brain of IMPEX Dive against a stand-in for Google's Live API (ADR-0393). Nothing here reaches Google.
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { toolsFor } from "../../src/dive/actions.ts";
import type { Brain, BrainCall, BrainEvents } from "../../src/dive/brain.ts";
import { createLiveBrain, liveUrl, type Socket } from "../../src/dive/live.ts";

class FakeSocket implements Socket {
  readyState = 0;
  binaryType = "";
  onopen: Socket["onopen"] = null; onmessage: Socket["onmessage"] = null; onclose: Socket["onclose"] = null; onerror: Socket["onerror"] = null;
  readonly sent: Array<Record<string, any>> = [];
  readonly url: string;
  constructor(url: string) { this.url = url; }
  send(d: string) { this.sent.push(JSON.parse(d) as Record<string, any>); }
  close() { this.readyState = 3; }
  up() { this.readyState = 1; this.onopen?.({}); this.say({ setupComplete: {} }); }
  say(m: object) { this.onmessage?.({ data: new TextEncoder().encode(JSON.stringify(m)).buffer }); }
  drop(code: number, reason = "") { this.readyState = 3; this.onclose?.({ code, reason }); }
}

const KEY = "test-key-1234567890";
function start(o: { call?: (c: BrainCall) => Promise<Record<string, unknown>>; speed?: "fast" | "careful" } = {}) {
  const sockets: FakeSocket[] = [];
  const log: unknown[][] = [];
  const events: BrainEvents = {
    failed: (why: string) => log.push(["failed", why]), ready: (note) => log.push(["ready", note]), heard: (t, more) => log.push(["heard", t, more]), said: (t, done) => log.push(["said", t, done]),
    voice: (b) => log.push(["voice", b.length]), call: o.call ?? (async (c) => { log.push(["call", c.name, c.args]); return { result: "ok" }; }),
    cancelled: () => log.push(["cancelled"]), thinking: (on) => log.push(["thinking", on]), used: (n) => log.push(["used", n]), ended: (why, gone) => log.push(["ended", why, gone]),
  };
  const brain: Brain = createLiveBrain({
    key: KEY, baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", setup: { instructions: "Be brief.", hands: true, speed: o.speed ?? "fast" },
    tools: toolsFor({ hands: true, pictures: true }), events, retryMs: 5, connect: (url) => { const s = new FakeSocket(url); sockets.push(s); return s; },
  });
  return { brain, sockets, log };
}

test("it introduces itself with the tools, waits until it is set up, and passes sound, pictures and words", async () => {
  const { brain, sockets, log } = start();
  const ws = sockets[0]!;
  assert.match(ws.url, /^wss:\/\/generativelanguage\.googleapis\.com\/ws\/.*BidiGenerateContent\?key=/);
  brain.tell("hello"); // typed before it listens: kept
  ws.up();
  const setup = ws.sent[0]!.setup;
  assert.equal(setup.model, "models/gemini-4-live");
  assert.deepEqual(setup.generationConfig.responseModalities, ["AUDIO"]);
  assert.equal(setup.generationConfig.thinkingConfig, undefined);
  assert.equal(setup.tools[0].functionDeclarations[0].name, "act");
  assert.equal(setup.tools[0].functionDeclarations[0].behavior, "BLOCKING");
  assert.ok(setup.contextWindowCompression && setup.sessionResumption, "without the first a session with pictures ends after two minutes");
  assert.deepEqual(ws.sent[1], { realtimeInput: { text: "hello" } });
  brain.hear(Buffer.from([1, 2]));
  brain.see(Buffer.from("jpeg"));
  brain.micOff();
  assert.deepEqual(ws.sent.slice(2).map((m) => Object.keys(m.realtimeInput)[0]), ["audio", "video", "audioStreamEnd"]);
  ws.say({ serverContent: { inputTranscription: { text: "open notes" } } });
  ws.say({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: "audio/pcm;rate=24000", data: "AAAA" } }] }, outputTranscription: { text: "Opening it." } } });
  ws.say({ serverContent: { turnComplete: true }, usageMetadata: { totalTokenCount: 1234 } });
  assert.deepEqual(log, [["ready", undefined], ["heard", "open notes", true], ["voice", 3], ["said", "Opening it.", false], ["thinking", true], ["used", 1234], ["said", "", true], ["thinking", false]]);
  brain.close();
});

test("careful speed thinks first, and then its tools must not block", () => {
  const { brain, sockets } = start({ speed: "careful" });
  sockets[0]!.up();
  assert.equal(sockets[0]!.sent[0]!.setup.generationConfig.thinkingConfig.thinkingLevel, "LOW");
  assert.equal(sockets[0]!.sent[0]!.setup.tools[0].functionDeclarations[0].behavior, "NON_BLOCKING");
  brain.close();
});

test("tool calls run one after the other and each gets its answer; a cancelled one gets none", async () => {
  const order: string[] = [];
  const { brain, sockets, log } = start({ call: async (c) => { order.push(`start ${c.id}`); await sleep(5); order.push(`end ${c.id}`); if (c.id === "b") throw new Error(`no ${KEY}`); return { result: c.id }; } });
  const ws = sockets[0]!;
  ws.up();
  ws.say({ toolCall: { functionCalls: [{ id: "a", name: "act", args: {} }, { id: "b", name: "act", args: {} }] } });
  await sleep(30);
  assert.deepEqual(order, ["start a", "end a", "start b", "end b"]);
  assert.deepEqual(ws.sent.slice(1).map((m) => m.toolResponse.functionResponses[0].response), [{ result: "a" }, { error: "no [key]" }]);
  ws.say({ toolCall: { functionCalls: [{ id: "c", name: "act", args: {} }] } });
  ws.say({ toolCallCancellation: { ids: ["c"] } });
  await sleep(15);
  assert.equal(ws.sent.length, 3, "nothing is answered to a call it no longer wants");
  assert.ok(log.some((l) => l[0] === "cancelled"));
  brain.close();
});

test("two calls without an id are both done", async () => {
  let done = 0;
  const { brain, sockets } = start({ call: async () => { done++; await sleep(2); return {}; } });
  sockets[0]!.up();
  sockets[0]!.say({ toolCall: { functionCalls: [{ name: "act", args: {} }, { name: "act", args: {} }] } });
  await sleep(20);
  assert.equal(done, 2);
  brain.close();
});

test("a call that waits behind another is not done any more once it is cancelled, the connection is lost or Dive is closed (E-1834)", async () => {
  for (const end of ["cancelled", "lost", "closed"]) {
    const order: string[] = [];
    const { brain, sockets } = start({ call: async (c) => { order.push(c.id); await sleep(5); return {}; } });
    const ws = sockets[0]!;
    ws.up();
    ws.say({ toolCall: { functionCalls: [{ id: "a", name: "act", args: {} }, { id: "b", name: "act", args: {} }] } });
    if (end === "cancelled") ws.say({ toolCallCancellation: { ids: ["b"] } }); else if (end === "lost") ws.drop(1006); else brain.close();
    await sleep(30);
    assert.deepEqual(order, ["a"], end);
    brain.close();
  }
});

test("a lost connection goes on with the same talk; before Google cuts one it changes over", async () => {
  const { brain, sockets, log } = start();
  sockets[0]!.up();
  sockets[0]!.say({ sessionResumptionUpdate: { newHandle: "h1", resumable: true } });
  sockets[0]!.drop(1006);
  await sleep(20);
  sockets[1]!.up();
  assert.deepEqual(sockets[1]!.sent[0]!.setup.sessionResumption, { handle: "h1" });
  sockets[1]!.say({ goAway: { timeLeft: "50s" } });
  assert.equal(sockets.length, 3);
  assert.equal(sockets[1]!.readyState, 3, "the old one is closed");
  sockets[1]!.drop(1000);
  sockets[2]!.up();
  assert.equal(log.some((l) => l[0] === "ended"), false);
  brain.close();
});

test("Google closes the connection during a step: the step is finished and answered, then the talk moves (ADR-0444)", async () => {
  let finish: (r: Record<string, unknown>) => void = () => {};
  const { brain, sockets, log } = start({ call: () => new Promise((resolve) => { finish = resolve; }) });
  sockets[0]!.up();
  sockets[0]!.say({ sessionResumptionUpdate: { newHandle: "h7", resumable: true } });
  sockets[0]!.say({ toolCall: { functionCalls: [{ id: "a", name: "act", args: {} }] } });
  sockets[0]!.say({ goAway: { timeLeft: "50s" } });
  await sleep(5);
  assert.equal(sockets.length, 1);
  finish({ result: "done" });
  await sleep(5);
  assert.equal(sockets[0]!.sent.at(-1)!.toolResponse.functionResponses[0].response.result, "done");
  assert.equal(sockets.length, 2);
  sockets[1]!.up();
  assert.equal(sockets[1]!.sent[0]!.setup.sessionResumption.handle, "h7");
  assert.equal(log.some((l) => l[0] === "cancelled"), false);
  brain.close();
});

test("no quota or no such model: the next one, then an end that says it is no use trying again", async () => {
  const { sockets, log } = start();
  sockets[0]!.drop(1011, "You exceeded your current quota");
  await sleep(5);
  assert.equal(sockets[1]!.sent.length, 0);
  sockets[1]!.readyState = 1; sockets[1]!.onopen?.({});
  assert.equal(sockets[1]!.sent[0]!.setup.model, "models/gemini-live-1");
  sockets[1]!.drop(1008, `models/x is not found for ${KEY}`);
  assert.deepEqual(log.at(-1), ["ended", "models/x is not found for [key]", true]);
});

test("after the stand-in model took over the user is told", async () => {
  const { brain, sockets, log } = start();
  sockets[0]!.drop(1008, "model not found");
  await sleep(5);
  sockets[1]!.up();
  assert.match(String(log[0]![1]), /gemini-4-live is not available/);
  brain.close();
});

test("a line that stays dead is given up after a few tries, and a closed brain says nothing more", async () => {
  const { sockets, log } = start();
  for (let i = 0; i < 5; i++) { sockets[i]!.drop(1006); await sleep(60 + 5 * 2 ** i); if (!sockets[i + 1]) break; }
  assert.equal(sockets.length, 5);
  assert.deepEqual([log.at(-1)![0], log.at(-1)![2]], ["ended", true]);
  const b = start();
  b.brain.close();
  b.sockets[0]!.drop(1006);
  await sleep(15);
  assert.deepEqual([b.sockets.length, b.log.length], [1, 0]);
});

test("the address: encrypted, except to a stand-in on this computer", () => {
  assert.match(liveUrl("http://127.0.0.1:9/v1beta", "k"), /^ws:\/\/127\.0\.0\.1:9\//);
  assert.match(liveUrl("http://example.com/v1beta", "k"), /^wss:/);
});
