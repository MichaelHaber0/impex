# ADR-0305: The public iMessage line under load

Status: accepted (2026-12-21). Builds on ADR-0283 (PR 163). Issues E-1160..E-1170. Measured numbers: `docs/capacity-report.md`.

## Context
Nothing had shown what the public iMessage line does when many people use it at once. `scripts/load-imessage.ts` now runs the
real line (accounts, seats, conversation layer, platform, model gate, HTTP server) as its own process with simulated people, a
stand-in for Photon and a fake model, kills it, floods it and limits its memory. It never mixed up two people, never answered
twice and never leaked memory. But with 100 people writing one text a minute it answered 66 of 135 and lost 22 in silence.

## Decision
1. **A busy model is waited for (E-1160).** The broker takes four calls at once per provider and answers "busy, retry in 2 s"
   to the rest; the line then told the person that no free model was available and rested that model for 30 s. A chat can
   wait: `PlatformChat.turn` takes `patienceMs` (the line passes up to 150 s from the moment the message was ready; the web app
   passes none and behaves as before). A call the broker turned away costs neither the user's allowance nor the provider's pool.
2. **Caps count messages people wrote (E-1161).** Read receipts and repeated deliveries no longer count. The line's cap is 600 a
   minute, not 120, and strangers' numbers are counted apart from people with a conversation. The per-sender caps stay (15 a
   minute, 150 an hour); the note to a person over them can come every ten minutes, not every hour.
3. **Each conversation goes on its own (E-1162).** One loop read all chats in turn and waited for every download. Now a slow
   file holds up only the person who sent it, and "stop" is carried out at once, whatever that chat is waiting for.
4. **Attachments have a budget (E-1163).** At most 16 MB of files are in memory; the next one waits before it is downloaded. A
   download is written into one buffer instead of up to four copies, and a voice note's memory is given back as soon as it is
   written down. A file that ended the process three times is given up with a note.
5. **A message leaves the inbox when its answer is written (E-1164).** It used to be deleted when its turn began, so a killed run
   lost it in silence. Now a turn marks its messages as started, and writing the reply to the outbound ledger and
   removing them from the inbox is one transaction. The next run answers what no turn had started and tells the person
   about a turn it did not finish. A started turn is never run again, because it may already have saved or sent something.
6. **Nobody is met with silence (E-1165).** What arrives during a turn is answered next (it was dropped with a note that did not say
   so), and a turn that fails says so. The start phrase delivered twice is no longer answered as a request (E-1166).
7. **At most 12 turns at once (E-1167)**, first come first served, and a turn that hangs gives its place back after eight minutes.
8. **Replies go out in order, and again within seconds (E-1168).** The public line sends each chat's parts one after another. A
   part with an unknown outcome is tried again after 1, 3 and 8 seconds with the same key, then ever more slowly, up to 20 times (it was
   once a minute, five times). A stuck part holds back later ones for two minutes at most.
9. **One open database (E-1169).** Each step used to open the file again: about 80 opens and 26 waits for the disk per text. The layer
   keeps one connection with a write-ahead log and full synchronisation, two indexes on the ledger, and cleans up every
   ten minutes instead of on each message. Deleted accounts are overwritten and the log is emptied, so no words stay in the files.

The owner's own line shares the ledger, delivery and receipt modules. It keeps its behaviour: sending in order, 20 tries and the open
connection are options that only the public line sets; it gains the indexes and the rarer clean-up.

## Limits
- **Simulated only.** The runs cannot show Photon's real limits, delays or repeated deliveries, how fast and how often the real free
  models answer, a real phone, or the 1 GB server's disk and processor.
- The line holds 25 people on Photon's free plan. The 100-person runs used a seat ceiling that exists only for the load test.
- How many people are really served depends on the free models: with eight calls at once and about two seconds each, the
  last of 100 people who wrote in the same second got the answer after 36 s.
- A very large voice note still costs an estimated 45 MB for a moment while it is sent to the speech engine (E-1170, open): 25 people with
  three 9 MB recordings each still ran the 180 MB service out of memory one to three times; it recovered and answered them.
- Files a turn made are sent after its reply; a run killed in between loses them, not the reply.
- Inbound caps are still in memory (E-932).
