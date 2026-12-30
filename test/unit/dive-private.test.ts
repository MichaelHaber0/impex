// The private brain of IMPEX Dive (ADR-0393): through the router only, marked as private, never a picture. The model is a stand-in.
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import type { BrainCall, BrainEvents } from "../../src/dive/brain.ts";
import { createPrivateBrain } from "../../src/dive/private.ts";
import type { ModelRequest, ModelResponse } from "../../src/models/types.ts";

const reply = (text: string, calls: Array<{ id: string; name: string; input: unknown }> = []): ModelResponse =>
  ({ text, toolCalls: calls, provider: "groq", model: "m", stopReason: calls.length ? "tool_use" : "end", usage: { inputTokens: 1, outputTokens: 1 }, native: null } as unknown as ModelResponse);

function start(answers: Array<ModelResponse | ((r: ModelRequest) => ModelResponse | Promise<ModelResponse>)>, o: { transcribe?: () => Promise<string>; call?: (c: BrainCall) => Promise<Record<string, unknown>> } = {}) {
  const asked: ModelRequest[] = [];
  const log: unknown[][] = [];
  const events: BrainEvents = {
    failed: (why: string) => log.push(["failed", why]), ready: (n) => void log.push(["ready", n]), heard: (t) => log.push(["heard", t]), said: (t, done) => { if (!done) log.push(["said", t]); }, voice() {},
    call: o.call ?? (async (c) => { log.push(["call", c.name]); return { result: "Window: Notes\n1. Button \"Save\" (1, 2)" }; }),
    cancelled() {}, thinking: (on) => log.push(["thinking", on]), used() {}, ended() {},
  };
  const brain = createPrivateBrain({
    setup: { instructions: "Be brief.", hands: true, speed: "fast" }, tools: [], events, ...(o.transcribe ? { transcribe: o.transcribe } : {}), isPhantom: (t) => t === "Thank you.",
    complete: async (r) => { asked.push(structuredClone({ ...r, signal: undefined }) as ModelRequest); const a = answers.shift(); if (!a) throw new Error("no more answers"); return typeof a === "function" ? a(r) : a; },
  });
  return { brain, asked, log };
}

test("typed words go to a private, free model; it acts, sees the controls and answers", async () => {
  const { brain, asked, log } = start([reply("", [{ id: "1", name: "controls", input: {} }]), reply("", [{ id: "2", name: "controls", input: {} }]), reply("Saved.")]);
  brain.tell("save this");
  await sleep(10);
  assert.ok(asked.every((r) => r.privateData === true && r.freeOnly === true));
  assert.deepEqual(log.filter((l) => l[0] !== "ready"), [["thinking", true], ["call", "controls"], ["call", "controls"], ["said", "Saved."], ["thinking", false]]);
  const last = asked[2]!.messages.filter((m) => m.role === "tool").map((m) => m.text);
  assert.match(last[0]!, /older list/, "only the newest list of controls is sent again");
  assert.match(last[1]!, /Save/);
  assert.ok(asked[2]!.messages.filter((m) => m.role === "tool").every((m) => m.role === "tool" && m.untrusted === true && m.privateData === true));
  brain.see(Buffer.from("x")); // goes nowhere
  assert.equal(JSON.stringify(asked).includes("image"), false);
  brain.close();
});

test("what is said while it works is handed over before its next step", async () => {
  const { brain, asked } = start([async () => { brain.tell("no, the blue one"); return reply("", [{ id: "1", name: "controls", input: {} }]); }, reply("Done.")]);
  brain.tell("click the red one");
  await sleep(10);
  assert.deepEqual(asked[1]!.messages.filter((m) => m.role === "user").map((m) => m.text), ["click the red one", "no, the blue one"]);
  brain.close();
});

test("speech is written down and answered; silence that Whisper makes words of is not", async () => {
  const said = ["open my notes", "Thank you."];
  const { brain, log, asked } = start([reply("Open.")], { transcribe: async () => said.shift()! });
  const speak = () => {
    const loud = Buffer.alloc(16000 * 2);
    for (let i = 0; i < 16000; i++) loud.writeInt16LE(Math.round(Math.sin(i / 8) * 12000), i * 2);
    brain.hear(Buffer.alloc(16000)); brain.hear(loud); brain.hear(Buffer.alloc(16000 * 3));
  };
  speak();
  await sleep(20);
  speak();
  await sleep(20);
  assert.deepEqual(log.filter((l) => l[0] === "heard"), [["heard", "open my notes"]]);
  assert.equal(asked.length, 1);
  assert.deepEqual(log[0], ["ready", undefined]);
  brain.close();
});

test("without a model it says so instead of going silent, and works again afterwards", async () => {
  const { brain, log } = start([() => { throw new Error("every private model is at its limit"); }, reply("Here.")]);
  brain.tell("hello");
  await sleep(5);
  brain.tell("again");
  await sleep(5);
  assert.deepEqual(log.filter((l) => l[0] === "said").map((l) => l[1]), ["Here."]);
  assert.deepEqual(log.filter((l) => l[0] === "failed").map((l) => l[1]), ["every private model is at its limit"]);
  assert.match(String(log.find((l) => l[0] === "ready")![1]), /type to me/);
  brain.close();
});
