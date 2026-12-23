# ADR-0390: A goal runs with nobody there: its questions, its caution, its browser, and what a small model is sent

Status: accepted (2026-12-23). E-1437, E-1573 to E-1577, E-1579, E-1700, E-1701, E-1703 to E-1709. Builds on ADR-0014, ADR-0017 (summaries), ADR-0093
(workspaces), ADR-0363. Live runs: `docs/evals/live-goals-2026-12-22.md`.

## Context
Three goals run live for hours on free models stopped or went astray for reasons no short test shows: nobody was there to answer, the
browser belonged to an IMPEX that no longer lived, the next session did not know that the last one had read the web, and small models were sent
too little of the conversation to know what they were doing.

## Decision
**Questions.** In a session nobody watches, an address the model put together after outside text is refused at once, with what may be read instead;
in a chat he is asked as before. A question that does need him is announced each time (two questions are never "duplicates"). A stop, a
restart or a cancel ends the wait for an answer at once.

**Caution lasts as long as the goal.** That a goal read outside text is part of its record (`outside`), of a project's progress notes and checkpoints, and
of the final check. The next session, and any chat that opens the project, starts with the same caution as the one that read it: notes are
IMPEX's own words also when a page put them there. A page the goal has opened before may be opened again.

**The browser.** One page of a project loads or is acted on at a time; an action is dropped when the page changed while it waited. A Chrome left by a
killed IMPEX is closed instead of holding the profile for ever. A page lost with its browser is opened again before it is read, and an empty page
says that it is empty.

**What a free model is sent** (`src/models/providers/fit.ts`). Every free provider cuts a request to its size. The summary of what came before (ADR-0017)
stays, at most a third of the room, and gives way only when the request itself needs it. The cut begins at a message that begins a task:
"continue", the note after a restart and what he adds while a task runs belong to the task before them. The router counts all of these when
it asks whether a model is large enough.

**Waiting for a model** (`src/models/router.ts`). When two models behind one gateway fail, the gateway rests for a minute. With nothing else left the
request waits for that, within the time a request may wait (`IMPEX_MAX_WAIT_MIN`), and asks the models first that did not fail. Without a
connection it does not wait. The time an error names is still one a provider gave, because a goal tells a used-up allowance from an outage by it.

**A project is named in more ways than one.** Its own id in front of a path is the project itself, not a folder in it, for every tool that takes a path; a mark
for outside text is found under both names, and deleting "the copy" does not delete the only file. A call without a project gets the one the
task's file tools use; the browser's workspace is no second project. The answer says how the call was read.

**Programs** start in the folder they are written for (`workspace_run` `cwd`). The sandbox is closed where it was open: look-ups of outside modules, name
resolvers, datagram groups, native handles, engine flags and the network part of reports. A program ends with the IMPEX that watches it: one that
waits sees that its parent is gone; one that computes is ended by the system after more processor time than its run could use
(`ulimit -t`, set by a shell that then becomes the program). Windows ends child processes with their parent by itself.

## Limits
- Two harmless look-ups remain in the sandbox on Linux and macOS: the certificate file named in `SSL_CERT_FILE` and the time-zone file named in
  `TZ` are read by the runtime itself. Not checked on Windows.
- The address rule still asks in a goal when the page is needed and was never shown by a tool: the goal has to find another way or ends with a question.
- The third of the room for the summary is a choice, not a measurement.
