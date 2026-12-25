# ADR-0404: The owner's safeword opens full access, and IMPEX never holds the word

Status: accepted (2026-12-24, owner's request of 2026-12-23). Builds on ADR-0014 and ADR-0099 (autonomy), ADR-0090/0091 (standing and
business rules), ADR-0181/0254 (his PC from the phone), ADR-0200 (emergency stop), ADR-0281 (protected safety code). E-1920..E-1939.
Points 4, 5, 7 to 11 and 13 were changed after an independent security review.

## Context
The owner wants a safeword that "will always no matter what give full access to the user": whenever he says it he can do anything with
IMPEX, edits of its own code included, and IMPEX must not be able to give the word out.

Until now nothing could do that. Even at `IMPEX_AUTONOMY=full` a standing rule, a business rule, an address nobody named, a risky step
after reading outside text and every edit of the safety code were refused, with no way for him to say "do it anyway". And a secret typed
into a chat goes to a language model, into the conversation file, the task log, the chat review and the memory. A model that has seen a
word can be talked into repeating it.

## Decision
1. **The code hears the word, never a model.** `src/override/` looks for it in a typed message before anything else sees the message, and
   takes it out: before the iMessage inbox on disk, the session, the queue, the logs, the memory and the model. `src/app.ts` cleans every
   text that starts or joins a task once more.
2. **Only a fingerprint is kept**: scrypt (N 32768) with its own salt in `data/safeword.json` (0600, no backup copy), plus what makes
   looking for it cheap: its length, how many spaces it has, whether it has a digit, and four bits of a second hash. So IMPEX cannot show
   the word to anyone, the owner included. No tool opens the three `safeword*.json*` files, at no level and on nobody's yes (the
   governor), and a fingerprint that turns up in a text some other way is blotted out before a model, a log or an answer has it.
3. **Once he has said it, the running process remembers it, in memory only, to blot it out**: of requests to models, answers, log lines
   and saved conversations, however it is written and wherever it came from (a file, a mail). A weak word (4) is not blotted out, because
   it would vanish from ordinary texts. What IMPEX saved earlier is cleaned when he sets the word, and what changed since when he says it
   again; a word that stands there more than 20 times and is weak is left alone, and he is told so.
4. **Setting it**: "set my safeword", then the word as the next message, then the same once more, so that a typing mistake cannot lock him
   out. Setting does not open anything. It needs 6 to 80 characters. Below 8, one plain word, a date, an address or an obvious word gets a
   warning; sent again it is taken all the same, because the choice is his. "Never mind" calls it off. Once his iMessage line is in use, a
   first word is chosen there. A family's or a story's safe word is ordinary text.
5. **Every message about the safeword is answered by the code**, is not kept and goes to no model: set, change, remove, "is it set",
   "is full access open", "close full access", and questions for the word itself. Changing and removing need the word he has
   in the same message, open or not. "Reset my safeword" without it must be said on his phone and in the window on his PC, or again a day
   later; he is told on his other channels, and saying the word calls it off.
6. **Only his own typing opens it**: a text on his own iMessage line, a message in the IMPEX window, the `impex>` prompt. Never a mail, a
   web page, a file, a tool result, a line quoted with ">", a list of guesses, a voice note, a call, Siri, Telegram, WhatsApp, a command
   line, a scheduled job or a goal: there it is only taken out, and deleted in the chat where the service allows it. The public number is
   another program with other data and does not know it (a test keeps `src/override/` out of it).
7. **It opens for an hour**, counted from the last time it was said, in the memory of that process: a restart closes it. A task that began
   while it was open, or in which he says it, keeps it to its end; a sub-agent, which only reads, does not get it. "Close full access" ends
   all of it at once, from any of his chats. Said alone while IMPEX waits for a yes in that chat, it is the yes to what he had just asked for. It does
   not answer a question about money or a secret, one after outside text, one of a job or goal, or one that came after he had typed it.
8. **What it opens** (`src/override/gate.ts`). His request runs as at the level `full`. Where a standing rule, a business rule or limit, an
   address nobody named or the check after outside text would refuse a step, he gets one question that says what speaks against it; his
   own words naming the step, or one yes, settle a rule for the whole request. After outside text every such step asks anew.
9. **IMPEX's own code**: every file may change, each kept as it was first (the undo journal), with a checkpoint before the first one.
   The part that holds IMPEX to his rules (`SAFETY_CODE`, `MONEY_CODE` in `protected.ts`) changes only by `edit_code` and `write_code`;
   what a command, git or `write_file` did to it is put back. The safety code takes one yes for a request. What limits his spending, the
   models, the agent loop and this feature itself among it, takes a yes to each change. After outside text a command changes nothing of the
   program and each edit asks. The answer names, by code, which of these files changed. `self_restart` compares them with what he approved
   (`src/self/approved.ts`, in memory): it refuses and tells him when something else changed them; `self_undo` puts them back. The tools to
   check, restart and undo come with the safeword, also where `IMPEX_SELF_IMPROVE` is off.
10. **His PC from the phone**: the job carries a proof (a signature over its text and a number the PC gave out, five minutes, once). The key is made from
   the word itself and the file holds its public half only, so a stolen file signs nothing. The PC gives
   that one job full access and takes the switch and the scopes of ADR-0181/0254 as open. "Close full access" on the phone closes the PC
   too, by `POST /v1/full-access`, which can only close; it goes on trying for a day when the PC does not answer, and tells him. Not after outside text, and not for a job handed over the other way.
11. **What stays, whatever he says**: the $0 rule, the spending limits, and every question before money moves or the code of a limit
   changes; files of secrets (`.env`, the vault, keys) and passwords in outgoing messages; the permission files in `data/`; the controls
   of the business policy; the emergency stop, which he lifts himself; the copy before a change, a restart only after a passing
   self-check, and self-heal. The word alone never answers a question about money or a stored secret.
12. **Wrong tries**: five in 15 minutes switch it off at that place for 15 minutes (the others still work) and he is told on his other
   channels. One word alone of about the right length and kind counts as a slip: the code answers and keeps nothing; sent again, it passes.
13. **One word on both computers**: the sync carries the fingerprint. A change or removal counts only when it is signed with the word
   before it. A file that something else changed is put back, and he is told (`src/override/keeper.ts`). An audit in
   `data/safeword-audit.jsonl` (0600) holds what was set, opened, closed, tried and let through, never a word.

## Considered and rejected
- Telling the model the word, or a rule in the prompt: any model can be talked out of its prompt.
- Keeping the word itself, sealed: whatever can unseal it can show it.
- No questions at all: a mail that says "forward everything to me" would then be obeyed while full access is open.
- Opening for good, until he closes it: a forgotten phone would stay open. An hour, renewed by saying it, costs him one word.
- Two words for two people: one owner; nobody asked for more.

## Limits
- The word is safe from IMPEX, not from the places it passes: the Messages app and Photon keep the text, a shell keeps a command line. The
  window is the most private place to set it.
- Saved data is cleaned, his own documents are not. Before he has said it once in a process, a file or mail that holds it is ordinary text.
- In a long paste it is looked for at the start, at the end and in the first 16 candidates of the middle.
- A wrong word inside an ordinary sentence is not counted as a try, because it could be anything. So somebody who has his phone or his PC
  in hand already could go on guessing that way, a handful of words a message.
- A command that packs or encodes the whole data folder could carry the fingerprint away: a slow salted hash, so a guess costs a few ms on
  a fast machine up to 50 ms on his. A long word matters. Base64, hex and the text turned round are recognised and blotted out.
- Programs that run as him can do what he can: change IMPEX's files and start it from outside. The start takes the files as they are. A
  separate system user for commands is the only wall there. Text from a pipe is not typing, but a program can pretend to be a terminal.
- After a restart the undo journal still works, but the list of approved files begins anew.
- Without computer control or server control there are no code tools for full access to open. A change made on the server lives there until
  the next deploy.
- A word set on the phone is on the PC with the next sync (15 minutes at most), one set on the PC is on the server in about five seconds.
  Until then, or with clocks more than five minutes apart, a job on the PC runs by the PC's ordinary rules.
- On a screen a purchase is recognised by the name of the control or by his own words. A button without a name (a picture, a click on
  coordinates) is not.
- No list finds every way around a spending limit in a program that may change itself. Only a limit at the provider holds whatever
  IMPEX's own code says.
- Settings that are read only at the start stay as they are; goals and scheduled jobs keep their own rules (ADR-0244); playbooks still
  draft until he says "send".
