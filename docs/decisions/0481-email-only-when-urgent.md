# ADR-0481: IMPEX emails its owner only what is urgent

Status: accepted (2026-12-29, owner: "Get IMPEX to stop emailing me unless it's urgent"). Builds on ADR-0020, ADR-0098 and ADR-0240. E-2640.

## Context
The notifier sends to the first phone channel that takes a message. His own iMessage line was switched off on 2026-12-26, so on the server mail
could become the first one: results of scheduled tasks and goals, questions, restart notices, health notes, news about new mail.

## Decision
1. The mail channel takes only messages marked urgent (`Channel.urgentOnly`). The rest go to the other channels and always to the IMPEX window; a
   message mail did not take has not failed and is not tried again there.
2. Results of scheduled tasks are no longer mailed. A question of a background task waits in the window (10 minutes, as before) and a phone
   notification says so. News of a goal, a problem, a summary or a restart is not urgent. A result he asked for by Siri goes to the phone only.
3. Two things that are not alarms are mailed: a one-time reminder that no phone channel took, because it cannot be told later, and the one-time news
   about his free Oracle server, which he waits for.
4. `email_send` to himself alone is refused in a repeating task that he ordered before this wish; the task's reply reaches him in IMPEX. A task he
   orders later may mail him: the newer word counts. Answers to a mail he wrote, and mail he orders in a conversation, are untouched.
5. The wish is `data/email-wish.json` (`src/notify/by-email.ts`), "urgent" from the first start on. "Email me everything again" in his own message
   changes it (`notification_preferences`, `email`); an unattended run cannot.
6. Where mail is the only way IMPEX runs (no window, no Telegram), it goes on as before: otherwise nothing would reach him.

## Known limits
- A model that works in the background decides what it calls urgent (`notify_michael`); its description says that this emails him.
- A background goal may still mail him one result when he ordered exactly that; only repeating tasks are held.
- With no phone notification switched on, what is not urgent is seen only in the IMPEX window.
- The feedback digests (`npm run feedback:mail`) wait in their folder.
