# ADR-0379: common sense, and what a guess may decide

Date: 2026-12-23. Status: accepted (draft PR 202). Issues: E-1521 to E-1538. Both lines. The owner, 2026-12-22: "Give IMPEX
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
   what it is. No answer in time is not "declined" (E-1526, E-1527).
5. **Names** (`nearest`, `alike`): one clear misspelled name is taken for reading. For sending at `auto` or `full` it is asked
   once (`governor-recipients.ts`). Deleting needs the name as it stands (E-1534, E-1535).
6. **Time zones** as people say them (`zones.ts`): "EST" is New York with its summer time. "IST" stands for several places, so
   IMPEX asks which city (E-1538).
7. **Files, folders, apps, connections, notes** that are not there: the closest names instead of a system error. An app on the
   PC is also looked for in the Start menu. Hidden files, secrets and names other people gave are left out (E-1538).

## What the model is told
One paragraph in the system prompt of both lines (`COMMON_SENSE`; a shorter one for models with a small allowance). Only small talk
and live calls go to the fastest models; every other short message starts at a strong free one (E-1521).

## Plain words
A question for approval says what would happen, to whom, with the full text, and why it is asked, instead of the raw call
(`src/shared/approval.ts`, E-1536; this replaces the "IMPEX wants to run ..." of ADR-0006, 0010 and 0181). A failure or a note is
told in plain words, and "try again" goes on with the request that failed (E-1531 to E-1533). The terminal keeps the raw call.

## Not done, on purpose
- No spelling correction of the whole message: the model reads what the person wrote, in their own words.
- No automatic second try when every free model is at its limit: it would use up the next hour as well.
- Window titles are not suggested: a web page can choose its own title.

## Known limits
- The word lists are English. Other languages are left to the model.
- A slip that makes another real word ("form" for "from") is not seen by code.
- Whether a model follows the paragraph is up to the model. Seen in nine live talks, one run each: no rate.
