// Google's Live API as the brain of IMPEX Dive (ADR-0393): one WebSocket that takes the microphone and pictures of the screen while
// the user talks, and answers with words, a voice and tool calls. Free on an unpaid key (Google may use what it is sent to improve its
// products: the window says so before the first time). It is not a chat completion, so it cannot go through the router; everything
// else keeps the router's rules: only models with a free tier, no key in a log, and a refusal moves on to the next one.
//
// Read 2026-12-23 at aistudio.google.com/docs/live-api and /api-reference/live:
// - a session with video ends after two minutes unless the server may shorten its memory (contextWindowCompression);
// - a connection lasts about an hour; goAway comes before, and a session goes on with the last resumption handle;
// - 120 seconds without a message from this side end it, so silence is sent when there is nothing else;
// - tools either stop the conversation until they are answered (BLOCKING) or not; with a thinking level only the second is allowed.
import type { ToolSpec } from "../models/types.ts";
import { forGoogle } from "./actions.ts";
import type { Brain, BrainEvents, BrainSetup } from "./brain.ts";

/** In the order they are tried. gemini-live-1 allows about 20 requests a day for free, so it only stands in. */
export const LIVE_MODELS: readonly string[] = ["gemini-4-live", "gemini-live-1"];
const PATH = "/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";
const QUIET_MS = 20_000;
const SETUP_MS = 20_000;
/** The session's memory is cut back to `KEEP` tokens once it holds `FULL`: every answer costs what the memory holds, and the free tier allows 65,000 tokens a minute. */
const FULL = 14_000, KEEP = 7_000; // 2026-12-29: at twice this three answers used up the minute, and a test stopped after three questions
const MAX_RETRIES = 4;

/** What IMPEX needs of a WebSocket; Node's own, or a stand-in in tests. */
export interface Socket {
  readyState: number;
  binaryType: string;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((e: unknown) => void) | null;
  onmessage: ((e: { data: unknown }) => void) | null;
  onclose: ((e: { code: number; reason: string }) => void) | null;
  onerror: ((e: unknown) => void) | null;
}

export interface LiveOptions {
  key: string;
  /** Where Gemini answers, as for the chat models ("https://generativelanguage.googleapis.com/v1beta/openai"). */
  baseUrl: string;
  setup: BrainSetup;
  tools: readonly ToolSpec[];
  events: BrainEvents;
  models?: readonly string[];
  connect?: (url: string) => Socket;
  redact?: (s: string) => string;
  /** How long it thinks over a test or homework. */
  level?: "LOW" | "MEDIUM" | "HIGH";
  /** Test hooks for the clock. */
  retryMs?: number;
}

/** The address of the live service beside the chat one. Unencrypted only for a stand-in on this computer. */
export function liveUrl(baseUrl: string, key: string): string {
  const u = new URL(baseUrl);
  const local = u.protocol === "http:" && /^(?:127\.0\.0\.1|localhost|\[::1\])$/.test(u.hostname);
  return `${local ? "ws" : "wss"}://${u.host}${PATH}?key=${encodeURIComponent(key)}`;
}

/** How long the start of a new talk waits for what the model has to know, and how much is kept of what they say meanwhile (seconds of sound). */
const BRIEF_MS = 6_000, KEPT_SOUND = 15 * 32_000;

/** Google's own words for "this key or model cannot": no other try with the same one helps. */
const REFUSED = /quota|exhausted|rate.?limit|billing|not (?:found|supported|available|enabled)|permission|denied|api.?key|unauthenticated|leaked|invalid.?argument|location/i;

interface ServerMessage {
  setupComplete?: object;
  serverContent?: {
    modelTurn?: { parts?: Array<{ inlineData?: { data?: string; mimeType?: string }; text?: string; thought?: boolean }> };
    turnComplete?: boolean; generationComplete?: boolean; interrupted?: boolean; interactionStatus?: string;
    inputTranscription?: { text?: string }; outputTranscription?: { text?: string };
  };
  toolCall?: { functionCalls?: Array<{ id?: string; name?: string; args?: unknown }> };
  toolCallCancellation?: { ids?: string[] };
  goAway?: { timeLeft?: string };
  sessionResumptionUpdate?: { newHandle?: string; resumable?: boolean };
  usageMetadata?: { totalTokenCount?: number };
}

export function setupMessage(model: string, o: Pick<LiveOptions, "setup" | "tools" | "level">, handle?: string, deep = false): object {
  const careful = o.setup.speed === "careful" || deep;
  return {
    setup: {
      model: `models/${model}`,
      generationConfig: {
        responseModalities: ["AUDIO"],
        mediaResolution: "MEDIA_RESOLUTION_HIGH", // words on a screen are small
        ...(careful ? { thinkingConfig: { thinkingLevel: deep ? o.level ?? "MEDIUM" : "LOW" } } : {}),
      },
      systemInstruction: { parts: [{ text: o.setup.instructions }] },
      tools: [{ functionDeclarations: forGoogle(o.tools, careful ? "NON_BLOCKING" : "BLOCKING") }],
      realtimeInputConfig: { automaticActivityDetection: { silenceDurationMs: 600, prefixPaddingMs: 200 } },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      sessionResumption: handle ? { handle } : {},
      contextWindowCompression: { triggerTokens: String(FULL), slidingWindow: { targetTokens: String(KEEP) } },
    },
  };
}

export function createLiveBrain(o: LiveOptions): Brain {
  const connect = o.connect ?? ((url: string) => new WebSocket(url) as unknown as Socket);
  const redact = (s: string) => (o.redact ?? ((t: string) => t))(s).split(o.key).join("[key]");
  const models = o.models ?? LIVE_MODELS;
  const ev = o.events;
  let at = 0; // the model in use
  let ws: Socket | undefined;
  let open = false; // set up: it takes input
  let everOpen = false;
  let closed = false;
  let handle: { id: string; of: string } | undefined; // Google takes it only with the same model and thinking (1007, seen 2026-12-30)
  let with_: { id: string; of: string } | undefined; // the one this connection was begun with
  let held = false; // a new talk that has not been told yet what it is about
  let sounds: Array<Buffer | undefined> = [], kept = 0; // spoken while the connection changes; undefined: the microphone went off
  let tries = 0;
  let lastSent = 0;
  let setupTimer: NodeJS.Timeout | undefined;
  let retryTimer: NodeJS.Timeout | undefined;
  let waiting: string[] = []; // what was typed before it listened
  const calls = new Set<string>(); // asked for and not answered yet
  let leaving = false; // Google closes this connection soon, and a step still runs
  let deep = false; // a setting of the connection: it changes with a new one
  let round = 0; // which connection an answer belongs to

  const send = (message: object): boolean => {
    if (!ws || !open || ws.readyState !== 1) return false;
    ws.send(JSON.stringify(message));
    lastSent = Date.now();
    return true;
  };
  const quiet = setInterval(() => {
    // A tenth of a second of silence keeps the line open; a ping does not count for Google.
    if (open && Date.now() - lastSent > QUIET_MS) send({ realtimeInput: { audio: { data: Buffer.alloc(3200).toString("base64"), mimeType: "audio/pcm;rate=16000" } } });
  }, 5_000);
  quiet.unref();

  function finish(why: string, gone: boolean): void {
    if (closed) return;
    closed = true;
    stopTimers();
    try { ws?.close(1000); } catch { /* it is gone */ }
    ev.ended(why, gone);
  }
  function stopTimers(): void {
    clearInterval(quiet);
    clearTimeout(setupTimer);
    clearTimeout(retryTimer);
  }

  const kindNow = () => `${models[at]} ${deep}`;
  function start(): void {
    if (closed) return;
    const mine = ++round;
    open = leaving = held = false;
    if (handle?.of !== kindNow()) handle = undefined;
    const of = kindNow();
    with_ = handle;
    let socket: Socket;
    try { socket = connect(liveUrl(o.baseUrl, o.key)); } catch (e) { const why = redact(e instanceof Error ? e.message : String(e)); return queueMicrotask(() => finish(why, true)); }
    ws = socket;
    socket.binaryType = "arraybuffer";
    clearTimeout(setupTimer);
    setupTimer = setTimeout(() => { if (mine === round && !open) { try { socket.close(); } catch { /* gone */ } lost(mine, 1006, "Google's live model did not answer."); } }, SETUP_MS);
    socket.onopen = () => { if (mine === round) socket.send(JSON.stringify(setupMessage(models[at]!, o, with_?.id, deep))); };
    socket.onmessage = (e) => { if (mine === round && !closed) read(e.data, mine, of); };
    socket.onerror = () => {}; // onclose follows, with the reason
    socket.onclose = (e) => lost(mine, e.code, e.reason);
  }

  /** The connection ended without being asked to. */
  function lost(mine: number, code: number, reason: string): void {
    if (closed || mine !== round) return;
    round++; // nothing more from this one
    const opened = open;
    open = held = false;
    clearTimeout(setupTimer);
    if (calls.size) { calls.clear(); ev.cancelled(); } // what it asked for is forgotten there
    const why = redact(reason || `the connection ended (${code})`);
    // A handle can be refused for many reasons (too old, another setting): once without it, whatever the words are.
    if (with_ && !opened && code !== 1006 && !REFUSED.test(reason)) { handle = undefined; return again(0); }
    if (REFUSED.test(reason)) {
      // Then the next model.
      if (handle) { handle = undefined; return again(0); }
      if (at + 1 < models.length) { at++; return again(0); }
      return finish(why, true);
    }
    if (++tries > MAX_RETRIES) return finish(why, !everOpen);
    again((o.retryMs ?? 500) * 2 ** (tries - 1));
  }
  function again(ms: number): void {
    clearTimeout(retryTimer);
    retryTimer = setTimeout(start, ms);
  }

  const hear = (pcm: Buffer) => send({ realtimeInput: { audio: { data: pcm.toString("base64"), mimeType: "audio/pcm;rate=16000" } } });
  const micOff = () => send({ realtimeInput: { audioStreamEnd: true } });
  /** What was typed and spoken while nobody listened; `first`: what a new talk has to know before it. One message, or it would begin with half of it. */
  function catchUp(first?: string): void {
    held = false;
    const texts = waiting.splice(0), sound = sounds.splice(0);
    kept = 0;
    if (first) send({ realtimeInput: { text: [first, ...texts].join("\n\n") } }); else for (const text of texts) send({ realtimeInput: { text } });
    for (const pcm of sound) if (pcm) hear(pcm); else micOff();
  }
  const keep = (pcm?: Buffer) => { if (!everOpen || closed) return; sounds.push(pcm); kept += pcm?.length ?? 0; while (kept > KEPT_SOUND) kept -= sounds.shift()?.length ?? 0; };

  function read(data: unknown, mine: number, of: string): void {
    let m: ServerMessage;
    try { m = JSON.parse(typeof data === "string" ? data : Buffer.from(data as ArrayBuffer).toString("utf8")) as ServerMessage; } catch { return; }
    if (m.setupComplete) {
      clearTimeout(setupTimer);
      open = true;
      const first = !everOpen;
      everOpen = true;
      lastSent = Date.now();
      const anew = !first && !with_;
      held = anew;
      const brief = ev.ready(at > 0 && first ? `${models[0]} is not available right now, so ${models[at]} answers. It allows fewer questions a day.` : undefined, anew);
      if (!anew) catchUp();
      else {
        const go = (text?: string) => { clearTimeout(late); if (mine === round && !closed && held) catchUp(text); };
        const late = setTimeout(go, BRIEF_MS);
        void Promise.resolve(brief).then((text) => go(text ?? undefined), () => go());
      }
    }
    // Not before it knows what it is about: whoever went on with that talk would never be told.
    if (!held && m.sessionResumptionUpdate?.resumable && m.sessionResumptionUpdate.newHandle) handle = { id: m.sessionResumptionUpdate.newHandle, of };
    if (m.usageMetadata?.totalTokenCount) ev.used(m.usageMetadata.totalTokenCount);
    const c = m.serverContent;
    if (c) {
      if (c.inputTranscription?.text) ev.heard(c.inputTranscription.text, true);
      if (c.interrupted) ev.cancelled();
      for (const part of c.modelTurn?.parts ?? []) {
        if (part.inlineData?.data && /^audio\/pcm/i.test(part.inlineData.mimeType ?? "audio/pcm")) ev.voice(Buffer.from(part.inlineData.data, "base64"));
      }
      if (c.outputTranscription?.text) ev.said(c.outputTranscription.text, false);
      if (c.turnComplete) {
        tries = 0; // it works
        ev.said("", true);
        if (c.interactionStatus !== "IN_PROGRESS") ev.thinking(false);
      } else if (c.modelTurn || c.interactionStatus === "IN_PROGRESS") ev.thinking(true);
    }
    if (m.toolCallCancellation?.ids?.length) {
      const known = m.toolCallCancellation.ids.filter((id) => calls.delete(id));
      if (known.length) ev.cancelled();
    }
    if (m.toolCall?.functionCalls?.length) void answer(m.toolCall.functionCalls, mine);
    if (m.goAway) { leaving = true; move(); }
  }
  /** The same talk goes on over a new connection, before this one is cut; a step that runs is finished and answered first. */
  function move(): void {
    if (!leaving || calls.size || closed) return;
    const old = ws;
    start();
    try { old?.close(1000); } catch { /* gone */ }
  }

  async function answer(asked: Array<{ id?: string; name?: string; args?: unknown }>, mine: number): Promise<void> {
    ev.thinking(true);
    // One after the other: the second click of an answer counts on the first.
    const todo = asked.map((call, i) => ({ call, id: call.id ?? "", key: call.id ?? `without an id ${i}` }));
    for (const { key } of todo) calls.add(key);
    for (const { call, id, key } of todo) {
      if (closed || mine !== round || !calls.has(key)) continue; // taken back while the one before was at work
      let response: Record<string, unknown>;
      try { response = await ev.call({ id, name: call.name ?? "", args: call.args ?? {} }); } catch (e) { response = { error: redact(e instanceof Error ? e.message : String(e)) }; }
      if (mine !== round || !calls.delete(key)) continue; // cancelled, or asked over a connection that is gone
      send({ toolResponse: { functionResponses: [{ id, name: call.name ?? "", response }] } });
    }
    if (mine === round) move();
  }

  start();
  return {
    kind: "live",
    hear: (pcm) => { if (held || !hear(pcm)) keep(pcm); },
    micOff: () => { if (held || !micOff()) keep(); },
    see: (jpeg) => void send({ realtimeInput: { video: { data: jpeg.toString("base64"), mimeType: "image/jpeg" } } }),
    tell(text) { if ((held || !send({ realtimeInput: { text } })) && !closed) waiting = [...waiting, text].slice(-10); },
    deep(on) {
      if (on === deep || closed) return;
      deep = on;
      leaving = true;
      move();
    },
    close() {
      if (closed) return;
      closed = true;
      stopTimers();
      try { ws?.close(1000); } catch { /* gone */ }
    },
  };
}
