# Agent hand-off log

Shared notes between the coding agents that work on IMPEX (Claude Code, Codex, OpenCode, IMPEX itself). Newest first.
(Moved here from `docs/agents/HANDOFF.md` on 2026-12-03.) This file keeps the newest 15 entries; when you add one, move the
oldest to the top of [`docs/archive/HANDOFF-older.md`](../archive/HANDOFF-older.md).
Read the top entries before starting; add one entry when you finish a task. Keep each entry under 12 lines.
Facts only: what changed, how it was checked, what is open. Never put keys, emails, customer data or server
addresses here. Long-lived decisions go in an ADR (`docs/decisions/`), not here; what is open goes in `ISSUES.md` / `TASKS.md`.

Format:

```
## YYYY-MM-DD: <task in a few words> (<Claude Code | Codex | OpenCode>, branch <name>, PR #<n or none>)
- Changed: <files or areas>
- Verified: <commands run and their result, e.g. npm run check: 1480 pass, 0 fail>
- Not verified / assumed: <anything not checked>
- Open: <what the next agent or the owner should do>
```

## 2026-12-24: IMPEX Dive, what ChatGPT's Skydive does, at $0 (Claude Code, branch claude/project-thread-ldmy06, PR 212; ADR-0393, E-1800..E-1836)
- New: `src/dive/` (session, rules, Google's free live model, the private way, one Windows helper that stays open), `src/desktop/electron/dive/` (bar, glass pane), `/v1/dive*` routes (the PC's own window only), guide `docs/dive.md`. No new dependency, no new setting.
- Changed: `src/app.ts`, `src/http/server.ts`, `src/models/router.ts` (`privateAlways`), `src/governor-asked.ts` (exports), `main.cjs` and `address.cjs` of the window, a button on the page, `capabilities` tool, `window-check.ts`, `windows.yml` (job `dive`).
- Reviewed by another Claude thread (`/mnt/project-files/qa/pr212-review/REVIEW.md`, 49 findings, all confirmed; its lists for real Windows are on the branch of PR 243) and by OpenCode (eight findings, all right). The rules were rewritten for it: one judge per click and per key right before it goes down, compared once more in the helper (E-1802..E-1809, E-1812..E-1830). What was left on purpose: ADR-0393, Known limits.
- Traps: in `steps.ts` helpers used inside `runSteps` are function declarations (a const after its `return` does not exist yet); Electron 33 forgets `setContentProtection` when a hidden window is shown; Node writes `~` as `%7E` in file addresses, Chromium does not; Windows' accessibility answers "Pane" until it has loaded (`Ready()` in `Hands.cs`), names the page where the browser draws a box over it (`Under()`), and a closed list in a page has no entries until it is opened (`Opened()`).
- By the way: the idle-CPU case of the benchmark failed now and then because V8 cleaned up its memory in those 4 s (E-1203).
- Verified: see PR 212 for the commands and numbers of the last commit. Mocked: Google (`scripts/fake-live.ts`), the models, the microphone. Real: the window, the mouse, the keyboard, Notepad, a folder on GitHub's Windows.
- Not verified: Google's real live model, a real microphone, several screens, the owner's PC.
- Open: merge and deploy on the owner's word, then the live try (E-1800). Whoever changes `main.cjs`: IMPEX must not restart its window while Dive is open (`dive.isOpen()`).

## 2026-12-24: a coding task no longer uses up the free models, and "done" and "own" are judged by facts (Claude Code, branch claude/project-thread-bbk8rp, draft PR 201; E-320, E-1540..E-1549, E-1580..E-1589, E-1640..E-1649, E-1990..E-1994)
- Why: one coding job used up the keyless allowance of an hour, asked for its own scratch files, and called finished work "incomplete". The independent review then found 15 faults in the first version, some of them older than this branch.
- Requests: `brain/intent.ts` (a coding job loads code tools only), `models/` (a request over a stated size is not sent; models that never answer are asked rarely; a model that is free again is asked before the task gives up, E-1543), `app.ts` (where the workspace is).
- What is outside text: `shared/command-text.ts` and `shared/powershell-text.ts` read a line as bash and PowerShell read it; `builtin/trust.ts`, `code-reach.ts` and `new-files.ts` judge each program by what it can reach, with the scripts it runs; `scratch.ts` keeps which temporary files are the task's own. What is unknown counts as outside; a program whose file was certainly never there ran nothing (E-1991); a script that the line changes or removes after it ran is judged by what the program got (E-1992).
- What is done: `shared/exit-codes.ts` asks the shell how every program of a pipe ended, `brain/{code-modes,command-kind,evidence,made-good}.ts` settle a failed step only by what does the same or by the file itself, `playbooks/gate.ts` takes files that the request names and a program worked out as the result (E-1990).
- Guards: `process_start` is held to the same rules as `shell` (E-1647). Every new file of these checks is on the list of safety code.
- Verified: numbers of the full run in PR 201. Random commands, random nesting and random jobs in a real bash (5.2, 5.3) and a real PowerShell 7 found every hole that hand-written examples had missed: `command-reading-random.test.ts`, `powershell-reading.test.ts`, the reviewer's scripts in `/mnt/project-files/qa/pr201-review/`.
- Live (keyless, cloud container, not a rate): `docs/evals/coding-live-2026-12-22.md`, six runs of the four coding jobs: 3 of 4 passed before, with the first version and with the last one, 2 of 4 in the three between. t4 cannot pass without a key; the other misses were a time limit, the router giving up (E-1543) and a model that changed a print format. 28% to 48% fewer characters than before.
- Live on the owner's PC with main 04699b35 (without this branch): website test PASS, business playbooks 3 of 8 (`docs/evals/playbooks-live-2026-12-23.md`).
- Not verified: this branch on the PC or the server, any keyed provider.
- 2026-12-25: joined with main 4c88a41c, plus E-2161 and E-2162. Background programs are now held by main's own guard (ADR-0408); the router's wait for a freed model is main's (E-1431), which covers E-1543.
- Lessons: let the shell say how a program ended, never a printed summary; a random test needs new seeds after every fix; a file split off from a safety check goes onto the list with it.
- Open: E-1648 (a program can change permission state without the command naming it; own PR), E-1649 (known limits), E-1585 (a task that asks its own localhost server still asks), E-1586. `eval:coding:live` must never run on the owner's PC: a free model gets a shell.

## 2026-12-25: public iMessage line on the big release and on df7c4370, and scripts for its moves (Claude Code, branch claude/project-thread-m89wzj, PR #281; E-1306)
- Changed: `deploy/public-line/` (prepare, try, switch, way back; `README.md`), and `src/public/index.ts`: the line ends when it is asked to stop (E-1306, not on the server yet).
  On the server, on the owner's word each time: 58890260 to 8815500c at 05:17Z, then df7c4370 at 18:45Z. Both units, the broker first.
- Verified on the server: stopped 8 s and 4 s, listening after at most 32 s and 28 s, every count equal, databases `quick_check` ok, 0 restarts, 0 errors, 0 out-of-memory
  lines. After an hour on 8815500c: 3 of 3 real texts answered, line peak 140 of 180 MB, broker 107 of 130 MB. After 10 minutes on df7c4370: no fault, no text came in yet.
- Verified before, simulated: `public-line-move.test.ts` (a made-up server that fails in five ways), rehearsals there and back, eleven load scenarios under 180 MB.
- Not verified: a real voice note, picture, PDF, call or weather question on these versions.
- Open: the owner's voice note from a phone. The restart needs the owner's own answer, in the thread that does it, to a question that names it. From now on the updater
  moves the line (ADR-0409, PR 292): it keeps changing the same two drop-ins, `99-release-r202612250746-df7c4370.conf`; add no newer one beside them.

## 2026-12-25: deploys 21 and 22, the way to his PC is open, four pull requests joined (Claude Code, deploy thread, PR 308; E-2045..E-2047)
- Live: 21 = df7c4370 (long goals 2) on the server 07:37Z, b17560e6 on the PC 07:39Z; 22 = b3704c66 (safeword, PRs 242 and 290) on the server 18:18Z by its own updater, 00857dfe on the PC 18:20Z. The bridge units went in by hand 18:39Z: a job from the server was answered by his PC.
- Joined here: PRs 299, 291, 293, 207; after them 309, 310, 280 (small). Added: the fence lets Node read the package.json beside `data/` (E-2047); the bridge test waits until the way is open, because `systemctl` waits for IMPEX alone.
- Verified: the fence test with a real kernel fence as an ordinary user, red without the cure.
- Learned: a program that runs "in the fence" in a test with a stand-in fence proves nothing about the fence; after each deploy run one workspace program on the server.
- Live as deploy 23: 7c54dacd on the server 20:12Z, 2ad3ae60 on the PC 20:13Z; a workspace program, a test run in the fence and a job for the PC worked there.
- Live as deploy 24: 273d91a4 (PRs 210, 309, 310, 280, 281; PR 311) on the server 21:40Z. The PC was offline: its update, the look inside the server and a live website are owed. Joined next in PR 314: PRs 201 and 313, E-2048 (a lost request is no dead link) and E-2049 (the Linux check's time limit). A goal test with a fixed date went red by the calendar on 12-26 (its round now gets the test clock).
- Not changed, looked at: `shut` in `src/app.ts` leaves out a Linux desktop with the Business OS on and no fence. There the Business OS already refuses to run, and his own shell must not stop.

## 2026-12-25: a long goal tried away from the owner's IMPEX, and four small faults (Claude Code, branch claude/project-thread-gamt8u, after PR 282; E-2145..E-2151)
- Changed: `scripts/own-impex.ts`, `scripts/live-verify.ts` (`--own`),
  `src/goals/{worker,acceptance}.ts`, `src/brain/evidence.ts` (a clean report, amounts counted in their part, no proof asked of IMPEX's own line), `src/brain/agent.ts` (the goal hint; a file claimed before a question), `src/brain/deliverables.ts` ("my daily expenses").
- Verified: whole test run 5,191 tests, 0 fail, 12 skipped; the seven evals pass; types clean (all scripted models). Live, $0: the course goal twice through `--own`, first FAIL by 12 words in one lesson, then PASS (goals 7 and 8 in `docs/evals/live-goals-2026-12-22.md`); E-2151 was cured after them
- Not verified: `--own` on Windows with a real model. `--own` starts nothing with his keys, accounts or data; a local Ollama on that computer may be asked.
- Open: two wordings in E-2147; the test `program-guard` wants a fixed order of names (corrected with PR 290).

## 2026-12-24: the owner's safeword (Claude Code, branch claude/project-thread-lepn7v, draft PR 242; ADR-0404, E-1920..E-1939)
- Why: the owner asked for a word that always gives him full access, IMPEX's own code included, and that IMPEX cannot give out.
- Changed: new `src/override/` (`word`, `words`, `safeword`, `keeper`, `access`, `gate`, `sweep`, `says`) and `src/self/approved.ts`; its hooks in `src/governor*.ts`, `src/orchestrator.ts`, `src/brain/agent.ts`, `src/directives/store.ts`, `src/business-os/policy.ts`, `src/app.ts`, `src/bridge.ts`, `src/chat/hub.ts`, the four chat channels, `src/http/server.ts` and its page, `src/tools/registry.ts`, `src/tools/builtin/{code,pc,protected}.ts`, `src/models/router.ts`, `src/shared/logger.ts`, `src/self/{journal,claude}.ts`, `src/cli/{main,commands,sync,boot}.ts`. Without a safeword set nothing behaves differently.
- For anyone who touches this: code hears the word before anything keeps the message. A new way in for texts calls `safeword.hear` (what he types himself) or `safeword.clean` (all else) first; a new place that saves or sends text goes through `safeword.hide`. Only a refusal with a `why` can become a question. Never write his word or its fingerprint anywhere; tests use a made-up one. `src/public/` must not import `src/override/`. A new file that holds a spending limit goes into `MONEY_CODE` (`protected.ts`), and a tool that changes a limit sets `guardsMoney`: then full access never answers its question.
- An independent review found ten points (E-1930..E-1939); all are answered in the code, each with a test, and held in its second look (b2940b72). More ways of asking for a first word were added after it.
- Joined with d19b5e51 on 2026-12-25 (main 55231de3 and PRs 282, 290). While full access is open, `watchProgram` looks after `MONEY_CODE` as well as `SAFETY_CODE`. A question with `hisOwn` (money, a stored secret, anything asked while full access is open) takes a yes only from his window or phone, also in an IMPEX that knows no window. The server's word about full access to the PC now carries the PC's key (`pcFetch`); without it "close full access" from the phone would not have arrived. Verified: typecheck clean; 5,632 tests in 521 files, 17 skipped; five failed in the full run and pass now: four stand-ins of the safeword tests that did not know the new `/health` question and the new check of orders, and one timing test of the public line that passes alone; all seven evals pass. All mocked, the window in a real headless Chrome.
- Not verified: anything live, no real phone, PC or server (E-1920).
- Open: merge and deploy on the owner's word; then he sets a new word himself, the first one stands in a chat. E-1921, E-1922 (the desktop pet never gets an answer, on main). Holds before the deploy: the reviewer's word on the joined commit. Next free: E-1924, ADR 0405.

## 2026-12-25: The server reaches the owner's PC, and deploys 18 to 20 (Claude Code, deploy thread, branch claude/project-thread-t0uwg2; E-2045)
- Changed: two units in `deploy/` that lead from IMPEX's own network to the tunnel's port, `src/bridge.ts` (real cause in the record), `src/shell/fence.ts` (a server without its fence starts no program, E-2046; workspace programs, product checks and ffmpeg run in it too, E-2077), two benchmark cases whose stand-in model said "done" without doing anything.
- Verified: both ends with a real systemd on GitHub's machine, also after a restart of IMPEX; unit tests. Not verified yet: on the server (needs the owner's yes; what to prove: `docs/zero-cost-egress.md`).
- Live: 18 = 1ef2dde8, 19 = 8815500c (big release, also the public line), 20 = 390de87e (who is asking) on the server 05:42Z and the PC 05:48Z. After 20: health, tokens, fence, `check:browser` 15 of 15 good; the sign-in code alone may give no orders on the PC.
- Learned: port 7700 belongs to `impex-ingress.socket`: start it before waiting for health.
- Open: cloud_do, a real call and a real text on this version; the paid models with a real key.

## 2026-12-25: long goals on free models, second part (Claude Code, branch claude/project-thread-gamt8u, follow-up to PR 200; ADR-0392, E-1796..E-1799, E-1950..E-1959, E-1995, E-1996, E-1998, E-1999, E-2005, E-2008, E-2009)
- Changed: `src/goals/` (`asked.ts`: the check also judges the pieces of the request; `words.ts`: resume, pause, cancel without a model; `acceptance.ts`, `worker.ts`), `src/shared/office-text.ts` (Word, Excel,
  PowerPoint for project files), `src/workspace/browser.ts`, `deliver.ts`, `src/brain/{agent,intent}.ts` ("in the background" starts a goal). No new setting or dependency.
- Live (cloud container, keyless free models, $0): goals 5 and 6 finished, 26 and 29 of 30 checks; goal 6 from a chat message, on code without the last joins, through two stops. All else is scripted models.
- Not verified: the owner's PC and phone, Windows with a live model, a goal that sleeps through a limit of every model; E-2008 is open.
- After the joins: "resume goal" keeps the rule about who may cause costs; a file that a goal or a scheduled task makes later is not missing in the chat (`handedOn` in `src/brain/deliverables.ts`).
- This block of E numbers is used up; ADR 0407 is free.

## 2026-12-25: Clicks by place in his browser after outside text (Claude Code, branch claude/project-thread-4w5f33)
- Changed: `src/mcp/browser-target.ts`, `src/mcp/tools.ts`, `scripts/browser-check.ts`; ADR-0087, E-1949. Right before a click by position the page is asked what lies there.
- Checked: `browser-controls-e1754`; `check:browser` 15 of 15 and 274 places on made-up pages with the real browser server and headless Chromium, none pressed something harmful.
- Then (PR 280, after its first part went to main with PR 282): the files that ask who is asking are protected (E-2078, `protected-writes`), and ADR-0408 and the ISSUES rows E-1946, E-2070 to E-2076 say what was wrong and what stays open.
- Open: a real map site and his Chrome never tried; a frame of another site is not clicked by place.

## 2026-12-25: IMPEX knows who is asking (Claude Code, security thread; brought to main by branch claude/project-thread-4ky1uc; E-2075, E-2076, E-1905)
- Changed: `src/http/who.ts` (his window, his phone, or only somebody with the sign-in code), `src/shared/window-key.ts`, `src/bridge.ts`, `src/desktop/`, `src/pet/`; entering or switching on the paid key asks for his window or phone, everybody else gets free models.
- Verified (all mocked, Linux): 4,184 tests pass, 0 fail, 11 skipped; the seven evals; the reviewer's money scripts. Not verified: Windows by hand, the real link, his phone.
- For tests: paid calls over the local address need `who: createWho({ windowKey })` and the header `x-impex-proof: window KEY`.
- Deploy: PC and server together, no setting. A browser tab on the PC may only look and stop afterwards.
- Open: E-1892 (first real call), after the reviewer's word on the deployed version.

## 2026-12-25: what was asked is done or said not to be done (Claude Code, branch claude/project-thread-5vph5f, follow-up to PR 204; E-492, E-1495, E-1877..E-1879, E-2010..E-2018)
- Changed: `src/shared/his-answer.ts` (the fact given after IMPEX's question goes on with the order, both lines), `src/brain/orders.ts` ("done" against the record), `file-claims.ts`, `deliverables.ts` (ordered or perhaps), `src/public/{claims,conversation,files,reminders}.ts` (a missing file goes back once).
- Verified: whole suite on the joined code (main 390de87e) 5,334 pass, 0 fail, 14 skipped; the seven evals (reliability 54/54). Models mocked.
- Review of PR 284: "not yet" beside a fact, and "don't send it" with no hold behind it (E-2019..E-2021), fixed. Merged 2026-12-25; E-2022..E-2027 merged after it (PRs 291, 310). E-2018, E-2024 and E-2026 (layout question, swapped shop, dictated rule) are on the same branch; mocked only.
- Live: one talk of the public line on free models: PDF and weather after a question came, the spreadsheet did not (E-2018). One talk is no rate; the 20 everyday jobs were not run again on this code.
- Not verified: PC, server, mailbox jobs. Known misses: a request with two orders of which one was done passes.

## 2026-12-25: "forget that" after long answers, part two (Claude Code, branch claude/project-thread-308tf2, PR 283, E-2140..E-2142)
- Why: the independent review of PR 205 left two findings for after the release (205-27, 205-28).
- Changed: `src/public/forget.ts` (`spokenOf` looks words up in an index and knows "near"; IMPEX's own long sentence must be about the note for half of its words, else it asks; the same in a short answer, E-2142), `src/public/conversation.ts` (a bare "Okay." after a refused deletion gets the question).
- Verified: the tests failed before; the area's 103 files; the reviewer's lists (0 of 116 wrong deletions, was 16; long chats 0.3 s, was 16 s). All mocked.
- Not verified: a live model, a real phone.
- Open: text made only of words with one beginning still takes about 2 s; 205-25's wider suggestion.

## 2026-12-24: the website builder finishes a site on free models (Claude Code, branch claude/project-thread-715u7p, PR #210; ADR-0360..0362, E-1298, E-1392, E-1399..E-1419, E-1970..E-1989, E-2050..E-2069, E-2130..E-2139, E-2165..E-2169)
- Why: on 04699b35 a free model needed 879 s for one site, had 5 of 6 descriptions refused, wrote the form by hand and found no pictures. Nearly every stop was IMPEX's own.
- Changed: `src/sitebuilder/` (new: `spec-read`, `markup`, `fix`, `facts`, `owner-words`, `asked-forms`, `picture-words`, `unfinished`, `hand-edits`), what a passed check stands for in `src/brain/{evidence,deliverables,plan,step-work,carry-on}.ts`, questions nobody can answer in `src/notify/prompts.ts` + `src/chat/{hub,questions}.ts`, bracket repair in `src/models/providers/tool-args.ts`, message boxes in `src/workspace/browser.ts`.
- Verified: every website-builder test file with real headless Chrome, the seven offline evals, CI on the PR. Independent reviewers ran attack scripts four times; every finding is a test or a row in `ISSUES.md`.
- Live (keyless free models, cloud container, $0): eight website runs: PASS 879 s before this work, then 563 s, 840 s, 216 s and 330 s (the newest, on the joined version 192fe43b); 1 FAIL, 2 not finished, 1 finished but poor. Eight app runs: one full pass, the newest (27 min). `docs/evals/live-site-2026-12-24.md`.
- Merged with the big release (8815500c): both sides kept in 28 files. `chat/hub.ts` has two open questions: `state.question` is a yes-or-no approval, `state.wants` is what a task asked. A correction of a site built from outside text keeps that mark (`outside` in `sitebuilder/tools.ts`).
- Not verified: the owner's PC, a phone (E-1410), pictures at a busy time, anyone but a test looking at a finished site.
- Open: E-1412 (half in PR 201), E-733 (a rate, not single runs), E-734, E-740. No free id left in the block. Small apps on free models: still slow (18 to 27 min) and one pass in eight; the faults seen are fixed (E-2067 to E-2069, E-2130 to E-2134), the rate afterwards is unknown.

## 2026-12-24: IMPEX for Windows, a download that updates itself (Claude Code, branch claude/project-thread-1og5wy, PR 270; ADR-0412, E-2110, E-2111)
- Why: the owner wants a download on the site, always the latest version, that updates when it is started.
- Changed: `src/desktop/app/` (installer and updater, C#), `scripts/build-pc-app.ts`, `scripts/check-pc-app.ts`, `.github/workflows/pc-app.yml`, `deploy/live-pc.json`, installed mode in `main.cjs`, `IMPEX_OWNER_NAME` (`src/shared/owner-name.ts`), the button on the public page.
- Verified: update logic 261 checks, one with a real Sigstore proof; the rest on a Windows runner in PR 270 (its checks say what passed).
- Not verified: a person's own PC, the Windows warning, a model's answer in an installed copy.
- Owner said yes 2026-12-24 23:15Z. Open: the first release BEFORE the page goes on the site, or the button leads nowhere.

## 2026-12-24: the paid Claude help after its independent review (Claude Code, branch claude/project-thread-4ky1uc, PR 253; E-1900..E-1909)
- Why: the reviewer found rare cases in which the total could be passed, and unclear rules about whose words count and how the key is kept. No key was ever entered.
- Changed: `src/models/paid/{spend,claude,key,lock}.ts` (pairs stay pairs, compare after every start, locked key), `src/brain/paid-words.ts` (his words, his no), `src/bridge.ts`, `src/goals/`, `src/maintenance/`, `src/cli/` (the no goes along).
- Verified: tests for every finding, new lines broken on purpose, the reviewer's scripts again; all mocked. Not verified: anything live, Windows' lock by hand.
- Deploy: never delete `data/claude-spend.jsonl` or `data/claude-spend.json`; `IMPEX_PC_TOKEN` on the server must be the PC's `IMPEX_API_TOKEN`, it also opens the key.
- Open: E-1905 (needs ADR-0408 on main, before any key is entered), E-1892. Free here: E-1896..E-1899, ADR 0403.

## 2026-12-24: Claude Opus 5.6 and Sonnet 5.6, never $100 in total (Claude Code, branch claude/project-thread-4ky1uc, draft PR; ADR-0401, ADR-0402, E-1890..E-1895)
- Why: the owner's one exception to $0 (2026-12-23): these two models on his organization's key, as little as possible, mainly for coding and very hard tasks, never $100 for good, never his personal Claude credits.
- Changed: new `src/models/paid/{spend,gate,lane,key,claude}.ts` (count, the one door, one call, key and switch), `src/brain/paid-help.ts` (when one helps), `src/cli/sync-claude.ts` (one count for PC and server), `src/chat/claude-key.ts`; the limits in `src/config/paid.ts`; a box on the Models page; wired in `app.ts`, `agent.ts`, `orchestrator.ts`, `boot.ts`; reports name the cost apart; `router.ts` takes a Claude key out of every text to a free model.
- Found on the way, both on main: E-1890 (P1, a Claude key typed into a chat went to a free model), E-1891 (the memory sync died on a file over 1 MB).
- Verified: `npm run check` 3,958 tests, 3,950 pass, 0 fail, 8 skipped, all seven evals pass; 469 deliberate breaks of the new code, table in the PR. All mocked: a stand-in for Claude's API in the shape of its documentation.
- Not verified: anything live. No key was used, no paid call was ever made (E-1892).
- Deploy: `deploy/impex-egress.service` lets `api.anthropic.com` through, a step as root on the server; `IMPEX_PC_TOKEN` must be set there, or the server does not know that the PC's count belongs to the total. Nothing is spent until the owner enters his key in the window.
- For anyone who touches this: a new way to spend money goes through `gate.ts` or not at all. In Node 24 `fs.writeFileSync(path, text, { flush: true })` does not flush a string, so `spend.ts` opens, writes, syncs and closes by itself.
- Open: E-1892 (one call by name after the deploy, against the Console's usage page), E-1893 (prices, before 2027-06-21), E-1894. Next free here: E-1896, ADR 0403.

## 2026-12-24: limits around the programs IMPEX starts, tables, uploads, the server's workspace (Claude Code, branch claude/project-thread-t0uwg2, PR 269; ADR-0408, E-2044, E-1754, E-2070..E-2074)
- Changed: `src/shared/own-*.ts` (new), `src/tools/builtin/{protected,github,code,pc,data}.ts`, `src/shell/fence.ts`, `src/shared/office-text.ts`, browser upload rules, `scripts/window-check.ts`. Details of E-2070 to E-2072 follow after the deploy.
- Verified: at f44978d all of GitHub's checks are green on Linux and Windows; two independent reviews approved that commit; rehearsed from the running release and back. Documents and `deploy/live.json` came on top.
- Not verified here: a real model on a bad page. Open: E-2074 and patch "who is asking" (goes with PR 253).
- Deploy record of PR 211 (e4a530c): owner's PC 22:25Z, server 22:40Z. Health, a plain question, iMessage pairing, webhook 400, `check:browser` 15 of 15 on the PC; server at 213 MB, no restart. Not tested: a real call or text.

## 2026-12-24: the server fetches approved releases itself (Claude Code, branch claude/project-thread-9ssa11, draft PR; ADR-0409, E-2090)
- Why: the owner wants merging and deploying to work with his PC off.
- Changed: new `deploy/updater/` (program, launcher, timer, configuration), `deploy/live.json` (names the commit that shall run). No application code.
- Verified: `test/unit/server-updater.test.ts`: real git, folders and HTTP health checks; pretended are systemctl, npm and GitHub's answers.
- On the server since 23:02Z (from ff82fc41), timer on, four empty runs clean, IMPEX not restarted. How to deploy: ADR-0409.
- First release (PR 272) failed safely 23:27Z: IMPEX could not be stopped (E-2092). npm inside its 400 MB worked. The fix (PR 275) went out through the target `updater`.
- 2026-12-25 07:39Z: PR 282 (df7c4370) is the first release that went live through it: away about 50 s, healthy, no restart after. Open: E-2091; the public line as a further target. The PC updates itself in another thread (`deploy/live-pc.json`).

## 2026-12-24: files that never end, what a web page could take through the browser tool, a window that restarted itself (Claude Code, branch claude/project-thread-t0uwg2, PR 211; E-1767..E-1769, E-1754, E-1940..E-1946, E-1960..E-1969, E-2040..E-2043)
- Why: on 2026-12-23 at 06:02:16Z the server's memory limit ended IMPEX at 820 MB: a file under `/proc` reports 0 bytes and may never end, and `find_files` with words read "the whole file". On the PC, with full access, a web page could have `.env` and `data/` uploaded to itself through the browser tool, and `.env` overwritten (seen with the real `@playwright/mcp` 0.0.86 and made-up files). After its update the PC's window restarted itself once because its files had been read.
- Changed: `src/shared/read-start.ts` (new: reads by what is there, up to a limit, never waits for a pipe), used in `src/tools/builtin/{pc,code,trust,github,library,project-instructions}.ts`, `src/shell/opened.ts` and seven other readers; `find_files` checks every folder it opens; it, `code_search` and `code_outline` let the rest of IMPEX run, and a pattern that never ends is turned down after a second (`src/shared/turns.ts`, new). `src/governor*.ts`, `src/mcp/browser-target.ts`: uploads (what counts as asking for one: `src/governor-uploads.ts`, new), page scripts, drops, pop-ups, keys and odd addresses after outside text, and a click goes by the name the page gives the control, read again right before (ADR-0087, ADR-0099). `src/mcp/tools.ts`: where the browser saves; `src/automations/health.ts`: what the clean-up may take. `src/desktop/electron/changes.cjs` (new). `src/self/guard.ts`: a `data` folder that is a link. What strangers send: `src/tools/builtin/data.ts` (a new Excel reader; a table that was cut says so), `src/shared/{xml,stars}.ts` (new) for feeds, a shop's page, robots.txt and names with `*`; answers from elsewhere end at 2 MB (`readCapped`). New: `npm run check:browser` (a bad page and ordinary jobs against the real browser server and IMPEX's own Chrome; job `browser` in `windows.yml`) and `scripts/rehearse-owner.ts` (the owner's IMPEX moved from one release to another and back, made-up data, real processes).
- Verified: `npm run check` is green on GitHub's Linux and Windows at the commit that is merged, all seven evals with it. `npm run check:browser`: 15 of 15 here and on GitHub's Windows; main (1c32542) 5 of 15. `npm run check:window`: 12 of 12 on both. Rehearsed there and back from 04699b3 (server) and 1c32542 (PC): every check passed. Each fix has a test that failed before. Old and new readers give the same on 82 workbooks (but for formulas never computed, now empty instead of 0) and on 18 public feeds.
- Not verified: Windows by hand; a real model on a bad page; that the search was the last step on the server that night (it is not on record).
- Open: limits of the browser's rules (ADR-0087; more comes with PR 203); E-1944, E-2042; the memory of `impex.service` after its deploy.

## 2026-12-23: texts Photon never confirms as delivered (Claude Code, branch claude/project-thread-2zo8ew, PR 208, merged 1c32542; ADR-0383, E-1305, E-1630..E-1637)

## 2026-12-24: step 2 joined: PRs 207, 202, 204, 205, 203 and 200 in one branch (Claude Code, branch claude/project-thread-gamt8u, PR 200; E-1997, E-2000)
- Changed: merges, and what no branch had alone. A run has `request` (his own words: what is allowed) and `brief` (what it has to do), so a goal started after outside text is held to the
  goal, not to all he asked for beside it (ADR-0377 point 9). `src/public/claims.ts`: a quoted line is no claim, but still says which text is meant. One person's share of the public free
  allowance: the 70 % for ordinary questions and the last quarter for people who had little hold together (`public-model-gate.test.ts`).
- Fixed on the way, both also on main: the private browser judges a press by every name of the control and of the button Enter presses, asks the page again right before it, and the question names
  the button (E-1997); it does not load the answer to a sent form again (E-2000).
- Fixed after the review of the join: two leaks of private words, a false "done" and a lost origin mark where branches meet (E-2001 to E-2004).
- Last join: PR 269 (1a4a2cd7), PR 205 at 42d1cf79, the public number's E-1750 and E-1753. `data/private-files.json` is in the list of files a program IMPEX starts cannot change (`own-state.ts`):
  the test of PR 269 found it missing. The nightly self-test of `boot.ts` stays gone (E-1491), so PR 269's watch around it is not needed. Linux check: 25 minutes (it was cut off at 15 with no failure).
- Then main 1ef2dde8 (PR 253, paid Claude). Where they meet: a job that holds outside text names no paid model by its text, only by what he wrote himself (E-2006); a job for the PC carries
  both the marks of whose words it is and his wish; the conversation saved after a key in a chat goes through the same form as every other. Two checks on Windows judged the computer:
  E-1748's test counts work, not the clock (as slow before the join as after it), and the window check tells two starts apart by more than the process number.
- Then main 89ecaccf (PR 270) and PR 277. Both sides had read `IMPEX_OWNER_NAME`: `config.ownerName` is now set only in somebody else's copy, and `owner.ts` puts the name into every
  text IMPEX writes, notes too, so the line in the prompt about notes that say "Michael" is gone (it forbade the name of a brother called so). A name set twice stays one name.
- Next free here: E-2007, ADR 0407.

## 2026-12-24: the public number, judged by the conversations a new person has with it (Claude Code, branch claude/project-thread-308tf2, PR 205; ADR-0366..0368, E-1440..E-1459, E-1610..E-1629, E-1780..E-1789, E-1880..E-1889, E-2030..E-2039)
- Why: it had been tested with scripted models. Twenty invented people texted it on live free models; with the review 70 findings, each fix with a test that failed before.
- Changed, a turn: `src/public/closing.ts` (it ends with an answer), `limits.ts` (kept at a model limit, answered by itself), `promises.ts` + `claims.ts` (a promised reminder must wait in the queue), `clock.ts` + `shared/phone-zone.ts` (the person's own day).
- Changed, memory: `kept-files.ts` (documents stay with the chat), `own-words.ts`, `forget.ts` + `told.ts` (only an order to IMPEX deletes, one thing stays one thing), sealed inbox and notes of what was sent (`imessage-inbox.ts`, `photon/outbox.ts`).
- Changed, work and web: jobs end with their file (`work.ts`), PDFs (`tools/builtin/pdf.ts`), weather (`weather.ts`), long pages and links of a page (`web.ts`, `shared/acting-links.ts`), Mwmbl behind the big engines (`web-search.ts`, both lines), dates in `calculate`.
- **Independent review** (another Claude thread): 24 faults, among them a text to somebody else sent up to six times (E-1780), "forget my history exam" deleting the chat (E-1885), a new check that corrected right answers (E-2034) and one that deleted a note after "help me forget my ex" (E-2030); all fixed.
- After the review (security review thread, E-1751, E-1752): "forget that" stood still for 52 s on very long messages, and after a long answer took notes that only shared words with it.
- Lesson: a rule that acts by itself needs two witnesses, the person's words and the model's own answer. Words alone were wrong in every round.
- Moved: `wrongWeekday` and `calendarSays` to `src/shared/weekdays.ts`; `verifier.ts` still exports them.
- Verified: the area's 95 test files, 1,229 pass; the whole check runs at GitHub for this commit. Live: 570 of 578 checks in seven runs (a sample, no rate). Rehearsal from main 58890260 to this, and back. `npm run load:imessage` at 180 MB: nobody's text lost; without the memory settings of PR 203 the line was once ended in the burst of 100 (12 people asked to write again), with them 100 of 100 answered.
- Not verified: a real iPhone, real Photon, the server's Groq and Gemini, a model that sees pictures.
- Deploy: the broker before the line (new optional field `patient`), hosts `api.met.no` and `mwmbl.org`, `deploy/impex-public-memory.conf` (PR 203) for 25 voice notes or 100 texts at once. No new setting. The way back is in ADR-0366.
- Open: E-1203 (a burst of CPU while idle, seen once), the possible next steps in ADR-0366, and the reviewer's last suggestion (`suggestions/205-25-…diff` in the project folder: a claim counts only when nothing else stands in the answer). The block is used up.

## 2026-12-23: long goals finish on free models (Claude Code, branch claude/project-thread-gamt8u, PR 200; ADR-0363..0365, 0390..0392; E-1420..E-1439, E-1560..E-1579, E-1700..E-1709, E-1755..E-1764, E-1790..E-1799, E-1950..E-1959, E-1995..E-1996)
- Changed: `src/goals/` (record, final check in a copy with a second look, waits, hand-over), `src/models/router.ts`, `providers/fit.ts`, `src/brain/{agent,quotes,project-in-use}.ts`,
  `src/workspace/` (sandbox doors, kills, paths, browser), `src/approval/unattended.ts`, `scripts/live-goal.ts`. No new dependency or setting; `Goal.offMs` is optional.
- Live (cloud container, keyless free models, $0): three goals finished, two of them after hours, across SIGKILL, clean restarts, power cuts and model limits: `docs/evals/live-goals-2026-12-22.md`,
  which also says what was only scripted. Every row in `ISSUES.md` names its test, which failed before the fix.
- Not verified: the owner's PC, Windows with a live model, his keys; a goal that sleeps through a limit of every model; a rate.
- Open: after the deploy `npm run live:verify -- --only live-goal --limit-min 120` on the PC. E-1796 to E-1799, E-1950 to E-1959, E-1995 and E-1996 are in the follow-up to PR 200. Next free here: E-1997, ADR 0407.

## 2026-12-23: security review of the live changes nobody had checked: PRs 188, 192, 195, 196 (Claude Code, branch claude/project-thread-4w5f33, PR #203; ADR-0375..0377, E-1500..E-1519, E-1690..E-1699, E-1745..E-1749)
- Changed, public line: strangers' files open with small limits (`public/media.ts`, `shared/office-text.ts`), fair parts of the free day for chat and listening (`model-gate.ts`, `model-broker.ts`), iPhone jobs run once and only when asked, calls (`src/call/`), what counts as the person's own words.
- Changed, owner's IMPEX: a text a model wrote after outside text, or that quotes it, no longer counts as Michael's words when it comes back (watch, job, goal, workflow, helper, other machine, reaction): `execution/handover.ts`, `orchestrator.ts` (`outside`, `request`, `opens`), `scheduler/`, `goals/`. Files written after outside text keep their mark in projects, sites and searches. A repair of a watched product is marked too; its permission covers only edits in its folder.
- Changed, both: what the user tells IMPEX not to do is never read as asking for it (`src/shared/forbids.ts`, used by the guard, the playbook hold and the public line). No reader of an answer may take long for a strange one (`strange-texts.test.ts`: add a row for every new pattern that reads a model's or a person's text).
- Verified: 34 faults, each with a test that failed before; full check and its numbers in the PR. Load scenarios against the real line process under 180 MB with simulated models. All mocked: no live model, phone, mailbox or PC-server link.
- Needs at the deploy: server and PC together (a PC that is not updated refuses background jobs); the public line and its broker together, with `deploy/impex-public-memory.conf` as drop-in; then one real voice note, one watched page.
- Not verified: the server's own ffmpeg under the new limits; Groq's day limits are from its table.
- Open: E-1694 (iPhone HEIC pictures). Next free in the block: E-1750 (to E-1754); no ADR number left.

## 2026-12-23: everyday jobs on free models, measured, fixed, measured again (Claude Code, branch claude/project-thread-5vph5f, PR 204; ADR-0369..0371, E-1460..E-1479, E-1590..E-1609, E-1730..E-1739, E-1770..E-1779, E-1870..E-1876)
- Measured: `npm run eval:everyday:live` in a cloud container without any key, three times the same 20 jobs, of which 18 can be tested there: 14 passed on main 5889026, 11 on 31fa29b9, 13 on d5567291. Then 14 questions written before they were run: 11 on 43d7fdd2 (12 really done); six more, four of them about a part of a long page: 6 on 2013b458; four with every search engine refusing: 4 on 164afae5. Reports: `docs/evals/everyday-*2026-12-2*.md`. **No better rate is shown**: the free models' speed that hour moves a run by about three jobs. What is shown is why jobs failed, and that those causes are gone.
- Changed, search and pages: `web-search.ts`, `world.ts`, `public/web.ts`, `html.ts`, `fetch-url.ts` (`find`), `shared/passages.ts`, `research/`. Plans and "done": `plan.ts`, `completion.ts`, `evidence.ts`, `code-modes.ts`, `verifier.ts`, `agent.ts`. Models: `router.ts`, `openai-compat.ts` (answers in pieces, Kilo only), `free-providers.ts`, `scout.ts`, `probe.ts`, `tool-args.ts`. Private data: `private-routes.ts`, `registry.ts`, `contacts.ts`, `email/tools.ts`. Files and tables: `data.ts`, `docs.ts`, `artifacts.ts`, `chat/hub.ts`, `playbooks/gate.ts`, `deliverables.ts`. Dates, weather, sums: `datetime.ts`, `weather.ts`, `shared/units.ts`, `calculate.ts`. **The clock (E-1737)**: `config/env-file.ts` puts every IMPEX program on the owner's time.
- **Independent review** (another Claude thread, at 2013b458, 3bbd3125 and eca45cd2): a choppy page froze IMPEX (E-1773), unfinished work called done (E-1774, E-1778, E-1871, E-1875), finished work called unfinished (E-1779, E-1870, E-1876), three small ones; each fixed with a test that failed before.
  Its random jobs with known truth, plan rules only: 1,500 of writing, unfinished ones called done 41 of 745 on main, 4 now; finished ones called unfinished 182 of 755, 4 now. 3,000 with mails, reminders, pictures and look-ups: 427 of 1,478, 94 now; 189 of 1,522, 0 now. The 118 plan calls of the live runs: the same ones accepted, and three more whose only fault was a missing note.
- Holds PR 202 at 3b6fcbbf, so PRs 206, 207 and 208 too. Joined by hand: `web-search.ts` (Exa between DuckDuckGo and Parallel, never in a private task), `deliverables.ts` (both ways to read a file request), `plan.ts` (what goes to somebody is judged by the record, E-983, so it needs no note). Both prompts together passed the size limit only by day: the clock line lost six characters, and `prompt-size.test.ts` now measures the longest date.
- Eval: `npm run eval:everyday:more:live`, 18 further jobs. Two checks of `everyday-live.ts` are stricter (currency, weather figure), none is looser.
- Verified: `npm run check` of the joined branch, figures in the PR. Search, pages, weather and models live from a container; mail and private models only mocked.
- Limits: `draft-reply` and `inbox-triage` cannot be tested there (mailbox work needs a private model, and no key is set), `pdf-summary` needs `--host`.
- Not verified: the PC and the server, the Wikipedia step of the search (it refused this address), Parallel's limits (once it answered 429 for 47 minutes).
- Deploy: `deploy/impex-egress.service` names five more hosts; with `IMPEX_EGRESS_PUBLIC=1` they were reachable already. No new setting, no migration. On the server the 8:00 health check, the 3:30 nightly tests and "until tomorrow" go by New York time from then on, no longer by UTC.
- Open: E-1472 (public line); a look-up step backed by a search about something else, a picture by another picture. PR 201's `wasALook` covers more than the one here (E-1735): take theirs when it comes.

## 2026-12-23: wrong song lyrics, common sense for typos and mixed-up names, and the sweep for bugs like it (Claude Code, branch claude/project-thread-wnx9wf, PR 202; E-1520..E-1539, E-1910..E-1919, ADR-0378, ADR-0379)
- Why: the owner's chat of 12-22: a line of a song got a wrong song and made-up lines; small free models answered the short messages and nothing looked the words up.
- Changed: `find_song` on both lines (`tools/builtin/song.ts`, `shared/song-words.ts`, `shared/song-quotes.ts`): the runtime looks a song up before any model, and holds the lines a model quotes
  against the song. Common sense (`shared/common-sense.ts`, `typos.ts`, `names`): the likely meaning is answered and said; who gets a message, money or a deletion is never guessed. Yes or no questions
  in plain words (`shared/approval.ts`), short messages to strong models, texts that come in meanwhile stay in the talk, time zones by town (`shared/zones.ts`), near names of files, apps, notes and connections.
  What IMPEX says it did (`src/brain/{word-work,kept-elsewhere,past-claims,own-words}.ts`, E-1531): one decision, "is the thing in this talk or kept elsewhere", used wherever a claim is judged.
- Reviewed by another Claude thread: eleven findings (202-1 to 202-11), all confirmed and fixed with a test that was red before (named in the rows). A line somebody only typed stays here, a song is
  looked up by its name (`shared/song-named.ts`); a plain question gets its answer, and "yes, it was sent" about his own things needs a lookup (`shared/asks.ts`). Its random test tells 1 of 1,528 undone changes as done now (541 on main 04699b35) and refuses 0 of 1,472 real edits (736).
- Holds PR 207 at 77cef791, so PR 206 and 208 too. Where both touched one line, both behaviours stay; `answersQuestion` (PR 207) decides which question an inline reply answers.
- Verified: mocked: every row has a test that was red before; the full run is in the PR. Live from a container with keyless free models and the real music services, both lines: `docs/evals/song-lookup-2026-12-22.md`.
- Not verified: the server, the PC, a phone; whether the server reaches the three music services (public hosts are allowed there, no new line in `impex-egress.service`).
- After PR 202, own pull request: E-1910 (`not` phrases in `playbooks/library.ts`, asked through `means`) and E-1919 (`asksWhatHeMeant` in `brain/hesitation.ts`).
- Open: One song and one mistyped reminder on each line from a phone after the deploy. Tests whose old wording changed on purpose are listed in the PR. No setting, no data change; `src/public/` changes, so the public line needs its own release.
