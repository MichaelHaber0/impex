# ADR-0283: The public iMessage line lives in git, and its abuse paths are closed

Status: accepted (2026-12-16). Implements plan item 4 of 2026-12-16 (E-213, E-214, E-450, E-451, E-452).

## Context
The owner calls the public iMessage line the main product. Its seat and pairing code (ADR-0112's pilot, `src/public/imessage.ts`
and its wiring) ran on the server from a folder that is in no branch (E-213), so it had no review, tests or CI and a redeploy from
git would lose it. Four audit findings were open on the same line: one model's 429 took its whole provider down (E-214), the text
a person replied to counted as their own words (E-450), rate limits shared one address without the proxy setting and strangers
could hold an email's reset codes (E-451), and deleting an account left its iMessage rows (E-452).

## Decision
1. **The line is in git.** `src/public/imessage.ts` (seats as Photon shared-line assignments, Start IMPEX, the one-time phrase,
   pairing into a channel-only account, STOP/HELP, release with evidence, sealed outbox), `src/public/sqlite-tx.ts` (nestable
   transactions), `Accounts.createChannelAccount`, `JobQueue.claim(kinds)` and `status`, the landing page script, and the
   webhook and Start routes in `server.ts` are taken from the PC's local pilot tree (branch `pilot`, 14826fe). The new
   `src/public/imessage-line.ts` joins that module to the conversation layer (`imessage-os.ts`) and the platform; `index.ts`
   starts it only when `IMPEX_PUBLIC_IMESSAGE` is `operator` or `public` (default `off`). Settings keep the pilot's names.
2. **A model's own 429 rests that model only** (`Outcome "rested"` in `model-gate.ts`): it is charged like a failure but does
   not count towards the provider's circuit breaker. Real provider failures still open it after three in a row.
3. **A quote is context, never the user's words.** The conversation layer passes an inline reply's quoted message as
   `quoted`; `PlatformChat.turn` shows it to the model in front of the user's words and uses only the user's words for
   memory, reminders, recipients, approvals, feedback and the stored message.
4. **Limits see real clients or nothing.** A request a proxy forwarded while `IMPEX_PUBLIC_TRUST_PROXY` is off is refused
   (503, logged once) and the service warns at start. A browser that signed in to an email before is counted on its own key
   for password-reset codes, so strangers cannot hold the owner's codes; the per-email day cap still bounds email bombing.
   The conversation layer caps inbound messages per sender (15 a minute, 150 an hour) and for the line (120 a minute) before
   any account lookup; a known chat gets one note an hour.
5. **Deletion reaches the line.** The web app's account deletion calls `platform.hooks.accountDeleted`, which the line sets
   to the conversation layer's `forget` (route, inbox, outbox, card rows). STOP already released the seat and deleted the
   channel account.

## Limits
- Parity with the running server folder (`/opt/impex-imessage-pilot-14826fe-main-0cbd3cd`, read-only snapshot 2026-12-16):
  its 14 pilot-only files match the PC copy byte for byte, and every line they add to main is in this change, moved
  (index.ts wiring now in `imessage-line.ts`) or reworded (comments, registry text). Two differences on purpose: the contact
  card names `IMPEX_PUBLIC_LANDING_ORIGIN` (else `IMPEX_PUBLIC_ORIGIN`) instead of a fixed `https://theimpex.duckdns.org`, and
  an inline reply's quote now travels as `quoted` (E-450). The server's older copies of other files (OVH note, app.css) are
  behind main, not pilot changes.
- Everything is mocked (stub Photon, stub model). No phone, no live Photon project, no deploy.
- A person who forgot their password on a browser that never signed in can still be held for up to a day by a stranger who
  used up that email's ten daily codes (E-931). Inbound caps are in memory and reset on restart (E-932).
- The owner's own iMessage line (`src/photon/channel.ts`) still puts the quote in front of the owner's words (E-930).
