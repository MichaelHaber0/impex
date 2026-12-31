# ADR-0519: App reminders reach the owner's phone as iMessages, through his verified chat on the IMPEX number

Date: 2026-12-31. Status: accepted and built; no phone has received one yet (E-2881). Extends ADR-0020 (notifier), ADR-0240 (courier),
ADR-0283 (public line), ADR-0457 (a computer tied to a chat by a code).

## Context
The owner asked (2026-12-31) that a reminder set in the IMPEX app arrives as a real iMessage on his own phone number, with his number
linked and verified, honest delivery states, no duplicates, replies understood, and his own Apple account as the sender.

What exists: the scheduler (`src/scheduler/`) already understands, saves, repeats and retries reminders and survives restarts; the
notifier and courier already carry a key per message and a state per channel; the IMPEX iMessage number (Photon, `src/public/`)
already sends real iMessages with an outbox that never sends the same key twice. His private number was switched off for good on
2026-12-26 at his word and is not coming back.

What does not exist: a way to send from his own Apple account. Apple offers no API for that. It needs a Mac that is always on,
signed in to his Apple account, with Messages open and a bridge program on it. No such Mac is known; the server is Linux, his PC
is Windows, and neither can send as him. Nothing here pretends otherwise.

## Decision
1. **The sender is the IMPEX iMessage number; the destination is his verified phone.** The two are kept apart everywhere: the
   settings tile says "Sends as: the IMPEX iMessage number" and shows the linked number masked.
2. **Linking is an iMessage challenge.** He enters his number in the app (`normalizePhone`: digits only, country code, US shape
   checked). The app registers at the line (`/call/link/register`: a random name and a 256-bit key, stored hashed there) and asks
   for a code for that number. He texts `link 1234 5678` from that phone to his IMPEX chat. The line ties the app to the chat that
   texted it only when that chat's own number is the entered one (`ownsPhone`). A text arriving from the number proves both
   that the phone is his and that it does iMessage with the line. Codes last 15 minutes and work once; five wrong ones lock for 15.
3. **The app can only ever send into that one chat.** `/call/link/send` takes no destination; the chat is the one tied to the
   caller's key. 60 texts an hour, 300 a day, 2,000 characters. A browser page is refused (any `Origin`). `unlink my app` from the
   phone, STOP, or Disconnect in the app ends it; the app then forgets the number.
4. **No second reminder engine.** `src/notify/imessage-link.ts` is one more notifier channel (`imessage`, first in order). The
   scheduler, courier, inbox and the other channels are unchanged.
5. **One key per message, end to end.** The courier's entry id is the key; the line names the send `app:<app>:<key>`, and its
   outbox derives Photon's idempotency key from that name and the words. A timeout, a retry or a restart repeats the same send and
   Photon answers with the first one.
6. **A text the line could not take is kept.** The channel writes it to `data/imessage-link.json` and tries again after 1, 2, 5,
   15, 30 and then every 60 minutes for a day, with the same key and the same words. Meanwhile the send counts as failed for the
   notifier, so the next channel (browser push, ntfy) is told at once. After a day it is given up and the IMPEX window says so.
7. **States are what was seen.** `retry`, `accepted_by_line` (written to the line's outbox), `sent_to_apple` (Photon answered
   dispatched or accepted), `delivered` and `read` (only when Photon reported them; asked after 30 s, 2, 10 and 60 minutes),
   `failed`, `gave_up`. The courier's record of the channel moves from accepted to delivered only then.
8. **Two-way is the phone's choice.** `use my app` in the chat hands his texts to his own app while it is running (it waits at
   `/call/link/wait`); `use IMPEX here` hands them back. The app answers through the chat hub, like Telegram. Texts wait in memory
   for at most three minutes and are never written down on the line. STOP, help-line texts and words about his account on the
   line never go to the app. His safeword opens nothing over this way.
9. **At rest:** the app's key at the line and his number are sealed with the computer's own sealer where one exists (Windows DPAPI;
   the server's key file when `IMPEX_VAULT_REMEMBER=file`), otherwise they sit in a file only the account can read (mode 600), as
   `push.json` does. Not the vault: that is locked after every restart, and a reminder must go out with nobody there.
   **Limit, said plainly (E-2890):** only Windows encrypts them (DPAPI, bound to the Windows account). On a Mac, on Linux and on
   the server they are protected by the file's rights alone: whoever gets into that account can read the number and use the
   link to text that one chat. The key opens nothing else, and "unlink my app" from the phone ends it.
10. `IMPEX_IMESSAGE_URL` (default the IMPEX line; `off` switches the whole thing off). The server's egress list names the host.

## Consequences
- Works for every person with the app and a chat on the IMPEX number, not only the owner.
- The phone must have texted the IMPEX number before (a shared Photon line cannot text first), and must stay an active chat.
- When iMessage fails and another channel is set up, a late iMessage can follow a push of the same reminder. Chosen over silence.
- With "use my app" on, whoever controls the line service or his phone number at Photon can put words to his app as him. Approvals and the
  autonomy setting still stand, his safeword opens nothing there, and it is off until he texts the words. The same trust his private number had.
- A Mac bridge for his own Apple account would be a second sender behind the same channel interface. Not built: no Mac.

## Rejected
- Twilio or any SMS gateway: paid, and not iMessage.
- Reconnecting the private number: switched off at his word.
- Putting the Photon key of the line into the app: every app could then text anybody.

## After the independent review (2026-12-31, E-2884..E-2889)
- An app's words never start the iPhone shortcut: the line hides those words in everything an app sends (as it does in a model's reply).
- A text for the app that the app did not take within 40 seconds is not dropped: the person is told once in the chat, and the
  line answers again until the app asks again. Texts handed over to a connection that broke wait again.
- A text taken first and reported failed later is said in the window. One the line never confirmed as sent becomes
  "not confirmed" after four checks (about 70 minutes) and is said once; it is never counted as sent.
- More than 50 waiting texts: the oldest is given up and said, not pushed out silently.
- An answer of the app (two-way) made while the line is away waits like a reminder and goes out once under the same key.
- Known limit: a text handed to the app's connection just before the app dies is lost with it; the line cannot see that.
