# What IMPEX can do, area by area

What is built, with the decision record (ADR, `docs/decisions/`) and the files behind it. Moved here from the `CLAUDE.md`
"Status" paragraph on 2026-12-04 (S-07) so that two pull requests rarely edit the same lines: when a change adds or changes a
capability, edit its area's section here (one bullet per capability; detail belongs in the ADR and the PR). "Built" means it
passes offline tests and evaluations; what was checked against real services is in the last section and in
`docs/engineering/STATUS.md`. Version 1.0 (ADR-0020 to 0027) is one file, `docs/decisions/0020-jarvis-release.md`; ADR-0028
to 0031 are `docs/decisions/0028-models-coding-self-edit.md`; Stage 4 (ADR-0086) is `docs/decisions/0086-architecture-stage.md`.
Findings (E-nn) are rows of `docs/engineering/ISSUES.md`.

## Models and routing
- A free model that is writing is heard out (ADR-0370, E-1464): Kilo's answers come in pieces; the 20 seconds are for the first sign, then
  a model may write up to its own full time while it is never silent for 10 seconds. The other providers answer whole, as before.
- A gateway's list is read for more than the price: a model that stands on it under two names is in the rotation once (E-1731), and one whose own
  description says that it only calls tools and never writes is not in it (E-1732). The scout, the capacity probe and `npm run doctor` go by the same rules.
- Paid help from Claude (ADR-0401, ADR-0402; key in since 2026-12-27, one real call made, all else mocked): the one exception to $0. Claude Opus 5.6 and Sonnet 5.6 on the
  key of the owner's organization, never $100 in total ($49 PC, $40 server, $2 a day on each, $1.60 a call, `IMPEX_TASK_BUDGET_USD` a task and
  model). One door for every request (`src/models/paid/gate.ts`), a count that is written before a call is sent and only grows (`spend.ts`),
  the organization read from every reply, one count for both machines (`src/cli/sync-claude.ts`), the key locked in its file (`lock.ts`). Asked only when the free models failed
  the checks twice, a very hard task is stuck, no free model answers such work, or he names one (`src/brain/paid-help.ts`); never by
  schedules, other programs or the public line. He enters the key in the window (Models page); one sent in a chat goes to no model.
- Stress test of its own models from a text, on both lines (ADR-0398, E-1840, `src/models/stress.ts`): free models only, answers checked by
  arithmetic, never past half of a model's day on the public line. Live on keyless models: 22 models in 1 min 42 s.
- Inside the free limits (ADR-0355, E-1360..E-1369, mocked with the refusals met live): loaded tool groups give way before a
  private request is refused for size; a reply cap (Groq's OTPM) is learned; a model that refuses for hours is asked once a day;
  unattended work leaves half of each small daily allowance to the owner; on the public line a model that refuses is left and the next answers.
- `second_opinion` (ADR-0356): asks ChatGPT through the owner's own Codex sign-in on his PC, text only, 10 a day, never private
  data, unattended work or the public line. Its code answered live on the PC (2026-12-22); a model picking it in a real chat is mocked.
- Cost (ADR-0211, ADR-0214, mocked): the router skips a paid model whose worst case exceeds the task's remaining budget; `cost_report` and `GET /v1/costs` read the usage ledger by day, model and session and flag a $0 breach; the rules and the free against paid list are in `docs/cost-architecture.md`.
- Model router (`src/models/router.ts`): free models take over from each other, retries, rate-limit waits, budgets; every free call goes
  through it, and it never sees the paid Claude models.
- Groq default `openai/gpt-oss-120b`, then the other free Groq models. Models are added via `src/models/catalog.ts` (prices, optional
  long-prompt tier, `serverFallback`). The credit-aware choice of a Claude model (ADR-0015) is no longer in use.
- A custom OpenAI-compatible provider (`IMPEX_CUSTOM_*`, ADR-0020 to 0026).
- The owner's own model server (ADR-0416, `deploy/model-host/`, `docs/model-host.md`): open models on a second free Oracle Arm machine, behind a password. Outside the rotation: asked by name
  (`ask_own_model`) or when every other model failed; may take private data, never the public line. Set up for real on GitHub's Arm machine; real models answered IMPEX through it in a container; no Oracle account was used yet.
- IMPEX's own computer (ADR-0469, `deploy/model-host/computer/`, `src/computer/`), on that same server: a Linux desktop for the owner's IMPEX with the PC off. Tools `computer_run`, `computer_files`,
  `computer_screen`, `computer_state`; web pages open in its browser where IMPEX has no Chrome. Set up and used for real on GitHub's Arm machine (`model-host.yml`, `scripts/probe-own-computer.ts`), without a model and not at Oracle yet.
- The local Ollama through its own API with a context sized to each request (ADR-0111, `src/models/providers/ollama.ts`,
  `IMPEX_OLLAMA_CONTEXT`: auto by this computer's memory, 0 for Ollama's own setting); mocked only, not yet live-checked.
- ADR-0027: requests are fitted to small models (`src/models/providers/fit.ts`, error kind `TOO_LARGE` moves to the next
  model); free/open providers (`src/models/free-providers.ts`: Gemini, Cerebras, Mistral, OpenRouter, NVIDIA, Ollama; model
  chosen from each provider's own list at start-up). ADR-0160: Cloudflare Workers AI (no-training, may take private work; `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID`) and Z.ai (free GLM Flash, `ZAI_API_KEY`), offline-tested only until keys are added; Gemini takes every free model, paid and retired ones left out; `npm run models:count` counts free models per list without calling any. Measured 2026-12-09: about 60 free models listed, 14 passed a live tool call. ADR-0175: the public line's gate and broker take each model's own daily allowance (`Candidate.pool`), rotate same-tier models least-full first, rest a model on its own 429 while its siblings serve, and fall back to a plain-text model when every tool-capable one is resting; open endpoints are opt-in for the broker (`IMPEX_BROKER_KEYLESS`); `npm run models:probe` calls every free model once (plain and tool) and `npm run models:policy` proposes the broker's provider file from it. New: OpenCode Zen (keyless), MegaNova and Requesty (keys), AI Horde (text only, broker only). Keyless live probe: 16 answered (offline tests otherwise); 100+ free endpoints at $0 do not exist today. ADR-0415: three more free providers behind the owner's own key (Vaaya, OrcaRouter, Zro: 7 free models on their lists on 2026-12-26), for his own agent only, never the public line, never private work; offline-tested, none called yet. A provider marked `lastResort` in the broker file (Kilo and Horde on the public line, owner's choice 2026-12-09) is tried only after every other one and gets only the message's own words: no memory, history, attachments, tool results or tools; never a private request (PR 119). A public user's daily allowance counts messages, not model calls (tool rounds, retries and the planning call are free of it; a call that never went out is refunded), default 60 messages and 400k tokens a day; `unlimitedAccounts` in the operator settings exempts the operator's own account (the provider pools still apply).
- A request over the size a provider states is not sent to it, and a model that never answered is asked ever more rarely (E-1544,
  E-1545); a model that is free again is asked before a task gives up (E-1543); a coding request loads the code tools only (E-1540,
  E-1541). Live: `docs/evals/coding-live-2026-12-22.md`.
- ADR-0028 to 0031 (`docs/decisions/0028-models-coding-self-edit.md`): the usage ledger (`src/models/limits.ts`: limits
  learned from reply headers and refusals, a model without room is skipped, the router waits up to `IMPEX_MAX_WAIT_MIN` when
  all rest); several models per provider chosen from its own list; usage-based switching before the limit
  (`IMPEX_SWITCH_AT`, ADR-0031); keyless endpoints (OVHcloud, LLM7, Pollinations; `IMPEX_KEYLESS`); keys pasted on the
  Models page (`data/model-keys.json`); the `models` tools, `add_model_key` and the `get-a-free-api-key` skill.
- Hard requests go to the stronger free models first (`isWeakModel`, ADR-0086); so do a task's calls after its first tool step and
  jobs that send, schedule or notify (ADR-0285, E-99; mocked only).
- Model scout (ADR-0089, `src/models/scout.ts`, `IMPEX_MODEL_SCOUT`, `npm run models:scout`): every free provider's list is
  judged (free, terms, chat, tools, context), new models get a live tool-call test within a per-provider budget, verified ones
  become the rotation, dead ones leave; NVIDIA and NVIDIA-hosted free models are excluded as evaluation-only
  (`IMPEX_SCOUT_TRIAL`), from the scout and, since E-250, from the production chain whether the scout is on or off; the keyless Kilo Gateway is a provider; runs daily on the server.
- Kilo and OpenRouter serve production from concrete free models only (`eligibleModel` in `src/models/free-providers.ts`,
  E-43, ADR-0089 addendum): never a router (`openrouter/free`, `kilo-auto/...`) or an `nvidia/` id, whether it comes from the
  list, the fallback, the scout file or `.env`; on a gateway only today's list counts (nothing from the scout file or `.env`
  before it is read, every entry of an id must be free, the newest refresh wins, and the router asks again at the call:
  `mayCall`).
- Free-model resilience (ADR-0102, `docs/decisions/0102-free-model-resilience.md`): no provider is written off for good (a
  refused key or request rests it, then it is asked again), a new key lifts the old refusal, a 429 on an allowance shared by a
  provider's free models rests them all (`sharedAllowance`), a provider whose models fail together rests as a whole, a model's
  health fades after 30 minutes and is kept per kind of work, and model benches survive a restart;
  `test/unit/router-resilience.test.ts`. Its 2026-12-04 addendum (E-60 to E-65, `test/unit/router-stress.test.ts`): an
  unforeseen answer (`UNKNOWN`) goes to the next model, errors said with HTTP 200 keep their body's code, `Retry-After: 0` is
  no word, a busy server's Retry-After is kept (15 min at most), failed connections are not counted (`ledger.unsent`), and
  timeouts on three providers at once bench nobody.
- Paid models held back at $0 are named (ADR-0094). Services billed per use (SMS, ElevenLabs, `ask_chatgpt` through the OpenAI API) run only when `IMPEX_PAID_SERVICES` names them, whatever the budget: a tool that bills declares `paid` and the registry refuses it otherwise, before grants, approvals or autonomy, failing closed (E-85, E-89, `src/config/paid.ts`).
- A new mail he dictates needs no private model (ADR-0371, E-1463); replies in a thread and anything after reading private data do.
  A held read does not close the request: the rest of it goes on (E-1477).
- Private business data (ADR-0109, S-02, `docs/decisions/0109-private-data-stays-off-training-providers.md`): each provider
  has a `dataUse` read from its own terms (`PROVIDER_TERMS` in `src/models/free-providers.ts`; Gemini, Mistral, OpenRouter
  and LLM7 may train, Kilo and Pollinations unknown); mail, contact, calendar, Drive and Business OS results are
  `privateOutput`; the mark is kept in the conversation, its summaries and the task's scope (`src/models/private-data.ts`);
  a request that carries it goes only to no-training providers (Groq, Cerebras, OVHcloud, a local Ollama) unless Michael
  sets `privateRouting` off on the Models page. When all of those rest (a keyless endpoint's 429, a hung local model),
  such a request waits for the first to free up within `IMPEX_MAX_WAIT_MIN`; one refused as too long is sent again at
  once, fitted smaller; a failure names the model that refused it as too long and the way out: a free Groq or
  Cerebras key on the Models page (E-109). Measured 2026-12-06: no free private-safe model could take a mail step on
  either machine (ADR-0109), so mail tasks fail closed with the reason until a provider or Michael's setting changes. Mocked only.
- The same mark on the other ways such data came in (E-93, ADR-0373): services he is signed in to (Stripe, HubSpot, Notion, Slack, any
  unknown one; not design, code, hosting), local MCP servers given a key, his own pages in the browser (mail, calendar, files, chats,
  bank, connected sites), files a private task wrote (`data/private-files.json`), saved mail, contact cards and tables of people, his
  own message when he calls it confidential or it holds a card, IBAN or social security number, and what the PC reports for `pc_do`.
  Rules in the prompt leave out addresses and names; lessons from private tasks stay in private conversations. His own model endpoint
  counts as private only with `IMPEX_CUSTOM_PRIVATE=on`. What a private task leaves behind keeps the mark (E-1498): lists,
  reminders, goals, skills, workflows, project folders, summaries and alerts, old messages found again, inline replies to a private
  report, question or list; so does a run that a new mail starts. Words he dictates stay ordinary. The event log keeps no words of a
  private task's failed call. Its search words do not go to Exa, nor its text to MyMemory, which keeps every text. Mocked only.
- Which files a command shows is read from the command (E-93, `src/models/command-files.ts`): wildcards, `grep -r`, `find -exec`, `xargs`,
  variables, loops, python/node/perl code, PowerShell; copies, new names and IMPEX's own `data/` count too. 3,600 random commands really run in
  bash: of 1,088 that showed a private file none missed, 36 marked for nothing. Not seen: what a program opens by itself.
- Which private route exists (ADR-0221, E-610, `src/models/private-routes.ts`): `app.privateRoutes()`, the status page's "Business
  data" item and a doctor line say, per route (Ollama on this computer, Groq, Cerebras, Cloudflare, OVH keyless), whether it is
  usable, tight (free allowance below one business step: Groq's 8,000 tokens a minute), scarce (OVH: one request a year),
  resting, off or not set up, and the free ways to add one (Ollama + a small model, a Groq key, Cloudflare Workers AI; never
  Cerebras, which needs a card for new accounts). While strict routing is on and no route is usable or tight, a call to a mail,
  contact or customer-record tool is held before it reads anything, with the plain reason; nothing falls back to a provider that
  may train. Mocked only; no Ollama or keyed route was reachable to check live.
- Small-window requests (ADR-0282, E-255, `docs/decisions/0282-small-window-requests.md`): every task call carries a
  small-window form (`ModelRequest.compact`: a 1,028-character prompt with every guarding rule, fewer notes, the loaded groups
  plus a core of tools, the rest behind `load_tools basics`), and the router sends it, parameter notes left out, to a model
  with under 24,000 characters of room (free Groq: 8,000 tokens a minute). A mail step: 26,942 characters whole, 12,107 small.
  A request that cannot fit even so fails at once with the limit in numbers; every `usage.jsonl` line has `sent` sizes by part.
  Mocked only (stub `fetch` playing Groq's free tier); not run live on Groq.

## Agent loop, planning and evidence
- A chat question stays a question (2027-01-01, `docs/evals/smart-live-2026-12-31.md`): one that ends asking about a scene in which something is made orders nothing
  (E-2900), and an order with a question behind it stays an order (E-2906); behind a question, bold text in an answer is a song's name only with a singer or a word of
  music, behind a typed line it is one (E-2901, E-2909); an answer that follows a check does not open with words about the try nobody saw, and loses no fact with them
  (E-2902, E-2908); news or a plan that asks for nothing comes with a sentence saying that it is no job (E-2903, E-2907). Measured live with `npm run eval:smart:live`
  (80 questions, free models): what a free model does with that sentence is its own doing (told messages without a look-up: 16 of 18 in three runs).
  A message that brings its own code, or asks for a small piece of it, names no file or project of his and wants nothing else beside it is answered in the reply
  (E-2912, `src/shared/code-in-reply.ts`): the plain prompt, one sentence for it, no saved skill, and a project tool group only at the second asking; a second job
  beside the code ("... and remind me at 5") makes it an ordinary message. Live, five runs of 13 such questions: no workspace step, 64 of 65 right, the median
  fix in 12 to 65 s where it took 75 to 93 (`docs/evals/smart-live-2027-01-01.md`). Open: E-2904, E-2905, E-2910.
- Plans are read in the forms small models send them (E-1462): JSON text, other names for the list, "completed", steps inside steps, a
  title with its number left out. What a step claims is held to the task's record as before.
- What backs a plan step (ADR-0125): the results are dealt out, one to a step (E-1871); one may back several whose notes repeat it (E-1474), if what was made (the tool, its
  input, its result) holds the word that sets each step apart: an invoice for Bob is not backed by the offer for Alice (E-1774). A step for somebody else needs something that went out (E-983,
  E-1778), a reminder, a calendar entry or a picture the call that makes it, a look-up more than the clock or a contact (E-1875). A step left open is closed when the record shows the very thing it names (E-1870). A step resent in slightly other words is the same step (E-1591); open
  steps joined into one are replaced by it, a draft of something else is not (E-1609, E-1774). A skipped step nothing called for keeps no job open: one planned for a case that did not come up, or all about
  version control, but no push for something online (E-1590, E-1774). A call refused for its input did nothing (E-1595, E-1606, E-1735). The answer hands the finished file to Michael, never
  a thing to somebody else (E-1605, E-1774); a look-up given up does not undo a dictated mail that went out (E-1607).
- "Remember that …" with no step that tried `remember` goes back once (E-1608): the phone book alone does not say who somebody is.
- The file he asks for (ADR-0206): a format he names for a thing decides its kind and asks for that file ("a packing list as a PDF", "excel please"), one for each thing when he orders several; a file he
  says he does not need is not asked for, and "a 200-word report" or "in one word" names no program (E-1779, E-1873..E-1876). Known gaps: "Convert this Word file to PDF" and a format said before the order ask for none.
- What the answer is held to besides (E-1597, E-1602, E-1603): a made file's link is put right by its id and offered once, the newest, unless the answer names two of one name apart (E-1775); a weekday
  that is not its date's own goes back once, for dates from 1924 on (E-1777). After 12 web reads outside a playbook the model is told to answer from them (E-1592).
- Common sense on both lines (ADR-0379, E-1521..E-1538): a guess may decide what is looked up, opened or read, and the answer names it; it never
  decides who gets a message or money or what is deleted, there IMPEX asks once. In code: typos in the words that choose tools, in control words
  and in names (`src/shared/typos.ts`), "no" and "no i meant ..." about the last answer (`common-sense.ts`), messages sent while an answer is
  being written, yes and no in other words (`yes-no.ts`), time zones as people say them (`zones.ts`), closest names for a file, app, list,
  contact, connection or note that is not there, questions for approval in plain words with the reason (`approval.ts`), failures in plain words.
  English word lists. Mocked, and nine live talks with free models in a container; not deployed.
- "I've fixed it" without a step behind it (E-1531, `src/brain/{word-work,kept-elsewhere,past-claims,own-words}.ts`): words written in this talk are changed by writing
  them again; whatever is kept elsewhere ("the title of my YouTube video") is not, and IMPEX then says that nothing outside the chat was changed. A text he asked for that
  itself says "I sent" is no claim. A plain question gets its answer: "was sent" is a fact about the world, and about his own things it needs a lookup or his own words
  (`src/shared/asks.ts`, both lines, E-1917). Measured on random requests, code only (`docs/evals/song-lookup-2026-12-22.md`); mocked, not deployed.
- Forwarded chat text (ADR-0286, E-456): a message forwarded into Telegram or WhatsApp is held in `inbox/attachments/` and never read as a command, an approval answer or Michael's request; the sandbox runs only on a patched Node (24.13.0 or 25.3.0+, E-454); a plan step that sends or posts something needs a successful non-read-only tool step before the model may mark it done (E-194). Mocked tests only.
- Agent loop with planner (`update_plan`) and deterministic verifier (ADR-0008); compaction of long sessions, the `delegate`
  sub-agent and live evals (ADR-0017).
- The verifier sends a task with open plan steps back again each time it made progress since the last such turn (a tool
  step succeeded or a step was closed), at most 12 times; the answer checks (claims, hand-backs, questions) keep one turn of
  their own (E-128).
- Loop guard and intent-based group loading in the agent loop; a computational-thinking system prompt (ADR-0020 to 0026).
- ADR-0027: old tool results are cleared from the model's view, read-only tool calls of one turn run in parallel, memory is
  sent by relevance. Token audit (E-74 to E-76): older results of the running task are kept by count and size and an older
  call's long arguments are cut (`keepRecentResults`; the saved conversation is never changed), tool groups stay loaded only
  for the recent part of a conversation (`recentFrom`), and task records say what was sent by part (`sent`).
- Execution evidence (ADR-0094, `docs/decisions/0094-execution-evidence.md`, progress
  `docs/archive/PROGRESS-reliability-overhaul.md`): tool errors classified (transient, ambiguous, auth, invalid), read-only
  retries, per-call time limits and a per-service circuit breaker in the registry; an action that failed, was refused or has
  an unknown outcome is listed after the answer and the task is not `done`; changed code is done only when the newest run of every check after the last change passed (E-110)
  and one of them was a whole check, not a run of only some tests, run so that a failure shows in its exit code (E-130);
  a workspace's writes are code changes and its sandbox runs are checks, and a passing run whose script, written in the task,
  never ran or loaded what was built (a copy of its logic, a grep of its text) does not count (E-122, `hollowCheck` in
  `src/brain/evidence.ts`); an answer that says checks passed against that record loses that sentence and the reply opens with
  what the record shows (E-123, E-325, `recordFirst`, ADR-0285); a small model's reply to a task that acted opens with the
  record's one-line-per-action account (E-99); a
  reply still cut off at the length limit after two continuations gets one pass without tools to finish it, or is labelled
  an unfinished draft (E-124); a call refused for its input before it acted (a schema failure, or a tool's `NotAttempted`:
  no extension, wrong format, missing field) is settled by a later success of the same kind that acts on everyone it named,
  wherever it puts the result, so a deck made as `composting.pptx` after `slides` was refused is done (E-96); MCP actions
  never replay; `npm run eval:reliability` (54 scenarios).
- What he orders is held against the record (E-1877): "done" without the step goes back once. The fact he gives after IMPEX's question goes
  on with the order, on both lines (`src/shared/his-answer.ts`); the public line sends a missing file back once (E-2017). Gap: of two orders in one message, one done passes.
- Planning and execution engine (ADR-0125, `docs/decisions/0125-planning-and-execution-engine.md`): requirements `R1..Rn`
  from the objective's numbered list or one bulleted list of work (`src/brain/requirements.ts`; constraints and context are
  not requirements) live on the plan and are re-seeded by `restorePlan` after a restart (E-190, E-191); `update_plan` steps
  take `after` (dependencies; cycles and premature start or done refused) and `superseded` + `replacedBy` (a replan: done
  work stays, a replacement must still be open and inherits the requirement; a clear failure it worked around is noted, a
  refusal or unknown outcome never, E-192); plan `version` and `changes`; `readySteps`, `criticalPath`, `planLevel`;
  `decideCompletion` (`src/brain/completion.ts`) is the one done/incomplete decision, its reasons stored as `incomplete` on
  the task record with `level`; read-only calls of a turn run at most 6 at once (E-193); the plan goes into the restart
  journal. `npm run eval:planning` (15 scenarios with deliberately bad scripted models): main 12/15 with 2 false
  completions, now 15/15 with 0, 66 model calls against 67. Mocked only; not run live.
- Intent, plan closure and deliverables (ADR-0205, ADR-0206, ADR-0218): a plan step (started or never advanced) its own record backs
  is closed by the runtime when the model never closes it (E-330, E-421), also when the call that was to settle the plan fails; a request for a spreadsheet, presentation, website, app or a named-format document, also in other words ("something I can open in Excel", E-492), gets one
  tracker line of acceptance criteria, and the record is checked: no file made, placeholder text, a total row that does not add
  up, a deck of one slide, a page without title/viewport/labels, code unchecked after its last change. Problems send the model
  back twice and then end the task incomplete (`deliverable_incomplete`); "Done." alone to a question or a request for words goes
  back once (E-1493); what cannot be checked (page never opened in a
  browser, totals never recomputed, program never launched) is said under the answer. Not applied to unattended runs.
  `npm run eval:planning` 21 scenarios (main 15/15 plus six new, four red on main). Mocked only; not run live.
- Durable done (ADR-0090): `update_plan` done needs a tool result since the step opened and a goal is done only when
  verified; tasks checkpoint into their conversation before every no-replay action.
- OpenCode audit fixes E-26 to E-34 (`test/unit/audit-e26-e34.test.ts`): a request that names an outbound action, or a claim
  about a CRM record, calendar event or invoice, needs a successful changing tool of that kind (`claimsAskedAction`,
  `claimsUnrelatedAction`); one tool result backs one plan step; a compaction summary of untrusted text keeps the mark for a
  continued task.
- How a step ended is taken from facts (E-1549, E-1587, E-1588, E-1642, E-1643): the shell is asked how each program of a pipe
  ended (`src/shared/exit-codes.ts`); a failed step is settled only by what does the same (tests by tests, a push by a push, a
  refused write by the file holding that text), never by a mere look (`src/brain/evidence.ts`, `command-kind.ts`, `made-good.ts`).
  Tested with scripted models in real bash and PowerShell; limits: E-1649.
- A Linux-style command line on Windows (ADR-0525, E-2920, `src/shell/for-powershell.ts`): `run_command` and `shell` run `a && b`, `a || b`,
  `2>/dev/null`, `| head`, `| tail`, `| grep`, `| wc -l`, `ls -la`, `find -name`, `curl -s`, `mkdir -p`, `which` as the PowerShell they mean. Only forms
  that cannot work in Windows PowerShell 5.1 are rewritten; quoted text (an `ssh` line), valid PowerShell, anything unsure and anything that
  deletes stay as written, a line that 5.1 refused as a whole runs only when each part of it says the same in both shells, and the guards judge the model's own line. A failure says what ran. Text tests everywhere; chains, pipes, listings and searches in the real
  PowerShell 5.1 on GitHub's Windows machine; not yet counted on the owner's PC, where a quarter of all commands had failed.
- Time for a command (E-2927, `src/shell/time-limit.ts`): a test run, a build or an install that names no limit gets ten minutes in `run_command` and
  `shell` instead of one or two, a server or a watcher does not; a command stopped at its limit says which limit it was and how far `timeout_s` can go. Stand-in shell and real bash.
- Work of several parts, live (`npm run eval:work:live`, E-2920..E-2926): ten jobs on real free models, each on a fresh IMPEX: a report from
  a sales file, an invoice, a dead link, three things at once, a business pack, a trip plan, a program, a correction, a decision from an
  earlier conversation, a scheduled job that then runs; a website, a web app and a win-back mail run only by name. Main c0be844: 7 of these
  ten at best (invoice asked before writing its own file, the weekday job ended "incomplete"); with ADR-0525: 9 of 10, one run, in a
  container (`docs/evals/work-live-2027-01-01.md`; the trip plan failed once and passed alone). Not in `npm run check`.
- Execution engine (ADR-0095, `docs/decisions/0095-execution-engine-gaps.md`, matrix
  `docs/audit/2026-12-02-execution-engine-capability-matrix.md`): messages sent while a task runs join it (`POST /v1/steer`,
  `STEER_PREFIX`/`withoutSteer` in `src/brain/steer.ts`; late ones come back as `unanswered`); conversations can be renamed,
  searched, archived, deleted (to `sessions/deleted/`) and forked (`_threads.json`), and a goal is its own named thread under
  the one that started it; background processes (`process_*` in `src/tools/builtin/processes.ts`, ended by Stop, delete,
  lifetime and exit); tasks Michael started are carried on after a restart (now ADR-0301; unattended ones never); lifecycle hooks in `data/hooks.json`
  (`src/hooks/hooks.ts`, exit 2 blocks); repository AGENTS.md/CLAUDE.md added to code tool results
  (`project-instructions.ts`, never untainted from a downloaded repo).

## Tools
- Songs (ADR-0378, E-1520, E-1539, `find_song` in `src/tools/builtin/song.ts`, both lines): names a song from words in it, misspelled or half remembered, and
  gives the next line out of the song's own text (Apple's and Deezer's search, LRCLIB; free, no key). The runtime looks it up before any model when
  the message asks for just that; "continue" and "no" stay on the song. Six lines a song and conversation at most, then a link. Never a line from
  memory: not found is said, and a line a model quotes in a longer answer (a card, a caption) is held against the song (`src/shared/song-quotes.ts`). A line somebody only
  typed never goes out by code: a song an answer names for it is looked up by title and singer, and the line is compared here (`src/shared/song-named.ts`, E-1912). Measured live from a container (`docs/evals/song-lookup-2026-12-22.md`); not deployed.
- Capability registry, adapters, teams, strategy, PC scopes (ADR-0250..0253, mocked): `capabilities about "<need>"` ranks what exists and says use / connect / build an adapter / ask Michael (a need that names a known service goes to that service, connected or not, E-763); an adapter is a reviewed `node:`-only script tested in a Node permission sandbox and registered restricted (asks every run, revocable; only where self-written tools are allowed); `team` runs up to 8 owned parts in waves with a shared findings board and says "unproven" until 5 + 5 measured tasks; `data/strategy.jsonl` (counts only) nudges free-model order and gives estimates; the PC worker has six scopes (files, apps, input, screen, shell, browser) the owner turns off or on for a time by plain words.
- Tool failures and prompt size (ADR-0215, mocked): anything a tool throws becomes its own words (never `[object Object]`, never a crash) cut at the answer cap; the always-sent tool specs are 13.8K characters (lists load with `schedule`, `delegate`/`team` with `delegation`), held by `test/unit/prompt-size.test.ts`; a booted server's first request for a plain question is 18.1K characters, about 5,600 tokens (E-419).
- Tool contract (ADR-0210, mocked): a tool's output is checked (a malformed result is an unconfirmed outcome, never a success), `ToolRegistry.manifest()` lists every tool's permission, cost, timeout, retry and idempotency, and a service failure names registered alternative tools without running them. `auditManifest()` runs over the real app in `test/unit/tool-contract.test.ts`.
- Built-in: datetime, calculate, get_weather, web_search, fetch_url, memory, scheduler, MCP; `screen_read`/`screen_act` and
  image input; the `world` tools; on-demand tool groups (`load_tools`).
- `web_search` asks one source after another (ADR-0369): DuckDuckGo; Exa once the owner connected it (free, no account, E-95) and, on the owner's own
  IMPEX, Parallel's free search for agents, both never for a task that holds private data, Parallel not for a question that names somebody's address or number; Bing only when
  its page is about the question, not only its first word; Wikipedia, said as such. With none of them IMPEX says search is down. The public line never asks Parallel. Live from a
  container (`docs/evals/web-search-2026-12-22.md`); server and PC not measured. `get_weather` turns to the US National Weather Service when Open-Meteo refuses (E-1467).
- Pages are read article first, menus behind it, packed pages unpacked, in the encoding they name (E-1461, E-1465, E-1471); a site's odd status
  is a refusal (E-1470). A link that a tool marked `listsLinks` (`fetch_url`, `research_read`) listed is read without a question, letter for letter (E-1469).
  A site that turns programs away is said to do so, with what to do instead (E-1594).
  Of a long page `find` shows the parts that have the words, a section named by them first and whole (E-1739, `src/shared/passages.ts`).
- Tables keep what they were given (E-1596, E-1599..E-1601): ZIP codes, phone numbers and long ids stay text, rows and csv text are both taken, a row
  with more cells than its header is refused with the line. Weather rows and the date tool name today, tomorrow and the weekday (E-1478, E-1593);
  a currency rate is given in full, never rounded first (E-1733); the forecast has both units, first the one people read at the place (E-1770).
- Every IMPEX program runs on the owner's clock (`IMPEX_TIMEZONE`, on a UTC server New York): "today", "until tomorrow", daily counts (E-1737).
- The tools that make the file he asks for are loaded from the first step, whatever words he uses (`makerGroups`, E-1466).
- Gmail search/read/draft/send (ADR-0009) over several accounts with an `account` argument, `email_accounts` and sends that
  never guess the account (ADR-0085, `src/email/accounts.ts`); `email_send` keeps a hash-only sent ledger
  (`data/email-sent.json`, ADR-0090); `google_calendar_delete` is consequential (E-26 to E-34).
- Attachments of his mails (E-2225): `email_read` with `attachment` reads PDF, Office, text, web page and calendar invite, up to 25 MB; `save` keeps the
  file in `workspace/downloads`; programs are refused. Scans and photos of paper (E-2226): `read_document` and `email_read` have a free model that sees
  copy each page, always as private data, 10 pages a call; the public number reads the first 2 pages. With strict private
  routing that is Groq's `qwen/qwen3.8-27b`. Mocked only.
- Mails for later (E-2229): `email_send` with `at`; listed, moved and cancelled with the schedule tools, sent by code at its time without a model,
  tried again for about an hour, up to 12 hours late, else he is asked. An order that names a time is never sent at once unasked. Mocked only.
- Who waits (E-2230): `followups` lists whom he waits for and who asked him something he has not answered, from Gmail conversations, by code;
  `followup_set` settles, ignores or puts one off. A weekday look (chat or Automations page, off by default) tells him each one once, without a model. Mocked only.
- Undo (E-2232, ADR-0418): "undo that" and "redo" take back or repeat what his last message changed in files, lists, notes, contacts, skills and reminders,
  by code; `recent_changes` lists the last 30 days, `undo_change` takes back one of them. Not commands, sent mails or the public number. Mocked only.
- Backup (E-2234, ADR-0419): what IMPEX knows as one file, made daily and when asked (`npm run backup`, `/backup`, `data_backup`, `/v1/backups`), without keys,
  settings or permissions; put back at the next start after a yes, with a backup of how things were first. Not the public number. Mocked only.
- Sound under damage (E-2235): a data file without its list comes back from its last good copy, two IMPEX on one folder lose no notes, a
  damaged conversation is called damaged, a full disk ends no talk, and IMPEX drives only the Chrome with its own profile. Mocked only.
- PC control tools (`src/tools/builtin/pc.ts`, `IMPEX_PC_CONTROL=on`, Windows) and browser control through the Playwright MCP
  server (ADR-0018); `trustedHosts` for a browser server; browser `target`s written as `link 'Next'` are resolved to snapshot
  refs (`uiControl` in `impex.mcp.json`, ADR-0087).
  A named picture and every PDF from the browser go to `workspace/downloads`, never over another file, and the answer names the path; page
  text goes to `.playwright-mcp/saved`; a place outside IMPEX's folder is refused (E-1940, E-1941). With full access, once a page was read:
  only the file or folder he named or called by its kind ("my resume", "the beach photo") is uploaded, never one with secrets
  (`src/governor-uploads.ts`, E-1945); no page script, no script or file address; only his own words are typed; a control is pressed by the
  name the page gives it, read again right before, and one without a name is refused (E-1754, E-1942, E-1943, E-1946, ADR-0087).
  `npm run check:browser` lets a bad page and ordinary jobs loose on the real browser server and IMPEX's own Chrome, with made-up
  files, on Windows in CI too.
- The `code` tools (`src/tools/builtin/code.ts`) and coding prompt (ADR-0028 to 0030).
- Exact calculators in the `data` group (`receivables_aging`, `compare_periods`, `plan_dates`, and a `categorize` step in
  `data_table`, ADR-0101). A table is read up to 300,000 rows and to what fits in memory: a longer one says so, and a join or a
  playbook refuses it (E-2040, E-2043). Pages, feeds and files from elsewhere are read up to 2 MB (E-2041).

## Safety, autonomy and owner rules
- Governor (`src/governor.ts`): allow/ask, taint tracking, configurable grants (ADR-0011); autonomy `ask` (default) | `auto` |
  `full` (ADR-0014); approvals (REPL y/N, yes/no in Telegram, iMessage, WhatsApp and email, with the reason when it is more than the risk, E-1485); the approval desk (ADR-0020 to 0026).
- Egress and secret reads (ADR-0195): model-chosen URLs go through `fetchPublicFollowing` (per-hop address check) and `mayCarryOut`; free text for a third party through `textMayCarryOut`; sensitive files by `isSensitivePath` incl. symlink targets; `qr_code` is local; public `email_send` only from the draft just shown. Mocked tests only (`security-*`).
- Restraint for work IMPEX would give itself (`src/brain/initiative.ts`, `IMPEX_INITIATIVE`, governor `mustAsk`, ADR-0086).
- Local commands and Michael's own files are not third-party text (`src/tools/builtin/trust.ts`) and an answer that hands him a
  runnable step is sent back once (`handsBack`, ADR-0086).
- A question about work his message already asks for (in the answer or an `ask_michael` pop-up) goes back to the model once;
  secrets, spending, deleting and, after outside text, addresses he never gave stay his (ADR-0110, `src/brain/hesitation.ts`).
- An answer that stops to wait for him to say "continue" ("Say continue and I'll do step 2", "pausing here") goes back to the model
  up to three times, coding verbs count as work requests, and the limit stop says "say continue" (ADR-0300, E-1100, E-1101).
- The window's sign-in card takes the access key when no password exists (ADR-0300, E-1102); Google errors point to Settings, Connectors.
- ADR-0087 (`docs/decisions/0087-user-directed-actions-are-not-asked-about.md`): on `auto`/`full` a call made after reading
  untrusted text still runs when everything it carries is in Michael's own words (UI clicks, key presses and navigation he
  asked for never prompt; page-written text, links, commands and sending/destroying controls he did not mention still ask;
  outside UI tools a call must carry at least one of his words, matched as whole words).
- ADR-0099 (`docs/decisions/0099-full-access-never-asks.md`): on `full` a task that has read third-party text is never asked
  about; `src/governor-refusals.ts` refuses the few dangerous actions his words did not ask for, typing page-written text
  included (replaces the "still ask" part of ADR-0087 for `full`; `auto` unchanged); his send words are read as
  requests, not nouns, and "email bob@x.com that"/"tell her"/"add the sender to my contacts" count, an address or name he
  wrote holding `email_send`'s recipients, an address after his own send word too, and delete/spend words read as
  requests as well (`src/governor-asked.ts`, E-81, E-90, E-91); a business profile's excluded domains
  hold every outbound path. What he tells IMPEX not to do is never read as asking for it, on the public line neither
  (`src/shared/forbids.ts`, E-1745..E-1747; English only, known misreadings in the ADR).
- ADR-0280 (`docs/decisions/0280-traceable-recipients.md`, E-256, E-131): at every autonomy level a draft, send, share or
  invitation goes only to addresses the task can trace (his words, results of tools that ran, his contacts, his own
  addresses; never the model's own text); "send me"/"cc me" bind to `IMPEX_OWNER_EMAILS` and the Gmail accounts, a name to
  his saved contact, and contact data written after outside text is marked as such. Mocked only (E-907 lists the limits).
  An address he says aloud, writes with spaces or confirms with "yes" counts; one read off his photo of a card may be saved
  and is asked about once before a mail goes there; notes, lists, reminders, goals and skills keep no address or phone number
  nobody gave (E-907, E-1205, E-1487). One IMPEX made up stays a guess when a tool, an old chat or its own notes repeat it
  (E-1496, E-1497).
- The owner's safeword (ADR-0404, `src/override/`): set, said, changed and closed in his own iMessage chat, the window or the
  terminal; heard by code before anything is kept, only a salted slow fingerprint on disk (`data/safeword.json`, synced to the
  PC). For an hour his requests run without a question; what his own rules, a doubt after outside text or an unknown address
  would refuse becomes one question; IMPEX may change its own code, each file kept first and its guard only on his yes; jobs from the phone carry a signed proof to
  the PC. A yes to money, a stored secret or full access counts only from his window or phone. Money and the code of its limits, stored secrets, permission files, the emergency stop and the self-check stay. Not on
  the public number, not by voice, mail, Telegram or WhatsApp. Mocked tests, the window in a real headless Chrome
  (`test/unit/safeword*.test.ts`, E-1920).
- The no-guardrails setting (ADR-0478, `src/override/guardrails.ts`): one switch in Settings, or "guardrails off" typed in the window or his own line; off by
  default, on until he ends it, carried to his other computer. Everything runs at "full", his own requests without a question, one question instead of a refusal
  where a rule of his or outside text is against a step, Dive without questions. No model, tool, page or program can turn it on. Money, stored secrets, the
  emergency stop and IMPEX's safety code stay as they are without it. Mocked (`test/unit/guardrails-adr0478.test.ts`), the button in a real headless Chrome.
- Owner directives (ADR-0090, `docs/decisions/0090-owner-directives-and-durable-done.md`): Michael's standing rules
  (`src/directives/`, `data/directives.json`, synced): set or lifted only by his own message (plain-code reader before the
  model, checked `rules` tools), enforced in the agent loop and the Business OS before any grant or autonomy, followed up
  only while they hold something; "resume emails for Saunders" opens a rule about everybody for that business only (E-2029),
  "go ahead and email Bob" lets one mail through and keeps the rule (E-2281), and the Business OS workers ask the same rules (E-2280).
  What an app he orders must never do is no rule (E-2650).
- The server fence (ADR-0091): beside computer control at `auto`/`full` the Business OS runs only on a fenced Linux server
  (`src/shell/fence.py`, Landlock: every process IMPEX starts; a new spawn of anything the agent can influence must go through
  `fencedPlan` or `runProcess`; in-process tools refuse the same paths, `src/shell/hidden.ts`).
- Credentials never enter memory and a restated fact retires the old note (`supersededBy`, ADR-0094).
- Protected safety code and permission state (ADR-0281, `src/tools/builtin/protected.ts`): one list (governor, rules, grants,
  trust, fence, secrets, logger, registry, $0 rule, settings table, the code and PC tools) refused by every writing tool;
  `.env` and the grant/stop/rule files in `data/` too; a command that names one to write is refused, one that changes safety
  code anyway is undone and fails. `write_document`, `data_table` and `transcribe_audio` save only in the workspace or the
  user's Desktop/Documents/Downloads. Only the system's temp folders count as third-party (E-326). Mocked tests only.
  A background command (`process_start`) has the same check (E-1647); what no check sees yet: E-1648.
- Outside text in commands (E-1546, E-1547, E-1581, E-1644..E-1646): a command line is read as bash or PowerShell reads it
  (`src/shared/command-text.ts`, `command-parts.ts`, `powershell-text.ts`); each program is judged by what it can reach, and a script
  written earlier by what it reads (`trust.ts`, `code-reach.ts`, `new-files.ts`); what is unknown counts as outside text. Files the task
  made itself in the temporary folder are its own (`scratch.ts`). Compared with real shells on random commands; not on the owner's PC.
- What IMPEX keeps for itself (ADR-0408, `src/shared/own-files.ts`, `own-state.ts`): every tool that starts a program runs under
  one guard; a change to IMPEX's own files is put back, kept in `data/set-aside` and told. Real programs on Linux, not tried on
  Windows by hand.
- IMPEX's own window (ADR-0408, `src/tools/builtin/hands.ts`): its keyboard and mouse look before every press and never operate it.
  The scripts ran in PowerShell 7 against a stand-in for Windows; `hands-windows.test.ts` runs the look on GitHub's Windows.
- IMPEX's own address (ADR-0408, `src/tools/builtin/own-door.ts`, `src/config/own-secrets.ts`): no program or browser tool of IMPEX
  speaks to it or starts a second IMPEX, and what stands in its settings never reaches a model. It reads text; it is not a wall.
- Who is asking (ADR-0408, `src/http/who.ts`): once IMPEX knows its desktop window, only that window and his phone give orders and
  say yes; the sign-in code alone looks and stops. Tried in the real Electron window on Linux with IMPEX killed, restarted and updated;
  not yet on Windows, nor over a real link between his computer and the server.
- The server's fence (ADR-0091, ADR-0408): on for every server that runs commands, and open for the workspace IMPEX works in. The
  file, code, document and program tools were tried behind the real kernel fence in the server's folder layout, on a copy.

## Memory and learning
- Long-term memory, saved sessions and deterministic lessons; `recall_past` searches every past talk and task in one index that reads
  again only what changed, in small steps (`src/tools/builtin/past-index.ts`, E-1499; mocked, sized like the server); skills (`save_skill`/`use_skill`, ADR-0017); 31 seed skills and 8 business playbooks, seeded only when `IMPEX_SELF_IMPROVE=on` (default off, E-413).
- Memory lifecycle (ADR-0212, mocked): notes can expire (`remember` `expires_in_days`), export through `memory_export` and `GET /v1/memory/export`. Skills are refused with a credential or a claimed permission, carry a version and origin (ADR-0213).
- Lessons learned and post-mortems (`src/memory/insights.ts`, `src/brain/postmortem.ts`, ADR-0020 to 0026).
- Knowledge that is kept (ADR-0509, `src/knowledge/`): what IMPEX studies (`research_read`, then `knowledge_keep`) and what Dive's
  teacher looks up goes into one store, `data/knowledge.json`, as notes in IMPEX's own words with their sources. Code decides what a
  note has earned (tested, verified, supported, unverified, disputed, failed) and its confidence; a weaker source never overwrites a
  stronger note, another version is its own note, an old note says so. When notes fit a request the prompt gets one code-built line
  and the group `knowledge`; the text comes only through `knowledge_find` (untrusted, like the page). `GET /v1/knowledge` lists
  everything. Live on keyless free models 2026-12-31 (`npm run eval:learning:live`: the learn-then-apply job failed twice and passed
  on the third run, `docs/evals/learning-live-2026-12-31.md`); not on the PC or the server yet. No search by meaning and no try
  recorded from step records yet.
- Learning from videos (ADR-0510, `src/knowledge/video.ts`): `learn_video` reads a video's page and says what it took in. A page
  that publishes its captions (`<track>`: MIT OpenCourseWare, Wikimedia Commons) or its transcript (schema.org data: TED) is read
  as TRANSCRIPT ONLY, with times where the captions have them; seen live 2026-12-31, and a free model learned from a real lecture.
  YouTube gives title, creator, date, length, description and sections, never its caption text (E-2840): TITLE AND DESCRIPTION
  ONLY, "NOT watched", and `knowledge_keep` refuses it as a source. Nothing is ever called watched; a video FILE is seen and
  heard by `watch_video`. No frames of a web video are seen.
- Learning by doing (ADR-0511, `src/knowledge/practice.ts`): `knowledge_tried` records how a note went only when the task's own calls
  show it was carried out; a task that read one note, ran something that passed and finished records the try by itself. On the second
  failure of the same command the failure text says to read the note that fits or to look the error up and keep the fix. A learned skill
  is a note with steps, expected result and check (ADR-0512). Settings, Memory & skills, tab Learned shows all of it (ADR-0513).
  Mocked tests; the tab was looked at by hand in a browser. Not seen with a live model.
- Memory, research and mistakes (ADR-0255 to 0259, mocked, not deployed): notes have one of ten topics, say when they were last
  confirmed and, when old or unconfirmed, that they may be outdated or are an assumption (`src/shared/memory-topics.ts`);
  public accounts' notes can expire and are tested apart per account; a mistake fixed inside the same task becomes a four-part
  lesson (what failed, why, how corrected, what changes) read from step records only (`src/memory/corrections.ts`); with
  `IMPEX_CROSS_PROJECT_LINKS=on` (default off) `recall` also shows the owner's own notes that share a name or website
  (`src/memory/links.ts`). Personalization is the seven dimensions above; risk tolerance is never learned.
- Research engine (ADR-0256, `src/research/`, tools `research_read`, `research_claim`, `research_report` in group `research`):
  source tiers, page dates, a per-task evidence ledger that checks quotes against the page text, labels
  (verified, strongly supported, estimate, assumption, unverified), contradictions, a 12-hour page cache. A page shows its main text first and its links (E-1281); an unverified claim says what to
  do next (E-1289); a GitHub account is a publisher (E-1292). Live runs on keyless models: `docs/evals/live-verify-2026-12-22.md`.
- State files (S-09, `src/shared/json-store.ts`): notes, contacts, lessons, lists, skills, proposals, conversation names, the
  schedule, the inbox, mutes, standing rules and go-aheads are written whole and flushed, keep the replaced file as `.bak`, and
  a damaged file is set aside and restored from it; a file that cannot be read this time is never moved or saved over.
  A new store uses `jsonFile` too (no hand-made `JSON.parse` and `.tmp` rename); moving one keeps its format byte for byte.
- Backlog sweep 2026-12-11 (ADR-0184, all mocked, not deployed): memory notes the model saves during a private task are
  marked `private` and left out of prompts of conversations that hold no private data, and `recall` of one makes the task
  private (E-93, one path of several; `test/unit/private-notes-e93.test.ts`); `npm run business -- import-optouts <id>
  [--apply]` carries the retired outreach engines' opt-outs and bounces into a business's suppression, hashed ones as
  `legacy:` keys (E-79); the web chat's `imessage_status` tool says whether the owner's iMessage line is connected, when his
  last text came and how IMPEX's replies fared (E-357); the git-heavy executive tests ignore the machine's git settings and
  `node scripts/measure-git.ts` times git with and without them (E-132, cause on the PC unmeasured).
- Adaptive user memory (ADR-0135, `src/memory/learn.ts`): how Michael likes answers (length, technical level, format, emoji,
  tone, questions, progress, units) is read from his own messages with no model call ("for now": that conversation; "always" or
  "I'm a developer": a confirmed note; a repeated "too long": tentative, then strong) and sent to every model as a short
  style block that never grants anything (`IMPEX_MEMORY_LEARNING` auto | explicit | off). Notes carry source, confidence and
  confirmation date; the Memory page edits, confirms and deletes them; notes claiming a permission are refused from every
  writer. Notes per request: all while they fit 1,200 chars, else ranked (rarity, confidence, recency). "Like last time"
  recalls the matching older conversation. Public accounts learn fixed-sentence preferences in their own layer.
  A phrase counts only where the words around it are about IMPEX's answers ("she told me to be more professional at work" does
  not; E-211: 271 messages by another author, 0 misread, 63 of 95 wishes understood, a ceiling of the eval).
  `npm run eval:adaptive` measures it against the old behaviour (mocked; live adherence not measured, E-212).
  A unit he asks for (E-2911, `src/shared/unit-wish.ts`: Celsius, Fahrenheit, metric, US or both; each clause that names a unit
  has to be a wish from its first word to its last, so "I want metric bolts" reads nothing) also stands in the small-window prompt, as one line, and an
  answer with a value in the other unit goes back to the model once, in a turn of its own (`unitBreach`): IMPEX asks once and rewrites nothing (E-2915),
  and without a better answer the first one goes out whole. A note read from his own words keeps its reading while a model's rewording still says the same wish, and a text that says something else is his
  correction (E-2916). A new wish replaces the old one; a wish he takes back is not read by rule (`READS_TAKE_BACKS` is off: a complaint about the rule
  must never end it) and is left to the model's correction of its note. Live on free models the Celsius question was right in
  18 of 22 runs, before in 0 of 2; of 157 wishes free models wrote 114 are kept for good and none with the wrong unit
  (`docs/evals/smart-live-2027-01-01.md`). Any other standing wish rests on a model's own note (E-2913); the public line reads the unit and checks no
  answer (E-2914).
- Earlier talk comes up by itself (ADR-0387, `src/shared/recall.ts`, `src/memory/talk.ts`): what Michael said and what IMPEX answered, weeks ago and
  in any of his chats, is put right before the message it belongs to: by word forms, near words, a slip of the finger, a day ("yesterday"),
  what IMPEX has just named ("how much was it last time"), or because it matters (an allergy for a dinner). No model call, at most four
  lines, silent when nothing fits. `recall` searches and opens past talk with the notes, `forget` hides it for good. Answers that may repeat
  a stranger's words are named, never quoted; private data stays in its chat. Saved notes are matched the same way. Measured in
  `npm run eval:adaptive`, live in `docs/evals/recall-2026-12-23.md`.
- Self-improvement (`IMPEX_SELF_IMPROVE=on`, ADR-0019): reflection after tasks proposes skills Michael accepts in the chat
  window, skills track outcomes, `create_tool`/`run_tool` self-written script tools, the seeded `improve-yourself` skill.

## Channels and interfaces
- Photon Beta owner iMessage (ADR-0146, `src/photon/`): vault-backed pairing, signed and deduplicated intake, replies through the owner agent, and media through the Beta SDK. Live device verification remains open.
- iMessage operating environment (ADR-0145, PR #95): capability registry and transport allow-list (`capabilities.ts`; no SMS/MMS, groups, dedicated lines, billing calls), outbound delivery ledger with stable keys and Photon's own states (`outbox.ts`, `delivery.ts`), inbox claim/ack, multi-message aggregation and plain stop words (`aggregate.ts`), plain-text rendering (`render.ts`), byte-typed attachment checks (`attachments.ts`); owner chat wired with read receipts both ways, native replies when out of order, voice-note replies; public-line conversation layer `src/public/imessage-os.ts` for the pilot to call. inline replies from the person (the model is told which IMPEX message in a note beside his words, never inside them, and a "yes" to one message never approves another: ADR-0372, also Telegram and the window's reactions), plain-word status / pause / continue / change-the-plan while a task runs (`src/chat/hub.ts`). IMPEX contact card (`src/public/contact-card.ts`, option `contactCard`, `introduce`; transparent 256 px mascot photo, optional poster attachment, art rebuilt by `scripts/make-contact-art.sh`): the public line sends a fixed welcome sequence once into each new chat (welcome text with "Founded by Michael Haber", portrait poster, `IMPEX.vcf` built from the person's assigned line, how-to-set-the-poster steps; resumable, nothing repeats; mocked; iOS display not yet seen on a phone). Chat background (`src/photon/background.ts`, capability `space.background`): the owner texts `/background silver` (or any Apple preset, `clear` removes it) and IMPEX sets the conversation background through Photon's `PATCH /spaces/{id}` (mocked; not yet proven on the shared line). Mocked tests only; no live phone test yet. Everything the window does is reachable from the phone (`src/manage.ts`, group `dashboard`, `/approvals`, parity guard `src/photon/parity.ts`).
- Owner PC control from the phone (ADR-0181, `src/pc-control.ts`, `src/bridge.ts`): he just says it ("go on X on my PC"), no setup, no settings commands; the server's `pc_do` hands the job to the PC through the bridge. His plain words switch it: `disconnect` / `stop computer control` (off, stops running jobs), `turn on computer control`, `is my pc connected`, `what did you do on my pc` (matched on the whole message in the hub before any model). The only slash command added is `/reset` (restarts IMPEX). Recorded consent, an audit log without job text, the PC's own questions about destructive steps put to his phone, files and screenshots sent back, output treated as untrusted. Mocked tests only; not live-verified.
- Proactive missions and smart notifications (ADR-0240..0244, E-700..E-729, mocked and real-SIGKILL tests, not deployed, not live-verified): the notification courier keeps every message (`data/notify-history.json`), drops repeats, honours per-kind preferences (`notification_preferences`), rate-limits pushes (`IMPEX_NOTIFY_RATE`), retries one a phone did not take (1, 5, 15, 60, 240 min, one timer), sends daily and weekly summaries (`IMPEX_DAILY_SUMMARY`, `IMPEX_WEEKLY_SUMMARY`) and ties "Continue." to the mission of the latest notice; a mission has twelve derived states, can be paused, and a cancel or pause stops a running session at once; unrelated missions can run together (`IMPEX_GOAL_CONCURRENCY`); a repeating task that fails for a passing reason is retried quietly and he hears once, with the exact error, when it gives up and once when it is back (`data/recovery.json`); the proactive engine (`IMPEX_PROACTIVE`) scores deadlines, stalled missions and source events against what he already has, tells him the worthwhile ones through the courier, never starts work, and answers "what else can you improve?" (`improvements`); standing authorizations (`authorize`, `revoke_authorization`, `authorizations_list`, `data/authorizations.json`) let a named mission run covered actions without asking, never spending, deleting or bulk sends, and never after the task read outside text. `/ops` shows all of it.
- iPhone shortcuts people ask for (ADR-0384, `src/shortcuts/`, on both lines; live models and signer, never on a real iPhone: E-1654): "make me a
  shortcut that splits the bill" gives a signed file that is added with one tap, with a name for Siri, one sentence of what it does and what to tap;
  "make it 4 people" changes it. `make_shortcut` takes a plan of up to 60 steps out of 112 kinds and 24 ways to start, puts right what can be meant
  one way, sends the rest back, and tries its web addresses. Whatever is private becomes a question on the phone. No file: words for Apple's
  "Describe a Shortcut". `read_shortcut` explains one they share (link or file) and what it sends where. Setting: `IMPEX_SHORTCUT_SIGNER`.
- The owner's iPhone with no computer (ADR-0316, `src/iphone/`, `docs/iphone-control.md`, mocked, never on a real iPhone: E-1204): a job is a text to his own iMessage line, a shortcut he adds by pasting one text does it and texts "done" back. Alarms, timers, reminders, events, notes, Do Not Disturb, volume, brightness, flashlight, Low Power Mode, battery, location, texts from his number, opening a link. A contact's number read on a page, in a mail or off a picture, or given by nobody, is marked, and the first text to it asks him with the number shown (E-1205). It cannot see the screen or tap inside other apps.
- iMessage as the only home (ADR-0222..0224, E-620..E-625, mocked, not deployed, not live-verified): the progress text and "status" name the step and "n of m steps done" from the live plan (`src/chat/progress.ts`; tool names and plan titles only); a finished goal or scheduled job sends the files it made to the phone through the same gate as chat files (`NotifyOptions.files`); a goal that keeps working texts a short progress line every `IMPEX_GOAL_PING_HOURS` (6); quiet hours (`IMPEX_QUIET_HOURS` or "quiet hours 10pm to 7am", `src/notify/quiet.ts`) hold background texts and send one summary in the morning, never reminders, alerts, approvals or replies; "emergency stop", "all clear" and "what's running" work as `/halt`, `/unhalt`, `/ops`; `/ops` shows the iMessage line's reply states and held texts. A newly paired owner phone gets one welcome text (ADR-0225). A kind of inbound message the line does not list (a contact card, a link, an album) gets one honest note instead of silence (E-625; the owner line only).
- What became of a text (ADR-0383, `src/photon/delivery.ts`, `outbox.ts`, mocked; on `main` since 1c32542): Photon is asked about every text it took, ever
  more rarely, until it says delivered or failed or that it cannot confirm it, and its reason is kept (both lines). "Dispatched" and
  "accepted" are not confirmations. The owner hears at once about a text that failed, and once, at most one notice a day, about texts nobody
  could confirm; "no iMessage delivery notices" switches those off. A line on which nothing arrives any more is told on another channel.
  Nothing is sent again on a guess. `imessage_status` names Photon's reasons. Why about one text in seven on the owner's line stays
  unconfirmed is not known (E-1305).
- Conversation recorder and review (ADR-0185, `src/sessionlog/`, `npm run session:review`): every chat of the owner (Telegram, WhatsApp, iMessage) is recorded as events (credentials redacted, other people's emails and numbers masked, local, chat ids hashed), reviewed by rules when it ends (30 quiet minutes or `/new`: unanswered requests, failed or unknown-outcome tools, false "checks passed", undelivered replies, corrections, permission questions, "I can't"), findings merged by fingerprint into `findings.json` that the executive controller turns into `SR:` tasks (it finds the folder by `~/.impex/session-reports-dir`, or config `sessionReports`); the server posts its findings to the PC over the bridge (`POST /v1/session-findings`, outbox and retry). The public iMessage line records metadata only and only when its pilot passes `publicLineHook`. Mocked tests only; no live chat reviewed yet (E-380..E-383).
- CLI, local HTTP API, Telegram bot, WhatsApp (ADR-0013), email (ADR-0010); `npm run agent` runs them all in one process
  (ADR-0012); IMPEX as an MCP server, `npm run mcp` (ADR-0016).
- Desktop app (`npm run app`: chat window at `GET /` with in-page approvals, ADR-0018); the chat website (`src/http/web/`);
  the window is glass over the wallpaper in warm paper and clay (ADR-0027); dictation auto-send; scrolling pages.
- The window as an app (ADR-0528..0530, `src/desktop/electron/comfort.cjs`, `src/http/web/`; headless Chrome and a real Electron window on Linux, once by eye in the
  real window on the owner's Windows PC on 2027-01-01; not a Mac by hand, no real screen reader): the desktop window opens where and as large as it was left, a right click offers Copy, Paste, spelling and a link's
  address, Ctrl or Cmd with plus, minus and 0 change the text size. Ctrl or Cmd with K goes to any page or chat, Ctrl with / lists the keys, the Settings tabs
  take the arrow keys. Answers draw tables (any rule line, scrolling in their own box), lists inside lists, check boxes and a code block's language. A copy
  nobody has used shows where things are. An axe-core scan of 11 screens went from 19 failures to 0 (E-2947); a scan is not a person with a screen reader.
- Staying up on the PC (ADR-0381, `src/desktop/electron/keeper.cjs` and `address.cjs`, `src/self/last-words.ts`, `src/shared/running.ts`):
  while the window's app runs, in the tray too, an IMPEX that did not start or that ended is started again (2 s to 1 min apart), a start that
  never answers and an IMPEX of this window that hangs for 15 minutes are ended and started again, the waiting page says why, and the owner is
  told once at the third failure in a row. The window follows a changed port or sign-in code in `.env`. `%APPDATA%\IMPEX\impex-output.log`
  keeps what IMPEX printed, and every end leaves a line in `data/log.jsonl`. After "Quit the app" a stop stays a stop; nothing keeps the
  window itself running. `npm run check:window` drives the real window and its tray with a real IMPEX, on Windows in CI too
  (`.github/workflows/windows.yml`). On the owner's PC since 2026-12-24: ended by force twice, back after 28 s and 23 s.
- Humanizer (ADR-0486, `src/humanize/`): "humanize this: ..." rewrites a text so it sounds like a person, on both lines, with free models; numbers, links and names are compared
  before and after. **It does not reach 0% on AI detectors**: with real free models an open detector still called 27 of 29 rewrites AI (`docs/evals/humanizer-2026-12-30.md`). In Dive the
  setting "Only humanized text" does it to every longer text Dive types (ADR-0487; once with Google's real model and a real free model, 2026-12-30).
  Its second setting for a 10th grader's voice with typos (E-2695) was taken out on the owner's word, 2027-01-01. Dive also asks IMPEX's memory about the user (`about_user`, E-2694; mocked only) and has a slow typing pace.
  After every step Dive is told what changed on the screen (ADR-0506, E-2800..E-2802), so it deals with a banner, a hidden setting, a sign-in wall, other words, a
  swallowed click, a moved page and an empty search by itself: eight made-up pages for the owner's tests A to H, Google's live model, simulated hands, his PC:
  before the change 2 of 8 reached; while it was built 5, 6, 6, 7 and 7 (the search test G lost twice in about 110 s, a name saved behind the old one once); on the last four commits 8, 8, 8, 7, 8, 7 and 8 of 8 (lost: G once, since repaired; D once, when Google's model spoke about another subject and made no call for 120 s). One run each, about 15 to 40 s a test. The hands were simulated: the real mouse and keyboard, real websites, the Mac and Linux were not tried for these tests. Only what is in view is read. Open: once Google's model talked about another subject for 120 s and did nothing.
- Dive keeps jobs itself (ADR-0540, `src/dive/jobs.ts`): saved jobs by name, jobs for later ("in 20 minutes, ..."), "tell me when ..."; the Jobs button lists them. Tried with a pretend model only.
- IMPEX Dive (ADR-0393, `src/dive/`, `src/desktop/electron/dive/`, guide `docs/dive.md`): what ChatGPT's Skydive does, free. `/goal` keeps it going until it is reached (ADR-0442); it says the main idea and the result and no word between the steps, and long jobs outlast a renewed connection or an hour without a free model or a restart of IMPEX in the middle, and keep the computer awake (ADR-0444, `quiet.ts`, `goal.ts`; mocked only, the restart in a real window). `learn` looks up how a job is done and keeps what worked; the step `draw` turns a made picture into pencil strokes with the mouse (`sketch.ts`; the strokes checked in the real Paint on GitHub's Windows, never with a real model). It watches live (ADR-0472): ten looks a second on the PC, at most one picture a second to Google, the last seconds in one picture, an eye to switch it off, Ctrl+Alt+H hides the bar while it goes on. A game goes on to its own end and an assignment until it is handed in, by its own record, and it does not scroll past a question in view without an answer (ADR-0475, mocked only). It compares the screen before and after each step, keeps a list of the questions found and answered, does not repeat what leads nowhere, and can be paused (ADR-0482, `checks.ts`; pretend model only). In a test its clicks go to the answer the window itself lists under that name, and "Careful" has a free chat model think the questions through (ADR-0483, `think.ts`; pretend models only). Ctrl+Shift+Space opens a
  bar over everything: talk or type, IMPEX sees the screen, moves the real mouse, types, answers in words on the screen and draws arrows, circles
  and notes. Two brains, chosen before the first use: Google's free live model (`gemini-4-live`; Google may keep what it gets), or the private way
  (router with private data, names of controls instead of pictures). Stop, Esc twice, or moving the mouse ends or pauses it; a send, a delete for
  good, an install, a program or a permission is shown first; without questions (ADR-0394, from the start at autonomy `full`) what was asked for is done at once
  and the rest after 5 s, and only a payment waits for a press, and it may use password managers and sign-in pages by the names of their buttons (ADR-0443); with questions these are refused in code
  (`policy.ts`, asked about every click and key right before it goes down); no picture goes out while passwords can be seen. Hands on Linux where the desktop runs X11 (`src/dive/linux/hands.py`, ADR-0501, one Python file, `scripts/dive-hands-check-linux.ts`; none on Wayland), on Windows (`Hands.cs`) and on a Mac (`src/dive/mac/Hands.swift`, ADR-0463; macOS wants Accessibility and Screen Recording switched on once, `scripts/dive-hands-check-mac.ts` on GitHub's Macs), with `IMPEX_PC_CONTROL=on`. Checked with a pretend Google (`npm run check:window -- --only=Dive:`) and, on
  GitHub's Windows, with the real mouse and keyboard (`scripts/dive-hands-check.ts`; where clicks land: `scripts/dive-aim-check.ts`, ADR-0484). With Google's real model on the owner's PC (2026-12-30, `scripts/probe-dive-test.ts`, a hidden
  window whose hands are the page's own): a math test and a quiz laid out like a school's site 12 of 12 right, fast and careful, and an essay field with "Only humanized text". A real practice test (tests.com, every choice twice on the page) is walked question by question with a pretend
  model (E-2689); a click that chose nothing is "NOT done" (E-2690); `look_up` asks the web; it types at a person's pace; a circle goes around the word as read on the screen (E-2691): all mocked. With Google's real model on the owner's PC (2027-01-01, simulated hands, one run each, E-3000..E-3007) that practice test's 80 questions were answered in 167 to 207 s and handed in by itself, 79 of 80 right (the page's own score in one run, counted from the chosen answers in the other; before: 528 s, not handed in, 78 right); plain sums are calculated by IMPEX itself (E-3007), and so are questions in words that are a calculation and nothing else (E-3010: in one more run all 80 answers were right, counted from the chosen answers, answered in 262 s with a silence of Google's model of 72 s in it); a slower model that only rests is waited for before the hand-in (E-3009, mocked only); after a hand-in IMPEX reads the page's own words and ends the job itself when they say plainly, twice, that the work went in, for a wish that names that one piece of work (E-3004: "done" 6.5 s and twice about 1 s after the hand-in in three runs, 133 and 144 s before; in the last two the model's own "reached" was believed at once). Never: a real school's site,
  the real mouse with the real model on such a page, a real microphone, two real monitors (E-1800). On the owner's iPhone (ADR-0457, `src/phone/`, `src/desktop/electron/dive/phone/`): "FaceTime me" on the public number,
  Face ID, and the PC joins his FaceTime call with its screen as the picture; voice and texts go to Dive. Seen with stand-ins (`scripts/check-phone.ts`)
  and on Apple's real page up to "Waiting to be let in"; never with a real iPhone.
- Voice (`src/voice/`, Whisper in, browser/ElevenLabs/Groq out, Telegram voice notes). ADR-0176: free Cloudflare Aura voice for spoken replies (`src/voice/cloudflare-tts.ts`, after Piper/ElevenLabs, 30% of the day's free Neurons, rests when Cloudflare refuses); mocked only.
  Words made with private data are spoken only on this computer or by a service whose terms keep them (`src/voice/private-words.ts`, E-1481);
  a spoken Telegram answer is spoken whole (E-1482); the doctor names the installed Piper voice and says when its licence rules out
  business use (E-1222).
- His phone by iMessage (ADR-0519, `src/notify/imessage-link.ts`, `src/public/app-link.ts`; mocked, no phone yet: E-2881): the app links a phone number to its chat
  on the IMPEX number by a code texted from that phone, then reminders go there as iMessages from the IMPEX number, once per key; what the line could not take is kept
  and tried again for a day; "delivered" is said only when Photon reported it; after "use my app" in the chat his texts are answered by his own app. Not his own
  Apple account as sender (needs an always-on Mac, E-2882).
- Inbox and notifier (`src/notify/`, `notify_michael`, Windows toasts, Twilio SMS); a scheduled message reaches the phone
  through the notifier (ADR-0098).
- Email to the owner only when urgent (ADR-0481, `src/notify/by-email.ts`): the rest waits in the IMPEX window and goes to the phone's channels; a one-time
  reminder no phone took is still mailed; "email me everything again" changes it. Mocked (`test/unit/by-email-adr0481.test.ts`).
- One Telegram listener across copies (`telegramRole`, standby and takeover, `takeTelegramLock`, ADR-0086); the standby
  starts by watching unread counts, not polling, and confirms a batch before answering it (F-6, ADR-0100);
  `IMPEX_TELEGRAM_CHAT_IDS` defaults to empty (a bot with no ids only tells senders their id, ADR-0103).
- Muted alerts (ADR-0107, `docs/decisions/0107-muted-alerts.md`, `src/notify/mutes.ts`): Michael's own message ("stop
  reminding me about venmo") mutes a subject in `data/alert-mutes.json` (synced; `unmute venmo` lifts it;
  `IMPEX_ALERT_MUTE`; tools in group `rules`); the important-email watch drops muted mail before the model and an email
  trigger does not fire for it.

- T3 Code inside the desktop app (ADR-0491, `src/desktop/electron/t3code/`, Windows and Mac with an Apple chip): a button in the app and "T3 Code" in the tray open T3 Code
  (github.com/pingdotgg/t3code, by T3 Tools Inc.; IMPEX is not affiliated and ships none of it), the window for the coding agents a person is signed in to. The first opening downloads T3 Code's own
  release (165 to 200 MB) and checks it against a SHA-256 written in `release.cjs`; its page is a window of IMPEX with a store of its own, on 127.0.0.1 only, usage data off. For memory there is no second
  Electron, the window is closed and not hidden, and the server (about 390 MB) is stopped ten minutes after its window was closed once no coding agent is at work; numbers in
  `docs/evals/t3code-memory-2026-12-30.md`. Real Electron and T3 Code's real release on GitHub's Windows, Mac and Linux (`scripts/check-t3code.cjs`); no coding agent was run through it. No build for Intel Macs.

## Scheduling, goals and long-running work
- Keeping track (ADR-0430, mocked): money owed, spending with monthly limits, habits with streaks, hours per project, links for later and a journal, as dated entries added up in
  code (`src/records/`): the owner's in `data/records.json`, on the public number one sealed row per account (`src/public/records.ts`).
- A rehearsal (ADR-0438, mocked, his own IMPEX): "show me first what you would do" lists every change and message and does none; "go ahead" runs that list with the usual questions,
  "skip 2" and "go on with the rest" too (`src/brain/rehearsal.ts`; `rehearse: true` on `POST /v1/messages`).
- "When a PDF lands in Downloads, do X" (ADR-0431, mocked): a watch on a folder of the computer IMPEX runs on, looked at by code (`src/scheduler/folder-watch.ts`).
- Two versions of a document compared by code (ADR-0436, mocked): `compare_documents`, on the public number `compare_files`; numbers, dates and words like "not" first; the owner can have a redline.
- PDFs, photos, videos and memory from elsewhere (ADR-0451..0453, scripted models, both lines): `edit_pdf` joins, picks, removes, turns and splits pages, makes a PDF of photos and fills in forms
  (`src/pdf/`, no library); `edit_photo` crops, turns, sizes, recolours, writes on and puts two side by side (`src/shared/photo.ts`), iPhone HEIC too; a video is looked at in up to 12 moments and
  heard (`src/shared/video.ts`; `watch_video` on his own IMPEX, by itself on the public number); "import my memory from ChatGPT" gives a text to paste there and keeps the answer, by rule.
  In the app the same is a card on Settings, Memory & skills and an entry of the Menu (ADR-0503, `/v1/memory/import`, `src/memory/bring.ts`): it also reads a list without the first line
  (ChatGPT's saved memories, Claude's memory summary), and its undo outlasts a restart. Tried with answers written to the shape of real ones and in a headless Chrome; no live assistant's answer.
- Flashcards and a quiz marked by code (ADR-0437, mocked): decks from text or a file, due again after 1 day, then 3, then longer as they are known (`src/study/`, `src/public/study.ts`).
- "What did you do today?" is answered from the step records (`src/memory/activity.ts`, E-2300, mocked).
- Putting off and moving (ADR-0421..0423, mocked, no real phone, Google account or calendar link): `reschedule_reminder` moves a waiting reminder or sets the one that just
  came again (`src/scheduler/reschedule.ts`); a to-do with a date reminds by itself (`src/memory/lists.ts`); `google_calendar_update` moves an event in place, `calendar_free_slots`
  finds free time, new events name a clash (`src/tools/builtin/google-calendar.ts`). Public number: `move_reminder`, `todo`, `calendar`, `find_free_time` (`src/public/plans.ts`, `snooze.ts`),
  an own calendar per account and a read-only calendar link that no model sees.
- Birthdays and people to stay in touch with (ADR-0433, mocked): `important_dates` and `keep_in_touch` on his own IMPEX (`src/memory/people.ts`) and the public number
  (`src/public/plans.ts`), one store of rules in `src/shared/people-tools.ts`; told by code at 9 AM, no model. Contacts from a .vcf or .csv file and back (ADR-0434, his own IMPEX):
  `contact_import` (dry run, undo), `contact_export`.
- Before a meeting (ADR-0435, mocked): `meeting_prep` names who comes, notes, last emails, open answers and to-dos (`src/tools/builtin/meeting-prep.ts`); `meeting_brief` sends it before each
  meeting, off by default. What is due: `obligations` reads bills, renewals, appointments, deliveries and returns out of automated mail by code (`src/email/bills.ts`), reminders off by default.
- Notes of meetings (ADR-0439, mocked, both lines): `meeting_keep` keeps decisions and actions only with a quote that code finds in the source, his own go on the to-do list after his yes;
  `meeting_notes` shows, searches and ticks off (`src/shared/meeting-notes.ts`). Mails in his own style (ADR-0440, mocked, his own IMPEX): `writing_style`, counted by code from his sent
  mails, his "never" words checked in the finished mail (`src/email/writing-style.ts`). When to leave (ADR-0441, mocked, both lines): `leave_by`, way and arithmetic by code, then a normal
  reminder; home and work are kept (`src/tools/builtin/leave-by.ts`).
- What he said decides, not the fields a small model filled in (E-2210..E-2224, mocked): a refusal or take-back holds the mail, a delay that misses the
  clock time he named is refused, a pattern decides the first run, and "remember", "forget" and "make a list with ..." are not done until a tool did them.
- Scheduled tasks (one at a time; a reminder never waits for a long one, and one that finds no end stops after `IMPEX_GOAL_SESSION_MIN`, E-1489, E-412); watches and `every_minutes` schedules that run with the chat window alone; a one-off scheduled task
  survives a temporary model failure (up to 5 tries, E-26 to E-34).
- Whose words count (ADR-0377, `src/execution/handover.ts`; mocked only): what a watch saw, and a job, goal, workflow, helper or job for the
  other machine set up after reading outside text, runs marked: only what Michael wrote himself counts as his words there.
- Coding jobs (ADR-0543; mocked only): any number may be given; 1 to 3 work side by side by the computer's memory, two on the same folder, repository or project take turns, and each goes on until it is done. Goals IMPEX thinks of itself stay at five.
- Background goals (`src/goals/`). Durable goals (ADR-0104, `docs/decisions/0104-durable-goals.md`): a goal's work session is
  marked `running` in goals.json; one cut off by a crash, shutdown, watchdog or failure is carried on as a
  continuation of the same task (`HandleOptions.resume`), so the replay guard sees what it did; three deaths in a row stop the
  goal; waits grow (5 to 60 min); done needs a successful step and no unknown outcome; a tool
  call ends when its task is stopped even if it ignores its signal; goals.json is flushed and keeps `goals.json.bak`.
- Goal acceptance (ADR-0183, `src/goals/acceptance.ts`, `worker.ts`): a goal whose objective points at a specification file cannot end `done` until the project holds a checklist covering the spec's requirement count with every box ticked (checklists are found by file change time, so a shell-written one counts); a fresh audit session then re-checks the ticks and can only reopen them; if the audits are used up with refutations standing, the goal is `blocked` with "Not verified: ...", never done. `shared/known-folders.ts` resolves "the Desktop" through the shell (OneDrive-redirected). Evidence: game benchmark runs 1 to 5 (`docs/evals/game-benchmark/`); verified live on free models, mocked in `goal-acceptance.test.ts`. A goal that wrote program source is also not done until a test or a foreground run of the program exercised it after its last change; a program only started (`Start-Process`) or seen in the process list never counts; two refusals, then `blocked` (E-374, ADR-0285, `goal-program-check.test.ts`, mocked only). Not verified: that the run's output was the right one (E-951).
- Recovery proof, emergency stop and ops view (ADR-0200, `docs/decisions/0200-durable-missions-recovery-and-the-emergency-stop.md`; mocked model, real process kills, not deployed): `test/unit/failure-injection.test.ts` kills real child processes with SIGKILL (ledger and goal-store writes, a goal's payment, a reminder's delivery) and shows nothing acknowledged is lost and a paid action is not repeated after the restart. The sent-mail ledger now survives a damaged file (E-460); a one-off plain reminder is delivered at least once (E-462). Emergency stop (`src/shared/halt.ts`, `data/halt.json`, `POST /v1/halt`, `/halt`, `/unhalt`): refuses every tool that is not read-only at the tool boundary, starts no goal session or scheduled model run, cuts a running goal session off (carried on after the resume), fails closed when its file is damaged. `GET /v1/ops` and `/ops`: missions, queue, dead letters, cost, stop, and services left alone after repeated failures (E-469). Log lines inside a goal session or scheduled run carry `goal`/`round`/`job`. `node scripts/perf-baseline.ts` times the local state code. Not verified: a real 24-hour goal, the deployed PC process killed, the emergency stop from iMessage.
- Goals that last a day or more (ADR-0182, `docs/decisions/0182-goals-that-last-a-day.md`; mocked tests; live see the next entry):
  100 sessions (`IMPEX_GOAL_ROUNDS`, up to 500), a wall-clock allowance (`IMPEX_GOAL_HOURS` default 72, or `max_hours` on
  `start_goal`; past it the goal pauses and `resume_goal` renews it), a 2-hour watchdog (`IMPEX_GOAL_SESSION_MIN`) that does
  not count a session which did real work, and passing outages waited out for 24 hours of wall clock (progress restarts it).
  $0 stays: the paid-model allowance per goal is unchanged.
- `/goal <what>` (ADR-0448, `src/goals/full.ts`, `src/public/full-goal.ts`): a goal that does not end before the whole of it is done and a separate check of every point and of its
  quality finds nothing; started, shown, held and ended without a model; on the public number too, one for each person and 24 turns a day. Live record: `docs/evals/live-goals-2026-12-22.md`.
- Long goals seen live on free models that need no key (ADR-0363, 0364, 0365, 0390 to 0392; E-1420 to E-1439, E-1560 to E-1579, E-1700 to E-1709, E-1755 to
  E-1764, E-1790 to E-1799, E-1950 to E-1959, E-1995 to E-2008; record `docs/evals/live-goals-2026-12-22.md`; PR 200 and its follow-up): six goals finished in a cloud container, three of them after hours,
  across SIGKILL, clean restarts, power cuts and model limits, at $0 (57, 838, 803 and 277 answered calls in the first four). A goal keeps its own record (`src/goals/record.ts`: what its tools did, pages read, its plan, whether it read outside text) and every
  session starts with it. "Done" is saved before it is checked; the final check works in a copy, goes on after a cut, speaks only about the checklist and what of the request no line of it covers, owes one verdict per
  item ("HOLDS" or "FAIL"), and each fault it finds gets a second look by a fresh conversation. Words in quotation marks are looked up in what the goal's tools really read, and the
  check is told which were found. A question nobody is there to answer is not waited for; hours in which IMPEX was off or
  stopped, or the goal paused, are not hours the goal worked. "Resume goal", "pause goal" and "cancel goal" are carried out without a model (`src/goals/words.ts`). Models: a free one that is back
  meanwhile is asked before a longer wait, a gateway back within a minute is waited for, a small one is sent the summary and the task itself. He gets the
  real report and the finished files (`src/workspace/deliver.ts`), also when it ends unfinished. Again, with one command against a running IMPEX:
  `npm run live:verify -- --only live-goal --limit-min 120`, or with `--own` in an IMPEX of its own, since his takes orders only from him (ADR-0408). Not verified: the owner's PC, Windows, his keys and phone; a goal that sleeps through a limit of
  every model, wakes and goes on (live it woke, and the limit was still there); a rate (one run each).
  A goal of one or two sentences without a checklist has no independent check.
  "Work on this in the background" in a chat starts a goal (E-2005), which holds his message word for word (E-1998); the check can read Word, Excel and PowerPoint files (E-1999). It
  passed a budget for a year that was over and a wrong number in the closing message (E-2008, open).
- `start_goal` `where: cloud` puts a goal on the server over the cloud link (`src/cli/cloud.ts goal`, `/v1/manage` goal add,
  `addGoal`) so it runs with the PC off (ADR-0100).
- Restart journals (`<channel>-queue.json`, `data/tasks-open.jsonl`, task status `interrupted`, ADR-0086).
- A job goes on by itself until it is done (ADR-0454, `src/brain/agent.ts`): past a fault in IMPEX's own code, free models at
  their limit (it waits, up to 24 h), cut-off replies, an answer with work open and failed steps; it ends when nothing new happens, and says what is missing.
  Every job since E-2740, not only one that builds: one that looks things up or acts, and a scheduled one (not a goal's run, not a job that comes round within the hour).
  A choice he wants to make stays his, an answer that was ready is kept, a check that says no is an answer (E-2741 to E-2747). Scripted models; live only the words of the note (three free models, made-up data).
- Interrupted tasks go on by themselves (ADR-0301, `src/cli/resume.ts`, `src/brain/carry-on.ts`; mocked model, real process kills,
  not deployed): his own recent task continues in the chat, window or email thread it came from; finished steps are not repeated, a
  cut-off email is looked up in SENT, and an action nobody can settle is left and named to him. The emergency stop, /stop, model
  outages (with pauses) and a task that keeps bringing IMPEX down are handled; `/ops` lists what waits.
- Computer use or cloud (ADR-0097, `src/execution/`): both machines' specs measured (the server over the SSH link with
  `src/cli/cloud.ts`, the PC through `GET /v1/machine`), deterministic advice per kind of work (`execution_plan`, group
  `machines`), Michael's `executionMode` setting (both | computer | cloud, Settings "Where work runs") enforced in the registry
  guard, and `cloud_do` hands a whole job from the PC to the server.

## Self-editing
- Self-editing (`src/self/`, ADR-0028 to 0030): undo journal, `self_check`, `self_restart` with rollback through
  `src/cli/relaunch.ts`, `self_undo`; the restart helper retries, logs to `data/relaunch-last.log` and reports (ADR-0090).
  The tests run when a change is checked or somebody asks, never by themselves (E-1491); `/restart` works at once (E-1492).
  `self_check` and `ui_check` run without IMPEX's settings and keys (`childEnv()`, E-111), like `run_checks`.

## Connections and MCP
- Full MCP client with pre-configured servers; hosted MCP connections with OAuth (`src/mcp/http.ts`, `src/mcp/oauth.ts`,
  `src/connections/`, ADR-0020 to 0026).
- Key-based connectors reconnect when the vault unlocks and `verified` says a real request succeeded (ADR-0086); the Windows
  vault sealer waits 45 s and retries once (E-26 to E-34).
- Vault (ADR-0374): the passphrase, stretched to OWASP's minimum, opens a random key; older files are upgraded when the passphrase is typed. It is
  typed in the window (Settings, Vault; `/v1/vault`) or with Telegram's `/vault`, which `IMPEX_VAULT_CHAT_UNLOCK=off` refuses. Mocked devices only.
- Universal connect (ADR-0092): official API first (`src/connections/apis.ts`, key on the private setup page, probed before
  it is kept, money APIs always ask), OAuth and website sign-ins per computer in `data/connections.device.json` sealed with
  the vault key, `connections.json` synced with tombstones, `check_connection`.
- Hardening (ADR-0284, mocked only): MCP input schemas are cleaned and capped (200 characters per text, 12 levels, 24,000
  characters, else the tool is skipped); MCP and other children get no `*_PASS`, DSN, database URL, npm auth setting or URL
  with a password; hosted-server OAuth never reaches a private address; the window and API answer 421 to unknown `Host`
  names (`IMPEX_HTTP_HOSTS`), sign-in hashes off the event loop, doctor warns on a proxy without `IMPEX_TRUST_PROXY`;
  compaction archives and the session store are always redacted (E-442, E-443, E-447, E-449, E-457).
- Connected accounts, part 1 (ADR-0514, `src/accounts/registry.ts`, `test/unit/accounts-youtube.test.ts`; pretend Google only, no real account tried): `my_accounts` (group `connections`) and `accounts` in `GET /v1/overview` list every account IMPEX can act with: the Google sign-in with each permission, further Gmail accounts, every connection (API key, hosted connector, website in IMPEX's browser), with who is signed in, the state, when it last worked and the default. A Google permission is asked for by itself (`connect_service {"name":"youtube"}`, `permissions`), a later sign-in must be the same address or nothing changes, and a sign-in Google refuses shows as "needs sign-in" and gets a new link. His YouTube account by Google's API (group `youtube`): `youtube_mine` (channel, subscriptions, playlists, a playlist's videos, liked, uploads), `youtube_search` (public), and with its own permission `youtube_playlist_change` and `youtube_subscription_change`. Watch later and history exist only on the signed-in website: the tool names the page. Not built: Dive's use of the list, the account page, who is signed in on a website. Part 2: "Your accounts" on the Connectors page (`accounts-page.test.ts`, headless Chrome) and two account lines at the head of Dive's instructions (`forDive`; not tried with a real model). Part 3: a job that stopped at an ended sign-in is kept and goes on by itself when the account works again, in its turn, with the limits it had, in its chat or with a notification (`src/accounts/go-on.ts`, `accounts-go-on.test.ts`, `accounts-go-on-review.test.ts`; Google and Gmail only; pretend Google, scripted model).
- Observers, watch-only connections (ADR-0186, `src/observer/`, group `observe`): Canvas (courses, grades, todo, due dates, missing work, assignments, announcements, inbox), GitHub, GitLab, Todoist, Microsoft Graph, Google APIs and any API by address and header; RSS, Atom and iCalendar feeds (a Canvas calendar link works); a read-only IMAP mailbox (EXAMINE and BODY.PEEK only, mail is never marked read); a page or JSON address; a webhook inbox. Read-only is enforced in code (GET only, https only, no redirect, no write verb anywhere in the folder, IMAP allow-list), tokens live in the vault, answers are untrusted and private. One-time setup page with a QR code made locally (a phone opens it) and a scan or paste of an `impex-observe://` pairing code. Mocked tests only: no live Canvas, mailbox or phone camera yet (E-384..E-387).

## Business
- Business OS (ADR-0091, `docs/decisions/0091-business-os.md`, guide `docs/business-os.md`): `src/business-os/` runs
  businesses inside owner-only settings (per-business SQLite, constitution rules from his own messages, one policy engine
  behind the directives gate, $0 budget ledger, emergency stop, CRM, leads, approved-template campaigns, checked support
  replies, daily report, `/business`, `npm run business`, `npm run eval:business`); off unless `IMPEX_BUSINESS_OS=on`,
  tested on mocks only; it is the only business system since the two older Saunders outreach engines were retired
  (ADR-0108, S-04). Any business is added from the `/business` page by name (the id is made from it, E-390), or by the
  `business_setup` tool; it starts off, advisory, dry run, $0; page checked in a real browser, nothing live.
- Review package (ADR-0257, `src/business-os/review-package.ts`, tools `business_review`, `business_configure`, presets): a researched
  lead batch becomes a checked dataset (ready, needs review, out, each with its reasons), a safe CSV, one-to-one outreach drafts
  for the ready rows only, and a campaign preview that uses the same rules as the real send; the owner approves the review, which
  sends nothing. Mocked; Saunders is the integration case, a second business runs the same path. Not built: competitor
  monitoring, pricing analysis, inventory, order management, supplier research, financial reconciliation.
- Business playbooks (ADR-0101, `docs/decisions/0101-business-playbooks.md`, `src/playbooks/`): 8 built-in skills for the
  recurring jobs of a small business (customer inbox, chasing invoices, weekly report, leads, content calendar, spreadsheets,
  business documents, expenses) and a drafts-first hold: while a playbook is in force its sends, posts and payments are held
  unless Michael's own words ask for them (an unattended run is judged by its own request, `HandleOptions.request`);
  `npm run eval:playbooks`. Files that the request names, worked out by a program from its data, are the result, too (E-1990).
- Standing go-aheads (ADR-0105, `docs/decisions/0105-playbook-go-aheads.md`, `src/playbooks/standing.ts`): Michael's own
  message ("from now on send the invoice reminders automatically, at most 5 a day") lets one playbook's sends run without the
  hold, in unattended runs too, at most `perDay` a day (default 10, max 50), never spending or deleting, after his rules;
  ended by his words ("lift go-ahead 2") or its date; `data/playbook-go-aheads.json`.

## Workspaces and sandboxed work
- Universal workspace (ADR-0093, `src/workspace/`): per-tenant project workspaces under `data/workspaces/` (quotas,
  checkpoints, `progress.jsonl` with evidence, worker claims), sandboxed JS/TS runs (`node --permission` plus a
  network-locking preload, `--no-experimental-sqlite`, time/memory/output/disk limits, run limiter), real
  DOCX/XLSX/PPTX/PDF/CSV/HTML/ZIP made and validated then delivered as tenant-owned binary artifacts, a capability registry
  that never picks a chargeable backend at $0 and lists each connection's real state, `contained` tools that never ask; a
  private headless Chrome per workspace behind an SSRF-blocking egress proxy with a human-only guard (`web` group: `web_go`,
  `web_read`, `web_act`; all three taint the task, and a new tab whose address carries a query asks after a page was read,
  E-173). The UI check waits for the app's `appReady` mark before it clicks (E-170).
  Since 2026-12-23 (ADR-0390, ADR-0391, PR 200): pages keep their sentences, links and prices whole and a control's name comes from the page's elements, never from its
  text; every name of a control counts, also of the button Enter presses, the page is asked for them again right before a press, and the question to him names the
  button (E-1997); a page that answers a sent form is not loaded again (E-2000); one page of a project at a time; a Chrome left by a killed IMPEX is closed; a program can start in its own folder (`cwd`) and ends with IMPEX;
  passages a document quotes are looked up in what the task read (`src/brain/quotes.ts`); three ways out of the sandbox closed (E-1437, E-1760).
- Website and app builder (ADR-0245..0248, `src/sitebuilder/`, group `site`, loaded by words like "build me a website"): `site_plan`
  (what a complete site of the kind needs, and the fields of each section), `site_build` (a spec of words and facts to a static site with a design system whose
  text pairs meet WCAG AA in light and dark, a strict CSP in `_headers`, responsive layout; the model's own `custom.css` and
  `main.js` are never overwritten; unknown facts are marked `sample: true` and shown as such), `site_preview` (127.0.0.1 only,
  and the workspace browser's `web_go` can open it, E-490), `site_check` (file checks plus real headless Chrome at 360, 768,
  1280 and 1920, dark mode, a keyboard walk, emulated Slow 4G, console and network errors, and click-through `flows`; PASS means
  no blocker or major finding; with no browser that works it reads files only and says so, also in the package; the browser refuses downloads and can reach only the preview), `site_package`
  (refuses an untested, partial, files-only or changed site; ZIP with the test report, `stage: true` for `site_publish`). Nothing publishes by itself.
  The deliverable gate reads its record. Tested with a real Chrome and scripted models; live on free models a few times (E-733, below); no deployment (E-737).
  A flow step that opens another page waits for it to load, and a stop ends the check at once, not after the load time limit (ADR-0290, E-1040, E-1041).
  Added after the first live run (ADR-0271, ADR-0272, E-736, E-739, E-741, E-860, E-881..E-885): an automatic crawl (dead links, dead buttons, errors
  thrown by a click), Chrome's accessibility tree (not a screen reader), a fresh browser context per flow, `site_image` (free, licensed
  Wikimedia Commons pictures with credits; a busy search is waited for or answered from a category; alone it saved 2 of 3 live), a build that loses a page or form the last one had is warned about and
  failed by `site_check` until it is back, a model's own form must be exercised by a flow, `custom.css` colour names the design system
  does not define are a major finding, and the spec may be sent as a JSON string. A flow that names a control wrongly is told the names
  the page has, an untested form comes with a flow to copy, and other flows on unchanged files rerun without measuring the pages again (E-1299, E-1390).
  A form counts as tested only when the browser really sent it (E-1394), and only a full check after the last change lets a reply call the site verified (E-1395).
  On free models (ADR-0360, ADR-0361, E-1298, E-1392, E-1399..E-1419, E-1970..E-1982): a description is read as it was meant and what is
  not used is named; small corrections go in as `fix: [{ at, value }]`, all or nothing, and never change a site of another name; a
  generated page is not changed by hand, the answer to such an edit names the place in the description. The check fills in and sends a form
  of the usual kind by itself, answers message boxes, and fails a missing cart, search box or asked-for form, a form that sends to nobody,
  a page that lost or hides its "sample content" notes and one that says next to nothing of its own. What the pages hold is listed for
  whoever writes the answer; what that answer says is not checked. A flow that failed cannot be left out. Facts the owner never gave are listed for the owner (years,
  prices, people, ratings, reviews, addresses), made-up contact details are shown as samples. After outside text `site_image` runs unasked
  with plain picture words only. The record of builds and checks, also of a task that is continued or restarted, decides what is said at
  the end. Live runs: `docs/evals/live-site-2026-12-24.md`.
- Business analyses (ADR-0270, `src/bizops/`, group `bizops`, loaded by words like "reconcile the bank statement" or "reorder"):
  `bizops_competitors` (price and headline changes between two visits), `bizops_pricing`, `bizops_inventory`, `bizops_orders`,
  `bizops_suppliers`, `bizops_reconcile`: deterministic, integer cents, read a CSV or JSON in a workspace and write a report there; they
  send, pay and change nothing; synthetic fixtures only so far (E-856). Real export shapes (E-850..E-852, E-854): headers matched by
  known other names (`Transaction Date`, `Qty Sold`, `Lineitem quantity`) or a `columns` map, title lines above the header skipped,
  Debit/Credit made one amount, month/day dates settled per file (`dateFormat` when it cannot be), a shop's line-item rows folded,
  `ledgerSign` (auto flips a ledger kept the other way round and says so), errors name the physical line; competitor prices from
  JSON-LD, split elements and `$1,200`, renames paired by product code or name words.
- Product maintenance (ADR-0273, `src/maintenance/`, group `maintenance`, `IMPEX_MAINTENANCE` on by default, `IMPEX_MAINTENANCE_MIN`):
  `maintenance_watch` / `maintenance_status`; a failure seen twice is investigated, one repair goal is created under the owner's standing
  permission for that product (only inside its folder), IMPEX re-checks and runs the regression itself, and sends one message; deploying
  is the owner's. A site check with `browser: true` also opens the pages in headless Chrome when a file changed and once a day (script
  errors, layout, flows; E-872). Mocked repair agent; no live run (E-874).

## Public service for other people (off)
- The public welcome page (`src/public/web/`) features the IMPEX mascot and links to the existing signup form.
- Downloadable Windows app controlled from iMessage (ADR-0180, in progress, not deployed): `src/devicelink/relay.ts` links
  an account on the public iMessage line to the IMPEX app on that person's PC. The PC only connects out (long poll, ack,
  reply); pairing needs the 8-digit code shown on the PC and a Confirm click there; one account per PC both ways; texting
  `stop` or `disconnect`, or Disconnect in the app, cuts the link at once and the PC forgets its secret; queued texts expire
  after 10 minutes and are never run later; the free-model route is for linked PCs only, with daily quotas.
  `src/devicelink/client.ts` is the PC side (https only, secret in the user's own app-data folder). Mocked: tests run both
  over a loopback server (`test/unit/devicelink.test.ts`). The device runtime (`src/devicelink/device.ts`,
  `src/cli/device.ts`) runs IMPEX with its own data folder, autonomy `ask`, owner features off and the person's name;
  consequential steps are approved in a box on the PC, never by a chat "yes"; an audit log keeps tool names and outcomes.
  The Windows app (`src/desktop/device/DeviceApp.cs`, built by `scripts/build-device-windows.ps1` with a secret scan,
  updates signed by `scripts/sign-device-release.ps1`) installs per user with a consent screen, a tray and an uninstall.
  Live-tested on the owner's PC against a local relay 2026-12-09 (ADR-0180 "Built and tested"); the server relay, the
  iMessage wiring and a release wait for the owner.
- Multi-tenant platform (ADR-0096, `docs/multi-tenancy.md`, progress `docs/archive/implementation-progress.md`): built on
  the separate public service `src/public/` (never the owner agent): email + password accounts, `TenantStore` (every query
  bound to the session's account, AES-GCM sealed rows bound to account and row, per-account HMAC search terms, cascading
  deletion), layered memory (model-written memory confirmed only in the user's own words), `ModelGate` ($0 only: price
  exactly 0, owner-reviewed terms for end users in `IMPEX_PUBLIC_PROVIDERS`, atomic user + provider-account pools; no
  override), fair durable `JobQueue`, operator `/admin/*` with counts only, encrypted backups, `/app` UI,
  `scripts/load-public.ts`.
- Earlier talk on the public number (ADR-0387, `src/public/talk-index.ts`): the same engine over each person's own sealed messages; the index holds words only
  as keyed hashes of that account and goes with the message. A message with a credential is never brought up. Not on the server yet.
- The public iMessage line under load (ADR-0305, simulated only): `scripts/load-imessage.ts` (`npm run load:imessage`) counts loss, duplicates,
  order, mix-ups, waiting time and memory for up to 100 simulated people, with floods, faults, slow and large files and kills;
  `src/public/imessage-inbox.ts` keeps a message until its answer is written; sending in order in `src/photon/delivery.ts` (`ordered`).
  One text is read up to 40,000 characters, and no strange text or answer may hold up the others (E-1748, E-1749, `strange-texts.test.ts`).
- Native email (ADR-0171, `src/public/mail/`, `docs/native-email.md`): every public account gets a permanent private address on our
  domain, a mailbox (inbox, sent, drafts, trash, spam, archive, threads, blinded search, sealed bodies, per-account quota) and
  mail tools (read, search, summarize, organize, draft, send after the user's plain approval, follow-up reminders written by code).
  `POST /api/email/inbound` answers 2xx only after commit; mail is untrusted data, HTML is sanitized, attachments quarantined by
  bytes. Sending goes through the broker with hard caps and reports `sent` only on a provider id. Photon Beta transport (ADR-0178,
  `src/public/mail/photon.ts`, `src/billing/photon-*.ts`): signed webhook with dedupe, threaded replies, forwarding, delivery results and
  `email_status`, a broker credit hard stop (in and out at $0.001, budget default 0). Inbound junk is billed by Photon and cannot be
  refused (docs/native-email.md). PDF, Word, Excel and PowerPoint attachments are read like files sent in a message (E-307).
  Off by default; mocked tests only, not live-verified.
- Public assistant abilities (ADR-0170, `src/public/abilities.ts`, `web.ts`, `research.ts`, `files.ts`): declared $0 tools
  with permissions and daily allowances per account; web search and page reading (only URLs the user typed or a search
  returned, wrapped as untrusted, no saved-memory words in searches after web text), planned multi-step research, Word and
  Excel files returned from the turn, voice notes (allowed speech engine only), pictures (free vision model through the
  gate), text files, reminders delivered to the account's own chat. Mocked tests only.
- iPhone shortcuts on the public number (ADR-0384, `src/public/shortcuts.ts`): the same two tools as on the owner's line, 30 made and 40 explained a
  day per person. The plan stays with the chat for changes, private accounts get words and nothing goes to the signer, addresses from outside
  text are refused. A model that asks back is told once to decide, and the strongest free model plans first.
  Measured: `docs/evals/shortcuts-live-2026-12-24.md`.
- The owner's features on the public iMessage line (ADR-0345, `src/public/line-abilities.ts`, `calls.ts`, `iphone.ts`, `work.ts`, `clock.ts`,
  `account-state.ts`, `claims.ts`): each account has its own call link and desk, its own iPhone code, jobs of up to 6 steps with progress texts, up to 3
  repeating jobs at its own clock time, voice notes once or always; Word, PowerPoint, Excel and PDF files are read (`media.ts` `documentText`).
  The owner's PC, mail, contacts and admin words are not there. `IMPEX_PUBLIC_CALLS=off` switches calls off. On the server since 2026-12-22 (7f00cdb2); tests are mocked, no real phone yet.
  Security review 2026-12-23 (ADR-0375, 0376, E-1500..E-1517): strangers' files open with small limits, the last quarter of each free day is kept
  for people who used little, about 90 spoken sentences or voice notes a day for all users together, HEIC pictures do not open (E-1694).
- Conversations a new person has with the public line (ADR-0366, `src/public/`: `closing.ts` a turn ends with an answer, `limits.ts` a message is kept at a limit, `kept-files.ts`,
  `forget.ts` + `told.ts` + `own-words.ts` what is kept and deleted, `promises.ts` + `claims.ts` what IMPEX says is so, `help-line.ts`, `clock.ts`; `src/shared/phone-zone.ts`,
  `acting-links.ts`, `weekdays.ts`): 70 findings with invented people on live free models and from an independent review; every fix has a test that failed before. Live: 570 of 578 checks in
  seven runs (`docs/evals/public-talk-2026-12-23.md`, `npm run eval:talk:live`; a sample, no rate). Not checked: a real iPhone, real Photon, the server's Groq and Gemini, a model that sees pictures.
- The public line's weather (ADR-0367, `src/public/weather.ts`, `src/shared/places.ts`): MET Norway for 64,743 towns, live. A small free search engine behind the big ones for both
  lines (ADR-0368, `web-search.ts`), live from a refused address.
- Feedback collector (ADR-0172, `src/public/feedback.ts`, `feedback-digest.ts`, `feedback-text.ts`, `src/cli/feedback-mail.ts`): wishes people text the public
  IMPEX are found by rules (no model call per message; vague ones add one prompt sentence and the declared `submit_feedback` tool), cleaned
  (no phone, address or link), merged when similar, limited per account and overall, and mailed to the owner as a capped digest through a
  swappable `FeedbackMailer` (spool + `npm run feedback:mail` on the owner's side). Mocked tests only; no real email sent yet; off until `IMPEX_PUBLIC_FEEDBACK=1`.
- The model broker for public AI (ADR-0100, `docs/decisions/0100-model-broker-cloud-goals-telegram-standby.md`,
  `src/billing/model-broker.ts`, `POST /v1/model/complete` on the free broker:
  re-checks $0 price, terms and a per-provider daily pool from its own root-owned provider file; off unless
  `IMPEX_BROKER_MODELS=1` and `IMPEX_PUBLIC_MODEL_BROKER=1`). Public AI stays off until a provider is reviewed and the broker
  is switched on.
- Live calls from iMessage (ADR-0320, `src/call/`, `IMPEX_CALLS`): "call me" gives a one-time link; the page cuts sentences out of the microphone, the hub treats them as messages of the same conversation (`onSpoken`), answers are spoken, and what was not heard or comes after hanging up is texted. Speech never approves anything. Voice notes on request or from now on, whole and never as a reply (ADR-0321, `voiceWish`, `src/voice/speak-long.ts`, E-1220, E-1221). Mocked tests and one real-Chromium run with real speech and a scripted model ([`omni/voice.md`](omni/voice.md)); no iPhone, no live model, not deployed.
- The public number's own voice (ADR-0531, `src/voice/gemini-tts.ts`, the broker's `gemini` voice): voice notes and the call page speak with
  Google's free voice when Cloudflare's is missing or at its limit (`IMPEX_BROKER_GEMINI_VOICE`, default Kore, `off`); private requests
  never go to it; it rests after a limit and takes at most 40% of Gemini's daily pool. The hello of a call is made when the link is sent.
  Each answer leaves one log line `public_imessage_turn` (status, ms, model; no words). Mocked tests; live with the line's key: 2.2 to 4.5 s
  a sentence, free tier confirmed. Not heard on a phone. Measured with invented people: `docs/evals/public-talk-2026-12-31.md`.
- Pictures that wait, and what stays after a forget, on the public number (E-2976, E-2979, E-3021; `src/public/imessage-inbox.ts`, `imessage-os.ts`, `forget.ts`): a chat's pictures and its
  other messages wait apart, so a text is answered while a picture waits for a model that sees; the late answer is a reply to the picture and does not come between a question and its yes. After
  "forget all of that" the tool names the notes that stayed and asks once; a yes deletes exactly the quoted ones. "Remember that" right after an exchange that goes, goes with it
  and its answer. Scripted models (`public-line-e2976.test.ts`, `public-line-e2979.test.ts`); no free model without a key read a picture live.
- Voice calls on the web app (ADR-0176, `src/public/call.ts`, `/api/call/{config,turn,speak}`, `web/call*.js`): talk to IMPEX and hear the answer; speech is found in the browser (voice activity detection, barge-in), one utterance at a time goes up as a 16 kHz WAV, written down by the same engine and terms checks as a voice note, answered in call style, spoken by the device's voice or the broker's free Cloudflare Aura (`/v1/speech/synthesize`, 40% share of Cloudflare's pool). Per-account 150 spoken turns and 300 spoken sentences a day. Mocked tests (`call-vad`, `voice-call`) and one headless-Chromium run with a fake microphone; not run against live Groq/Cloudflare (`npm run voice:smoke` does that). A phone call to the iMessage number is not possible at $0 (Photon: shared lines cannot take calls).
- What both numbers can make, work out and look up (ADR-0400, E-1846..E-1859; most of it made live on keyless models on 2026-12-24, never on
  the server): files (web page, CSV, calendar event, contact card, QR code, chart, PowerPoint), programs in a sealed box, pictures, GIF,
  MP4 and MP3, places and driving times from OpenStreetMap, currencies, news, 17 kinds of links that open filled in, and on the public
  line kept lists (`src/public/lists.ts`). One code for both lines in `src/tools/builtin/`; the public line has thin wrappers with its own limits.
- "I can't" without a try goes back to the model once with the tools that fit, and "I ordered it" needs a deed (ADR-0399, E-1845; both lines).

## Setup and operations
- Start, rest and one Electron (2026-12-31, E-2980, E-2983, ADR-0534): IMPEX answers as soon as its own parts are up and no longer waits
  for its tool servers (a job that begins meanwhile waits for them, 15 s at most; `toolsComing`, `src/app.ts`); 30 s after the last
  work it gives back the memory its start took (`givesBackWhenIdle`, `src/shared/room.ts`: 317 to 186 MB on a 16 GB Linux machine,
  the owner's PC and the server not measured yet); the Windows app, the Mac and Linux downloads and every real-window check run the
  same exact Electron, 45.8.2 (`one-electron-e2985.test.ts`). Where IMPEX may not write its own code (a server release), self-heal
  only counts starts and the updater is the way back (E-2981).
- Runtime settings (`data/settings.json`, autonomy switch in the window, ADR-0020 to 0026); `npm run doctor` checks the
  whole setup (never prints a key).
- Zero-config first run (ADR-0103, `docs/decisions/0103-zero-config-first-run.md`, `src/setup/`): no key is needed to start
  (the keyless endpoints carry a copy with none; only `IMPEX_KEYLESS=off` still requires one), `npm run setup` / the first
  `npm run app` make `.env` with a sign-in code and the recommended defaults (`IMPEX_AUTONOMY=auto` written to the file on a
  fresh install only, never assumed in code), `start-impex.cmd` is the one-step Windows start, `GET/POST /v1/status` +
  `/status` page + Settings "Setup status" say what is `verified` (a real request worked) or `assumed` and offer the best free
  key with a paste box, and `src/setup/friendly.ts` gives plain-language startup errors.
- Setup chores (S-06, `src/setup/chores.ts`): `npm run doctor -- --fix [--apply]` and the status page's Housekeeping buttons
  remove repeated `.env` lines (backup, same parsed settings), move `data/` off OneDrive/Dropbox/iCloud to the local app-data
  folder (copy, switch on the next start, old folder kept) and remove old saved credentials from records (no copy); dry run
  unless applied. E-362 (ADR-0184, `src/setup/autostart.ts`): on Windows two more chores put IMPEX and the local Ollama's
  tray app into the user's Startup folder so both come back after a reboot (a shortcut; delete it to undo). Mocked: the real
  Startup folder and a reboot are not exercised.
- Live verification of a deploy (ADR-0288, `npm run live:verify`, `scripts/live-verify.ts`, `docs/live-verification.md`; draft PR, never run on the PC): nine
  rows in one pass/fail table, Node >= 24.13, `IMPEX_OWNER_EMAILS` set, doctor, `/health`, the API token, Groq as a private route, and the three
  live acceptance tests (research, one-shot website, notification) run against the RUNNING IMPEX over its HTTP API and judged from step records,
  the goal's state and `data/notify-history.json`, never from the model's words. PASS only when observed; `????` (cannot be judged by code) and SKIP
  never count as PASS; evidence is scrubbed. Mocked: `test/unit/live-verify.test.ts` (stub IMPEX, recorded step lists); the three setup rows that
  can run in a container did. Not covered: the phone, Groq's small-window form (E-1022), the server and public lines; the PowerShell wrapper is untested (E-1025).
- IMPEX for Windows (ADR-0412, `src/desktop/app/`, `scripts/build-pc-app.ts`; first release 1.0.9, 2026-12-25): `IMPEX-Setup.exe` fetches the newest approved
  release, checks that this repository's workflow built it, updates at every start and goes back by itself when the new version does not answer.
  The user's name comes from `IMPEX_OWNER_NAME`. Tested on a Windows runner (`scripts/check-pc-app.ts`), without a model.
  Open source under the AGPL (ADR-0461). Not signed yet, so Smart App Control may block it and Windows or an antivirus may warn (`docs/code-signing.md`).
- IMPEX for the Microsoft Store (ADR-0460, `src/desktop/store/`, `scripts/build-store-app.ts`): the same app as an MSIX package that Microsoft signs, so Smart App
  Control takes it. Windows installs, updates and removes it; settings and files lie in `%LOCALAPPDATA%\IMPEX-Store`. Tested on a Windows runner
  (`scripts/check-store-app.ts`); not handed in yet (`docs/store/listing.md`).
- IMPEX for Mac (ADR-0445, `src/desktop/mac/`, `scripts/build-mac-app.ts`): the same as a disk image for Apple chips and one for Intel, from the same release,
  with the same proof, trial start and way back. IMPEX Dive works there too (ADR-0463). Not signed by Apple. Tested on GitHub's Macs
  (`scripts/check-mac-app.ts`), without a model.
- IMPEX for Linux (ADR-0500, `scripts/build-linux-app.ts`; the Mac's starter and update code, `kind` "linux"): a package for Debian, Ubuntu and Mint and an
  archive for every other Linux, x64 and Arm, from the same release with the same proof, trial start and way back; IMPEX lies in `~/.local/share/IMPEX`.
  IMPEX Dive has its hands there on desktops that run X11 (ADR-0501), none on Wayland. Tested in a container and on GitHub's Ubuntu
  (`scripts/check-linux-app.ts`, 16 steps), without a model; never on a person's computer.
- The download page (ADR-0530, `src/public/web/messages-landing.*`; headless Chrome, and the live address once from the owner's PC on 2027-01-01, drawn in Edge; a new file of the page needs its address in the
  server's Caddy list by hand, E-2954): the visitor's own system
  is offered first (an Intel Mac and an Arm Linux where the browser tells the chip), the other systems and the install help fold away, a phone is told that
  IMPEX is for a computer, and a real picture of the window stands over six statements that are true of a downloaded copy. Without its script: three downloads.
- An IMPEX account in the desktop app (ADR-0424, `src/account/`, `src/public/saved.ts`): log in with a name and password, and settings, notes, contacts, lists, model
  keys and the newest conversations are saved by themselves, encrypted with a key the service never gets, and come back after a reinstall or on another computer.
  A recovery code, shown once, replaces a forgotten password. Reminders, schedules, goals and device sign-ins stay on the computer. Tested with two
  computers and the real service code on one machine and in a real browser; not yet on the live service.
- Setup guides: `docs/IMPEX-GUIDE.txt` (the PC), `docs/ORACLE-CLOUD-SETUP.txt` (the server), `docs/zero-cost-egress.md`,
  `docs/disaster-recovery.md`.

## Engineering automation
- Benchmark (ADR-0190, `npm run benchmark`, `evals/benchmark/`, `docs/benchmark/`): 12 weighted categories, the seven offline evaluations
  plus native cases and the live jobs; unmeasured cases score 0; hard gates print on every run. Baseline 2026-12-13 on a1ed6ad: 85.3/100
  with unmeasured as 0, 95.5 on what was measured; after the defect fixes merged (main 0cbd3cd) 89.1/100 and 100 on what was measured, no mocked case failing, the 33 live cases still
  unmeasured on this commit (`docs/benchmark/RESULTS.md`); the verdict per capability is `docs/benchmark/INVENTORY.md`.
- Acceptance tests and capability inventory (ADR-0260..0262, `docs/acceptance/`, `npm run acceptance`): the owner's 15 end-to-end tests as a
  checked view of the benchmark (4 passing mocked, 6 partial, 5 pending, none live-verified; cases in `evals/benchmark/cases/acceptance.ts`),
  and `docs/capabilities.json`, the machine-readable state of 67 capabilities in five classes, checked by `test/unit/acceptance.test.ts`.
  Cancelling a goal now ends its running work session (E-820, ADR-0262).
- Executive controller (ADR-0106, `src/executive/`, `npm run executive`, `docs/exec/`): GPT through the Codex CLI's ChatGPT
  sign-in directs, Claude Code implements on `claude/exec-*` in its own checkout, the controller runs the checks itself and a
  fresh read-only Codex session audits; validated JSON messages, a durable queue, checkpoints,
  stop/pause/redirect/reject/restore, a token-protected 127.0.0.1 dashboard (a bad request
  cannot end the daemon, E-70), usage caps and rests, $0 child environment, records and prompts scrubbed of credentials
  (`scrubbed`, E-71).
- Never idle (owner rule 2026-12-04): a watchdog (`watchdog`, scheduled task "IMPEX Executive Watchdog" every 10 min)
  replaces a dead, hung or silent daemon, and `src/executive/selfdirect.ts` lets Claude take authorized work itself when GPT
  cannot direct (PR #49/#51, deployed; the PC task registration is unverified from the repo).
- Owner rule 2026-12-04: plan every task with Fable 5.2 (`claude-fable-5-2`, fall back to Opus 5.5 only if refused or out of
  quota, and record it) and use the whole ChatGPT 5-hour window (PR #52, merged, not deployed).
- Coding evaluation (`npm run eval:coding:live`, `evals/coding/`, 2026-12-09): four graded tasks scored by hidden tests against a Claude
  baseline; measured live on free models: seeded bug 6/6, CLI from a spec 12/12, multi-file feature 14/14, overdue-invoice workflow 8/9
  (reminder step not reached, no model free to see business data); cost 2.3M to 4.5M characters per task, 0 to 2 approval prompts. See
  `docs/evals/coding-rating-2026-12-09.md` (E-320..E-330).

## Verified live, or not
- Not live-verified: the Business OS against real Brevo/Gmail/web research, Claude and vision (the account has no credit),
  the studio voice, Twilio, ElevenLabs, a completed OAuth sign-in, a real sign-up, a rollback after a failed self-restart.
- Not yet: phone calls, receiving SMS, model-graded verification.
- What has been checked live, with the command and date, is in `docs/engineering/STATUS.md`.
