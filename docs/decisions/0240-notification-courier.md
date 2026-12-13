# ADR-0240: The notification courier

2026-12-13. Status proposed. Owner directive "Next-generation autonomous intelligence", section 5.

## Decision
Every outbound message already went through `src/notify/notifier.ts`. What was missing was a record of what happened to
it and rules about how often. `src/notify/courier.ts` sits inside the notifier: a message has a **category** (mission,
problem, resolved, opportunity, deadline, monitor, approval, progress, summary, reminder, message) and a **priority**
(urgent, high, normal, low); the courier then
- drops an exact repeat inside its window (urgent 15 min, a chat message 30 min, everything else 6 h; a reminder is never a repeat);
- applies his preference per category (`on`, `digest`, `off`; set by his words through `notification_preferences`), except
  approvals, reminders and summaries, which cannot be switched off, digested or rate-limited;
- limits pushes to `IMPEX_NOTIFY_RATE` an hour (default 8; high gets double, urgent is exempt);
- holds low or deferrable texts during quiet hours (ADR-0223 stays the window; the courier records the hold);
- keeps every message in `data/notify-history.json` (redacted, clipped, which channels, what each said, attempts) and **retries**
  one that no phone channel took on 1, 5, 15, 60, 240 minutes with one timer (no polling), then marks it failed. An approval
  question is not retried (a stale question is worse than none);
- sends a daily and a weekly summary at the times he set (`IMPEX_DAILY_SUMMARY`, `IMPEX_WEEKLY_SUMMARY`), built from the
  history, and nothing when there is nothing to say;
- ties a short reply ("Continue.", "Fix it.", "Show me.") to the mission of the latest unanswered notification (48 h,
  across channels, from the shared history) as a note to the model; it never acts by itself.
Each entry has a stable id passed to the channel as `key`; the Photon channel uses it as the outbox origin, so its own ledger
makes a retry after a lost acknowledgement not send twice.

## Limits (honest)
The short-reply note carries only the mission id: the notification's own text, often model-written, is never put into his words
or the prompt. At-least-once. Exactly-once only on a channel with its own ledger (Photon). "Accepted" is not "read": Photon's later
confirmation does not call the courier back yet. A retry ignores quiet hours (a deferrable text that failed at night is pushed on its retry); a channel named "webpush" counts
as reaching him. A retry pass skips an entry already being resent. Mocked tests and real SIGKILL tests; not live on a phone.
