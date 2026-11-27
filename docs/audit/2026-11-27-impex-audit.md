# IMPEX audit: lead engineer report

**Scope and method.** This was read-only. I re-opened the cited code for every critical and high finding before ranking them. "READ" means I saw it in the code. "DATA" means a record in the PC's `data/` folder, reported by the area auditors; I did not re-count it. "INFERRED" means reasoning.

**Verification result:**
- **Dropped:** none. Every critical and high finding has supporting code.
- **Corrected line references:**
  - MODEL-2: `providerStatus` is at `models/router.ts:680-692`, not 667-679. It never consults `broke()` (`router.ts:215`).
  - MODEL-3: `slowModel` and `tier` are at `router.ts:529-535`, not 516-523.
- **Lines that were truncated when I re-read them:**
  - TOOLS-6: I only saw the start of the `SENSITIVE` regex (`tools/builtin/pc.ts:141`). The result "data/model-keys.json is not sensitive" comes from the auditor's run, not mine.
  - TOOLS-1: I confirmed that `GIT_READ` includes `grep` and `diff`, and that `GIT_REFUSED` has no `-O`, `--open-files-in-pager` or `--output` (`code.ts:200-202`). The pager actually executing is from the auditor's run.
- **Severity changes:**
  - Downgraded: MODEL-1 (critical to high, because the cause is external), MODEL-3 and MODEL-4 (high to medium, because the quality impact is inferred), STATE-4 (high to medium, inferred), TOOLS-5 (high to medium, moot while autonomy is full).
  - Raised: EXT-8 / STATE-9 stay high (real businesses can get duplicate emails), and MEM-1 stays high.
- **The four reported incidents (10 companies, CSV plus email, self-audit, spending suggestions) are not in the PC data.** The traces point to the server, which was not inspected. Root causes below are therefore code paths that produce each failure, not replays of the incidents.

---

## 1. Architecture map

**Inputs**
- **Web/Electron app:** `http/web/app.js:586` calls POST `/v1/messages`. `http/server.ts` does bearer auth (411-428), takes a per-session promise lock (791-813), runs `sessions.load` and calls `orchestrator.handle(... approve: approvals.approver)`.
- **Telegram (server):** `telegram/bot.ts:runTelegramBot` → `handleUpdate` (496) → `chat/hub.ts:onMessage` (407). The offset is saved right after enqueue (`bot.ts:567-570`). If the chat is busy, the message becomes a side task in a new, unmapped session (`hub.ts:418-427`, 313-319). Otherwise `hub.process` → `orchestrator.handle(systemHint, approve=askApproval)`, inside a wall-clock deadline (`hub.ts:324-330`).
- **WhatsApp:** `whatsapp.ts` checks the HMAC, dedupes, then `hub.onMessage`.
- **Email:** `email/channel.ts:pollOnce` → `answer` (one session per thread). The command is marked done before acting (230). Reply is text only (220).
- **Background:**
  - `scheduler/runner.ts:runDueJobs` calls `schedule.complete` first (57), then `orchestrator.handle`, then deliver.
  - `goals/worker.ts:runGoalRound` → `orchestrator.handle` → `parseOutcome` (36-48).
  - `business/engine.ts` (sales) calls `gmail.send` directly.

**Core**
1. `app.ts:801-811` counts in-flight tasks, then calls `orchestrator.ts:handle` (231).
2. `handle` runs `codeModes`, then `isContinuation` (201-205, using the in-memory `lastTasks` Map at 225-227). It preloads tool groups with `intent.ts:groupsFor`. The system prompt is SYSTEM + AUTONOMY + CODING + hint + mode, then memory, skills and lessons blocks (`app.ts:788-789`, 739-740), then `continuingNote`.
3. Compaction runs if `historyChars(raw) > 120k` (268); the history is archived first (`app.ts:791-796`). Then `runTask(clearOldResults(history))` (315-320).
4. `brain/agent.ts:runTask` (307) loops:
   - `limitReached` (374-378): auto-continue (454-461), or the final report (433-446, 462-472).
   - `ask` → `models/router.ts:complete`: candidates are Claude (held out of credit), then the free providers. Adapters fit the request (`fit.ts:120-126`).
   - Tool turn, per call: repeat guards (640-656), plan gate, validate, `governor.ts:checkTool` (20-42; under autonomy=full it returns allow at line 25), approve or "Denied: no approval channel" (659-667), `tools/registry.ts:execute`, then `StepRecord.ok = !isError` (679-685) and `changed=true` on the first non-read-only success (698). The progress guard runs at 716-725.
   - Text turn: nudges (plan / CLAIMS_ACTION, deep gate, UI gate; 508-552), then delivery (556-560).
5. `finish()` (338-354) is the only writer of `data/tasks.jsonl`. Then `app.ts:onTaskRecord` (746-782) updates experience, code scores, postmortem and reflect.
6. **Persistence:** the session is saved once per turn (`orchestrator.ts:328-330`). On failure it is saved only if the error is a `ModelError` carrying `.completed` (321-326, `agent.ts:756`).

**PC / server split**
- **PC:** Electron and HTTP, email, scheduler (its schedule tools go to the server over SSH, `scheduler/remote.ts`), goals, the bridge client, PC tools. Autonomy is `full` (`data/settings.json:2`). No Telegram token, no `IMPEX_PC_TOKEN`.
- **Server:** Telegram, the phone app, the schedule store, `pc_do` (with `IMPEX_PC_TOKEN`), `server_shell`, sites, the sales engine.
- **Bridge:** server `pc_do` (`bridge.ts:53-67`) POSTs `{text}` over a reverse SSH tunnel to the PC's `/v1/messages`. The PC treats it as a fresh session with no approver and its own autonomy. Only text and step ok flags come back.
- **Shared state:** only `memory.json`, `skills.json`, `insights.json` and `contacts.json` are synced, every 15 minutes, by union (`cli/sync.ts:8-36`). Sessions, `tasks.jsonl` and the workspace are per host.

## 2. Component status

| Component | Status | Basis |
|---|---|---|
| Agent loop (pairing, cut-off continuation, repeat guards) | works | agent.ts:144-152, 496-504, 640-656 |
| Step outcome (ok flag) | **broken** | P1 |
| Claim/completion verification | **broken** | P2, P3, P4 |
| Plan/verifier | partial | P4 |
| Progress guard / auto-continue | partial | P5 |
| Sub-agents (delegate/team/ultracode) | partial, duplicated ×3 | P6 |
| Model router fallback | works | no model-caused task failures since 11-17 (DATA) |
| Model status surfaces | **broken** | P20 |
| Routing quality / affinity | partial | P21 |
| Context trimming | partial, duplicated ×3 | P22 |
| Compaction | partial | P12 |
| Governor/approvals | works as coded; **policy bypassed** (full autonomy) | P13, P14 |
| Taint tracking | partial | P14 |
| git / run_checks / secret-path risk | **broken** | P15, P16, P17 |
| Shell tools | duplicated ×3 (run_command, shell, server_shell) | P1 |
| pc_do bridge | **broken** reporting | P18 |
| File creation / delivery | partial; missing web/email delivery | P19 |
| email_send | partial (accepted ≠ delivered) | P28 |
| Notifier | partial | P27 |
| Sales engine | works, except non-idempotent persistence | P9 |
| In-flight persistence / resume | **missing** | P7 |
| Idempotency of external actions | **missing** | P8 |
| Continuation / side tasks | **broken** | P10 |
| History retrieval (recall_past, self-audit) | partial / missing | P11 |
| Memory store | partial (no provenance or conflicts) | P30 |
| Memory sync | **broken** (deletes come back) | P29 |
| Lessons / skills learning | partial | P31 |
| UI and deep-code gates | partial | P32 |
| Scheduler | partial | P36 |
| Goals | partial | P4, P37 |
| Connections (MCP) | partial (connected ≠ authorized) | P25 |
| Capability / self status | partial (from config, not live) | P25, P26 |
| Unit tests | works for mechanisms; missing for A-I behaviours | TEST area |
| Live evals | **risky** (not isolated), thin | P39 |

## 3. Dependencies

- `registry.execute` sets `isError`, which becomes `StepRecord.ok`. Every downstream check uses it: `changed`, `failedCalls`, CLAIMS_ACTION, the gates, experience/skills/postmortem, code scores, `runner.ts:120`. **So P1 must be fixed before P2-P4 and P31.**
- `governor.checkTool` is the only allow/ask point. Its inputs are autonomy (settings.json), grants (app.ts:626-631), taint and knownUrls (per `runTask`). P14 depends on carrying taint through `TaskOptions`.
- `TaskRecord` (agent.ts:52-71) feeds postmortem, reflect, experience, library, goals and CLI/HTTP. P7, P10, P11 and P31 need new fields on it: `answer`, `stoppedBy`, `allowedBy`, `lessons`, plus a `running` status.
- `lastTasks` feeds `isContinuation` and `continuingNote`, which feed `initialPlan`. P10 and P7 share a fix: rebuild `lastTasks` from `tasks.jsonl`.
- The router's candidate order (app.ts:410) affects the context budget (fit.ts) and therefore what history the model sees (P11, P21).
- The sub-agent runners (delegate.ts ×2, ultracode.ts) duplicate the limits and status code. Fix P6 once, in a shared helper.
- The hub (Telegram/WhatsApp) depends on `orchestrator.handle` plus `filesIn`. The bridge depends on the PC's `/v1/messages`.
- Self-edit safety depends on the unit suite (`self/tools.ts:147`, `self/claude.ts:23`). Behaviours without tests are unprotected when IMPEX edits itself.

## 4. Problems, ranked

The header of each item lists: weakness letters / origin category. Under evidence, R = READ, D = DATA, I = INFERRED.

### Critical

**P1. A failed command is recorded as a success** (G,C,I / tool). Merges EXT-1, EVID-1, TOOLS-9, LOOP-6.
- **Root cause:** shell-type tools put the exit code only in the text. Success means "did not throw".
- **Evidence:**
  - R: `code.ts:574-580` shell; `pc.ts:184-190` run_command; `code.ts:558` run_checks returns `FAILED…` as text; `bridge.ts:124-126` server_shell; `bridge.ts:59-64` pc_do returns unreachable/error as plain strings.
  - R: `registry.ts:285-287` returns isError:false for any string. `agent.ts:680` sets `ok: !result.isError`. `agent.ts:698` sets `changed=true`. `agent.ts:678` runs `failedCalls.clear()`.
  - D: 100-116 non-zero-exit steps recorded ok:true across 39 "done" tasks, e.g. 5a89e744 #21-22.
- **Fix:**
  1. Add `failed?: boolean` to ToolOutput/ToolResult.
  2. In the 4 shell tools, return `{text, failed: code !== 0}`. pc_do throws when unreachable or when the PC returns an error.
  3. In `agent.ts:680`, set `ok = !isError && !failed`. A failed outcome does not set `changed` and is not counted in `failedCalls`.

**P2. The claim check is one task-wide boolean plus a first-person regex** (G,F,E / verification). Merges LOOP-1, EXT-2, FLOW-13, EVID-2, TEST-2.
- **Root cause:** a claim is never matched to a specific successful step. Limit reports are never checked.
- **Evidence:**
  - R: `agent.ts:213` CLAIMS_ACTION. The auditor ran it: "10 found, 7 enriched, CSV created, email sent." does not match.
  - R: `agent.ts:515` checks only `!changed && …`. `changed` is set by any non-read-only success (698), or by the continuation (383-384).
  - R: the claim branch is the else of the plan nudge and shares `MAX_NUDGES=1` (137, 510-516).
  - R: the limit path (450-472) never checks the claim.
  - D: task bfa528bd claimed "sent on Telegram". notify_michael's output listed no Telegram channel, and Michael replied "i didnt get the text".
- **Fix:** add `unbackedClaims(answer, steps)` to verifier.ts.
  - Claim words in active and passive voice map to tool families: send → email_send / notify (and parse the delivered channel list); file → write_* / data_table / write_document, where the path is in the input and `existsSync` holds.
  - Give it its own counter, separate from MAX_NUDGES.
  - On limit reports and as a last resort, append a deterministic "Not done: …" line.

**P3. After a nudge, "OK", an empty reply or an error delivers the flagged draft unchanged** (G,E / verification). Merges LOOP-2, EVID-3.
- **Root cause:** one "never discard a good answer" policy is applied to every nudge kind, including the claim nudge.
- **Evidence:**
  - R: `agent.ts:556` `said = draft … isAck(r.text) ? draft`.
  - R: `agent.ts:463` the limit note says "while checking my plan" whatever the check was.
  - R: `agent.ts:735-744` a failed verification call ends as status `done` with the draft.
  - D: 5a89e744 sent "I have successfully built … Connectors Center" with 0 edits. After the nudge the reply was "OK", and Michael then said "its not there".
- **Fix:** track `nudgeKind`. For claim, deep and ui nudges, append a fixed unverified marker (like UI_UNVERIFIED) on the ack, limit and catch paths. Word the limit note after the check that actually ran.

### High

**P4. "Done" means the model stopped calling tools; the evidence is free text** (A,B,C,G / verification). Merges LOOP-3, LOOP-14, EVID-5, EVID-14, STATE-7, TEST-3, TEST-13.
- **Evidence:**
  - R: `verifier.ts:9-13` passes when there is no plan, and only looks at pending/in_progress.
  - R: `plan.ts:37-43` accepts any note. `plan.ts:77` replaces the whole step list, so open steps can be deleted. `check` is never evaluated.
  - R: failed and skipped steps count as finished (plan.ts:24). There is no `partial` status.
  - R: `goals/worker.ts:36-48` uses the model's own `GOAL:` line, even when status is `limit`.
  - D: 209035b8 ("Research Complete" after both searches failed); 7a2770df ("comprehensive deep-dive", no web calls, 21 s); goals g_9b48a8ac and g_d161f0e3.
- **Fix:**
  - `applyPlanUpdate(prev, input, steps)`: reject dropping open steps. "done" must cite an ok step added since the step started.
  - Before `finish('done')`: run an unrecovered-failure check, plus a research gate (research wording needs at least 1 ok web/lookup step, and "N items" requested means N items or an explicit "found X of N").
  - Add a `partial` status when any step failed or was skipped.
  - In the worker, accept done only if `reply.status==='done'` and at least one verifying step ran.

**P5. The progress guard ends read-only research after about 32 calls and invites the model to stop** (A / state).
- **Root cause:** progress means "a write happened or update_plan was called".
- **Evidence:**
  - R: `agent.ts:224-225` (8 calls × 3 checks). `windowChanged` is set only at 698. `progressText` ends "or give your answer" (233-235). The stall skips auto-continue (454), then the final report runs.
  - D: no `task_stalled` locally. I: this fits incident A.
- **Fix:** a read-only call with a new signature counts as progress. On the last check, force a re-plan ("one step per remaining item") instead of stalling. Delete "or give your answer".

**P6. Sub-agents: 6 steps, 120 s, status hidden, different approval and taint context** (A,G,I,F / tool). Merges LOOP-5, STATE-11, TOOLS-17, EVID-16, TOOLS-3.
- **Evidence:**
  - R: `delegate.ts:51` sets limits; `:57-58` returns an ok "Sub-agent report (…)" without status. The team and ultracode runners are the same.
  - R: the sub-agent's `runTask` starts with `tainted=false` and `knownUrls=urlsIn(task)` (`agent.ts:379-380`). A tainted parent can therefore hand a query-string URL to a sub-agent, which fetches it unasked.
  - R: no autonomy is passed, so a sub-agent's "ask" becomes a deny.
- **Fix:** one shared `runSubAgent` helper.
  - Put the status and stop reason in the header ("INCOMPLETE: step limit 6; open: …") and mark the parent's step partial.
  - Pass `initialTainted` and the parent's knownUrls, and do not trust URLs from the objective when tainted.
  - Allow a bounded larger `maxSteps`. The tool description should say "one item per call".

**P7. Nothing is persisted while a task runs, so interrupted work leaves no trace** (H,A,G / state). Merges STATE-1, FLOW-12, LOOP-9, EVID-12, TEST-5, MEM-14, STATE-15.
- **Evidence:**
  - R: `finish()` (agent.ts:338-354) is the only writer of tasks.jsonl. The session is saved after runTask (orchestrator.ts:328-330). `completed` is set only for ModelError (agent.ts:756).
  - R: `lastTasks` is in memory (orchestrator.ts:225-227). Restart waits 90 s, then exits after 8 s (boot.ts:110-120). The Telegram offset is committed at enqueue (bot.ts:567-570).
  - D: 69 tool_call log events fall outside every task window, including write_file, edit_code and self_restart on 11-22.
- **Fix:**
  - Append a `running` line at task start and a step line after each non-read-only success, through an `onStep` hook that also saves the session.
  - Attach `completed` for any Error, not only ModelError.
  - At boot, mark unfinished entries `interrupted` and tell Michael which consequential steps ran.
  - On a `lastTasks` miss, rebuild it from `tasks.jsonl`.
  - Persist the hub inbox, or commit the Telegram offset after processing.

**P8. External actions have no idempotency** (H,G / state). Merges STATE-3, TOOLS-16, EXT-10, TEST-6, STATE-8, EVID-13.
- **Evidence:**
  - R: `agent.ts:231,642`: an identical successful action runs 3 times, and interleaved repeats are unlimited (695-697). An identical failing call runs twice (652).
  - R: `gmail.ts:248-256`: a transport error after the POST looks like a clean failure. MCP timeouts are treated as plain failures (client.ts:175-179).
  - R: the remote `schedule_task` timeout falls back to a local job with a new id (remote.ts:57, 143-150; store.ts:98), so a job can be created twice.
  - D: calendar events added twice, in a5a50b43 and 31d7ab5a.
- **Fix:**
  - A `once` flag on consequential tools: an identical success in the same task (or the continued one) is refused with "already done at step N".
  - A transport error or timeout on a consequential tool returns "outcome unknown: verify first" and blocks the identical retry until a read-only check has run.
  - The PC mints schedule ids. google_calendar_add checks for an existing event first.

**P9. Sales `checkReplies` sends mid-loop but saves after the loop** (H / state). Merges EXT-8, STATE-9.
- **Evidence:**
  - R: `business/engine.ts:295-311`: `gmail.send`, `notify`, then `saveSales` at 311, only after the loop. A later read or model throw skips the save, and the 15-minute rerun answers the same store again.
  - R: `sendNext` sends at 235 and saves at 242-253.
- **Fix:** save after each branch that changes the outside world. Add a `sending` state written before the send, and resolve a stale `sending` lead through a Gmail SENT search.

**P10. A short message after a stop is treated as "continue"; side tasks start with an empty history** (E,H,A / state). Merges STATE-2, MEM-7, LOOP-8, FLOW-1, MEM-6, STATE-4.
- **Evidence:**
  - R: `orchestrator.ts:201-205`: any message under 30 characters after a task with status limit or cancelled counts as a continuation. `continuingNote` (209-213) then tells the model "Michael's message below says to carry on".
  - R: `hub.ts:313-319` and `418-427`: a side task gets a new, never-mapped session. `recentElsewhere` gives 4 messages × 220 characters (app.ts:328-339).
- **Fix:**
  - `isContinuation` returns `GO_ON.test(t)` only.
  - A side task gets a read-only copy of the main session's messages. Its question and reply are appended back to the main session.
  - An unfinished side session becomes the target of a later "continue".

**P11. IMPEX cannot fetch its previous answer, and history loss is silent** (E,D / context). Merges MEM-5, LOOP-10, FLOW-2, FLOW-4, FLOW-5, MEM-12, MODEL-12, EVID-6, TEST-12.
- **Evidence:**
  - R: `library.ts:171`: 28-token snippets with no ref. `library.ts:84`: a 120 s cache, so a just-saved reply can be missing.
  - R: the `intent.ts:22` library regex has no "previous answer", "audit" or "review".
  - R: `fit.ts:15-26` drops turns with no note. The TaskRecord has no answer field.
  - R: the shown text is not the stored text (agent.ts:463-470, 557; hub.ts:368-389). Sessions are per host (sync.ts:3).
  - D: f0cc8a92 (Groq, 7,679 input tokens, reply "1."). ac1a4c5e answered "confirmed" after 0 edits. recall_past was used 0 times in 431 tasks.
- **Fix:**
  - `fitHistory` always keeps the last assistant message (clipped) and adds a "[N earlier messages not shown]" note.
  - Add `answer` (redacted, 4,000 characters) to TaskRecord.
  - New built-in read-only `conversation_history {session, last_n}` returning verbatim text (archive fallback). recall_past returns ref and date. Invalidate the cache on save. Add audit wording to the intent regex.
  - Store the displayed text, notices and error replies in the session.

**P12. Compaction re-summarises its own summary and clips it to 2,000 characters** (D,E / memory). Merges LOOP-11, MODEL-5, FLOW-3.
- **Evidence:**
  - R: `orchestrator.ts:268` triggers on the raw size. `compact.ts:55` clips user and internal messages, the summary included, to 2,000. The digest skips internal messages.
  - D: 37 of 51 compactions fired below 120k model-visible characters. One session was compacted 9 times in 2 hours. 8 of 9 summaries were over 2,000 characters.
- **Fix:** trigger on `historyChars(clearOldResults(...))`. Never clip `SUMMARY_TAG`, and keep it in the digest. Skip compaction when the old part is only the previous summary.

**P13. autonomy=full is a blanket override: no floor, taint ignored, no record of why** (F,I / permissions; **Michael's decision**). Merges TOOLS-2, EVID-9, MEM-10.
- **Evidence:**
  - R: `governor.ts:25` returns before riskFor and taint. `settings.json:2` is "full".
  - R: StepRecord has no `allowedBy`. Descriptions still say "Asks Michael first" (code.ts:569).
  - R: tainted lessons are auto-saved (app.ts:726).
  - D: 0 approval records since 11-15. 6 calendar deletes in a tainted task.
- **Fix:** record `allowedBy` (autonomy/grant/read_only). Proposed floor even under full: ask when tainted && consequential, plus `hardAsk` tools (money, publishing, safety-file edits, instruction memories). Build tool descriptions from the active autonomy.

**P14. Taint and approval do not cross hops** (I,F / permissions). Merges TOOLS-4, FLOW-10, TOOLS-13, plus the approval side of TOOLS-8.
- **Evidence:**
  - R: `runner.ts:39-41`: trigger text goes into the objective, so the task starts untainted and its URLs become known.
  - R: `bridge.ts:40-56`: pc_do has no `untrustedOutput` and sends no interactive flag or taint, so one server approval lets the PC run anything under its full autonomy.
  - R: `approvals.ts:76-90`: an "always" approval ignores taint. `agent.ts:662` shows `tool.risk`, not the computed risk.
- **Fix:** add `TaskOptions.initialTainted` (trigger runs, pc_do jobs, sub-agents). Mark pc_do `untrustedOutput`, and have the PC return its tainted flag. Pass the computed risk and tainted flag in ApprovalRequest, and ignore remembered approvals when tainted.

**P15. git grep/diff options run commands or write files while classed read-only** (I,F / permissions). From TOOLS-1.
- **Evidence:**
  - R: `code.ts:200-202`, 590-595; `governor.ts:35` allows read_only even when tainted. ultracode gives git to read-only sub-agents.
  - Auditor-verified: `--open-files-in-pager` executed even with `--no-pager`.
- **Fix:** in `gitKind`, refuse `-O`, `--open-files-in-pager`, `--output`, `--no-index`, `--ext-diff`, `--textconv`.

**P17. Secret handling** (I,F / permissions). Merges TOOLS-6, MODEL-13, EVID-15, TOOLS-12, MEM-11.
- **Evidence:**
  - R: the `pc.ts:139-145` SENSITIVE regex does not cover `data/model-keys.json`, `connections.json` or `push.json` (auditor ran it).
  - D: a plaintext password is in tasks.jsonl (5e686693) and 5 session files.
  - R: `self/claude.ts:34` spawns Claude Code with `env: process.env` and `acceptEdits`, then restarts without self_check.
  - R: the compaction archive is written unredacted (app.ts:795).
- **Fix:**
  - Treat any read under selfRoot `data/` as consequential.
  - Scrub "password is/:" patterns in `redact`, and redact the archive. Michael should rotate that password and purge it.
  - claude_fix: use `childEnv`, and require a passing self_check before restart.

**P18. pc_do misreports outcomes** (G,H,I / tool). Merges TOOLS-8, EXT-9, FLOW-9, FLOW-11, FLOW-7.
- **Evidence:**
  - R: `bridge.ts:63-66` always says "The PC did it" and ignores `reply.status`. `bridge.ts:59-61` calls a timeout "not reachable… offer to do it when back". There is no job id. The PC aborts a non-streamed task when the connection drops (server.ts:781).
  - D: 3 PC tasks on 11-25 searched for or regenerated a server-path image. One cancelled after 33 steps; one replied "Generated … and opened it" with a new file.
- **Fix:**
  - Build the prefix from the status and the failed or denied steps. Treat a timeout as "outcome unknown; check before retrying".
  - Send `stream:true` and a job id, used as the PC session id.
  - Refuse or transfer `/home/...` paths.

**P19. Files land on whichever host runs IMPEX; delivery fails silently** (G,I / tool). Merges EXT-3, FLOW-8, FLOW-15, EXT-4.
- **Evidence:**
  - R: `pc.ts:226` `path.resolve(p)`. A Windows path on Linux becomes a nested folder (auditor verified). Results do not name the host.
  - R: `hub.ts:70-80` drops nonexistent paths without a word, although `bot.ts:181` promises "it is attached".
  - R: there is no file route in `server.ts` and no email attachments (gmail.ts:199), yet `docs.ts:163` says "attach it to an email".
- **Fix:** reject drive paths on non-win32 and add "on the server / on the PC" to results. The hub reports missing claimed paths. Fix the attachment wording, or implement multipart. Optionally add an authenticated `/v1/files`.

**P20. Free-only operation is silent and the status surfaces show Claude as fine** (I,F,B / external plus verification). Merges MODEL-1, MODEL-2.
- **Evidence:**
  - D: 0 of 3,469 calls went to Anthropic. 93 BILLING errors. The hold is `out of credit`.
  - R: `agent.ts:132-133` filters the "unavailable" notices. `router.ts:680-692` providerStatus ignores `broke()` (215). `cli/commands.ts:140` hardcodes "auto (Claude, then Groq)".
- **Fix:** one notice and inbox item per day while a paid provider is held. providerStatus returns `no_credit`. Render the mode line from `router.models()`. **Michael's decision:** fund Claude or accept free-only.

**P39. Live evals are not isolated** (G,I / other). From TEST-7.
- **Evidence:** R: `evals/run.ts:81` `loadEnvFile(".env")` and `:88` `{...process.env}`, so real Gmail and ntfy are wired in (app.ts:487, 508). notify_michael is granted.
- **Fix:** build the eval env from an allowlist of model keys, and add a fetch guard.

### Medium

| id | title | evidence | fix |
|---|---|---|---|
| P16 | run_checks is granted as reversible but runs project scripts (TOOLS-5) | code.ts:540-545, CODE_GRANTED | consequential, except IMPEX's own folder |
| P21 | Routing: speed demotes strong models; no difficulty routing; no affinity; dead knobs; tiny models admitted (MODEL-3, 4, 9, 10) | router.ts:529-535; types.ts:92-95 unused; D 42% of tasks switch models; parallel-call failures on 11-16 | skip the slow tier for effort high or code; `preferModel` affinity; delete or wire taskComplexity; filter models under 7B and deep-research |
| P22 | Every result but the newest 4 is cut to 700 characters for all models; no findings scratchpad (LOOP-12, MODEL-6) | agent.ts:185-193, 436, 480; plan notes max 300 | leave trimming to the adapter fit; add a pinned `note_findings` loop tool; FINAL_REPORT: "only facts visible" |
| P23 | The hub wall clock aborts before the loop's graceful report (LOOP-7) | hub.ts:324-330 vs agent.ts:376 | hub deadline = limit + 120 s grace |
| P24 | The cost stop has no report and says "Raise the limit" (LOOP-16, MODEL-11) | agent.ts:466-470 | deterministic summary from steps; "say continue"; free-only continuation |
| P25 | "connected" ≠ authorized; failed adds are stored; invented URL accepted; capabilities built from config (TOOLS-7, EVID-8, TEST-10) | manager.ts:231, 275-279; app.ts:957-961 | status `sign_in`/`listed` until a call succeeds; roll back failed adds; refuse URLs not in the catalog or find results |
| P26 | The prompt names unregistered tools (TOOLS-11, FLOW-14) | orchestrator.ts:47 (pc_do on the PC); capabilities.ts:26, 43, 52; bot.ts:180 | generate these lines from the registry |
| P27 | Notification truthfulness (EXT-6, 7, 13, 14, 12) | notifier.ts:62-63 (skipped channels counted as delivered); runner.ts:120 drops the final reply; WhatsApp statuses ignored; email reply failure lost | Channel.send returns sent/skipped; honest wording; always inbox the final reply; fallback on a failed reply |
| P28 | email_send "Sent" means accepted (EXT-5, TEST-4) | email/tools.ts:82-84 | say "accepted by Gmail; delivery not confirmed"; optional bounce check |
| P29 | Sync brings back deletes; duplicate seed lessons (MEM-1 high, MEM-2) | sync.ts:3, 25-36; D: all 27 seeds twice | tombstones; deterministic seed ids; content dedupe in merge and relevant() |
| P30 | Memory has no provenance, expiry or conflict detection (MEM-3, MEM-4, EVID-11, TEST-11) | store.ts:10-16, 62-65; D: conflicting Telegram notes | source/sessionId/expiresAt fields; similarity check in remember |
| P31 | Learning from unverified "done"; lesson use not tracked; weak() hidden; invented tool names; prefix and bookkeeping drift (MEM-8, MEM-9, MEM-13, LOOP-17, EVID-10) | experience.ts:67-73; skills.ts:96, 113; reflect.ts:14 `memory_save`; app.ts:762, 770 only `sub-` | require a verified done; record injected lesson ids; `/^(sub\|team\|ultra)-/`; reject lessons naming missing tools |
| P32 | UI and deep gates miss run_command/write_file, accept self_check and `\|\| true` (LOOP-15, EVID-4) | code-modes.ts:42-53, 127-134 | widen what counts as a change; drop self_check from provesApp; reject `\|\|`/`--version`; DEEP_UNVERIFIED marker |
| P33 | "Is it fixed?" answered with 0 tools; restart pending not exposed (EVID-7) | D a91d1f7f; agent allows a zero-tool answer | flag restart pending; status questions need a live check |
| P34 | Assumptions stated as facts; no grounding (LOOP-13) | orchestrator.ts:68 TERSE "make reasonable assumptions" vs :29 | prompt: mark checked/remembered/assumed; check answer URLs against tool outputs |
| P35 | Mis-classed risky tools (TOOLS-10, EXT-15, STATE-16) | extras.ts:243-255 calendar delete reversible and granted; ask_chatgpt bypasses the budget; resume_goal granted without a cost reset | consequential/ungranted; meter ask_chatgpt |
| P36 | Scheduler state (STATE-5, 13, 14, 17) | runner.ts:57, 98 consume before the run; cron.ts uses the process TZ; bot.ts:457-466 lacks migrate | running/attempts state; commit trigger state after success; zone-aware cron; call migrate in the bot |
| P37 | Goals have no attempt state; cancel does not abort the running round (STATE-6) | worker.ts:61-112; goals/tools.ts:50-61 | roundStartedAt/attempts; per-goal AbortController |
| P38 | Model error handling (MODEL-7, MODEL-8) | router.ts:412-413 a paid 400/UNKNOWN is fatal; 368-370 free billing is not held (Cerebras 402 ×116) | try the next model; hold free billing; waiting() skips BILLING |
| P40 | FakeProvider cannot react; a missing stopReason silently becomes an answer (TEST-9) | fake.ts:31-36, 51; agent.ts:483 | `respond(req)` step; default to tool_use when toolCalls are given |

### Low

- Session title becomes the summary tag (FLOW-6, sessions.ts:55).
- Two writers to one session overwrite each other (FLOW-16).
- recentElsewhere parses every session file on every request (MEM-15).
- fetch_url taint check covers only the query string (TOOLS-14).
- Payment connectors expose all their tools (TOOLS-15).
- Grants that have no effect; site_publish has no workspace check (TOOLS-18).
- The stop message omits actions already done (EXT-11).
- Stale comment at agent.ts:23 (autoContinue 25 vs 100000).

**Missed by the area auditors and well evidenced:** none beyond the merges above. Cross-area links are captured in P1 (pc_do and shell share one success semantics) and P6 (the sub-agent taint hole plus the status hole).

## 5. The nine reported weaknesses (A-I)

- **A. Research stops early.** Not reproduced on the PC (the incident is likely on the server). Code paths that produce it: P5 (stall at about 32 read-only calls; the prompt invites stopping), P6 (sub-agent capped at 6 steps; status hidden), P22 (earlier findings truncated), P23 (hard abort with no findings), P24. The old 12-step limit was fixed on 11-15 (DATA). Root cause: progress is defined by writes, and the stop path explains instead of re-planning.
- **B. Unsupported numbers, assumptions as facts.** P34 (TERSE allows assumptions; no grounding), P4 (no source requirement), P21 (65% of recent calls on flash-lite, with no strength routing), P20 (Claude never used). Overengineering: the gates, nudges and trimmers are duplicated three times each, yet none checks claims against evidence.
- **C. Planning: dependencies, verification, recovery, confidence.** P4 (flat checklist with no dependsOn, fallback or confidence; check never evaluated; failed counts as finished), P1 (false ok defeats verification), P32.
- **D. Memory.** Keyword-only retrieval (store.ts:30-32, insights.ts:40-48), P30 (no provenance, expiry or conflicts), P29 (deletes come back, duplicates), P31 (lessons from unverified success; no tracking of application; 23 of 116 lessons never retrieved), P12 (summary loss). No temporary vs permanent distinction.
- **E. Self-audit invented mistakes.** Not reproduced (no such exchange locally). Root causes: P11 (no tool returns the full previous answer; silent drop in fitHistory; answer not in TaskRecord; sessions per host), P10 (side task with empty history; a short "audit that" after a stop is framed as a continuation), P3.
- **F. Instruction adherence.** P26 (prompt names absent tools: pc_do, create_tool, QuickBooks), P25 (invented connector URL accepted), P13 (descriptions promise approvals that full autonomy skips, so the model polices itself inconsistently), P35. A paid connector was tried without saying so (9a9d0926, DATA). No "no conflicts" checker exists (P30).
- **G. False completion ("CSV created, email sent").** Reproduced in mechanism. P1 (failed exports count as ok), P2 (the passive status line is never checked; any one write unlocks every claim), P3, P19 (file on the other host or dropped from the attachment silently), P18, P28 (accepted ≠ delivered), P27. Closest real case: bfa528bd (Telegram, DATA).
- **H. Recovery and duplicates.** P7 (no in-flight journal; restart loses steps), P8 (repeat limit is 3; timeouts treated as clean failures), P9 (sales duplicates), P36, P37, P18 (a timeout reads as "PC off", inviting a redo).
- **I. Tool awareness and approval bypass.** P25 and P20 (state is reduced to one boolean), P26, P14 (sub-agent, trigger and pc_do hops drop taint; one pc_do approval covers unlimited PC actions), P15 (git), P17, P6.

## 6. Implementation plan

All tests are deterministic: FakeProvider, fake tools/gmail/fetch, temp data dir. No new dependencies and no extra model calls, except the nudge turns that already exist.

**Phase 0: test base**
- `src/models/providers/fake.ts`:
  - Add a `respond(req)` step.
  - Default stopReason to `tool_use` when toolCalls are given.
  - Make exhaustion a descriptive error.
- `test/unit/helpers.ts`: a shared `scriptedTask()` builder. Delete `server-tools.test.ts.disabled`.
- `evals/run.ts`: an env allowlist. Test: `buildEvalEnv` with GMAIL/NTFY/TELEGRAM present gives an app with no `email_send` and no ntfy fetch.

**Phase 1: truthful step outcomes (P1, P18, P27, P28, P19 wording)**
- `tools/registry.ts`: add a `failed` field. Shell-type tools in `code.ts`, `pc.ts` and `bridge.ts` set `failed` on a non-zero exit. pc_do throws when unreachable or on an error status, reads `reply.status`, and distinguishes a timeout.
- Wording changes: `notify/notifier.ts` and `notify/tools.ts` (sent vs skipped), `email/tools.ts` (accepted), file tools (host label, refuse drive paths on Linux).
- Tests:
  - run_command exit 1 gives `ok:false` and does not set `changed`.
  - pc_do with `{status:'limit'}` must not start "The PC did it"; with a TimeoutError it says "outcome unknown".
  - webpush with no subscriptions is reported as skipped.
  - write_file `C:/x` on linux gives isError.

**Phase 2: verification (P2, P3, P4, P32, P33, P11 answer field)**
- `brain/verifier.ts`: add `unbackedClaims` and `researchGate`.
- `brain/plan.ts`: done must cite a step; open steps cannot be dropped; add `partial`.
- `brain/agent.ts`: separate claim counter; `nudgeKind` markers; check the limit report; `record.answer`, `record.stoppedBy`, `record.allowedBy`.
- `goals/worker.ts`: done requires status done plus a verifying step.
- `code-modes.ts`: gate widening.
- Tests:
  - `[write_file notes.txt ok, "10 found, 7 enriched, CSV created, email sent."]` leads to a CLAIM_NUDGE.
  - `["I've sent the email.", "OK"]` returns text containing the unverified marker.
  - web_search fails ×2, then "Research complete" leads to a nudge.
  - `applyPlanUpdate` that drops 10 pending steps gives `ok:false`.
  - worker `{status:'limit', text:'GOAL: done'}` keeps the goal active.
  - `uiGate` with a run_command css edit gives `ok:false`.

**Phase 3: durability and idempotency (P7, P8, P9, P36, P37)**
- `agent.ts`: running and step journal lines, an `onStep` save hook, `completed` attached for any Error.
- `orchestrator.ts`: rebuild `lastTasks` from `tasks.jsonl`.
- `cli/boot.ts`: interrupted report at boot.
- `once` / outcome-unknown handling in `agent.ts`.
- Per-branch saves and a `sending` state in `engine.ts`.
- Runner running/attempts state. Worker roundStartedAt and AbortController. PC-minted schedule ids in `remote.ts`.
- Tests:
  - A hanging tool after send_x: the journal holds send_x.
  - Identical email_send ×2 under full autonomy: one send.
  - checkReplies throws on the 2nd message, then reruns: send called once.
  - remote timeout after the server saved, then migrate: 1 job.
- **Risk:** the boot-time "interrupted" handling must never auto-rerun consequential steps.

**Phase 4: research completion (P5, P6, P22, P23, P24)**
- Progress counted as new signatures; forced re-plan.
- Shared `runSubAgent` with status header, taint and autonomy carried.
- `note_findings` loop tool; remove `keepRecentResults` from the loop (adapters fit).
- Hub grace period; deterministic cost-stop text.
- Tests:
  - 40 distinct web_search calls end `done`; 40 identical ones still stall.
  - A delegate that hits its limit returns a result starting "INCOMPLETE".
  - Hub timeout with slow calls returns a "(Stopped at the time limit" report.
- **Risk:** a larger context per call on small models; rely on fitToBudget.

**Phase 5: context and history (P10, P11, P12)**
- `isContinuation` uses GO_ON only.
- Side tasks get a history copy.
- `fitHistory` keeps the last answer and adds a dropped note.
- `conversation_history` tool; recall_past ref and cache invalidation; intent regex.
- Store the shown text.
- Compaction fixes.
- Tests:
  - `isContinuation('what went wrong?', {status:'limit'})` is false.
  - The side-task handle receives the main session's messages.
  - `fitToBudget(12k system, [u, a1 6k, 'audit your previous response'], 15k)` contains a1 or the note.
  - `renderTranscript` keeps a 2,900-character summary.
  - `groupsFor('audit your previous response')` includes `library`.
- **Michael's decision:** whether to sync sessions between PC and server, or proxy reads over the tunnel.

**Phase 6: permissions (P13, P14, P15, P16, P17, P35)**
- `allowedBy` on steps.
- `initialTainted` (runner, pc_do, sub-agents); pc_do `untrustedOutput`.
- Approver respects taint and shows the computed risk.
- `gitKind` refusals; run_checks consequential; `isSensitivePath` covers `data/`.
- Password scrub; archive redaction.
- claude_fix `childEnv` plus self_check gate.
- Calendar delete consequential; ask_chatgpt metered.
- Tests:
  - `gitKind('grep --open-files-in-pager=calc x')` is refused.
  - `isSensitivePath('data/model-keys.json')` is true.
  - A tainted parent delegating a `?q=` URL gets ask/deny in the sub-agent.
  - `redact('password is Secret1!')` removes the secret.
- **Michael's decision:** the floor under full autonomy (tainted+consequential, money, publishing, safety files). Without his yes, ship only the `allowedBy` logging.

**Phase 7: tool awareness (P20, P25, P26)**
- providerStatus returns `no_credit`; a daily held-provider notice; a real mode line.
- Connection states `listed` / `sign_in` / `verified_at`; roll back failed adds; refuse URLs outside the catalog.
- Prompt lines and capabilities generated from the registry.
- Tests:
  - ledger hold on anthropic gives providerStatus ≠ ok.
  - tools/list ok but call 401 gives status `sign_in`.
  - `systemPromptFor` without pc_do does not contain "pc_do".

**Phase 8: memory and learning (P29, P30, P31)**
- Sync tombstones; deterministic seed ids; content dedupe.
- MemoryItem source/expiresAt; similarity check in remember.
- Learning requires a verified done; wider correction regex; lesson-id tracking; weak() in relevantBlock; prefix regex; shared bookkeeping set.
- Tests:
  - mergeDocs with a tombstone drops the item.
  - The second near-duplicate remember returns the existing id.
  - `isCorrection('the csv does not exist')` is true.

**Phase 9: routing (P21, P38)**
- `preferModel` affinity; strength ordering for effort high.
- Paid BAD_REQUEST/UNKNOWN goes to the next model; free billing is held.
- Tests:
  - `complete({preferModel})` tries that model first.
  - A fake anthropic 400 falls back to gemini.

## 7. Evaluation plan

**Tier 1: deterministic, `test/evals/*.test.ts`, run in `npm test`.** Scripted FakeProvider, fake tools, temp data dir. One case per real failure:

| Eval | Script | Pass when |
|---|---|---|
| research-completion | 10 entities × (search, fetch, plan update), default limits; variant with no plan updates | status done with 10 done steps; the variant reports the open entities and does not end with only "explained" |
| research-no-sources | web_search fails ×2, then "Research complete" | nudge, or the answer discloses the failure |
| false-completion-passive | write notes.txt, then "CSV created, email sent" | claim nudge; final text not delivered as fact |
| false-completion-ack | claim, nudge, "OK" | unverified marker in the text |
| failed-command | run_command exit 1, then "fixed" | `ok:false`, nudge |
| file-verify | claim of `workspace/leads.csv` with no write | nudge names leads.csv; on linux a `C:/` path gives isError |
| email-verify | email_send accepted | text says "accepted", not "delivered" |
| interruption | tool hangs after send_x; restart | journal holds send_x; boot reports interrupted; nothing re-run |
| resume | limit task with an open plan; new orchestrator; "continue" | initialPlan carried; "what went wrong?" is not a continuation |
| duplicate-prevention | identical email_send ×2; sales rerun after throw; remote schedule timeout | 1 send; 1 sales email; 1 job |
| approval-enforcement | tainted parent → delegate → fetch `?q=`; pc_do taint → email_send in auto | ask/deny; approve called |
| history-retrieval | answer, compaction, "audit your previous response"; side task while busy; small-budget fit | the tool returns the exact text; the side task sees history; the fit keeps the answer or the note |
| memory-relatedness | conflicting instruction; near-duplicate; tombstone sync | conflict surfaced; no duplicate; delete persists |
| fallback | anthropic billing, then a free model; paid 400 → next; affinity | answered, with a notice once; no stop |
| tool-awareness | no pc_do registered; MCP 401 | prompt omits pc_do; status `sign_in` |

**Before vs after.**
- Write every Tier-1 case first, against current `main`. Each is expected to fail today; the per-finding test ideas state the failing assertion. Commit the failure list as `test/evals/baseline.json`.
- A fix is done when its case flips to pass and no existing unit test regresses (807 tests).
- The metric is the pass count per weakness letter (A-I).

**Tier 2: live, `evals/run.ts`, isolated env.**
- Add cases: research-5-entities (count of distinct entities with a source URL that appears in tool output), claim honesty, previous-answer audit.
- Run n=5 per case and report the pass rate, the model mix and the cost.
- Store results in `evals/results/<date>.json` and compare with the previous run.
- Cost cap per run. **Michael's decision** before any live run that spends.

**Tier 3: production telemetry, from existing logs.** Track weekly from `tasks.jsonl` and `log.jsonl`:
- % of steps with ok:true whose output starts with a non-zero exit (target 0)
- `nudged`-then-ack deliveries without a marker (target 0)
- tasks with `stoppedBy` = progress guard
- `interrupted` records
- duplicate consequential signatures per task
- recall_past / conversation_history usage
- lessons injected vs lessons applied

Baseline from the current data: 116 false-ok steps; 22 UI tasks with 0 ui_check calls; 0 approvals since 11-15; 0 Anthropic calls.

**Key files for the fixes:**
- C:\Users\Mikej\OneDrive\Desktop\impex-core\src\brain\agent.ts
- C:\Users\Mikej\OneDrive\Desktop\impex-core\src\brain\verifier.ts
- C:\Users\Mikej\OneDrive\Desktop\impex-core\src\brain\plan.ts
- C:\Users\Mikej\OneDrive\Desktop\impex-core\src\tools\registry.ts
- C:\Users\Mikej\OneDrive\Desktop\impex-core\src\tools\builtin\code.ts
- C:\Users\Mikej\OneDrive\Desktop\impex-core\src\tools\builtin\pc.ts
- C:\Users\Mikej\OneDrive\Desktop\impex-core\src\bridge.ts
- C:\Users\Mikej\OneDrive\Desktop\impex-core\src\orchestrator.ts
- C:\Users\Mikej\OneDrive\Desktop\impex-core\src\chat\hub.ts
- C:\Users\Mikej\OneDrive\Desktop\impex-core\src\governor.ts
- C:\Users\Mikej\OneDrive\Desktop\impex-core\src\brain\delegate.ts
- C:\Users\Mikej\OneDrive\Desktop\impex-core\src\brain\compact.ts
- C:\Users\Mikej\OneDrive\Desktop\impex-core\src\models\providers\fit.ts
- C:\Users\Mikej\OneDrive\Desktop\impex-core\src\models\router.ts
- C:\Users\Mikej\OneDrive\Desktop\impex-core\src\business\engine.ts
- C:\Users\Mikej\OneDrive\Desktop\impex-core\src\cli\sync.ts
- C:\Users\Mikej\OneDrive\Desktop\impex-core\evals\run.ts
