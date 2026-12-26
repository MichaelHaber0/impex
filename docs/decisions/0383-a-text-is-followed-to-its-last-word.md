# ADR-0383: A text is followed to Photon's last word, and IMPEX says no more than it knows

Status: accepted (2026-12-23); decision 5 replaced on 2026-12-25, after the owner's look at his phone (E-1638). Builds on ADR-0145 (the
ledger), ADR-0185 (chat review), ADR-0240 (notifications) and ADR-0305 (public line); replaces the ten-minute rule of E-356. Issues
E-1305, E-1630..E-1638.

## Context
Since 2026-12-10 the owner kept being told that a reply "never reached the phone". The server's ledger of his line, read on 2026-12-23
(states, times and codes only), holds 139 parts from those days: 118 delivered, 21 for ever "dispatched" (16 texts and 5 of IMPEX's own
notices), none failed. 116 of the 118 were confirmed within 32 seconds, one after a minute, one after nine and a half. The 21 are
spread over days and hours without a pattern. On the public line 17 of 17 were confirmed in the hours that were compared.

Photon's documentation (API 2026-07-01, read 2026-12-23): "`dispatched` or `accepted` doesn't confirm delivery. `failed` means Photon
couldn't send it." `accepted` is its last word when no confirmation came, with the reason in `acceptance.code`. So a missing
confirmation arises at Photon or Apple and does not say that the text is lost. These parts were IMPEX's own:

| Issue | What IMPEX did wrong |
|-|-|
| E-1630 | asked Photon only in the first ten minutes, so a later confirmation, failure or reason was never learned (both lines) |
| E-1631 | threw away the reason Photon gives (both lines; on the public line the reason of a failure too) |
| E-1632 | said "never reached the phone" ten minutes after a text, without knowing it, by one more text on the same line, and then again about its own notices: the guard against that looked for words the notifier puts a title in front of |
| E-1633 | compared `message_submission_unknown` in small letters while Photon writes it in capitals: a text Photon was not sure it had sent was called failed and given up (both lines) |
| E-1634 | said nothing about texts it gave up: no answer after five tries, refused on a later try, or not out when IMPEX was off for more than 12 hours |
| E-1635 | left no trace of failed look-ups, and in an outage asked about each open text of the last ten minutes, up to 20 seconds each, before the next retry |
| E-1636 | counted every unconfirmed text as a lost reply in the chat review (P1), and an unknown outcome as "never arrived" in `/ops` |

**Live numbers** (server, 2026-12-25 03:04Z; states, times, lengths and codes only): 219 parts since 2026-12-10, 182 confirmed, 37 not
(17%), none failed. For 26 of them Photon's last word is `accepted` with `delivery_confirmation_timed_out`: it passed the text on and no
receipt came in time. 11 stay `dispatched` without a reason, none of them newer than 2026-12-14.

**What the 37 have in common**: not the words (the same text was confirmed at other times, one of them 20 times out of 23), not the length,
links or lists, and not how long ago the owner wrote. They cluster in time: 33 of 134 texts between noon and 1 AM Eastern against 4 of 85
in the other hours (chance gives so sharp a split in 1 of 100 shuffles), and a third of the texts of 12-14 and 12-23 against a tenth on the
other days. IMPEX does the same work at all hours, so the cause is at Photon, Apple or the phone; only Photon can look it up.

**The owner's look at his phone** (2026-12-24): one of the 37, the text of 2026-12-22 10:32 PM, is not there, although the line worked: the
next text, ten minutes later, was confirmed. So a text without a confirmation can be lost (one look, at one text). Its neighbours mostly
arrive: the text after an unconfirmed one was confirmed in 26 of 37 cases, after a confirmed one in 155 of 181. So a second try should help
in about 7 of 10 cases, which would leave 5 texts in 100 instead of 17 (an estimate until the first live numbers). Nearly every
confirmation is there soon: 116 of 118 at IMPEX's first question, at most 32 seconds after the text.

## Decision
1. **Photon is asked until its last word**: delivered, read, failed, or that it cannot confirm this text at all
   (`delivery_confirmation_unavailable`, `delivery_confirmation_not_applicable`). Every 30 seconds at first, then ever more rarely: a text
   is due again after a third of the time since Photon's last news about it. That is 7 questions in ten minutes and about 30 in the 30
   days the ledger keeps a text, at most 60 in one round. Look-ups cost nothing. One without an answer ends the round and is logged once
   per outage.
2. **The reason stays with the state it came with**, in one spelling, read by one function on both lines (`photonResult`).
   `imessage_status` names the reasons and says that a "dispatched" or "accepted" text may have arrived or be lost.
3. **A notice says what is known.** Only a failed text "did not reach you", told at once (at most one notice an hour). For the others it
   says "I don't know if this text reached you", with the time and the first words: after an hour, when a later text did arrive (before
   that the phone may be off), each text once, at most one notice a day, never about a notice. It is a kind of its own, `delivery`, in
   `notification_preferences`, and names the words that switch it off. Failed texts are a `problem` and stay on.
4. **A notice goes where it can arrive.** By a text on the line when a later text did arrive there. Otherwise through his other channels,
   if there are any: at once for a failed text, and for the others when none of at least two replies has arrived for six hours. Without
   another channel a failed text is told on the line all the same (the IMPEX window lists it too), and the others wait until the line works again.
5. **A text nobody confirms is taken back and sent once more, so nobody has it twice** (the owner's line; `takeBackLost`). 60 to 110
   seconds after it was written Photon is asked once more, and then to take the text back (`DELETE /messages/{id}`, possible for two
   minutes). Only when Photon's look-up shows that the first copy is gone (`deletedAt`) does the same text go out as a new message. The
   request is written down before it is made, so a lost answer or a restart in between ends the same way. Only a documented refusal (400,
   401, 403, 404, 409, 410, 422) ends the attempt; after any other error the look-ups show whether the text is gone, and Photon is asked
   once more while there is time, also when IMPEX was stopped before Photon heard of it.
   - "Gone" means that the look-up shows `deletedAt`, or that Photon itself says it has no such message (`MESSAGE_NOT_FOUND`) after it was
     asked; its documentation leaves open which. A bare 404 says nothing.
   - The first text is the trial. Until Photon has shown once that a text is gone, no other one is taken back while that one is open (12
     hours at most): if Photon does something nobody expects, it touches one text and not every sixth.
   - Once per text. A second copy that is not confirmed either is told like any other text (decision 3); one that Photon refuses is told
     at once.
   - Never for a file, for what a shortcut on the phone reads (the job would run twice), for a text that names what he had deleted (its words
     are not to be kept), for a text he wrote something after (he has seen it, or asks again himself; a restart does not forget it, and a
     read mark does not count), for one Photon says it cannot confirm at all, and in a chat whose last second copy is still open while nothing arrived
     after it: that phone is off, or never confirms anything.
   - Texts due in the same round, such as the parts of a long answer, go out again together: lost texts come in clusters. While the phone
     is off that means a few more second copies, none of them twice in his chat.
   - A text Photon does not take back stays and is told as in decision 3. It is not repeated: he might have it twice.
   - A text that is gone always comes again, also when he read or answered it at the last moment: his chat would lack it otherwise.
   - For this the ledger keeps the words of a text until it is confirmed, sent again or too old to be taken back (12 hours at most, when
     Photon never says whether it is gone). It keeps the first 300 signs for 30 days anyway.
6. **A send without a clear outcome** is repeated with the same Idempotency-Key, for which Photon gives the first message back.

## Not done on purpose
- Delivery events by webhook (`message.delivered`, `message.accepted`): they need a changed subscription at Photon and tell nothing a free
  look-up does not.
- A notice to people on the public line whose answer was given up (E-1637, open).
- Taking back on the public line. 91 of 92 texts were confirmed there, and its ledger drops the words as soon as a text is out. It is one
  function to pass in (`takeBack`), once the owner's line has shown that Photon really does it; `forget` must then also drop the words of
  a text that may still go out again.

## How it was checked
Mocked: a stand-in for Photon that answers in the shape of its documentation, read by the real SDK, the real ledger, channel and notifier
(`photon-confirmation.test.ts`, `photon-delivery.test.ts`, `public-line-load.test.ts`, `imessage-line-view.test.ts`). Each cause has a
test that failed before; the second copy was also tested by breaking its code in 49 ways, each noticed, and at random: in 5,000 made-up
worlds (Photon loses texts and answers late, wrongly or not at all, IMPEX is killed in the middle of requests, he reads and writes at any
time) no text stood twice and none vanished without a word; `photon-lost-texts-random.test.ts` repeats 40 of them in every run. Live on the server since
2026-12-24 22:40Z: the look-ups and Photon's reasons (the numbers above). Not live: the new notices, and taking a text back.

## Limits
- **Whether Photon takes a lost text back is not known.** Its documentation (read 2026-12-25) promises it for both kinds of line within two
  minutes. If it refuses, all stays as before and the log says `photon_take_back_failed` with the status. To see after the deploy: the log's
  `photon_sent_again`, and `SELECT state, COUNT(*) FROM photon_outbox WHERE again = 'second' GROUP BY state`.
- The chat shows a line that a message was unsent. If most unconfirmed texts did arrive after all, that is one line in six texts, and no text
  is lost by it. On iOS 15, macOS 12 and older Apple leaves the first copy where it is, so there the text stands twice.
- A text of a longer reply that goes out again stands after the parts that arrived.
- If Photon says "dispatched" for ever, IMPEX cannot know more than that.
- That the words "no iMessage delivery notices" load the right tool is tested; what a live free model does with them is not.
