# ADR-0439: Notes of meetings, each decision with the words it stands on

Status: accepted (2026-12-27, feature request #318, built on the owner's word). Made-up transcripts and scripted models only.

A long transcript gave a summary in which decisions were invented or lost, and nothing was kept: "what did we decide with Dana?" had no answer.

1. **A decision or an action is kept only with a quote, and code looks the quote up** in what he wrote or in the file that was read in this task. What is not
   found there is left out, and the answer says how many. The model proposes, it does not vouch.
2. Two tools on both lines over one module (`src/shared/meeting-notes.ts`): `meeting_keep` writes, `meeting_notes` shows, searches, corrects, ticks off and removes.
   The recording or the transcript itself is not kept.
3. **His own actions go on the to-do list only after he says so**, in that message or as the yes to the question. The actions of others are shown as theirs.
   What is ticked off on the list is no longer owed in the notes.
4. After text from outside, notes are kept only when his own message asks for it, and corrections only when he names the thing. The tools are not called
   "save": the governor refuses every tool with that word at `full` after outside text, and this narrower check takes its place.
5. The brief before a meeting (ADR-0435) shows what is open from the last notes with that person.

## Limits
A quote that says the opposite in the next sentence is still a quote. Speech to text writes names wrong, and then the quote stands with the wrong name.
Public number: the notes are sealed in the account's own row, at most 400 KB, in its download, and named by "forget everything".
