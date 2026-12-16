// npm run voice:smoke — a real, free round trip through the call page's speech path (ADR-0176). It speaks a sentence with
// Cloudflare Aura, turns the MP3 into the 16 kHz WAV the page would send, has Groq's Whisper write it down, and compares.
// Costs nothing: about 40 characters of Aura (about 55 of the day's 10,000 free Neurons) and one Whisper request.
// Needs CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID and GROQ_API_KEY in the environment (or .env); says which is missing.
//   npm run voice:smoke -- [--text "..."] [--model @cf/deepgram/aura-2-en] [--speaker luna] [--out sample.mp3]
//   npm run voice:smoke -- --server https://your.host --cookie "__Host-impex=..." --conversation <uuid>
// With --server it also posts the WAV to a running public site's /api/call/turn and prints its timings (listen, think).
import { readFileSync, writeFileSync } from "node:fs";
import { toSpeechWav } from "../src/public/media.ts";
import { cloudflareSpeak, isTtsModel, neurons, DEFAULT_TTS_MODEL } from "../src/voice/cloudflare-tts.ts";
import { createVoice } from "../src/voice/voice.ts";

try { for (const line of readFileSync(".env", "utf8").split(/\r?\n/)) { const m = /^([A-Z0-9_]+)=(.*)$/.exec(line); if (m && !(m[1]! in process.env)) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, ""); } } catch { /* no .env: the environment alone */ }
const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const text = arg("text") ?? "Hello, this is IMPEX. The weather today is sunny, so bring a hat.";
const modelArg = arg("model") ?? DEFAULT_TTS_MODEL;
const model = isTtsModel(modelArg) ? modelArg : DEFAULT_TTS_MODEL;
const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim(), apiToken = process.env.CLOUDFLARE_API_TOKEN?.trim(), groq = process.env.GROQ_API_KEY?.trim();
const ms = (t0: number) => Math.round(performance.now() - t0);
const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);
const rows: [string, string][] = [];
let failed = false;

if (!accountId || !apiToken || !groq) {
  console.log(`Missing: ${[!accountId && "CLOUDFLARE_ACCOUNT_ID", !apiToken && "CLOUDFLARE_API_TOKEN", !groq && "GROQ_API_KEY"].filter(Boolean).join(", ")}. Nothing was called.`);
  console.log("Cloudflare: dash.cloudflare.com, Workers AI, Use REST API (a free account is enough). Groq: console.groq.com (free).");
  process.exit(2);
}

let t = performance.now();
const spoken = await cloudflareSpeak({ accountId, apiToken, model, ...(arg("speaker") ? { speaker: arg("speaker")! } : {}) }, text, AbortSignal.timeout(20_000)).catch((e) => { console.log(`TTS failed: ${e instanceof Error ? e.message : e}`); process.exit(1); });
rows.push(["speak (Cloudflare " + model.split("/").pop() + ")", `${ms(t)} ms, ${spoken.audio.length} bytes, about ${neurons(model, text.length)} free Neurons`]);
if (arg("out")) writeFileSync(arg("out")!, spoken.audio);

t = performance.now();
const wav = await toSpeechWav(spoken.audio);
if (!wav) { console.log("ffmpeg could not convert the MP3 (is ffmpeg installed?)."); process.exit(1); }
rows.push(["convert to 16 kHz WAV (ffmpeg)", `${ms(t)} ms, ${wav.length} bytes`]);

const voice = createVoice({ groqApiKey: groq, sttModel: process.env.IMPEX_STT_MODEL ?? "whisper-large-v3", ttsModel: "", ttsVoice: "", logger: { redact: (x: string) => x, info() {}, warn() {}, error() {} } as never });
t = performance.now();
const heard = await voice.transcribe(wav, "audio/wav").catch((e) => { console.log(`STT failed: ${e instanceof Error ? e.message : e}`); process.exit(1); });
rows.push(["write down (Groq Whisper)", `${ms(t)} ms`]);

const want = new Set(words(text)), got = words(heard);
const overlap = got.length ? got.filter((w) => want.has(w)).length / Math.max(want.size, got.length) : 0;
rows.push(["heard", JSON.stringify(heard)]);
rows.push(["word match", `${Math.round(overlap * 100)}% (needs 80%)`]);
if (overlap < 0.8) failed = true;

const server = arg("server"), cookie = arg("cookie"), conversation = arg("conversation");
if (server && cookie && conversation) {
  t = performance.now();
  const res = await fetch(`${server.replace(/\/$/, "")}/api/call/turn?c=${encodeURIComponent(conversation)}`, { method: "POST", headers: { cookie, origin: new URL(server).origin, "content-type": "audio/wav" }, body: wav as never });
  const body = await res.json().catch(() => ({})) as { heard?: string; reply?: string; listenMs?: number; thinkMs?: number; error?: string };
  rows.push(["call page turn (whole)", `${res.status} in ${ms(t)} ms; listen ${body.listenMs ?? "?"} ms, think ${body.thinkMs ?? "?"} ms`]);
  rows.push(["server heard / replied", `${JSON.stringify(body.heard ?? body.error)} / ${JSON.stringify(body.reply)}`]);
  if (res.status !== 200 || !body.reply) failed = true;
  if (body.reply) {
    t = performance.now();
    const first = body.reply.split(/(?<=[.!?])\s+/)[0]!;
    const sp = await fetch(`${server.replace(/\/$/, "")}/api/call/speak`, { method: "POST", headers: { cookie, origin: new URL(server).origin, "content-type": "application/json" }, body: JSON.stringify({ text: first }) });
    rows.push(["server voice, first sentence", `${sp.status} ${sp.headers.get("content-type")} in ${ms(t)} ms`]);
  }
}
for (const [k, v] of rows) console.log(`${k.padEnd(34)} ${v}`);
console.log(failed ? "FAILED" : "OK: the free speech path works end to end.");
process.exit(failed ? 1 : 0);
