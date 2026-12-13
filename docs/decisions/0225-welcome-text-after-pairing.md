# ADR-0225: One welcome text after the owner's phone is paired

2026-12-13. Status proposed. Part of the iMessage-home work (ADR-0222): setup of the owner line already ends on the phone
(the "Connect IMPEX ..." text), but nothing then told the person what to say next.

## Decision
When the server starts the Photon channel with `welcome: true` and the owner's pairing happened in the last 15 minutes, IMPEX
sends `WELCOME_TEXT` (`src/photon/channel.ts`) once: what it is, that photos, files and voice notes work, that long jobs
report progress and send their files, the plain words that always work ("what's running", "status", "pause", "stop",
"emergency stop"), and how to set quiet hours. `data/photon-welcomed.json` keeps the chat id so a restart never repeats it; a
phone paired earlier is never welcomed (an update must not text the owner). Tests leave `welcome` off. The public line's
onboarding (seats, phrase, contact card) is the pilot's and is not touched.
