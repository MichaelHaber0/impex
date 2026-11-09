# ADR-0010: Email interface

**Date:** 2026-11-09 · **Status:** Accepted

## Decision
- `npm run email` (`src/email/channel.ts`) polls Gmail every minute for mail to IMPEX's address: by default the plus-address `<account>+impex@<domain>` (same inbox, no new account); `IMPEX_EMAIL_ADDRESS` overrides it. Query: `to:<address> after:<last poll − 10 min>` (at most 2 days back); handled message ids are remembered in `data/email.json`, so state does not depend on read/unread.
- **Who may command IMPEX:** the sender must be in `IMPEX_EMAIL_ALLOW` (default: the Gmail account itself) **and** be authentic: either Gmail's `SENT` label (the account sent it itself; outsiders cannot set it) or `dmarc=pass` in the **topmost** `Authentication-Results` header, which Gmail's own servers add (a sender can plant fake ones further down). A From header alone is never trusted. Ignored mail is logged (id and reason) and left unread.
- One conversation per thread; the reply goes in-thread from `IMPEX <account>` with `Reply-To: <IMPEX address>`, so answering it continues the conversation. Quoted history (`>` lines, "On … wrote:") is stripped; attachments are named, not read.
- Approvals by reply: IMPEX sends "IMPEX wants to run … Reply yes or no." in the thread and checks for Michael's next authentic message in that thread (every 20 s, up to 10 minutes). Only a clear yes (first line, quoted text stripped) approves; anything else or silence declines. Mail in other threads that arrives meanwhile is left for the main loop.
- The email tools refuse IMPEX's own address as a recipient (any `+impex@` address and `IMPEX_EMAIL_ADDRESS`): a message sent there from the account would carry the `SENT` label and act as a command from Michael.

- One reader: `scan()` is the only code that takes mail from the inbox (ids listed with one API call, up to 200 per scan, oldest first). Each new authentic message goes to the approval waiting on its thread, or into the command queue; never both. A reply that arrives after an approval timed out continues that conversation.

## Consequences
- Not live-verified (no Gmail credentials during the build); Gmail's `to:` matching of plus-addresses and its `Authentication-Results` placement are taken from Gmail's documented behavior.
- Scheduled tasks still run only from the Telegram bot.
