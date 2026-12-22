# ADR-0340: Voice notes in small pieces, and a rehearsed switch of the public line

Status: accepted (2026-12-22). Builds on ADR-0170 (voice notes), ADR-0283 and ADR-0305 (the public line). Issues E-1170, E-1300..E-1302.

## Context
ADR-0305 left one way to run the public iMessage line out of memory: several large voice notes at once (E-1170). Looking for it
with a real connection to the speech engine showed two worse problems behind it. The model broker, a process of its own with
130 MB, ended at a single 9 MB voice note (on the code the server runs, from about 5 MB), and with it every answer for everyone
until it was back (E-1300). And the voice notes iPhones really send, under 1 MB, were turned into 9.6 MB of WAV: of 25 people
who each sent a five-minute one, nobody was heard (E-1302). Moving the line from the server's off-git folder to this code had
also never been tried.

## Decision
1. **A recording is never one large text.** The public service sends its request to the broker in pieces of 64 KB; the bytes on
   the wire are the same as before, so an old broker and a new line work together, and the other way round. The broker
   decodes the recording while it arrives and passes it on in pieces.
2. **The broker holds two recordings at most.** A place is taken before the recording is read. The third is told "busy, 3 s",
   and the public service now waits and asks again, as it does for a busy model (E-1301); it used to tell the person to type.
3. **iPhone voice notes become AAC, not WAV**, for an engine reached over the network: 1.8 MB for five minutes. A server on this
   machine still gets WAV. They are converted and written down one at a time in the order they came, and none is turned
   away because others wait; "stop" ends the wait.
4. **The switch is rehearsed, not assumed.** `scripts/rehearse-public-line.ts --old <folder> --new <folder>` runs the real
   `index.ts` of both releases one after the other on one data folder with made-up people, stops each in the middle of its
   work, and goes back again. It checks accounts, conversations, memories, reminders, seats, unfinished texts and repeats.
5. **A due reminder does not wait for memory (E-1303).** Background work stops at 85% of the memory limit (153 of 180 MB), and
   due reminders stopped with it, in silence, until memory fell. The line's process normally measures about that much, so
   this came and went by chance: three of the six rehearsals before this fix, on today's main, missed a reminder. A reminder is one short text without a
   model call, so it now always goes; background tasks still wait. The operator's switches stop both, as before.

## What the measurements say (simulated, cloud container, 2026-12-22)
| | Before | After |
|---|---|---|
| Line, 180 MB: 25 people send three 9 MB voice notes each | 1 and 3 out-of-memory ends, 175 MB | none in three runs, 75 of 75 heard, 159 to 163 MB |
| Line, 180 MB: 25 people send a five-minute iPhone voice note | 1 end, 0 of 25 heard | none in two runs, 25 of 25 heard, 145 and 150 MB |
| Broker, 130 MB: one 9 MB voice note | ends | 91 MB |
| Broker, 130 MB: eight 9 MB voice notes at once | ends | 107 MB, all eight written down |

The rehearsal used the server's own code of 2026-12-16 (commit 0cbd3cd plus the off-git files; the 456 files under `src/` that both
have match its checksums). The new release took over the data and the old one took it back with nothing lost, with one exception:
the old release forgets a text whose answer is being written when it is stopped (E-1164), so the switch needs a quiet moment.
The old release also holds due reminders back when it is near its memory limit (E-1303): after the switch those already due
are sent at once, late; after a rollback they wait again, but are not lost.

## Limits
- The speech engine is a stand-in: how well Groq writes down the AAC recordings has not been tried with a real voice note.
- With one conversion at a time, the last of 25 five-minute voice notes sent together waited three minutes.
- The rehearsal cannot show Photon, a phone, systemd, Caddy, the 1 GB server, or the real data. Its data folder is made by the old
  release itself, not copied from the server.
