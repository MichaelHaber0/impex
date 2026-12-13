# ADR-0224: Plain operating words and the iMessage line in /ops

2026-12-13. Status proposed. Part of the iMessage-home work (ADR-0222).

## Decision
1. `src/chat/plain-ops.ts`: when the whole message is "emergency stop", "halt", "halt everything", "stop everything", "freeze"
   it means `/halt`; "all clear", "lift the emergency stop", "resume everything" mean `/unhalt`; "what's running", "missions",
   "what are you up to" mean `/ops`. A sentence that only contains these words is an ordinary request. Plain "stop" is still `/stop`
   (the task), not the emergency stop.
2. E-470: `/ops` and `GET /v1/ops` show the owner's iMessage line (connected or not, reply states, how many never arrived) and
   the quiet hours with the number of held texts. `createLineView().summary()` is the one source for the line.

Mocked tests (`halt-ops.test.ts`).
