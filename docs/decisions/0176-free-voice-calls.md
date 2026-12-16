# ADR-0176: Free voice calls: a call page on the web app, free Cloudflare voice, and what a real phone call to the iMessage number would cost

2026-12-09. Status accepted (draft PR). Builds on ADR-0170 (public abilities, voice notes), ADR-0100 (model broker),
ADR-0109 (private data stays off training providers), ADR-0175 (free capacity), ADR-0145 (iMessage OS). Mocked tests, plus one
real-browser run (headless Chromium with a fake microphone against a local server). **Nothing here has been run against the
live speech services**: this container holds no Cloudflare or Groq key. `npm run voice:smoke` is the live check.

## Context

The owner asked to call IMPEX from the public number and talk to it, with a good voice, fast, free. Researched 2026-12-09
(sources at the end). The question that decides the design: **can a normal phone call to the public iMessage number reach
IMPEX at $0?** No.

## What is possible at $0 and what is not

| Option | At $0? | Verdict |
|-|-|-|
| **a. A phone call or FaceTime to the shared iMessage number** | **No.** Photon Beta (2.0) docs: voice needs "an eligible SMS number or dedicated iMessage or WhatsApp number. **Shared lines cannot take calls.**" A dedicated iMessage line is $250 a month; an SMS number is $2 a month plus $0.013 a minute (Free plan, US) and routes the call over SIP to a voice agent (ElevenLabs, LiveKit, Retell). Neither Photon doc set (Stable or Beta) mentions FaceTime. What a call to the shared number does today is undocumented and was not tested (no phone here). | Impossible without paying. Not built. |
| **b1. A real phone number, LiveKit Cloud Build plan** | **Yes, but small.** Free plan: 1 US local number, 50 inbound minutes a month, 1,000 agent-session minutes; "the included allowance acts as a hard cap... new requests fail rather than incurring overage" (LiveKit quotas page, read today). It is a different number from the iMessage line, needs the owner's LiveKit account and a hosted agent worker, and 50 minutes a month is one long call a week. | Possible, not built here. A follow-up if the owner wants a phone number at all. |
| **b2. Twilio / Telnyx / Vonage** | **No (trial only).** Twilio's trial: product free units (75 voice minutes), 30 days, every caller's number must be verified; upgrading is required after. | Trial credit, not ongoing free. Not used. |
| **b3. Google Voice** | **No usable path.** Free US number, but no API or SIP; it forwards to another number. Not re-verified today (from known behaviour). | Not used. |
| **b4. Vapi / Retell free credit** | Trial credit only (one-time). | Not used. |
| **c. A call page on the IMPEX web app (WebRTC audio in the browser)** | **Yes.** Everything runs on free allowances: Groq Whisper (free: 20 requests a minute, 2,000 a day, 28,800 audio seconds a day per Groq's limits table) to write down speech, the existing free chat models for the answer, and a voice from the device (free, no limit) or Cloudflare Aura (free 10,000 Neurons a day, then Cloudflare refuses: "further operations will fail", so it cannot bill). | **Built.** |
| **d. Voice notes over iMessage** | **Yes**, already supported both ways on the owner's line. Better voice added (below). The public line replies in text; a spoken reply there needs the pilot's off-git wiring. | Voice upgrade built for the owner line. |
| Cloudflare Realtime (WebRTC SFU/TURN, 1,000 GB free a month) | Free, but a call with one person and a server needs no SFU: the browser talks to IMPEX over HTTPS. Not used. | Not needed. |

## Decision

Build (c) and the voice part of (d). No phone number. Tell the owner plainly that a call to the iMessage number needs
$250 a month (a dedicated line) or $2 plus $0.013 a minute and a voice-agent vendor, and that this breaks "$0".

### The call page (web app, /app, "Call")
- The browser opens the microphone (echo cancellation on), finds speech itself (voice activity detection in
  `src/public/web/call-vad.js`: noise floor learned in the first half second, onset by counting voiced frames so gaps
  between syllables do not break it, 600 ms of quiet ends an utterance, 20 s maximum), and sends one utterance at a time as
  a 16-bit mono 16 kHz WAV to `POST /api/call/turn`. Nothing is sent while nobody is speaking. No recording is kept anywhere.
- The server (`src/public/call.ts`, routes in `platform-api.ts`) accepts only that WAV (header checked, 0.25 to 25 s, no
  converter runs), writes it down through the same speech engine, allowance and terms check as a voice note
  (`PlatformChat.listen`: `callAbilities` -> `gate.providerAllowed`, so a private account never reaches a training
  provider), drops Whisper's "Thank you." for silence, and runs an ordinary turn with a call-style instruction (one to three
  short spoken sentences, no markdown, links or file names). The words are saved in the conversation like typed ones, so the
  public broker rules, per-account limits and the $0 gate hold unchanged. A caller who hangs up cancels the work.
- The reply is spoken sentence by sentence, the next sentence fetched while the current one plays. Voice: the device's own
  (picked by name: neural, enhanced, Siri-class voices score above the robotic ones) or the server's (`POST /api/call/speak`,
  broker `/v1/speech/synthesize`, Cloudflare Aura "asteria" by default). Setting "Best available" uses a good device voice
  first because it is instant and unmetered, else the server voice, else the device default.
- **Barge-in**: while IMPEX speaks the bar is 2.2 times higher and the onset needs 240 ms of voice in 400 ms, so its own voice
  leaking in does not cut it off; talking over it stops speech and in-flight work and starts the next utterance. There is also
  an Interrupt button. Headphones are advised on the page.
- **Safety**: signed-in accounts only (session cookie, same-origin POST), 30 spoken turns a minute, 150 spoken turns and 300
  spoken sentences a day per account (`ALLOWANCES.call_listen`, `call_speak`), the turn queue's backpressure, a 45 s ceiling
  per turn, microphone allowed by `Permissions-Policy` only on `/app`, consent text shown before the first call (and in
  `privacy.html`). CSP unchanged (`script-src 'self'`; audio plays through Web Audio, the worklet is a same-origin file).

### Free server voice (broker)
`src/voice/cloudflare-tts.ts` (fixed host and model list, account id checked) and `modelBroker.synthesize`: the same refusal
rules as `transcribe` (terms reviewed for end users, no training provider for a private account), charged in the provider's
unit (a Neuron is about 10 pool tokens) against a **40% share** of Cloudflare's pool, so speech cannot use up the day's chat
allowance. aura-1 costs about 1,364 Neurons per 1,000 characters (aura-2-en twice that); a 150-character sentence is about
200 Neurons. **Honest capacity: roughly 15 to 20 spoken sentences a day across all users** with the default Cloudflare policy
row (150 requests, 100,000 tokens a day, share 60 requests / 40,000 tokens). That is why "Best available" prefers the device voice
and why the server voice is the fallback, not the main voice. MeloTTS is far cheaper (18.63 Neurons a minute) but Cloudflare
marks it deprecated (2026-11-20); it is accepted by the broker's model setting but is not the default.

### Voice notes on the owner's lines (d)
`createVoice` gets a Cloudflare engine after Piper/Kokoro and ElevenLabs and before Groq's Orpheus: free Aura voices for
iMessage and Telegram voice-note replies when `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID` are set. It may spend 3,000 of the
day's 10,000 Neurons (30%) in this process, rests until midnight UTC on a refusal, and falls to the next engine. Long replies are
cut at sentence ends into pieces of at most 380 characters.

## Latency (estimates, not measured live)
End of speech to first audio: 600 ms silence to end the utterance + upload and Whisper about 0.3 to 0.6 s + the model's whole
answer (free models: roughly 1 to 3 s for a short reply; the turn is not streamed, a limit of the provider adapters) + the first
sentence's voice (device: instant; Aura: about 0.4 to 0.8 s) = **about 2.5 to 5 s**. Under 2 s is not reachable with a full agent
turn on free models; the page shows the heard/answered timings so they can be measured (`npm run voice:smoke` prints them).
What would cut it: a streaming model reply and a fast small model for plain chat, both follow-ups.

## Not built, on purpose
- A phone number (see the table). Kokoro in the browser (best free voice quality, grade A, runs on the device): needs a vendored
  ~1 MB bundle plus an 86 MB model download from a CDN, so a CSP change and a new dependency (ADR needed). Left as the next
  quality step if the owner finds the device/Aura voices not good enough.
- A spoken reply on the public iMessage line (pilot wiring).

## Sources (read 2026-12-09)
Photon Beta docs (voice guide, plans and billing; "Shared lines cannot take calls"; Voice $0.013/min), Photon Stable docs (voice over
SIP needs a Spectrum iMessage line; FaceTime not mentioned), Cloudflare Workers AI pricing (10,000 Neurons free, fails past it; Aura and
MeloTTS prices), Cloudflare model pages (MeloTTS deprecated 2026-11-20; Aura speakers), Groq rate limits, LiveKit pricing and quotas
(Build plan), Twilio trial docs, Cloudflare Realtime pricing.
