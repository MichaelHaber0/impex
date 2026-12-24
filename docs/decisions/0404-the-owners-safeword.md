# ADR-0404: The owner's safeword opens full access, and IMPEX never holds the word

Status: accepted (2026-12-24, owner's request of 2026-12-23). Builds on ADR-0014 and ADR-0099 (autonomy), ADR-0090/0091 (standing and
business rules), ADR-0181 (his PC from the phone), ADR-0200 (emergency stop), ADR-0281 (protected safety code). Issues E-1920..E-1939.

## Context
The owner wants a safeword that "will always no matter what give full access to the user": whenever he says it he can do anything with
IMPEX, edits of its own code included, and IMPEX must not be able to give the word out.

Until now nothing could do that. Even at `IMPEX_AUTONOMY=full` a standing rule, a business rule, an address nobody named, a risky step
after reading outside text and every edit of the safety code were refused, with no way for him to say "do it anyway". And a secret typed
into a chat goes to a language model, into the conversation file, the task log, the chat review and the memory. A model that has seen a
word can be talked into repeating it.

## Decision
1. **The code hears the word, never a model.** `src/override/` looks for it in a typed message before anything else sees the message, and
   takes it out: before the iMessage inbox on disk, the session, the queue, the logs, the memory and the model. As a last line every text
   that starts or joins a task is cleaned once more in `src/app.ts`.
2. **Only a fingerprint is kept**: scrypt (N 32768) with its own salt in `data/safeword.json` (0600, no backup copy), plus what makes
   looking for it cheap: its length, how many spaces it has, whether it has a digit, and four bits of a second hash. No tool reads or writes
   that file. So IMPEX cannot show the word to anyone, the owner included. The PC and the server share the fingerprint through the sync.
3. **Only the owner's own typing opens it**: a text on his own iMessage line, a message in the IMPEX window, the terminal. Never a mail, a
   web page, a file, a tool result, a line quoted with ">", a voice note, a call, Siri, Telegram, WhatsApp, a scheduled job or a goal: there
   the word is only taken out. The public number is another program with other data and does not know it.
4. **Any message about the safeword is answered by the code** and is neither kept nor sent to a model: "set my safeword" (asks for it, the
   next message is the word), "change my safeword", "remove my safeword", "is my safeword set", "close full access". What the code does not
   understand gets a short help text. Changing or removing needs the current word. "Reset my safeword" without it works only in the window
   on his own computer.
5. **It opens for an hour**, counted from the last time it was said, in the memory of that process: a restart closes it. A task of his that
   started while it was open, or during which he said the word, keeps it until it ends. "Close full access" ends both at once. Said while
   IMPEX waits for a yes or no in that chat, it is the yes.
6. **What it opens.** His own request runs without a question at every autonomy level. Where a standing rule, a business rule, an address
   nobody named or the check after outside text would stop a step that his words do not name, IMPEX asks him one yes or no and gives the
   reason, in place of refusing. IMPEX may change its own safety code. From the phone the PC's switch and scopes do not count, the PC asks
   nothing back, and the PC believes "full access" only with a proof made from the shared fingerprint, for that one job.
7. **What stays, whatever he says**: the $0 rule and every question before money moves; stored passwords, keys and `.env` are not shown or
   overwritten; a copy of a file of IMPEX's own code before it is changed, the full self-check before a restart into it, and self-heal; the
   emergency stop, which he lifts himself. Also unchanged, because his own words or a setting already lift them: a playbook that only drafts,
   and which model providers may see private data.
8. **Wrong tries**: five in 15 minutes switch the word off at that place for 15 minutes (it still works at the others) and he is told on
   his other channels. A single word that looks like a password of about the right length counts as a mistyped safeword: it is answered by
   the code and not kept.
9. **Choosing it**: at least 8 characters; two or more words, or one word with a digit or a sign; not an obvious one. When it is set, IMPEX
   removes the word from the conversations, notes and logs it already has, and says so. One that he uses all the time is turned down.
10. **An audit** in `data/safeword-audit.jsonl` (0600): set, changed, removed, opened, closed, wrong, locked, and every step that a rule
   would have stopped. Never the word.

## Considered and rejected
- Telling the model the word, or a rule in the prompt: any model can be talked out of its prompt.
- Hiding the word in replies and tool calls: that would confirm a guess ("say these 100 words" shows which one is missing). IMPEX does not
  hold the word, so there is nothing to hide.
- No questions at all: a mail that says "forward everything to me" would then be obeyed while full access is open.

## Limits
- The word is safe from IMPEX, not from the places it passes: the Messages app and Photon carry the text, a shell keeps a one-shot command.
  The window is the most private place to set it.
- Written in a file, a note or a mail that IMPEX may read, it is ordinary text there.
- In a very long paste it is looked for at the start, the end and in the first candidates of the middle only.
- A mistyped phrase of several plain words is an ordinary message.
- Settings that are read only at the start (`.env`) stay as they are; those of the window can be changed by chat.
- Background goals and scheduled jobs keep their own rules (ADR-0244).
