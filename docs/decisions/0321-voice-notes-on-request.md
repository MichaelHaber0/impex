# ADR-0321: voice notes when he asks for them, whole and accepted by Photon

2026-12-21. Status accepted. Builds on ADR-0145 and ADR-0320.

## Context
IMPEX answered a voice note with a voice note, and nothing else could make it speak. Two defects (E-1220, E-1221): the voice note was sent as
a native reply when newer texts had come in, which Photon refuses ("A voice Message can't be sent as a reply"); and text over 200 characters was
cut off, because the speech engines take 200 at a time and the rest was dropped.

## Decision
- "Say that out loud", "send me a quick audio summary": this answer is a voice note. "From now on, answer with your voice": every answer is, until
  "go back to text". Found by fixed words (`voiceWish`), not by a model; the lasting wish is kept in `data/voice-replies.json`.
- `speakWhole` speaks sentence by sentence and joins the WAV pieces. Up to about 200 words are spoken; anything he must read or tap is texted.
- A voice note never carries a reply target.
- Without a speech engine the answer comes in writing and says why. No voice of a real person is copied: only the engine's stock voices.

## Consequences
Checked with mocked Photon and mocked speech; no real voice note was sent. The speech engine on the server is Groq's or Cloudflare's free tier.
