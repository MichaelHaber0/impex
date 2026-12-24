# ADR-0383: A text is followed to Photon's last word, and IMPEX says no more than it knows

Status: accepted (2026-12-23); decisions 3 and 4 narrowed on 2026-12-24 after the first live numbers (E-1638). Builds on ADR-0145 (the ledger), ADR-0185 (chat review), ADR-0240 (notifications) and ADR-0305 (public
line); replaces the ten-minute rule of E-356. Issues E-1305, E-1630..E-1638.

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

**First live numbers** (server, 2026-12-24 22:42Z, two minutes after the update; states, times and codes only): 217 parts since 2026-12-10,
180 confirmed, 37 not (17%), none failed. For 25 of them Photon's last word is `accepted` with `delivery_confirmation_timed_out`: it passed
the text on and no receipt came in time. 12 stay `dispatched` without a reason, none of them newer than 2026-12-17. So on a line that works
about one text in six ends like this, and a notice about each would come nearly every day.

## Decision
1. **Photon is asked until its last word**: delivered, read, failed, or that it cannot confirm this text at all
   (`delivery_confirmation_unavailable`, `delivery_confirmation_not_applicable`). Every 30 seconds at first, then ever more rarely: a text
   is due again after a third of the time since Photon's last news about it. That is 7 questions in ten minutes and about 30 in the 30
   days the ledger keeps a text, at most 60 in one round. Look-ups cost nothing. One without an answer ends the round and is logged once
   per outage.
2. **The reason stays with the state it came with**, in one spelling, read by one function on both lines (`photonResult`).
   `imessage_status` names the reasons and says that "dispatched" and "accepted" may well have arrived.
3. **A notice says what is known, and comes only when a text may never have gone out.** A failed text "did not reach you", told at once (at
   most one notice an hour). "I don't know if this text reached you" is for a text Photon never took, or does not know itself whether it
   sent (`message_submission_unknown`): with the time and the first words, after an hour, when a later text did arrive (before that the
   phone may be off), each text once, at most one notice a day, never about a notice. It is a kind of its own, `delivery`, in
   `notification_preferences`, and names the words that switch it off. Failed texts are a `problem` and stay on. A text that Photon passed
   on without a confirmation makes no notice when a later one arrived (E-1638): `imessage_status` counts it, with Photon's reason.
4. **A notice goes where it can arrive.** By a text on the line when a later text did arrive there. Otherwise through his other channels,
   if there are any: at once for a failed text, and for all others when none of at least two replies has arrived for six hours: then the line
   may be down, and what Photon passed on since is named as well. Without another channel a failed text is told on the line all the same
   (the IMPEX window lists it too), and a line that may be down is not told.
5. **Nothing is sent again.** Nobody knows that these texts were lost, and a second copy of a text that did arrive is worse than a
   question. Only a send without a clear outcome is repeated, with the same Idempotency-Key, for which Photon gives the first message back.

## Not done on purpose
- Delivery events by webhook (`message.delivered`, `message.accepted`): they need a changed subscription at Photon and tell nothing a free
  look-up does not.
- A notice to people on the public line whose answer was given up (E-1637, open).

## How it was checked
Mocked: a stand-in for Photon that answers in the shape of its documentation, read by the real SDK, the real ledger, channel and notifier
(`photon-confirmation.test.ts`, `photon-delivery.test.ts`, `public-line-load.test.ts`, `imessage-line-view.test.ts`). Each cause has a
test that failed before. Live on the server since 2026-12-24 22:40Z: the look-ups and Photon's reasons (the numbers above). No notice of
the new kind has been seen live.

## Limits
- Whether an unconfirmed text is on the phone can only be seen there; the owner was asked on 2026-12-24. Apple keeps a message for a phone
  that is offline for up to 30 days, so it most likely arrives, maybe late. If the owner finds such texts missing, decision 3 is wrong and
  they need a second way instead of a notice.
- If Photon says "dispatched" for ever, IMPEX cannot know more than that.
- That the words "no iMessage delivery notices" load the right tool is tested; what a live free model does with them is not.
