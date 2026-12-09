# ADR-0172: Feedback collector: wishes people text IMPEX reach the owner

2026-12-09. Status proposed. Builds on ADR-0170 (public abilities), ADR-0171 (native email) and ADR-0096. Mocked tests only (scripted provider, recording
mailer, temp folders); nothing was sent by email and no live phone or Gmail test has run.

## Context

People on the public line (iMessage, web) say what they wish IMPEX could do ("it would be great if...", "IMPEX should...").
Nobody collected it, and the owner learned nothing. The owner asked for this to be automatic and to arrive as an email from IMPEX.

## Decision

1. **Detection costs nothing** (`feedback.ts`, `detectWish`). Rules over the user's own message, sentence by sentence. A clear
   wish ("feature request", "IMPEX should add...", "I wish you could...") is recorded by the platform before the model is asked.
   A vague one ("can you add...", "it would be great if...") only adds one fixed sentence to that turn's system prompt; the model
   that is answering anyway may call the declared ability `submit_feedback` (permission `feedback.submit`, 10 a day). There is no
   extra model call per message. Plain tasks ("add 2 and 3", "add a reminder") are excluded.
2. **What is kept**: one cleaned sentence (`feedback-text.ts`: phone numbers, emails, links, long tokens, invisible and bidi
   characters masked, 280 characters), the time, a vote count, a one-way label of the account (`u-` + 8 hex of an HMAC under the
   account key). Never a phone number, an address, an account id or the conversation. Text is a stranger's: stored and mailed
   as a quoted plain line, never acted on. After web text, a picture or a file was read in the turn, the tool accepts only
   wording that is the user's own (a page cannot plant a wish). A deleted account's votes go; its wish stays as anonymous text.
3. **Dedupe and limits**: a similar wish (stemmed word overlap) becomes a vote on the existing item; the same account saying it
   again is "already passed" and costs no allowance. Three new wishes per account per UTC day, 100 overall.
4. **Email**: the public service has no mail credentials. `Feedback.flush` hands a `Digest` to a `FeedbackMailer`; the shipped
   mailer is a spool (`spoolMailer`) that writes a small JSON file into a folder. `npm run feedback:mail`
   (`src/cli/feedback-mail.ts`) runs on the owner's side, validates each file against a strict schema, cleans the text again,
   and sends one email per file from the owner's own Gmail to `IMPEX_FEEDBACK_EMAIL` (a file cannot name a recipient), at most
   2 per run and 6 per day, leaving a file in place when the send failed. Schedule (`IMPEX_PUBLIC_FEEDBACK_DIGEST`): default
   `first-then-daily` mails the first wish of the UTC day at once and the rest as one digest after 00:00 UTC; `daily` only the
   digest; `each` one per new wish. `IMPEX_PUBLIC_FEEDBACK_MAX_EMAILS` (default 3, max 24) caps every mode. A failed send is
   retried after 10 minutes, never doubled.
5. **Reply to the person** is fixed text: "Passed to Michael. No promise it gets built, but he reads these."
6. **Swapping the transport**: implement `FeedbackMailer.deliver(digest)` with the native IMPEX email system (render with
   `renderDigest`, send to the owner's address, return true when accepted) and pass it as `feedbackFromEnv(env, dir, mailer)`
   or `createPlatform({ feedback: { mailer } })`. Nothing else changes; the spool and `feedback:mail` can then go.

## Consequences

- The detection is English-only and rule-based: it misses wishes phrased otherwise (the model hint catches some). E-279.
- The owner's Gmail inbox receives these emails; the mail carries IMPEX's own header, so the owner-side email watcher never reads
  it as a command, and its body says in words that it is text from strangers.
- Off until `IMPEX_PUBLIC_FEEDBACK=1`. The off-git pilot must call `feedbackFromEnv` and `platform.feedback?.start()`.
