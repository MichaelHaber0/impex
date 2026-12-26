# ADR-0379: common sense, and what a guess may decide

Date: 2026-12-23, last change 2026-12-24. Status: accepted (draft PR 202). Issues: E-1521 to E-1538, E-1914, E-1915, E-1917. Both lines. The owner, 2026-12-22: "Give IMPEX
common sense so it could know what somone is talking about if they mess up when talking about it".

## What was wrong
People mistype, misquote, answer in half sentences and write again before the reply is there. The code took them at their word:
exact word lists chose the tools, "no" was a new question without a past, "yeah" was not a yes, "text jhon" found nobody, and
a misspelled file name came back as `ENOENT`. A stronger model does not repair that: it never got the right tool or the talk.

## The rule
**A guess may decide what IMPEX looks up, opens or reads, and the answer names what it took. A guess never decides who gets a
message or money, or what is deleted, cancelled or disconnected:** there IMPEX names the one it thinks is meant and asks once.
Where two readings are equally likely it asks one short question.

## What code settles (no model needed)
1. **Slips of the finger** (`src/shared/typos.ts`): a swapped, doubled, missing or neighbouring letter in the words that choose a
   tool, in control words ("stpo", "contineu") and in names. A real word is never "corrected" into another (E-1529, E-1530).
2. **"No", "wrong", "no i meant ..."** go back to the question they are about, with its tools and notes (`common-sense.ts`,
   E-1522, E-1523). After a question or an offer of IMPEX, "no" answers that, and nothing was wrong.
3. **A message sent while an answer is being written** belongs to the same talk: a correction goes to the running task, a new
   question gets an answer of its own (E-1525, E-1528).
4. **Yes and no in people's own words** (`yes-no.ts`): "yeah" is a yes. "Yes but say 5 pm" approves nothing and is passed on as
   what it is. No answer in time is not "declined" (E-1526, E-1527). In a mail only a signature may stand under the yes: "Ok, let me
   think about it first", "ok?", "change it" and "text it" send nothing. "Don't" and "never mind" while a question is open answer that
   question; only "stop" and "cancel" end the other tasks (E-1530).
5. **Names** (`nearest`, `alike`): one clear misspelled name is taken for reading. For sending at `auto` or `full` it is asked
   once (`governor-recipients.ts`). Deleting needs the name as it stands (E-1534, E-1535).
6. **Time zones** as people say them (`zones.ts`): "EST" is New York with its summer time. "IST" stands for several places, so
   IMPEX asks which city (E-1538).
7. **Files, folders, apps, connections, notes** that are not there: the closest names instead of a system error. An app on the
   PC is also looked for in the Start menu. Hidden files, secrets and names other people gave are left out (E-1538).

## What the model is told
One paragraph in the system prompt of both lines (`COMMON_SENSE`; a shorter one for models with a small allowance). A pop-up that only asks what he meant ("What do you mean by balgame?") goes back to the model once, when his message asks for no work (E-1919).
Only small talk
and live calls go to the fastest models; every other short message starts at a strong free one (E-1521).

## Plain words
A question for approval says what would happen, to whom, with the full text, and why it is asked, instead of the raw call
(`src/shared/approval.ts`, E-1536; this replaces the "IMPEX wants to run ..." of ADR-0006, 0010 and 0181). A failure or a note is
told in plain words, and "try again" goes on with the request that failed (E-1531 to E-1533). The terminal keeps the raw call.

## What IMPEX says it did (E-1531)
A claim in an answer ("I've fixed it") needs a step that did it. Words are the exception: a sentence, a list or a letter in this talk
is changed by writing it again. Code decides which of the two it is, in four small files under `src/brain/`:
- **What the request is about** (`word-work.ts`, `kept-elsewhere.ts`). Whatever is the owner's and was not written in this talk ("the
  title of my YouTube video", "the company handbook", "my resume") is kept elsewhere, and so is anything in a named service. In doubt it
  counts as kept elsewhere: he then gets the words and "That is only written here: nothing outside this chat was changed."
- **A request that names no words** ("add sunscreen", "change monday to tuesday") is about the last text when the answer holds it again.
- **Words he asked for are no claims** (`own-words.ts`). In "write a text to my boss that I sent the report" the "I sent" belongs to the
  text. "I've sent it to your boss" beside it is a claim.
- **"Did you ...?"** (`past-claims.ts`) is answered from this talk or from a lookup that shows the thing itself: an appointment that is
  still in the calendar does not prove that it was cancelled.

- **Beside a text he wants worded, only a tool shows that it went out** (E-1914, E-1915): "I've sent it" or "Ron has been notified" next to
  a text that nothing sent is taken out, and he reads that it is only written here.
- **A plain question gets its answer** (`src/shared/asks.ts`, both lines, E-1917). "Who sent the first email?" was answered with "nothing was
  sent". Now "was sent" in the answer to a question about the world is a fact. In a question about his own things ("has everyone been told
  about the party") it needs a lookup in this task or his own words. What he tells in the same message, and what an answer only supposes
  ("once the email was sent"), is no claim. Without anything that shows it IMPEX says that it has no record of it, and the model is
  not told to do the thing now.

## Private words (E-1525)
A question that is asked while a task runs gets a copy of the talk. What came from his mail, or what he called confidential, keeps its
mark in the copy, so it reaches no provider that may train on it.

## Not done, on purpose
- No spelling correction of the whole message: the model reads what the person wrote, in their own words.
- No automatic second try when every free model is at its limit: it would use up the next hour as well.
- Window titles are not suggested: a web page can choose its own title.

## Known limits
- The word lists are English. Other languages are left to the model.
- A slip that makes another real word ("form" for "from") is not seen by code.
- What is kept elsewhere is judged by words. Of 1,528 random requests one was still read as an edit in the talk ("rewrite the family tree
  so it sounds friendlier"), and "update the text of my email footer" right after a letter is taken for that letter.
- Whether a question is about his own things is judged by words. On a list written after the rules 7 of 30 untrue "yes, it was sent" still stand
  (none on main, which refused 23 of 30 right answers for it); this branch refuses none of the 30.
- Whether a model follows the paragraph is up to the model. Seen in nine live talks, one run each: no rate.
