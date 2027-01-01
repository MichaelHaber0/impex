# ADR-0531: The public number speaks with Google's free voice, through the broker's own Gemini key

Date: 2026-12-31. Status: accepted and built; one live request answered with the line's own key; no voice note or call from a
phone heard yet. Extends ADR-0176 (free voice), ADR-0320 and ADR-0345 (calls on the public line), ADR-0340 (the line's broker).

## Context
The owner asked on 2026-12-22 that what his own line could do reaches the public number, and said of a call "i cant hear impex
voice". The public line could speak only through Cloudflare's Aura voice. A read-only look at the server on 2026-12-31 showed that
the line's provider file names no Cloudflare and the broker holds no Cloudflare token: `/call/voice` answers false, "answer with a
voice note" is not in HELP, and a call from the public number is heard only where the phone's own browser voice works (E-2960).

What the broker does hold is a Gemini key, already allowed for end users in the owner's provider file (it may train on what it is
sent, so private requests never go there). Google's text-to-speech model `gemini-3.8-flash-lite-tts` is free of charge on that key's
free tier. One request with a made-up sentence on 2026-12-31, from the server with the broker's key: HTTP 200 after 2.9 s, a 24 kHz
mono 16-bit WAV of 4.4 s. A sentence of 382 letters (the longest piece of a voice note) took 4.5 s. Its daily limit is not published.

That the key is on the free tier, with no billing, was checked the same day: a two-letter request with it to `gemini-4-neon`, a
model that has no free tier, was refused with HTTP 429 and four quota names that all end in `FreeTier`, limit 0. A paying project
would have been answered. On a paying project the voice would cost $0.003 per 10 s of speech from 2027-01-01.

## Decision
1. **One more voice at the broker, no new key and no new setting that must be set.** `speakTransports` adds `gemini` when
   `IMPEX_BROKER_GEMINI_API_KEY` exists. `IMPEX_BROKER_GEMINI_VOICE` picks the voice (default `Kore`); `off` or a name that is not
   a plain word switches it off. Nothing on the server has to change for it.
2. **The same gates as every other provider.** `/synthesize` checks the owner's provider file and the pool before any byte leaves:
   a provider that is not allowed for end users is refused, and a private request never goes to one that may train. The line asks
   the same question itself (`providerAllowed`), so HELP and a call only promise a voice that will really speak.
3. **Several voices, tried in order.** The line's speech names `speakProviders` (Cloudflare first where it exists, then Google).
   A sentence goes to the first allowed one; when it fails, to the next. A turn that asked for a voice note and got none still
   sends the words as text, as before.
4. **The request is fixed.** `src/voice/gemini-tts.ts`: one address, the key in a header only, no redirects followed, the words
   cut to 400 characters, an answer that is not a WAV refused. A failure carries the status only, never the key or the words. After
   a 429 the broker rests that voice for as long as Google says (a minute when it says nothing), after a 401 or 403 for an hour,
   and a 402 stops the provider for the day like any other complaint about billing: a voice at its limit must not use up the
   requests the chat needs from the same pool (E-2975, from the independent review).
5. **Free only.** The model is free on the free tier, and the key is on it (see above). The broker counts a sentence against the
   provider's daily pool like a model call, speech may take at most 40% of it, so a runaway cannot go past what the owner's file
   allows. No paid tier is used and none is switched on (ADR-0401 is untouched). The broker cannot see whether a key has billing:
   **if billing is ever switched on for that Google project, set `IMPEX_BROKER_GEMINI_VOICE=off` first.**

## Consequences
- The public number gets voice notes ("answer with a voice note") and a server voice on calls without anything being bought.
- Google may keep and train on the sentences it speaks. They are IMPEX's own answers to requests that were not private; the
  privacy page already says that answers are written by other companies' models, some of which keep them.
- A call's hello had to come within 2.5 s or the server voice rested for 30 minutes (`server-voice.ts`). Three more live
  requests on 2026-12-31 with the hello and one short sentence took 2.2, 2.4 and 2.6 s. So on the public line the hello may take
  4 s (`calls.ts`), it is begun when the link is texted instead of at the tap, and it is kept for every later call. Every
  other sentence has 5 s, as before; when one is late, the phone's own voice says it.
- The daily limit is unknown until it is met; a 429 then rests the voice and text goes on.

## Not done
- No voice was heard on a real phone. The unit tests use a stub `fetch` and a scripted model.
- No streaming: a sentence is spoken when it is whole.
