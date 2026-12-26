# Voice: how it works, what is free, what was measured (ADR-0320, ADR-0321)

## The call
```
"call me" by text -> one-time link (10 min) -> page in Safari -> tap Start talking
 microphone -> sentence cut out in the page -> POST /call/turn (16 kHz WAV) -> speech to text -> the same iMessage conversation
 answer -> /call/events (server-sent events) -> /call/speak or the phone's own voice
 hang up, lock the phone, lose the signal -> the job goes on, the answer is texted
```
Code: `src/call/` (desk, routes, words, web page), `ChatHub.attachCall` and `onSpoken` in `src/chat/hub.ts`. No WebRTC, so no TURN server,
no open UDP port and no media server: each sentence is a small HTTPS request, which works on any network that loads web pages.

## Why not a phone or FaceTime call
| Way | Result |
|-|-|
| Call the shared iMessage number | impossible: Photon says "Shared lines cannot take calls" |
| Photon voice on an SMS number | $0.013 a minute plus the number, and audio goes to a paid voice service over SIP |
| Dedicated iMessage line | $250 a month |
| FaceTime | not offered in any Photon document |
| Own SIP adapter | not built: it cannot be tested or used at $0, and unused call code is only risk |
| LiveKit or another WebRTC server | works at $0 but needs a second service and UDP relay on a 1 GB server; the gain would be small (not measured) |

## Where speech runs
| Job | Free choice | Notes |
|-|-|-|
| Speech to text | Groq Whisper (free key: 20 requests a minute, 2,000 a day) or a local server (`IMPEX_LOCAL_STT_URL`) | 20 sentences a minute is enough for one caller at a time |
| Text to speech | the phone's own voice, always there; Cloudflare Aura, Kokoro, Piper or Groq on the server when set up and quick | the server's voice is tried before the call; slower than 2.5 s for the greeting, or 5 s for a sentence, and the phone speaks (E-1223) |

Local engines, measured on a 4-core cloud Xeon without a GPU, a 7.5 s sentence (one run each, warm):

| Engine | Memory | Time | Licence |
|-|-|-|-|
| faster-whisper tiny.en / base.en / small.en (int8) | 227 / 272 / 674 MB | 0.4 / 0.7 / 1.6 s | MIT |
| Piper, lessac medium / ryan high | 260 / 341 MB | 0.2 / 1.4 s | program GPL-3.0; **the ryan voice was made from data licensed for non-commercial use only** |
| Kokoro 82M int8 | 448 MB | 2.5 s (8.6 s of speech) | Apache-2.0 |

All three Whisper sizes wrote all three test sentences correctly but for style ("9.30"), on a clean synthetic voice; real rooms are harder.
**Recommendation:** the server (1 GB, about 370 MB free) must not host speech: Groq hears, the phone speaks. On a 24 GB free Arm server:
base.en plus Kokoro.

**Which voice may be used for business (E-1222).** The public line speaks only with Cloudflare's Aura or the phone's own voice; a test keeps
it so. Piper voices have the licence of their recordings (model cards, read 2026-12-22): ryan, hfc_female and hfc_male are CC BY-NC-SA, lessac
is for research, alan is "all rights reserved": private use only. Free for business: john, norman, bryce, kristin, cori, ljspeech (public
domain), joe (CC0), alba, vctk, libritts (CC BY), northern_english_male (CC BY-SA). `npm run doctor` names the installed one and its licence
(`src/voice/voice-licence.ts`). The Edge voice that `scripts/speak.py` asks first is Microsoft's, for his own ears only; `IMPEX_EDGE_VOICE=off`
switches it off, and private words never go to it (E-1481).

## The iPhone (first real call, 2026-12-22)
The first call was silent both ways. The server's Kokoro folder had no model in it, so every sentence failed; the page then used the iPhone's own
voice, which iOS keeps silent while a page holds the microphone, and which cuts the microphone off
([WebKit 218815](https://bugs.webkit.org/show_bug.cgi?id=218815), [a developer's account](https://samueleddy.com/writing/ios-safari-audio-sessions/)).
Now on iPhone and iPad: the greeting is spoken inside the tap; while the phone's voice talks the microphone is given back and the Mute button
says Interrupt; a dead microphone is opened again by itself; "I can't hear you" tries the other way of making sound. With a quick server voice
the microphone stays open and he interrupts by talking, as before. The log says, without words, how each answer was played (`call_played`),
whether the microphone gave sound (`call_mic`) and when he pressed that button (`call_no_sound`).
Tested in Chromium with a stand-in for the iPhone's voice that is silent while a microphone is held; only a real iPhone can confirm it.

## Measured, whole path
`local`: real page in headless Chromium (iPhone 15 size), real voice detection, base.en and Piper, scripted model, 2026-12-21.

| | Result |
|-|-|
| End of his sentence to his words on screen | 1.1 to 1.3 s |
| End of his sentence to IMPEX talking, without the model's own time | 1.1 s |
| IMPEX stops when interrupted | 0.3 s |
| Network cut and back | page says "Reconnecting", goes on by itself |
| Omni section 39: website, "more modern", call, "add an inventory page and send it when it's ready", hang up | passes; a result that comes after hang-up is texted |
| Muted | nothing is sent |
| Link used twice, old cookie after hang-up | refused |

Not measured: an iPhone, real room noise, Groq's time, and a live model on the call. A run with the keyless free models ended in "That didn't
work. I texted you what went wrong." because none of them answered (E-304), so a call needs the Groq or Gemini key.

## Security
- The link's 256-bit key is after `#`, so it never reaches a server log and a message preview cannot use it up; it works once, for 10 minutes,
  and a newer one replaces it. After that an HttpOnly, SameSite=Strict cookie holds the call. Only hashes are kept, in memory.
- Only the paired phone gets a link; unpairing ends the call. Posts must come from the page itself; sentences, speech and link tries are limited.
- What is said on a call can never approve an action, lift the emergency stop, run a slash command or switch on PC control. Those
  questions are texted. "Stop" and "pause" work by voice.
- Recordings are not stored and words are not logged. Speech goes to the speech service in use (Groq or this computer).
- Known limit: whoever holds the unlocked phone, or the link before it is used, can talk to IMPEX as the owner, as with the text chat.

## Switch on, check, take back
1. Deploy as usual. `IMPEX_PUBLIC_URL` must be the owner site's HTTPS address (check it is set; IMPEX says so in its answer when it is not).
2. Add [`deploy/impex-call.caddy`](../../deploy/impex-call.caddy) to that site and reload Caddy. No data to migrate, no new key.
3. Text "call me" from the paired iPhone, tap the link, ask something, hang up during a job.
4. Off: `IMPEX_CALLS=off` and restart, or remove the Caddy lines. Going back to the older release needs nothing else;
   `data/voice-replies.json` is ignored by it.
