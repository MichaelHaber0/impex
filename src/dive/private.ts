// The private brain of IMPEX Dive (ADR-0393): nothing goes to Google. The user types, or speaks and Whisper writes it down; the model
// gets their words and the numbered controls of the window in front, never a picture, and answers through IMPEX's own router with the
// screen marked as private data, so only providers that may not train on it are asked. Slower and blind to pictures, with small free
// daily limits: it is the choice for private things, and the way on when the live model has none left.
// @ts-expect-error plain browser JavaScript, shared with the call page
import { encodeWav, Vad } from "../public/web/call-vad.js";
import type { ChatMessage, ModelRequest, ModelResponse, ToolSpec } from "../models/types.ts";
import type { Brain, BrainEvents, BrainSetup } from "./brain.ts";

export interface PrivateOptions {
  setup: BrainSetup;
  tools: readonly ToolSpec[];
  events: BrainEvents;
  complete(req: ModelRequest): Promise<ModelResponse>;
  /** Speech to text; undefined: this IMPEX cannot hear, typing works. */
  transcribe?: (wav: Buffer, signal: AbortSignal) => Promise<string>;
  /** What Whisper invents for silence. */
  isPhantom?: (text: string) => boolean;
  redact?: (s: string) => string;
}

const ROUNDS = 100;
/** The conversation is kept short: the free private models take about 8,000 tokens a minute. */
const KEEP_MESSAGES = 24;
const OLD_LIST = "(an older list of controls; ask for a new one)";

const text = (result: Record<string, unknown>): string => {
  const said = result.error ?? result.result;
  return typeof said === "string" ? said : JSON.stringify(result);
};

export function createPrivateBrain(o: PrivateOptions): Brain {
  const ev = o.events;
  const redact = o.redact ?? ((s: string) => s);
  const vad = new Vad();
  let rest: Buffer = Buffer.alloc(0);
  let messages: ChatMessage[] = [];
  let work: AbortController | undefined;
  let queue: string[] = []; // said while it works: handed over before the next question to the model
  let closed = false;
  const life = new AbortController();
  queueMicrotask(() => { if (!closed) ev.ready(o.transcribe ? undefined : "Speech is not set up on this IMPEX, so type to me."); });

  function trim(): void {
    // Only the newest list of controls counts, and it is by far the longest thing said.
    let newest = true;
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i]!;
      if (m.role !== "tool" || !m.text.includes("\n1. ")) continue;
      if (!newest) messages[i] = { ...m, text: OLD_LIST };
      newest = false;
    }
    if (messages.length <= KEEP_MESSAGES) return;
    // Cut where the user speaks: an answer to a tool call without the call is refused by every provider.
    const from = messages.findIndex((m, i) => i >= messages.length - KEEP_MESSAGES && m.role === "user");
    if (from > 0) messages = messages.slice(from);
  }

  async function run(first: string): Promise<void> {
    queue.push(first);
    if (work) return; // it is working: the loop below takes it
    const ac = (work = new AbortController());
    const signal = AbortSignal.any([ac.signal, life.signal]);
    ev.thinking(true);
    try {
      for (let i = 0; i < ROUNDS && !signal.aborted; i++) {
        for (const said of queue.splice(0)) messages.push({ role: "user", text: said });
        trim();
        const res = await o.complete({
          system: o.setup.instructions, messages, tools: [...o.tools], maxTokens: 1200, sessionId: "dive", signal,
          fast: o.setup.speed === "fast", ...(o.setup.speed === "careful" ? { effort: "medium" as const } : {}),
          privateData: true, privateAlways: true, freeOnly: true, maxRateLimitWaitMs: 25_000,
        });
        if (signal.aborted) return;
        messages.push({ role: "assistant", text: res.text, native: { provider: res.provider, content: res.native }, ...(res.toolCalls?.length ? { toolCalls: res.toolCalls } : {}) });
        if (res.text.trim()) { ev.said(res.text.trim(), false); ev.said("", true); }
        if (!res.toolCalls?.length) { if (queue.length) continue; return; }
        for (const call of res.toolCalls) {
          const answer = signal.aborted ? { error: "Stopped by the user." } : await ev.call({ id: call.id, name: call.name, args: call.input }).catch((e: unknown) => ({ error: redact(e instanceof Error ? e.message : String(e)) }));
          messages.push({ role: "tool", text: text(answer), toolCallId: call.id, untrusted: true, privateData: true, ...("error" in answer ? { isError: true } : {}) });
        }
      }
    } catch (e) {
      if (signal.aborted) return;
      ev.said(`I can't go on right now: ${redact(e instanceof Error ? e.message : String(e))}`, false);
      ev.said("", true);
    } finally {
      if (work === ac) work = undefined;
      ev.thinking(false);
      if (queue.length && !closed && !life.signal.aborted) void run(queue.shift()!);
    }
  }

  async function heard(samples: Float32Array): Promise<void> {
    if (!o.transcribe) return;
    try {
      const said = (await o.transcribe(Buffer.from(encodeWav(samples)), life.signal)).trim();
      if (closed || !said || o.isPhantom?.(said)) return;
      ev.heard(said, false);
      void run(said);
    } catch (e) {
      if (!closed) { ev.said(`I could not understand that: ${redact(e instanceof Error ? e.message : String(e))}`, false); ev.said("", true); }
    }
  }

  return {
    kind: "private",
    hear(pcm) {
      rest = Buffer.concat([rest, pcm]);
      while (rest.length >= 640) {
        const frame = new Float32Array(320);
        for (let i = 0; i < 320; i++) frame[i] = rest.readInt16LE(i * 2) / 0x8000;
        rest = rest.subarray(640);
        for (const e of vad.push(frame) as Array<{ type: string; samples?: Float32Array }>) if (e.type === "end" && e.samples) void heard(e.samples);
      }
    },
    micOff() { vad.reset(); rest = Buffer.alloc(0); },
    see() {}, // no picture leaves this computer
    tell(said) { void run(said); },
    close() { closed = true; queue = []; life.abort(); },
  };
}
