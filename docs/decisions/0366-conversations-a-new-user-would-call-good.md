# ADR-0366: The public number is judged by the conversation a new person has with it

Status: accepted (2026-12-23). Builds on ADR-0170, ADR-0175, ADR-0305, ADR-0345 and ADR-0355. Issues E-1440..E-1459 and E-1610..E-1619.

## Context
The public iMessage number is the main product and had been tested with scripted models. Invented people now held conversations with it
on live free models: the real line, models and web on one machine, with a stand-in for Photon, the clock and a phone. Read as a new user
would, four faults were serious: "I couldn't produce an answer" after the reminder had been set, a lease forgotten after one message and
then invented, another company named as the maker, and "No verified free AI model is available" with nothing ever coming back.

## Decision
1. **A turn ends with an answer.** Looking things up stops after four rounds or a minute (20 seconds on a call), so the file or reminder that
   was asked for is still made. When the rounds are used up a model writes the answer from plain notes of what the tools gave; if none can,
   the person reads what was really done. An answer that repeats itself in circles is not sent, another model is asked (`closing.ts`).
2. **What a tool says first can be read by the person.** Local time or "in 20 minutes", no ids, no UTC, no orders to the model: those go
   through `aside()` and are taken out again when a small model repeats them. A clock time needs the person's time zone, or it is asked.
3. **A document stays with its chat**: the sealed text of the newest five files, for 90 days, found by passages (`kept-files.ts`, `read_file`).
   Reading one marks the turn as third-party text, as a page does. Pictures are not kept, and the model is told so.
4. **At a limit the message is kept**, sealed, for a day, and answered by itself once a model is free, also after a restart, not at night, with
   a word on when it was sent. The reason is said once in plain words with the time it ends (`limits.ts`).
5. **A fact is saved in the person's own words** (`own-words.ts`), numbers included. What they did not say is asked about, and only a
   plain yes in the next message keeps it. Text from a page or a file still plants nothing.
6. **IMPEX knows what is true about itself** (maker, price, limits, what happens to messages, whether this iPhone is connected) and what it
   texted without a model: the welcome, the help list, a call invitation, without one-time codes. What was said before the last twelve
   messages of the same chat is found again by its words.
7. **"Cancel that" means the last thing done.** Only when something runs in the background does a plain stop end it; else the model reads it.
8. **Who writes that they may harm themselves always gets a help line**, in fixed words when the model named none, and at once when none is free
   (`help-line.ts`). English and some Spanish.
9. **A model that hangs or fails is asked last** for 10 to 60 minutes, not first again by every message. On a call the first model has 12 seconds.
10. **"Forget that" deletes** the note, its older wordings and the messages that say it, in the person's own request only, and the answer names
    what is gone and what stays (`forget.ts`, E-1611). Reminders, jobs and files are named, not touched.
11. **A plain timer is a rule**, set without a model and also at a limit (`timerFor`, E-1616). It says that it is a text and no ringing alarm; with
    a connected iPhone the phone's own timer stays the model's to set.
12. **Everything asked for at once is done**: up to five tools a round, and one that has to wait is told so instead of being dropped (E-1612).
13. **A source mark comes with its link** in the chat and in a file, one number per page through all steps of a job (E-1613). A PDF is a real PDF with
    tables, page numbers and links, written by the same code as the owner's (`tools/builtin/pdf.ts`, E-1614).
14. **A background job ends with its file.** A step nobody waits for may take a model 110 seconds (`patient`, also at the broker), is tried again after
    1, 3, 10, 20 and 30 minutes, and when no model makes the file it is made here from the finished text (`fileFrom`, E-1617). The same job is
    not started twice (E-1618), and a middle step cannot send a half-finished file (E-1619).
15. **`npm run eval:talk:live` holds the conversations again**: sixteen invented people, judged by what is really there (reminder, fact, file,
    job), by words only where the words are the point. It costs nothing, is a sample and not a rate, and is not part of `npm run check`.

## Limits
- The live models were four open ones on Kilo, not the server's Groq and Gemini. No phone, no real Photon, no model that sees pictures.
- Small free models still phrase things oddly now and then, and may name the company that trained them although they are told not to.
- A kept message whose sender's time zone is unknown may be answered at night. Several texts kept together count "in an hour" from now.
- Notes that nobody confirmed stay on the web page's Memory list as suggestions. A note of several facts of which one is forgotten goes as a whole.
- PDFs show the letters of Western European languages; others get a Word file, and the answer says why.

## Way back
The broker moves before the line: one of the release before refuses the new `patient` field, which only steps of background jobs send. The older release ignores the new table and columns; a message held back at that moment is answered or its sender is told to send it
again. Rehearsed both ways with `scripts/rehearse-public-line.ts`.
