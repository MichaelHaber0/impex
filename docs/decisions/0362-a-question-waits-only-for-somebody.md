# ADR-0362: A question to the owner waits only while somebody can answer it

Status: accepted (2026-12-23). E-1407, E-1410.

## Context
`ask_michael` waited 15 minutes whether or not anybody could see the question. An unattended website task lost 900 s that way, and
the free models' hour with it. A question from an iMessage or Telegram task was only shown in the window; the owner's reply in the
chat started a second task instead of answering.

## Decision
- A task says how it can ask (`HandleOptions.ask`, `canAsk`). Chats ask in the chat, and the next message there is the answer; the
  terminal asks in the terminal; the window shows its pop-up as before. The first answer counts and closes the other.
- "Nobody can answer now" comes at once, with what to do instead (choose, go on, mark what only the owner knows as an example, say so
  at the end), when the task was started without a way to ask, when no window is open (none seen for 90 s) and no phone channel took
  the message, or when the owner already left a question of the same task unanswered.
- What counts as the answer is what the owner wrote after the question was shown. A command (`/stop`, `/halt`) ends the wait and is no
  answer. Asked for a moment ("give me an hour"), the question waits longer. A file is an answer: the task gets its place. A "yes"
  written before the question reached the phone does not answer it, and "no" to "press Done" is told as not done. A question that
  could not be sent is not waited for.

## Limits
- With a window open and nobody in front of it, the first question still waits its 15 minutes; the second does not.
- Approvals of the governor are not questions: they keep their own channel, their own ten minutes, and "no answer" stays a no.
