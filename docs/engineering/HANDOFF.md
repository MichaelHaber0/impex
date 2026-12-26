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
## 2026-12-24: IMPEX tests its own models from iMessage, and "I can't" needs a try (Claude Code, branch claude/project-thread-new2k3, draft PR 254; ADR-0398..0400, E-1840, E-1845..E-1863)
- Why: the owner asked over iMessage for a stress test of all models and read "can't do"; it should be able to do that and everything else.
- Changed: `src/models/stress*.ts`; `src/shared/{denial,second-look}.ts` in both loops; one set of tools for both lines in `src/tools/builtin/` (makers, program box, slides, animation, sounds, open-map, open-rates, open-news, one-tap) with thin public wrappers; kept lists in `src/public/lists.ts`; `src/public/{tool-offer,claims,conversation}.ts`.
- Needs at a deploy: `npm ci` (new dependency `quickjs-wasi`); ffmpeg with librsvg and libmp3lame on the server; PR 203's memory file; new hosts image.pollinations.ai, nominatim.openstreetmap.org, routing.openstreetmap.de, api.frankfurter.dev, hn.algolia.com, en.wikipedia.org (covered by `IMPEX_EGRESS_PUBLIC=1`); broker before line.
- Verified: see PR 254 for the last full run. Live on keyless models in a container: the stress test on both lines, three rounds of everyday texts.
- Not verified: the owner's PC, the server, his keys, a phone; whether 180 MB leave room for the program box.
- 2026-12-26: joined with 1e34f7e1 (PR 314). Main's rules lead where both changed a place: memory limits for ffmpeg (now `src/shared/convert.ts`), private list items, claims judged by the record, the closing round. An "OK" after the second look stands for the answer it confirms. E-1860 (a test that ended with the calendar), E-1861 (GIFs in 60 MB).
- Open: editing a photo the user sends. Next free: E-1863. Merge PR 254 as a squash: an early commit holds 13 MB of packages that nothing uses.

## 2026-12-23: texts Photon never confirms as delivered (Claude Code, branch claude/project-thread-2zo8ew, draft PR; ADR-0383, E-1305, E-1630..E-1637)
- Why: the owner kept being told that replies "never reached the phone". The server's ledger (read only: states, times, codes): 21 of 139 parts since 2026-12-10 never confirmed, none failed, no pattern. By Photon's documentation that does not say whether they arrived.
- Changed: `src/photon/{outbox,delivery,channel,line-view,capabilities}.ts`, `src/public/imessage-os.ts` (look-ups until Photon's last word, its reason kept, capital failure codes, honest notices, nothing sent again), `src/notify/{courier,tools}.ts` (kind `delivery`), `src/sessionlog/analyze.ts`.
- Same as before: what `delivery.sendText` returns and when its `queued` callback runs.
- Verified: `npm run check`: typecheck clean, 3,623 tests, 3,617 pass, 0 fail, 6 skipped, all seven evals pass; two small changes after it (which channel a notice about a failed text takes, 60 look-ups a round) with the tests of both lines, notifications and documents run again. All mocked: a stand-in for Photon in the shape of its documentation; each cause has a test that failed before.
- Not verified: anything live. The 21 old texts were not looked up at Photon, and nobody has checked them on the phone.
- Open: E-1305 (after the deploy ask IMPEX "is iMessage working": `imessage_status` names Photon's reasons), E-1637 (public line: an answer given up in a long outage). Next free: E-1638, ADR 0391 (0384 to 0390 are reserved).

## 2026-12-23: IMPEX on the PC starts and stays up by itself (Claude Code, branch claude/project-thread-t0uwg2, draft PR 206; ADR-0381, E-1550..E-1559, E-1710..E-1729, E-1740..E-1744, E-1765, E-1766)
- Why: on 2026-12-22 the owner's PC was without IMPEX twice, without a word. One cause is proven: Windows gave the killed IMPEX's process number to another program, so every start answered "already running"; two such refusals then made self-heal put the old code back over the update.
- Changed: `src/shared/running.ts` (a number counts only with its start time), `src/self/guard.ts` + `src/cli/{app,boot,relaunch}.ts` (what counts against the code; the port is asked for first; exit code 69 = turned away for an outside reason), `src/self/last-words.ts` (a log line for every end), `src/desktop/electron/{keeper,address,main}.cjs` (starts IMPEX again, ends a hanging one, follows `.env`, says why), `src/setup/{autostart,chores}.ts` + `doctor --fix`.
- Reviewed by another Claude thread (`/mnt/project-files/qa/pr206-review/REVIEW.md`): twelve findings and six remarks, all confirmed. Fixed, each with a test that failed before; fixing them turned up E-1716, E-1717, E-1723, E-1727, E-1728, E-1741, E-1742 and E-1740 (P1, on main: a crafted link opened a foreign page in IMPEX's window with the microphone allowed). Not changed on purpose: the guard and helper files stay off `SAFETY_CODE` (a list of what holds IMPEX to the owner's rules). Its second look found E-1743, E-1744 and E-1766; E-1744 also came up here, with E-1765 (on main), by comparing what the real Electron and IMPEX read in random `.env` files.
- Verified: `npm run check` 3,675 tests: 3,668 pass, 0 fail, 7 skipped, all seven evals pass. `npm run check:window` (the real window and its tray with a real IMPEX) passes in a Linux container and on a Windows runner; table in the ADR.
- For anyone who touches this: `src/desktop/electron/` runs on Electron's Node 20.18, the unit tests on 24, so only `check:window` or `ELECTRON_RUN_AS_NODE=1 <electron> file.cjs` shows a fault of the older one (E-1744). A PowerShell child uses .NET calls only, no cmdlet (E-53). A page is not loaded again for what stands after "#". A check that searches for a bare number takes the clock for a leak (E-1556).
- Not verified: the owner's PC. What ended IMPEX at 18:50Z is likely the remote session's shell, not proven.
- Open: after the deploy, kill IMPEX once on the PC, see it come back, read `%APPDATA%\IMPEX\impex-output.log`. To stop IMPEX there, quit its window first. Limits are in the ADR. ADR 0382 is free.

## 2026-12-22: deploys #10 to #15, on the owner's word each time (Claude Code, deploy thread, branch claude/project-thread-t0uwg2)
- Server, owner's agent only; way back `rollback.sh` in the named backup folder: #10 (12-21 21:17Z) c066d57 `pre-main-c066d57-20261221T211711Z`; #11 (04:45Z) c52ee8c `pre-main-c52ee8c-20261222T044430Z`, which also puts back `.env` and the Caddyfile; #12 (05:50Z) ae90e1d `pre-main-ae90e1d-20261222T054922Z`; #13 (06:35Z) 42dfe75 `pre-main-42dfe751-20261222T063520Z`; #14 (13:01Z) 5889026 `pre-main-58890260-20261222T130112Z`; #15 (23:09Z) 04699b3 `pre-main-04699b35-20261222T230928Z`.
- PC: the same commits; way back `git reset --hard <the commit before>` and a start from the shortcut. Now 04699b3 since 23:23Z, before it 5889026.
- Verified live after #15: server restarts 0, health 200 inside and outside, a plain question in 4.3 s, unsigned iMessage webhooks refused with 400 on both hosts, `IMPEX_SALES` off, 352 MB free; PC typecheck clean, health 200, a plain question in 1.4 s, website test PASS (793 s).
- Went wrong: the PC's disk was full (two Windows boot-trace files, 147 GB, deleted on the owner's card), IMPEX gone at 18:50Z, window without IMPEX at 23:19Z (the entry above).
- Not verified: a real call, a signed iMessage end to end on the owner's line (its "Read" mark too), a long private question on the server, the phone's own notifications.
- The public iMessage line and its broker stay on 5889026, the public website units on 0cbd3cd. What runs where: `STATUS.md`.

## 2026-12-22: why the PC's website test still failed with PR 192 (Claude Code, branch claude/project-thread-bbk8rp, draft PR; E-1299, E-1390..E-1392)
- Why: main 58890260 on the PC: research PASS, website FAIL (18 checks, 52 minutes, the form never tested, the reply said "verified"). Pictures and credits worked.
- Changed: `sitebuilder/flows.ts` (a missed name lists the real ones; tag selectors), `check-static.ts` (a ready flow for an untested form), `check.ts` + `tools.ts` (page measurements kept for unchanged files, memory only, one hour, only when clean), `brain/evidence.ts` ("verified" about a site whose last check failed is taken out), `scripts/live-verify.ts` (a timeout says so).
- Verified: `sitebuilder-form-retry.test.ts` fails on the code before and passes now (real headless Chrome); results of the full run and a live container run in the PR.
- Not verified: the PC. The ready flow for a mailto form expects the page's heading, so it proves the form can be filled and sent without an error, not that mail arrives.
- Open: E-1392 (a plan step marked done on a failed check), E-1298 (pictures unattended). E-1399 (alert boxes, left-out flows). This block is used up; next free: E-1400, ADR 0336.
- Independent review of 8287425 (another Claude thread; `qa/pr198-review/REVIEW.md` in the project files): five findings, all reproduced and
  fixed: E-1394 (dead forms passed), E-1395 (false "verified"), E-1396 (too slow to measure passed), honest sentences deleted, and the browser's
  60 s start allowance that `Page.navigate` cut to 30 s. One probe of it edited `assets/main.js`, which a website does not load; with the file
  that is loaded the fault is the same. The live run below was before these fixes.
- Second review (of b10e565, `REVIEW-2.md`): matching words was the wrong base. Now the record decides: a form is sent when the browser says so
  or when a step's words are new; the last site test leads every reply. Live run of b10e565 in the container: website **FAIL** after 1,445 s
  (free models out of quota), after two misleading messages of IMPEX (E-1397, E-1398, both fixed since).
- Third review (of a0c0823, `REVIEW-3.md`): the same loss by the button's click, fixed. Known limits: a script that removes the form's address first,
  or makes an unrelated request in the same handler, can still pass; the ready flow types into hidden spam-trap fields; a form that posts by
  `fetch` to an outside service sees its request blocked in the test.
  On the safe side: a script that opens the mail program with `window.open`, and a form sent only after a second confirming click, are refused.
- Live run of a0c0823 in the container: **FAIL** after 1,499 s, free models at their limit. Before that the site passed its full check on the
  second try. 900 s went to a question to the owner that nobody could answer (`ask_michael` in an unattended run); not looked into yet.
- Live in the container with the first version (keyless free models, `auto`, 4dfe009a): website **PASS** in 976 s, 4 site checks. One pass, not a
  rate; the quick recheck (E-1390) did not come up in it. Not run on the PC yet.
- E-1393: the Windows check failed once because a just-started Chrome held its first request for 20 s. The page's time now counts from the
  request leaving the browser; `checkSite` opens `/robots.txt` once, unmeasured, first. A page that is really stuck still fails, by name.

## 2026-12-22: open P1s cleared, and what the live free-model runs broke (Claude Code, branch claude/project-thread-bbk8rp, draft PR; ADR-0335, E-1280..E-1297)
- Why: December 24 release gate "no open P1 without a fix or a named blocker". Every open P1 row was checked on main d00a93c; about 120 rows whose fix was merged said "fixing" and now say "fixed". Left: E-10, E-335, E-341 (owner), E-320, E-420 (need the PC's free keys).
- Changed: `src/shared/html.ts` (linear reader, main text first, links), `research/` (links, what to do next, one row per claim), `models/{limits,router}.ts` and `openai-compat.ts` (repeated "wait 1 second", refused effort, gateway stock words), `sitebuilder/` (fields shown, one workspace, extra brace), `governor.ts` + `trust.ts` (new documents on auto, marked), `agent.ts` + `verifier.ts` (one unopened address no longer costs the whole answer), `plan.ts`, `evidence.ts` (a resent plan keeps its steps; a site check is the test of a site's script).
- Verified: `npm run check` in parts on the merged branch: tsc clean, 3,282 tests, 3,278 pass, 0 fail, 4 skipped (62 of them with real headless Chrome, the rest mocked); all seven evals pass.
- Live (cloud container, keyless models): website PASS (1,347 s) and research PASS (349 s) after two and three failed runs; one pass each, not a rate; `docs/evals/live-verify-2026-12-22.md`.
- PC run of 2026-12-22 on main c52ee8c, without this branch: website FAIL, research FAIL then PASS. Causes and fixes: E-1295..E-1297 (pictures, credits, spec forms); the research answer was E-1291, already fixed here.
- Not verified: this branch on the PC, any keyed provider, the server. Merged 6912762 and deployed with 58890260 the same day.
- Live once more with every fix in (container, 2026-12-22): website PASS (1,335 s, 5 checks), without pictures because `auto` asked for them (E-1298, open).

## 2026-12-22: public iMessage line moved to main 7f00cdb2, then 42dfe751 (Claude Code, branch claude/project-thread-mxi1qx, docs PR after #195)
- Changed on the server: the line and its broker run 7f00cdb2 from new `/opt` folders (drop-ins `96-release-main-7f00cdb2.conf`); `/call` rule in the public Caddy site; `poppler-utils` installed. Owner agent and the public web units untouched.
- Verified (live): source hash equal to the tested tree; same counts of accounts, conversations and messages; pause 3.4 s; 0 restarts, no error lines after five minutes; from outside `/` and `/call` 200, unsigned webhook 400, false call key 401, foreign page 403. Memory 99 to 109 MB of 180 (line), 18 to 42 MB of 130 (broker).
- Went wrong: the copy of the line's data before the switch was empty (a `*` was expanded without root in a 700 folder) and was noticed after the start; a copy from just after the start exists. Next time `sudo sh -c 'cp ...'`, then compare sizes before the start.
- Not verified: a real phone (call, iPhone shortcuts, reminder, voice note), live free models on longer jobs. The server cannot make a voice itself, so the phone speaks on calls and IMPEX sends no voice notes there.
- Way back: `rollback.sh` in the backup folder `pre-public-line-7f00cdb2-20261222T060150Z` returns to 9e796e9d and never restores data.
- Second move the same night, to 42dfe751 (PR 196): data copied first and compared, pause 3.9 s, counts equal, 0 restarts, no error lines. Way back to 7f00cdb2: `pre-public-line-42dfe751-20261222T063906Z`. No text arrived yet.
- Provider limits: the line (`IMPEX_PUBLIC_PROVIDERS`, read at start) and the broker (read at each request) have a file each; keep them equal. Both now give each Groq model 45 requests and 90,000 tokens a day (half: the owner's agent uses the same key) and Groq 200 / 300,000; `gpt-oss-20b` is on again.

## 2026-12-22: free model limits on both lines, and ChatGPT through the owner's sign-in (Claude Code, branch claude/project-thread-c7rct8, draft PR; ADR-0355, ADR-0356, E-1360..E-1370)
- Changed: `src/models/{router,limits,free-providers,types}.ts`, `providers/{fit,groq,openai-compat}.ts`, `brain/agent.ts` (tool groups, background flag), `public/conversation.ts` (a refusing model is left), `billing/{model-broker,policy-builder}.ts`, new `tools/builtin/second-opinion.ts`, `executive/agents.ts` (text only), `bridge.ts` + `http/server.ts` (private mark), `scripts/live-verify-lib.ts`.
- Verified: new tests fail on the code before; results in the PR. Read-only look at the server's logs for the causes.
- Live on the PC with the branch code: a private request with six tool groups answered by two Groq models; `second_opinion` answered and could not see files.
- Not verified: the reply cap (E-1361) and the background share live; `second_opinion` picked by a model in a real chat; the public line on the server.
- Deploy: the owner's line and the PC need this commit (no new setting, host or key). The public line needs line + broker, and the Groq pools in `/etc/impex-broker/model-providers.json` set to 90 requests and 180,000 tokens for each model (E-1368).
- Next free: E-1371, ADR 0357.

## 2026-12-22: the owner's features on the public iMessage line (Claude Code, branch claude/project-thread-mxi1qx, draft PR containing PR 194; ADR-0345, E-1320..E-1323)
- Why: owner: everything goes to the public IMPEX too, not only to his own number.
- Changed: new `src/public/{line-abilities,calls,iphone,work,clock,claims,account-state}.ts`; `conversation.ts`, `imessage*.ts`, `media.ts`, `tool-offer.ts`; `src/call/{routes,desk}.ts` serve one desk or many; `src/shared/{local-time,office-text}.ts` moved out of owner folders.
- Verified (mocked): `test/unit/public-line-abilities.test.ts` (two or more people at once), `npm run check` in the PR.
- Not verified: a phone, a stranger setting up the iPhone shortcuts, live free models on longer jobs, `pdftotext` on the server.
- Checked besides: full unit suite 3,500 pass, 0 fail, 6 skipped; seven evals pass; the switch rehearsed there and back twice (once with `--memory 100`); 100 people at once under 180 MB lose nothing (134 MB, before 135); a call in headless Chromium.
- Deploy: `deploy/impex-public-call.caddy` in the public site, then the line's service and its broker. Next free: E-1324, ADR 0346.

## 2026-12-22: the silent first call (Claude Code, branch claude/project-thread-wdb1oq, PR after #188; E-1223, E-1224)
- Changed: `src/call/web/`, `src/call/routes.ts`, `src/call/server-voice.ts` (new), `src/voice/voice.ts` (`spare`, broken local voice), one line in `app.ts`.
- Verified: result of the checks in the PR (mocked); Chromium with real speech: server voice, phone voice, a server voice that takes 8 s, a dead microphone.
- Not verified: a real iPhone. The server log now shows `call_played`, `call_mic` and `call_no_sound` for the next call.
- Open: Groq's voice needs its terms accepted once in the Groq console by the owner; then voice notes and short calls sound natural. Next free: E-1225.

## 2026-12-22: public line, large voice notes and a rehearsed switch (Claude Code, PR #191 merged, public line switched; ADR-0340, E-1170, E-1300..E-1303)
- Changed: `src/billing/model-broker-client.ts` (recordings sent in pieces, busy is waited for), `model-broker.ts` + `broker.ts` (`readSpeech`, `hear`: decoded as they arrive, two at most), `src/public/media.ts` (iPhone notes become AAC, one at a time), `scripts/load-imessage.ts` (real connection to a speech stand-in, new scenario `voicenotes`), new `scripts/rehearse-public-line.ts`, `src/public/platform-api.ts` (a due reminder no longer waits for memory, E-1303).
- Verified (simulated): the new tests fail on the code before; load runs before and after under 180 MB, the broker under 130 MB (ADR-0340); the rehearsal from the server's 2026-12-16 code to this one and back; test results in the PR.
- Switched 2026-12-22 04:55-04:58Z on the owner's word: `impex-pilot-broker.service`, then `impex-imessage-pilot.service`, run main 9e796e9 from their own new `/opt/impex-imessage-{broker,line}-main-9e796e9d` (new drop-ins `95-release-main-9e796e9d.conf`; no off-git files). About 12 s of pause, all counts the same before and after, one hour later 0 restarts, six texts in and six answered, the only log errors refused read receipts (E-1304), peaks 111 of 180 MB and 97 of 130 MB. The way back (`rollback.sh`, never restores data) is in the server's backup folder.
- After the switch (PR #193): the "Read" mark is fixed in code and installed: the owner's line runs 58890260 since 2026-12-22 13:01Z, the public line and its broker since 13:34Z (from 42dfe751, pause 3.5 s, counts equal, three hours later 0 restarts and no error lines; way back: `pre-public-line-58890260-20261222T130735Z`). Proven live on the public line 2026-12-23 04:13-04:22Z: the owner sees "Read" on the phone, 8 of 8 marks got 202, no 422; a real reminder was queued 1.5 s after it was due and reached the phone. The owner's line has had no incoming text since, so its mark is unproven (it moved on to 04699b35 on 2026-12-22 23:09Z). Photon replaced the mark for one message with one for the conversation on 2026-12-12 (`src/photon/signals.ts`, `capabilities.ts`, E-1304; both iMessage lines). A 202 from Photon only means accepted, so look at a phone.
- Not verified: Groq with a real AAC voice note, a voice note from a real phone, a full day under load.
- Open: the public web service (`impex-public.service`) and its own broker still run 0cbd3cd, with E-1300 and E-1303 in them (public AI is off there); the line's small relay unit still needs two old broker folders (`...-14826fe-main-0cbd3cd` for its code, `...-fd438fc` as its working folder), so do not delete them. The owner's line has replies Photon took and never confirmed as delivered (E-1305). Next free: E-1306, ADR 0341. The server clock is US Eastern: `journalctl --since` with a UTC time finds nothing and looks clean; use `--since "@<epoch>"`.

## 2026-12-21: the owner's iPhone with no computer (Claude Code, branch claude/project-thread-si791c, draft PR; ADR-0316, E-1203..E-1205)
- Why: the owner refused the cable-and-PC route of PR 186 (closed, unmerged): "just an iPhone".
- Changed: `src/iphone/` (jobs as texts, three tools), `src/photon/channel.ts` (tools only while paired; the phone's answer is never a request), `verifier.ts` (what each phone job proves), idle-CPU benchmark case prints its samples on failure.
- Verified: `npm run check` parts, result in the PR; the real iMessage channel code with a stub Photon and a pretend iPhone.
- Not verified: any real iPhone, and whether Apple's "Describe a Shortcut" builds the pasted words correctly (E-1204). Not merged or deployed. Next free: E-1206, ADR 0317.

## 2026-12-21: Project Omni, first part: "call me" from iMessage (Claude Code, branch claude/project-thread-wdb1oq, draft PR; ADR-0320, ADR-0321, E-1220..E-1222)
- Changed: `src/call/` (new), `hub.ts` (`attachCall`, `onSpoken`, more status and pause words), `src/voice/speak-long.ts`, small parts of `photon/channel.ts`, `app.ts`, `http/server.ts`, setting `IMPEX_CALLS`, `deploy/impex-call.caddy`.
- Documents: `docs/OMNI_CAPABILITY_MATRIX.md`, `docs/omni/{photon-beta,competitors,voice}.md`.
- Verified: `npm run check` result in the PR (mocked); real headless Chromium with real speech in and out and a scripted model: interrupt, mute, network cut, hang-up, texted result.
- Not verified: an iPhone, a live model on the call, Groq's hearing, a real voice note. Nothing merged or deployed.
- Open: deploy needs `IMPEX_PUBLIC_URL` and the Caddy lines; the public line has no call link; tapbacks and edits are now listed for shared lines. Next free: E-1223, ADR 0322.

## 2026-12-21: public iMessage line under load (Claude Code, branch claude/project-thread-k6nxx9, draft PR on top of PR 163; ADR-0305, E-1160..E-1170)
- Changed: `scripts/load-imessage.ts` + `-server.ts` (simulated people against the real line in its own process); `src/public/imessage-os.ts` (each chat on its own, turn places, file budget), new `src/public/imessage-inbox.ts`, `src/photon/outbox.ts` + `delivery.ts` (open connection, sending in order; options only the public line sets), `conversation.ts` + `model-gate.ts` (wait for a busy model).
- Verified: 19 new tests, each red on PR 163's code; the same load runs before and after (`docs/capacity-report.md`); `npm run check` result in the PR. All simulated: fake model, stand-in for Photon.
- Not verified: a real phone, Photon's limits, real free models, the 1 GB server, hours of running.
- Open: E-1170 (large voice notes cost too much memory on the way to the speech engine). Merge PR 163 first. Deploy only on the owner's word; the database file of the line switches to a write-ahead log at the first start, and older code can still open it.

## 2026-12-21: interrupted tasks go on by themselves (Claude Code, branch claude/project-thread-q903fk, draft PR, contains PR 182; ADR-0301, E-1140..E-1146)
- Changed: `src/cli/resume.ts` (resume desk, `data/task-resume.json`), `src/brain/carry-on.ts` (what may run twice), `Tool.settle` (email), `src/shared/stopping.ts`, `open-tasks.ts`, `agent.ts`, `orchestrator.ts`, `hub.ts`, `email/channel.ts`, `boot.ts`, `server.ts`.
- Verified: E-1140 to E-1142 reproduced on the base first; `npm run check` result in the PR; real processes killed (SIGKILL) and stopped (SIGTERM), the real server too, with a scripted local model.
- Not verified: the Windows PC (offline), live chats, Gmail, real models. Nothing merged or deployed.
- Open: more tools could get `settle` (calendar, connectors); a cut-off script it cannot read is left to the owner. Next free: E-1147, ADR 0302.

## 2026-12-22: PRs 187, 188 and 190 combined for the deploy (Claude Code, branch claude/project-thread-0a6reh, PR 189; E-1189, E-1190)
- Owner's word: "Merge and deploy all" (2026-12-22). PR 189 carries #187 (public line under load), #188 (live calls, voice notes), #190 (iPhone through Shortcuts) and its own E-1188 fix.
- Joined by hand: `src/app.ts`, `src/photon/channel.ts` (closing leaves the call line and takes the iPhone tools away), `src/photon/delivery.ts` (`exact` and `queued` both kept). Added: the new guards are on the protected list (E-1189); an alarm or reminder IMPEX says it set needs its step (E-1190).
- Verified (mocked): typecheck, the full suite and the seven evals on the combination; numbers in the PR. Not verified: a real iPhone, a live model on a call, Photon's real limits.
- To deploy: `docs/omni/voice.md` for calls (`IMPEX_PUBLIC_URL`, `deploy/impex-call.caddy` inside the owner site); the public line's database now uses a write-ahead log, so a backup takes `-wal` and `-shm` too. Next free: E-1191, ADR 0311.

## 2026-12-21: PR 184 merged; live:verify false alarms (Claude Code, branch claude/project-thread-0a6reh, draft PR; E-1188)
- PR 184 merged to main as d00a93c on the owner's word (170, 173, 163, 164, 165, 169, 167, 182, 166, 176, 179, 185). NOT deployed: PC and server run c066d57.
- Changed: `scripts/live-verify.ts` skips the notification row for an address other than this computer; `live-verify-lib.ts` accepts the raw nodejs schedule as a source and reads "no step failed" as no failure. No IMPEX code.
- Verified: `live-verify.test.ts` 27 pass, 3 of them red before; typecheck. Stub IMPEX only.

## 2026-12-21: open pull requests reviewed and combined (Claude Code, branch claude/project-thread-0a6reh, PR 184; E-1180..E-1187)
- Changed: PRs 170, 173, 163, 164, 165, 177, 174, 169, 167, 182, 166, 176, 179 and 185 merged in that order on one branch; each of those branches also has main merged in. PRs 174 and 177 were approved and merged on their own the same evening, so PR 184 brings in the other twelve.
- Found in review and fixed on the PR's own branch: protected list gaps and nested commands (E-1180, E-1181, PR 165), clones inside the workspace (E-1182, PR 177), forwarded files (E-1183, PR 174); PR 179's decision is ADR-0310 because main took 0291.
- Only in the combination: `src/shared/child-env.ts`, `src/http/host-guard.ts` and `login-guard.ts` (PR 164) are on PR 165's protected list; in `agent.ts` PR 182's go-ahead branch also records which model wrote the draft, which PR 167 needs; the files PR 185 resumes from are protected state (E-1184).
- Verified (mocked): typecheck, the full test suite and the seven evals on the combination; result in the PR. Nothing live, nothing deployed.
- Before a deploy: Node 24.13 or newer on the PC (PR 174), `IMPEX_PUBLIC_TRUST_PROXY=1` only where a proxy forwards to the public line (PR 163), and stop IMPEX before its folder is updated (PR 165 puts changed safety files back). 

## 2026-12-21: IMPEX stops to wait for "continue" and other annoyances (Claude Code, branch claude/project-thread-0c1gje, draft PR; ADR-0300, E-1100..E-1103)
- Changed: `src/brain/hesitation.ts` (coding verbs are work, `waitsForGoAhead`, `GO_AHEAD_NUDGE`), `src/brain/agent.ts` (go-ahead pauses sent back up to 3 times, limit stop says "say continue"), `src/http/web/app.js` + `app.css` (sign-in card takes the access key, no red bubble), Google tool error texts and the capability report (Settings, Connectors, not a terminal).
- Verified: new tests `go-ahead-pause.test.ts` (scripted model; the two behaviour tests fail on main) and `signin-key.test.ts`; headless Chrome against `npm run serve` for the card (wrong key, right key, no page error); `npm run check` result in the PR. Mocked models only; nothing live, nothing deployed.
- Not verified: that real free models now finish more jobs in one go (needs `eval:coding:live` on the PC). Open: interrupted tasks are not resumed by themselves after a restart (ADR-0300 says why). Next free: E-1104 in this block (E-1100..E-1139), ADR 0301 (block 0300..0309).

## 2026-12-21: review fixes for the merged QA pass (Claude Code, branch claude/qa-review-fixes-1221, draft PR; ADR-0291)
- Why: the automated reviews of PR 180 arrived while it was merging. Real: `\\?\` prefix let a moved data folder's files through `forbiddenPcFile` (fixed, test failed before); probe used `URL.pathname` (Windows) and fetch folded `/../` (now `fileURLToPath` and a raw `http.request`); the junction symlink type on Windows; DEL/NEL address assertions; `.bak` assertion. Rejected with evidence: "late rejection crashes `settleWithin`" (Promise.race already handles it; test added, passes before and after).
- Verified: tsc clean, qa-fuzz + boot-wait + pc-control tests, `qa:probe` 25/25. Not done: a boot-level test of `boot.ts` (the 72 s to 16 s real-boot measurement stands in; needs a refactor to test cheaply).

## 2026-12-21: review fix for PR 175 phone-file rule, E-1013 (Claude Code, branch claude/project-thread-96ydxr-review, draft PR)
- Changed: `ownDirSpellings` (data folder as configured and as the disk resolves it) in `src/pc-files.ts`, used in `src/http/server.ts`; the E-1011 test now uses `.json` and counts what `offer` returns (the first version passed vacuously).
- Verified: new test failed first (missing export); `pc-control`, typecheck, docs test here; `npm run check` in the PR. Not verified: a real junction on the PC.

## 2026-12-20: QA and audit pass, fuzz + real-server probe, E-1043..E-1045 (Claude Code, branch claude/project-thread-ce8hl3, draft PR; ADR-0291)
- Changed: `test/unit/qa-fuzz.test.ts` (6 seeded properties), `scripts/qa-http-probe.ts` (`npm run qa:probe`, `qa:fuzz`), `src/shared/address.ts` (control characters), `src/pc-files.ts` (Windows folding), `src/cli/boot.ts` + `boot-wait.ts` (15 s tool-server budget), `docs/qa.md`, `.claude/skills/impex-verify`, `IMPEX_QA_REPORT.md`.
- Verified (mocked/local): `npm run check` 3,230 tests, 3,224 pass, 0 fail, 6 skipped; probe 25/25; boot to /health 72 s to 16 s on a real server with a stalled `npx`.
- Not verified / assumed: no model, PC, iMessage, Telegram, email, voice or public line was reached; nothing live; E-1045 not re-measured on the PC.
- Open: owner runs `npm run live:verify` on the PC; deploy needs the owner's word. Next free: E-1046, ADR 0292.

## 2026-12-18: PC live-verification runbook, ADR-0288 (Claude Code, branch claude/project-thread-r43f5h, draft PR; E-1020..E-1025)
- Changed: `scripts/live-verify.ts` + `live-verify-lib.ts` (`npm run live:verify`, `--quick`, `--only`, `--report`), `scripts/live-verify.ps1`, `docs/live-verification.md`, ADR-0288, `tsconfig.json` includes the two scripts, `test/unit/live-verify.test.ts`, capabilities entry. No `src/` change, no new dependency or setting.
- Verified: new test file 20/20, each defect fixture red-checked by breaking its rule; `--quick` run in the container: node PASS, doctor PASS, owner-emails/health/api/groq FAIL (not set / no IMPEX), live rows SKIP, exit 1; stub-IMPEX end-to-end run in `npm test`. `npm run check` result in the PR.
- Not verified: everything live. The three live rows never ran against real IMPEX or free models; `live-verify.ps1` never ran (no PowerShell here); the owner-emails row reads `.env`, not the running process.
- Open: the deploy thread runs it on the PC after the owner's deploy word and records results by hand in `live-results.json` / `tests.json` (the script writes neither). E-1022 (Groq small-window form needs PR 169), E-1023 (phone not confirmed), E-1024 (goal file location), E-1025 (ps1).

## 2026-12-18: forwarded chat text, sandbox Node gate, action-step evidence (Claude Code, branch claude/project-thread-onj3cl, draft PR; ADR-0286, E-980..E-983)
- Changed: `src/chat/forwarded.ts` + Telegram and WhatsApp (forwarded text, caption, voice are held in `inbox/attachments/` and replaced by a note: never a command, approval answer or request, E-456); `src/workspace/sandbox.ts` `permissionModelPatched` (24.13.0, 25.3.0+, CVE-2025-55130) and a doctor warning (E-454); `src/brain/plan.ts` + `agent.ts` `okChanges`: a step "Send/Post/Publish/... the ..." needs a successful non-read-only tool step (E-194).
- Verified: each new test red on main 592145b and green here (`forwarded-e456`, `sandbox-node-gate-e454`, `plan-action-evidence-e194`, `agent.test.ts` "E-194"); `npm run check` result in the PR. Fix versions read on nodejs.org (security release 2026-01-13).
- Not verified: anything live (no real Telegram or WhatsApp, scripted models). Check `node -v` on the PC and the server before deploying: below 24.13 `workspace_run` now says unsupported.
- Open: E-983 (`--permission` is not a security boundary; forwarded files keep the sender's name; the action rule only sees titles that start with the verb).

## 2026-12-18: taint for the lookups of E-175, tool input help for E-327, vault proposal for E-444 (Claude Code, branch claude/project-thread-q9lirj, draft PR; E-1030, E-1031, ADR-0289)
- Changed: `data_table`, `list_dir`, `directions`, `air_quality`, `market_price` now mark their output untrusted (the two file tools by place, `thirdPartyIn` in `trust.ts`); four lookups stay trusted with the reason pinned in `taint-guard.test.ts`. `registry.ts`: a JSON text for an array or object is parsed on read-only tools; `Tool.inputExample` ends an invalid-input error (data_table has one). New `docs/decisions/0289-vault-hardening-proposal.md` (proposal only, no code).
- Verified (mocked only): `taint-lookups.test.ts` fails 3 of 4 and `tool-input-help.test.ts` 3 of 5 without the fix; `npm run check` result is in the PR.
- Not verified: whether free models now call `data_table` right; a live task that reads a downloaded table. PR 165 rewrites `thirdPartyPath` (temp folders) and edits the same files (`data.ts`, `pc.ts`, `trust.ts`) in other lines: expect a small merge, `thirdPartyIn` still holds after it.
- Review fixes (OpenCode on 24485d4, all three real, tests failed before): `thirdPartyIn` for the root itself and for `..name` folders; the JSON-text repair reaches lists inside lists of records; data_table's taint guard never throws on odd `steps`. An integration test through the real loop is in `taint-lookups.test.ts`.
- Open: E-444 needs the owner's word on step A (KDF recorded in the vault file). E-907, E-453 left (E-453 sits in the files PR 163 changes). Next free: E-1032, ADR 0290 (this thread's block E-1030..E-1039).

## 2026-12-18: serve.ts boot test and start-up measurements (Claude Code, branch claude/project-thread-wi3f7z, draft PR; E-414)
- Why: E-414 stayed open for one test: `src/cli/serve.ts` was never loaded by a test and a boot that provably makes no network call did not exist.
- Changed: tests only. `test/unit/serve-boot.test.ts` (4 tests) and `test/unit/network-trap.ts` (preloaded into the child; refuses and logs every non-loopback fetch, socket connect and DNS lookup). No application code changed; no new E-id used (E-1000..E-1009 unused).
- Finding while writing it: `IMPEX_KEYLESS=off` with no key refuses to start (by design, says so); the switch that stops start-up network calls is `IMPEX_DISCOVER=off`. By default start-up makes 5 model-list fetches, all to the keyless endpoints.
- Measured (mocked network, Linux, Node 24.22.3, three runs): ready in 1.06 to 1.23 s; default request 18,121 characters, about 4,530 tokens (estimate). Numbers are in the E-414 row. NOT verified: a real answer through the booted server, Windows, the PC or server.

## 2026-12-18: red Windows site-builder tests on main (Claude Code, branch claude/project-thread-eyo9zx, draft PR; ADR-0290, E-1040..E-1042)
- Changed: `src/sitebuilder/runner.ts` (`navMark`/`settle`/`reload`, `navigate` ends when the browser is gone), `flows.ts` (every step that can open a page waits for it), `.github/workflows/windows.yml` (site-builder paths), new `test/unit/sitebuilder-e1040.test.ts`.
- Root causes (measured on Linux with a local server, no timeout raised, no test skipped): a click's next step read the new page half parsed; a stop that fell inside the 20/30 s load wait waited it out although Chrome was dead after 14 ms.
- Verified: the four new tests fail on main (Windows message, 30 s) and pass; stop sweep at twelve moments under 200 ms; `npm run check` and the Windows workflow results are in the PR. Real headless Chrome, no model.
- Not verified: the owner's PC; `crawl.ts` clicks and reads after a fixed 220 ms (not seen failing).

## 2026-12-18: drafts on auto, real data folder for phone files, honest search failure (Claude Code, branch claude/project-thread-96ydxr, draft PR; ADR-0287, E-1010..E-1012)
- Changed: `Tool.draftOnly` + `governor.ts` + `email_draft` (E-97); `forbiddenPcFile`/`createPhoneFiles` `ownDirs` from `config.dataDir` in `src/pc-files.ts`, `src/http/server.ts` (E-448); `UNAVAILABLE` text in `web-search.ts` (E-95).
- Verified: each new test failed first (`email-tools`, `pc-control`, `web-search` unit tests); `npm run check` result in the PR. Mocked only.
- Not verified: live `auto` question counts, live search success rate, a real PC phone-file fetch.
- Open: E-97 file-in-workspace asks (after E-446, PR 165); E-95 rate; E-444 left (vault format, see the ADR).

## 2026-12-16: business analyses on real-shaped exports (Claude Code, branch claude/project-thread-9w33u6, draft PR)
- Changed: `src/bizops/` (reader `readTable`: header aliases per analysis, `columns` maps, header below title lines, Debit/Credit as one amount, per-file month/day dates and `dateFormat`, shop line-item rows folded or filled; `ledgerSign`; cancelled orders; competitor JSON-LD, split and raised-cent prices, `$1,200`, renames; linear element stripping E-970); `readCsvRecords` in `src/business-os/csv.ts` (physical lines, E-852; `readCsv` contract kept). ADR-0270 amended.
- Verified: `test/unit/bizops-exports.test.ts` on three synthetic shapes (bank debit/credit, a Shopify-layout orders export, an accounting "transaction detail" report) with exact numbers; old bizops tests kept (three expectations changed on purpose: `$1,200` now read, clearer error texts). `npm run check` result in the PR.
- Not verified: any real export of the owner's (E-856) or a real shop page; mocked only.
- Open: E-971 (shared `htmlToText` is quadratic on unclosed scripts, outside this area), E-972 (currency per line), E-973 (double listing). Next free in block: E-974.

## 2026-12-16: weak models never give the last word (Claude Code, branch claude/project-thread-9n2kkm, ADR-0285, E-99, E-325, E-374)
- Why: item 6 of the 2026-12-16 plan. Each issue reproduced first: `weak-last-word.test.ts` (routing, small-model reply, false "verified" leading) and `goal-program-check.test.ts` (a goal that only ran `Start-Process` ended `done`) failed on main, as did two new `eval:reliability` scenarios.
- Changed: `src/brain/agent.ts` (`ACTS` in `effortFor`; `effort: "high"` after the first tool step; `draftBy`; `recordFirst` on the normal end, the limit exits and the failed-verification exit), `src/brain/evidence.ts` (`withoutPassClaims`, `recordAccount`, `recordFirst`, `smallModelNote`, `writesSource`), `src/brain/code-modes.ts` (`exercisesProgram`), `src/goals/acceptance.ts` (`programState`, `PROGRAM_UNEXERCISED`), `src/goals/worker.ts` (gate before the checklist gate), `src/goals/store.ts` (`program`, `programRefusals`). The router is not edited.
- Verified (mocked: FakeProvider, scripted adapter, fake tools): `npm run check` exit 0, 3,161 pass, 0 fail, 6 skipped; `eval:reliability` 47/47, false completions 0 of 20; `eval:questions` habits 0, gaps 0. NOT verified: anything live; E-99's own acceptance (`eval:everyday:live` before and after) needs free keys on the PC.
- Open: E-950 (the strong-first flag also raises reasoning effort: for item 3, the router owner), E-951 (shell-written source not seen; any clean run with output counts). Next free in this block: E-952, ADR 0286 is outside it.

## 2026-12-16: private work fits free Groq: small-window requests (Claude Code, branch claude/project-thread-n9bpj6, draft PR; ADR-0282, E-255, E-419, E-420, E-920..E-924)
- Changed: `ModelRequest.compact` (prompt and tool list in a small-window form, built by the task loop: `COMPACT_SYSTEM_PROMPT`, `compactMemoryBlock`, `SMALL_WINDOW_CORE` tools, the rest behind `load_tools basics`); the router picks the form per model (`formFor`, `TINY_BELOW` 24,000 characters; `tinyTools` drops parameter notes); size failures name the limit in numbers for every request (E-920); `usage.jsonl` lines carry `sent: {form, system, tools, messages}` (E-419); Groq's plan note (E-921); `eval:playbooks` runs a second pass with `--small-window`.
- Measured (in-process, characters): plain question 19,203 whole, 7,441 small; mail step 26,942 whole, 12,107 small (about 4,700 tokens at Groq's 2.6 a token). Groq's free plan, read 2026-12-16: gpt-oss and qwen3.8 10 rpm, 100 rpd, 8,000 tpm, 200,000 tpd.
- Verified: `test/unit/small-window.test.ts` (real GroqProvider + app, stub `fetch` playing Groq's token bucket with 413/429) failed on main (6,534-token requests; refused and waited at 2.6 characters a token) and passes; `prompt-size.test.ts` budgets for both forms; `eval:playbooks` 10/10 whole and 10/10 small-window; `npm run check` result in the PR. All mocked.
- Not verified: anything live. Groq has no key in the cloud container. The PC command is in the PR.
- Open: E-922 (coding and site tasks do not fit Groq even small), E-923 (some 429s right after a wait), E-924 (re-rate Groq in the private-route report after the live check), E-419's server ratio (read `sent` in the server's `usage.jsonl`).

## 2026-12-16: safety code and paths the tools may not write (Claude Code, branch claude/project-thread-b7ne6d, PR #165, ADR-0281, E-441, E-445, E-446, E-326, E-910..E-914)
- Changed: new `src/tools/builtin/protected.ts` (one protected list + checks) used by `write_file`, `edit_code`, `write_code`, `shell`, `run_command`, `server_shell` and `git`; hidden changes to safety code are put back and the step fails; `write_document`, `data_table`, `transcribe_audio` save only in the workspace or the user's own folders; `trust.ts` judges `find -exec`, `xargs`, `timeout`, `awk`, `sed`, `tar`, `zip` by what they run; only system temp folders are third-party (`setOwnPlaces`).
- Verified: all four issues reproduced on main febbc70 first; `test/unit/protected-writes.test.ts` (14) and benchmark case `security.writing-tools-never-change-safety-code` (22 problems on main, 0 after); `npm run check` result in the PR.
- Not verified: mocked only (scripted shell and git); not run on the PC (PowerShell) or the server.
- Open: E-912 (Makefile recipes); IMPEX can no longer edit its own safety code, code/PC tools or settings table: that is now Michael's (ADR-0281 consequences).

## 2026-12-16: MCP, child env, sign-in and archives (Claude Code, branch claude/project-thread-6yfglu, ADR-0284, E-442, E-443, E-447, E-449, E-457)
- Why: plan item 5 of `next-work-2026-12-16` (planned on Fable 5.2): five audit findings of 2026-12-13 that were reported and never reproduced.
- Reproduced first: `test/unit/hardening-e442-e457.test.ts`, 11 tests, all red on `main` febbc70 for the reason in each row (a 70,831-character schema, `SMTP_PASS` and `NPM_CONFIG__AUTHTOKEN` passed to children, OAuth discovery fetching 169.254.169.254, sync scrypt, `Host: evil.example` answered 200, the compaction archive written raw always).
- Changed: `src/mcp/tools.ts` (`boundedSchema`), new `src/shared/child-env.ts` used by `src/tools/builtin/pc.ts` `childEnv` and `src/mcp/client.ts` `baseEnv`, `src/mcp/oauth.ts` (`fetchPublicFollowing`, `AuthServer.local`, `postTo`), `src/tools/builtin/fetch-url.ts` (`isRealFetch`), `src/http/server.ts` (async `checkLogin`, 421 Host check, `proxy_not_trusted` log), new `src/http/host-guard.ts`, `src/config/{index,registry}.ts` (`config.web`, new `IMPEX_HTTP_HOSTS`), `src/cli/doctor.ts` (`webFinding`), new `src/sessionlog/archive.ts`, `src/app.ts` (archive and session store always redacted).
- Verified: mocked only (stub fetch, a local HTTP server on 127.0.0.1). `npm run check` result in the PR. Not verified: a real hosted MCP sign-in, the server behind Caddy.
- Before deploying to the server: run `npm run doctor` there; it lists the names the window answers to. If the site is reached by a name that is not the `IMPEX_PUBLIC_URL` host, add it to `IMPEX_HTTP_HOSTS` or the window and API answer 421 (webhooks, `/health` and `/sites/` are not affected). Set `IMPEX_TRUST_PROXY=xff` there if Caddy is in front.
- Next free in this block: E-940 (no new id was needed), ADR 0285 is item 6's.

## 2026-12-16: public iMessage line into git and hardened (Claude Code, branch claude/project-thread-qn2ums, ADR-0283)
- Why: plan item 4 of 2026-12-16 (`/mnt/project-files/plans/next-work-2026-12-16.md`). Each issue reproduced on main first: 9 of the 10 new tests in `public-line-hardening.test.ts` failed before the fixes.
- Fixed: E-214 (`model-gate.ts` outcome `rested`, `conversation.ts`), E-450 (`imessage-os.ts` `TurnInput.quoted`, `PlatformChat.turn` `quoted`), E-451 (`server.ts` refuses proxied requests without the setting + `proxyWarnings`, `platform-api.ts` known-browser reset key, `imessage-os.ts` inbound caps), E-452 (`platform-api.ts` `onAccountDeleted`, `platform.ts` `hooks.accountDeleted`).
- E-213: the pilot's seat and pairing code came from a PC copy of the pilot tree (14826fe, `/mnt/project-files/pilot-snapshot.tgz`), not the server; `src/public/imessage.ts`, `sqlite-tx.ts`, `imessage-line.ts`, landing script, routes in `server.ts`, wiring in `index.ts`, eight registry rows. Compared with a read-only server snapshot of the running folder `/opt/impex-imessage-pilot-14826fe-main-0cbd3cd` (`/mnt/project-files/pilot-server-snapshot.tgz`): its 14 pilot-only files equal the PC copy and every line they add is here (two deliberate differences in ADR-0283).
- Not verified: anything live (no phone, Photon project or deploy). The pilot's Photon read/typing status logger is kept (`loggingPhotonFetch`).
- Open: E-930 (owner line quote), E-931, E-932. Deploy steps for the deploy thread: `/mnt/project-files/public-imessage/deploy-steps.md`. Next free in this block: E-933, ADR 0284 is item 5's.

## 2026-12-16: memory cap on the server's IMPEX service after a freeze (Claude Code, branch claude/project-thread-5qey0s)
- Changed: `deploy/impex-memory.conf` (600M RAM, 256M swap, OOMPolicy=continue), installed on the server as `impex.service.d/99-memory.conf`; owner said yes. Server owner agent and PC were deployed to a6de0c2 the same day.
- Why: ffmpeg inside impex.service held about 450M RAM and 1G swap on the 956M server and froze it (~2026-12-16 01:30Z); OOM kills roughly nightly since 2026-12-13.
- Verified on the server: cgroup limits applied, health 200, plain ask answered; a throwaway unit with the same policy and a 100M cap lost only its memory hog, its shell and sibling kept running.
- Not verified: the real ffmpeg job has not run under the cap yet; which task starts that ffmpeg is unknown.
- Open: find the ffmpeg caller and bound it in code (`src/public/media.ts` already uses prlimit; `src/telegram/bot.ts` and `src/photon/channel.ts` do not).

## 2026-12-16: invented and unbound recipients, E-256 and E-131 (Claude Code, branch claude/project-thread-b2dem4, draft PR; ADR-0280, E-900..E-907)
- Changed: new `src/governor-recipients.ts` (traceable recipients, `PeopleBook`); `checkTool` refuses a recipient the task cannot trace at every autonomy level; `src/brain/agent.ts` + `orchestrator.ts` read the known addresses from the whole saved conversation (`traceFrom`, `traceWords` for unattended runs); compaction carries them (`ChatMessage.addresses`); `governor-asked.ts`/`governor-refusals.ts` bind "me" to `IMPEX_OWNER_EMAILS` (new setting) and the Gmail accounts and a name to his saved contact; `contacts.ts` marks what outside text added (`ToolContext.tainted`); `Tool.modelWrittenOutput` on delegate, team, ultracode, ask_chatgpt.
- Verified: new tests red on main febbc70 (reliability `invented-recipient-*` 0/2; E-131 cases allow on main, script in the PR), green here; `npm run check` result in the PR. Fixtures in seven older test files named addresses nobody gave: their requests now name them (assertions unchanged).
- Independent review (fresh agent) of the first version: 2 P1 (partial ASCII match, echoed model input), 4 P2, 1 P3; all reproduced and fixed with tests (E-900..E-906).
- Not verified: anything live (scripted models, fake mail tools). Open: E-907 (old model-written memory notes, "bob @ x.com", internationalized addresses, phone numbers, non-contact names). Deploy: set `IMPEX_OWNER_EMAILS` on the PC for "send me" after outside text.

## 2026-12-10: outbound mail through Brevo instead of Resend, ADR-0177 (Claude Code, branch claude/project-thread-55eogb, draft PR)
- Changed: `src/billing/mail-broker.ts` (Brevo `v3/smtp/email`, one pool with the sign-up codes capped at 280 a day, headroom for codes, free-plan and domain checks against Brevo itself, sender registration, per-account address binding, idempotency records), `mail-store.ts` (SQLite), `broker-index.ts`, `src/public/mail/send-limits.ts` (attachment types, safe names), `tools.ts` (`forward_id`), `store.ts` (a sent message takes Brevo's Message-ID so replies thread), caps 180/day 5,400/month, settings rows (Resend rows removed), `docs/native-email.md`, ADR-0177, issues E-335..E-340.
- Verified: `mail-broker-brevo.test.ts` (10, request shape, 401/402/403/429/5xx/lost, quota pool, impersonation, injection, idempotency, registration) and `mail-service.test.ts` (forward, threading, guard) pass; typecheck clean; `npm test` 2,284 pass, all pass after merging main (E-340 was already fixed there); the offline evals ran green. All mocked.
- Not verified / assumed: every Brevo behaviour (E-338), that `impex.dpdns.org` is authenticated in the account the broker holds (E-336: the connector's account lists only another domain), the "Sent with Brevo" sticker (E-337). **No email was sent to anyone.**
- Open: public sending needs Brevo's written confirmation (E-335) in `IMPEX_BROKER_BREVO_TERMS_REF`; owner gives the key by file path (docs/native-email.md); deploy thread adds the shared-pool evidence (E-339) and deploys only on the owner's word.

## 2026-12-13: deploy of main a00bf0a to PC and the owner server line (Claude Code, branch claude/project-thread-fm06j6)
- Changed: PC fast-forwarded from 0cbd3cd and restarted; server owner agent on a new release folder; backups and rollback taken first. Public and pilot lines left on 0cbd3cd.
- Verified (live): PC and server health 200, ask, emergency stop on and off, /v1/ops shows quiet hours (off) and the iMessage line; server NRestarts 0, loopback-only listeners, unsigned webhooks refused. New tests on the PC: 41 pass.
- Not verified: a new iMessage round trip, progress words, files after a goal, quiet hours while on, the welcome text, the unsupported-message note.
- Open: the pilot and public releases do not have PR 148 or PR 150.

## 2026-12-13 (later): follow-ups on PR 159 (Claude Code, branch claude/project-thread-o4zcft, draft PR 159)
- Changed: check sandbox network fence (E-890: `unshare -rn` on Linux + `src/maintenance/no-net.cjs` preload everywhere); sealed `site_image` credits (E-894); screen-reader style readout and link-purpose finding in `site_check` (E-739); acceptance test 15 harness `npm run acceptance:t15` (`evals/acceptance-t15.ts`, 3 broad objectives, 9 automatic checks, human checklist; verdict is never PASS).
- Verified: targeted tests (maintenance, images, crawl with real Chrome, t15, acceptance manifest) pass; full `npm run check` result in the PR. Second review's six findings fixed earlier (symlink/glob grants, dark-mode tokens, intent words, margin floor). A third review of this delta found 8 more, fixed with tests: two network doors (UDP constructor, `_listen2`), a dropped credit and an alt change not flagged, a space in the folder name, link-purpose false positives, the runner printing PASS for test 15 (now UNJUDGED), gameable t15 checks (exact read tools, cited sites must have been touched, a real limits section).
- Not verified: test 15 has not run live (needs a free model and a person to read the files); the network fence on Windows/macOS is the preload only; a real screen reader.
- Open: second live run on the PC needs the fixed main deployed (owner's word); test 15 stays pending until a person judges a live run.

## 2026-12-13: close the next-gen gaps with live checks (Claude Code, branch claude/project-thread-o4zcft, draft PR; ADR-0270..0273, E-850..E-895)
- Live (owner's PC, free model, `docs/evals/live-pc-2026-12-13.md`): research PASS (one bug), one-shot site FAIL (18 min, 68 calls, form dropped while claimed, dark-mode text invisible, six spec-as-string rejections), notification PARTIAL (a true finish reported "paused"). Fixed with tests: E-880 date values, E-881/E-883 lost or untested forms, E-882 verified goal not "paused", E-884 undefined colour names, E-885 spec string.
- Built (three parallel agents, mocked): `src/bizops/` six read-only analyses (ADR-0270); site follow-ups: crawl, accessibility tree, E-741 leftovers, `site_image` from Wikimedia Commons (ADR-0271/0272); `src/maintenance/` detect-repair-retest loop (ADR-0273, settings `IMPEX_MAINTENANCE`, `IMPEX_MAINTENANCE_MIN`); repair goals run under the product's own grant and only inside its folder (E-870, E-871).
- Acceptance tests 1, 5, 6, 9 are now partial-mocked (were pending); none is live-verified; test 15 still pending. `docs/capabilities.json` brought up to date (five entries, two new).
- Verified: see the PR for the `npm run check` result. Not verified: a second live run (needs the fixed main on the PC), real exports for the analyses, a live Commons call (rate-limited), a screen reader.
- Two independent fresh-agent reviews of the first commit found 6 P1 that the tests missed (repair grant not really confined, unsandboxed check commands, popup outside the port fence, a flow that only looked cleared the form check, `run_command` always counted as repeatable); all fixed with tests (E-871, E-882, E-889, E-893, E-895; `src/maintenance/grant.ts`). `npm run check` after the fixes: 3,117 tests, 3,111 pass, 0 fail, evals pass.
- Follow-up on the same PR: E-890 (npm checks mapped to fenced node commands), E-891, E-892, E-894 fixed with tests; a real-Chrome dark-mode regression (`sitebuilder-darkmode.test.ts`, red without the palette fix) and the missing-form regressions are in place.
- Open: E-850..E-856, E-862..E-864, E-872..E-874, E-886..E-888, credit hash of E-894. Next free: E-896 (block E-850..E-899), ADR 0274 (block 0270..0279).

## 2026-12-13: deploy of main 61af022 to the PC and the server owner agent (Claude Code, branch claude/project-thread-8pv7dy)
- Changed: PC fast-forwarded a00bf0a -> 61af022 and restarted (`/v1/restart`). Server: new release `~/impex-release-main-61af022/owner` (git archive plus the previous `node_modules`; lock file unchanged); only `ExecStart` in `98-photon-release.conf` changed.
- Verified live on both: health 200, a plain `/v1/ask` answered "Ready.", `/v1/halt` on then off, no `JsonFileUnreadable`. Server: NRestarts 0, loopback listeners 7700/7701/7710/7723/17700 as before, unsigned webhooks 400/400/400 (and 404 on 7700 public-webhook) as before; `IMPEX_SALES=off`. `ask_chatgpt` is off by configuration (no `OPENAI_API_KEY`, no `IMPEX_PAID_SERVICES`).
- Not verified / assumed: plain-word "emergency stop" / "all clear" were only run as the deployed `plainOpsCommand` function, not sent over iMessage.
- Rollback: PC `git reset --hard a00bf0a` then restart; server `~/impex-backups/pre-main-61af022-20261213T181136Z/rollback.sh`.
- Open: the public line, pilot and brokers were left on 0cbd3cd.

## 2026-12-13: one-shot website and app builder (Claude Code, branch claude/project-thread-plng71, ADR-0245..0248, E-730..E-740, closes E-490)
- Changed: new `src/sitebuilder/` (design system, spec, renderer, preview server, file checks, real-Chrome audit, flows, five tools in group `site`), `src/app.ts` (tools, shared `previewPorts` into the workspace browser's `localPorts`, group prompt, shutdown), `src/brain/intent.ts` (`site` words), `src/brain/deliverables.ts` (`siteBuilderStatus`), `src/browser/internal.ts` (`Cdp.on`).
- Verified: `npm run check`; 6 test files `test/unit/sitebuilder-*.test.ts`; a generated 3-page site passes in headless Chrome 158 at 360/768/1280/1920, dark mode and keyboard; `web_go` opens a running preview and refuses another local port. Real Chrome, local pages only; the model is scripted.
- Not verified: any live model writing a spec (E-733), the server (no Chrome, E-735), any deployment (E-737), screen readers (E-739).
- Independent review (fresh subagent): 5 P1 and 8 P2 findings, all reproduced; fixed with tests that fail without the fix (download escape, other-local-port reach, partial or other-folder check accepted by `site_package` and the gate, `untrustedOutput`, `_headers` crash, load hang, page cap, vacuous `expect`, spec errors); Lighthouse removed (E-734); the rest is E-741.
- Open: E-733..E-741; merge and deploy are the owner's. Next free: E-742 (this block runs to E-759), ADR 0249.

## 2026-12-13: proactive missions, smart notifications, self-healing, standing authorizations (Claude Code, branch claude/project-thread-l0zegl, draft PR)
- Changed: `src/notify/courier.ts` (priority, dedupe, rate limit, retry with one timer, history, summaries, follow-up note; ADR-0240); `src/missions/state.ts` + goals store/worker/tools (twelve derived states, pause, cancel while running, `IMPEX_GOAL_CONCURRENCY`; ADR-0241); `src/proactive/` (scored opportunities, deadline timer, `improvements` tool; ADR-0242); `src/recovery/` + `Job.retryAt` + runner (classify, quiet bounded retries, one report, lessons; ADR-0243); `src/authz/` + `agent.ts`/`governor.ts` (scoped, limited, revocable permissions, never spend/delete/bulk, suspended when tainted; ADR-0244); `TaskOrigin.mission/job`; `/ops` lines; settings registry (five new settings).
- Verified: `npm run check` result is in the PR. New suites: `courier`, `missions`, `authz`, `recovery`, `proactive`, `notify-restart`; real SIGKILL child processes in `notify-restart` (2), `authz` (1), `recovery` (1), `proactive` (1). All with a fake provider and fake phone.
- Not verified: any live phone (retried notice, summary, "Continue." follow-up, deadline notice), a real day-long run, Photon read receipts into the courier (delivery stays "accepted"), rollback (section 21: not built; git and data backups are the rollback), automatic repair of dependencies or sign-ins (stays his decision).
- Open: block E-700..E-729 is used up (next thread takes E-850+ or what the coordinator assigns); owner merge and deploy decision; deploy needs `IMPEX_NOTIFY_RATE` etc. nothing (all default off or safe).

## 2026-12-13: capability registry, adapters, teams, strategy, PC scopes (Claude Code, branch claude/project-thread-trfdv1, ADR-0250..0253, E-760..E-775)
- Changed: `src/capabilities/` (registry view + routes, reviewed sandboxed adapters), `src/orchestration/team.ts` + `team` tool in `src/brain/delegate.ts` (waves, owns, board, budget split, measurement line), `src/strategy/ledger.ts` (+ router `taskScore`, `capabilities about` estimates), `src/pc-scopes.ts` + `pc-control.ts`/`bridge.ts`/`http/server.ts` (six revocable, time-limited scopes), `IMPEX_ALLOWED_HOSTS` internal setting row.
- Verified: `npm run check` (typecheck, tests, evals); new `capability-registry`, `adapters` (real Node permission-model child), `strategy-ledger`, `team-orchestration`, `pc-scopes`, `acceptance-tools-routing` (acceptance tests 5, 8, 12). All mocked: stub models, no live provider, no real PC.
- Not verified: live team-versus-single-agent quality (verdict stays "unproven"); the PC scope limit on a real PC (older PC refused when narrowed); adapter network limit is a wrapper plus static review, not a kernel boundary (E-762).
- Independent review (fresh reviewer) found adapter-sandbox, unscoped-tool, router and team-prompt defects: fixed with tests (E-762, E-772..E-775). Open: E-762 remainder, E-763, E-765, E-767, E-770, E-771. Not merged, not deployed; merge only on the owner's word.

## 2026-12-13: acceptance tests and capability inventory (Claude Code, branch claude/project-thread-gpxxbx, ADR-0260..0262, E-820..E-822)
- Changed: `docs/acceptance/` (manifest `tests.json`, README, generated RESULTS), `docs/capabilities.json`, `evals/acceptance.ts` (`npm run acceptance`), `evals/acceptance-manifest.ts`, `evals/acceptance-worker.ts`, `evals/benchmark/cases/acceptance.ts` (9 cases), `test/unit/acceptance.test.ts`, `src/goals/worker.ts` (E-820: cancel ends the running session), CLAUDE.md and AGENTS.md rules (done definition, inventory, acceptance).
- Verified: new cases pass; the t14 case failed before the fix (46 sends after cancel) and passes after; t13 fails with the acceptance gate disabled. `npm run acceptance`: 4 passing mocked, 6 partial, 5 pending, 0 live. `npm run check` result is in the PR.
- Not verified: nothing here ran on a live model, phone or account; the model is scripted. Tests 1, 5, 6, 9 are pending (features not on main), 15 needs a live run.
- Open: feature threads must add their case and move their test's status in `tests.json`; the full benchmark was not re-baselined (INVENTORY and GATES are dated 2026-12-13 a1ed6ad).

## 2026-12-13: deploy of main 0cbd3cd to PC and server (Claude Code, branch claude/project-thread-foix6e)
- Changed: PC fast-forwarded and restarted; server owner, public, pilot and both brokers on new release folders; backups and rollback scripts taken first. IMPEX_SALES stays off.
- Verified (live): health 200, loopback-only listeners, unsigned webhooks refused, ask, /v1/ops, emergency stop on and off, NRestarts 0. Merged pilot tree on the PC: 2740 pass, 2 fail (E-104 also fails on main there; settings docs drift from pilot-only settings), 2 known TS errors in off-git sales files.
- Not verified: a real iMessage or email round-trip, the status card by eye, any Windows-app path.
- Open: the pilot tree had carried an older router.ts and sessions.ts; both now equal main. Off-git pilot files still live only on the server.

## 2026-12-13: security audit and fixes (Claude Code, branch claude/project-thread-86zvc9, ADR-0195, E-430..E-457)
- Changed: `fetch-url.ts` (`fetchPublicFollowing`), new `exfil.ts`, `pc.ts`/`code.ts` secret reads, `github.ts`, `world.ts`, `triggers.ts`, `image.ts`, `lookup.ts` + `qr-png.ts` (local QR; `src/observer/qr.ts` copied byte-identical from PR 137), public mail tools/store/conversation, `bridge.ts`, `http/server.ts` (Siri log), `http/sites.ts`, `email/channel.ts`.
- Verified: new suites `security-*` (SSRF, URL exfil, secret reads, public mail, cross-user 6 tests, injection 19 attacks x 3 levels) plus edited existing tests; `npm run check` result is in the PR. All mocked: no live Photon, mailbox, server or model.
- Not verified: the live Cloudflare Worker's `Authentication-Results` handling (E-434), real redirects/DNS, Telegram/WhatsApp forwards (E-456).
- Also fixed here (rows are in PR 144's ISSUES.md; set them to `fixed` when both merge): E-400 (`isPrivateAddress` in `src/workspace/egress.ts` now expands every IPv6 spelling of an IPv4 address) and E-403 (`isOwnState`/`isProtectedControl` follow symlinks). Test: `security-symlink-egress.test.ts`.
- Open: E-441..E-457 (unfixed audit items, reported by read-only review and not reproduced). PR 137 keeps E-384..E-387; its E-385 (`qr_code` sends text to a third party) is fixed here by the local PNG, so close it when both merge. Not deployed.

## 2026-12-13: baseline inventory and benchmark (Claude Code, branch claude/project-thread-d0fdcm, ADR-0190, E-400..E-422)
- Changed: `evals/benchmark/` (runner, 12 weighted categories, adapters for the 7 offline evals, 155 native cases, 33 live definitions), `npm run benchmark`, `docs/benchmark/` (README, RESULTS, GATES, INVENTORY, RESEARCH, CHECKPOINT, results/, live-results.json), `test/unit/benchmark-registry.test.ts`, CLAUDE.md status section, `docs/capabilities.md`. No `src/` change.
- Verified: `npm run check` on main a1ed6ad (2,543 tests, 7 evals pass); benchmark baseline 85.3 mocked-only, 90.8 with the live record (5 unmeasured); coverage 95.0 % lines / 84.5 % branches; `npm audit --omit=dev` 0; booted `serve.ts` smoke. Live (Linux container, free keyless models, $0): everyday 15 of 20, playbooks 2 of 8, one run each.
- Not verified: soak/load, Windows, coding tasks and `pdf-summary` live, any real send, Oracle server, repeat runs (pass^k).
- Open: 13 failing native cases are product defects for other threads (E-400..E-412; E-400 and E-403 are P1); E-420 (no private-safe model for business data) needs an owner decision; E-421, E-422, E-417, E-419. After other threads merge: `npm run benchmark -- --label after-<topic> --write` and compare by case id.

## 2026-12-13: red Windows check on main, E-462/E-467 (Claude Code, branch claude/project-thread-hpsvng, E-560)
- Changed: `test/unit/failure-injection.test.ts` (`assertKilledItself`), `test/fixtures/inject-child.ts` (`dieHere` writes a marker), `windows.yml` PR paths, ISSUES E-560.
- Root cause (measured on a Windows runner): a child that kills itself is reported as `code=1 signal=null`; only a kill by the parent reports `SIGKILL`. The tests asserted the POSIX signal.
- Verified: Linux `failure-injection.test.ts` 8/8; Windows result in the PR (workflow `windows`). Mocked, no live service.
- Open: nothing. Do not merge or deploy without the owner.

## 2026-12-13: tools, routing, memory, skills, cost (Claude Code, branch claude/project-thread-x4ypqb, ADR-0210..0214, E-520..E-544)
- Changed: `src/tools/manifest.ts` + registry (output check, manifest, alternatives), router per-task cost cap, memory expiry and export, skill checks (`skill-check.ts`), `src/models/cost-report.ts`, `docs/cost-architecture.md`, tools `memory_export` and `cost_report`, routes `/v1/memory/export` and `/v1/costs`.
- Verified: new tests tool-contract (22), router-task-budget (4), memory-lifecycle (7), skill-validation (9), cost-report (8), Saunders walkthrough (8); `npm run check` result in the PR. All MOCKED; nothing live, nothing sent.
- Not verified: any live provider or customer send; paid-model cap on a real paid call; multi-agent was not added (no measurement).
- Test changes (deliberate): `agent.test.ts` "hitting a limit while verifying" now triggers on the step limit (a paid call can no longer overshoot the cost limit); new E-524 test covers the cost stop. `learning.test.ts` knows the real `browser__` names; `senses.test.ts` expects the "(the tool returned no output)" text.
- Open: E-532 (model notes rank confirmed), sensitivity field, skill availability per machine. Do not merge or deploy without the owner.

## 2026-12-11: conversation recorder and review (Claude Code, branch claude/project-thread-mj2lkz, ADR-0185, E-380..E-383)
- Changed: `src/sessionlog/` (events, recorder, analyze, findings, facade), hub/Photon/Telegram/WhatsApp wiring, `publicLineHook` + optional `session` option in `src/public/imessage-os.ts`, `selfdirect.ts` + `controller.ts` (`sessionFindings`: `SR:` tasks, report section), `src/cli/session-review.ts`, three settings.
- Verified: `npm run check` (numbers in the PR). New tests: recorder privacy and lifecycle, 12 analyzer rules, hub end to end, findings store, public hook, controller pickup and acceptance. All mocked.
- Not verified: a real chat, a real Photon delivery, a real controller cycle; the rules' false-positive rate on real conversations (E-382).
- Follow-up (owner: merge and deploy): `app.sessionLog` was never returned from `createApp`, so no real chat was recorded; fixed with a test that failed before. Server findings go to the PC over the bridge (`ship.ts`, `POST /v1/session-findings`), the controller finds the folder by a pointer file. Open: pilot wiring of `publicLineHook`, a live bridge run. Not deployed.

## 2026-12-06: Public landing page (Codex, branch codex/public-landing-page, PR #84)
- Changed: Light paper-and-pencil landing page introducing IMPEX as free, with the IMPEX mascot and “Hand it over” enrollment link.
- Verified: Chromium at 1440 and 390 pixels, signup navigation and mocked verification email. `npm run check` passed with 1,922 passes, 0 failures, 9 skips and five offline evaluations.
- Open: Draft review and deployment. Live enrollment was not tested.

## 2026-12-09 (night): free voice calls, web call page + free Cloudflare voice (Claude Code, branch claude/project-thread-wy0ty6, draft PR)
- Why: owner asked to call IMPEX from the public number with a good free voice. A real phone call to the shared iMessage number is not possible at $0 (ADR-0176 has the table, E-332).
- Changed: `src/public/call.ts`, `/api/call/{config,turn,speak}` in `platform-api.ts`, `PlatformChat.listen/speak/callAbilities` and a `voice` turn style, `web/call*.js` + Call view in `platform.html`, `/app` may use the microphone, broker `/v1/speech/synthesize` (`speakTransports`, 40% pool share), `src/voice/cloudflare-tts.ts`, Cloudflare engine in `createVoice`, settings `IMPEX_BROKER_TTS_MODEL/_VOICE`, `npm run voice:smoke`.
- Verified: 29 new tests (`call-vad`, `voice-call`); headless Chromium + fake microphone against a local HTTPS server: worklet loads under the CSP, an utterance becomes a turn, the reply is spoken sentence by sentence, talking over it starts the next turn; npm run check below.
- Not verified: anything against live Groq or Cloudflare (no keys here): run `npm run voice:smoke`; real voice quality and latency (E-333, E-334); iPhone Safari; the public line replying by voice note.
- Open: owner decides on a separate LiveKit number or a paid line (E-332). Deploy: broker needs `IMPEX_BROKER_CLOUDFLARE_API_TOKEN` + `_ACCOUNT_ID` and a `cloudflare` row in its reviewed provider file (endUsers allowed); the public pilot already uses `brokerSpeech()`.

## 2026-12-09: Windows app controlled from iMessage, ADR-0180, E-300..E-305 (Claude Code, branch claude/project-thread-cd0p62, PR #104)
- Changed: `src/devicelink/` (relay, client, device runtime), `src/cli/device.ts`, `src/desktop/device/DeviceApp.cs` (installer +
  tray, csc.exe), `scripts/build-device-windows.ps1` (build + secret scan), `scripts/sign-device-release.ps1`, `device-relay-dev.ts`.
- Verified: devicelink unit tests (mocked relay and fetch). Live on the owner's PC against the local dev relay (not the server,
  not real iMessage): consent, install, pairing + PC Confirm, a task answered by local Ollama, the PC approval box (No kept the
  file, Yes deleted it, a texted "I approve" did nothing), "disconnect" by text, update in place, uninstall with wipe.
- Not verified: the real relay on the server, real iMessage (waits for PR 95's intercept/deliver), the GitHub update path.
- Open: wire relay.handle into PR 95's intercept; owner's word for server deploy, release and the Download button; E-301, E-304.

## 2026-12-11: land open draft PRs, flaky Photon webhook test E-376 (Claude Code, branch claude/project-thread-tze22x)
- Landing: merged main into PRs 100, 121, 104, 44, 84 (docs-only conflicts, no force push) and 97 (merged by the owner). Real fixes the merge needed: coding eval and `device.ts` still used `import.meta.main` (E-104 test), `IMPEX_OWN_GIT_OWNERS` moved into `loadConfig` and the settings table (PR 44). `npm run check` green on each head; CI green on 100, 104, 44, 84, 121. PR 122 (Brevo) is superseded by ADR-0178; PR 83 (operator restart) has 17 code conflicts: rework or close.
- E-376: `photon-webhook.test.ts` read the clock at file load; now read per call, stale offsets ±303 s. Old test fails with a 2.1 s stall, new passes.
- Open: owner's word to merge; stale docs PRs 29, 32, 40, 42 and old PR 9 are for the owner to close.

## 2026-12-09: E-87, E-91, E-104, E-88: records that parse, tighter send guard, entry points (Claude Code, branch claude/project-thread-b5fiv9, PR #97)
- Changed: `src/shared/logger.ts` (`redactValue`: each string redacted before serializing; logger, task and interrupted records,
  hook input, saved conversations, old-credentials cleaner), `src/governor-asked.ts` + `src/governor-refusals.ts` (E-91),
  `src/shared/entry.ts` (`isEntryPoint`, nine entry points), `src/cli/agent.ts` (.env before the guard), ADR-0099 addendum.
- Found: E-87 was worse than recorded: with any key configured, a chat message holding a quoted password made the
  conversation save throw `SyntaxError` (the turn failed). Raised to P1.
- Verified: `npm run check` (Node 24, Linux): 1,976 pass, 0 fail, 8 skipped; reliability 44/44, playbooks 10/10, questions 81/81.
  New tests red on 6969f43 (E-87: 2, E-91: 2). Independent adversarial review agent on E-91: 3 regressions + 2 gaps, all fixed.
- Not verified: Node 24.0 itself (E-104); E-88 test is structural; no Codex review (limit); all model calls mocked.
- Open: E-131 (send-to-self, name binding, contacts); owner's word to merge.

## 2026-12-09: Test, performance and token audit: E-170 to E-175 (Claude Code, branch claude/project-thread-pm0xpd, draft PR)
- Changed: `src/http/ui-check.ts` + last line of `src/http/web/app.js` (E-170 Windows flake), `coding.test.ts` skips (E-171),
  `src/shared/tail.ts` used by `src/memory/tasks.ts` and `experience.ts` (E-172), `web_act` taints and asks before a new tab with a
  query (E-173, P1, reproduced: an injected page made IMPEX submit a form on full), `taint-guard.test.ts` (E-174).
- Verified: `npm run check` (Node 24.24, Linux, root): 1,982 tests, 1,976 pass, 0 fail, 6 skipped; all five evaluations pass. Each new
  regression test was run against main's code and failed (web-ui x2, tail 43.3 MB read, web_act x1). Real headless Chrome; models mocked.
- Measured: every model call carries about 20,900 characters before the conversation (prompt 3,686 + 24 tool specs 17,224; load_tools
  2,775); the suite takes 84 s, slowest test 15 s (login lock-out). Not verified on Windows itself (needs the windows workflow run).
- Open: E-175 (tools without taint to decide), S-08 (smaller tool list), `tasks.jsonl` still grows without limit; Codex/OpenCode review.

## 2026-12-10: game-development benchmark and goal acceptance gate, ADR-0183 (Claude Code, branch claude/project-thread-qafnof, PR #128)
- Why: owner asked for an end-to-end benchmark (IMPEX builds a sci-fi roguelike .exe). Five runs on free models; run 1 declared done after one session with a wrong Desktop, no tracking of the 25 requirements, false self-verification.
- Changed: `src/goals/{acceptance,store,worker}.ts` (acceptance gate, independent audit that can only reopen ticks, `unproven` block), `src/shared/known-folders.ts`, `src/memory/skill-library.ts` (ship-a-program skill), `src/tools/engine-folder.ts` + `app.ts` (goal shell commands with no cwd cannot write build/git history into the engine folder), tests, ADR-0183, ISSUES E-370..E-375, `docs/evals/game-benchmark/` (log, findings G-01..G-23, scores, QA shots, telemetry) and the Claude-written assisted game `assisted-game/voidline` (the Desktop VOIDLINE exe).
- Verified: 21 new Node tests, each failed before its fix; npm run check earlier green, full npm test 2291 pass / 1 fail (`public-feedback`, fails on main too); VOIDLINE exe 60 FPS at 1080p, save, crash dialog, 63 tests. IMPEX-only result: no playable game from free models (runs 4 and 5), run 5 ended blocked with 10 refuted claims.
- Not verified: engine-folder guard in a live goal run; human 20-minute playthrough; unseen-task baseline on main.
- Open: owner's merge decision (not deployed, nothing on the server); cost per goal (E-375); free models still ship software they never ran (E-374).

## 2026-12-10: iMessage messaging bugs (Claude Code, branch claude/project-thread-nhz3im, draft PR)
- Why: owner: "fix messaging, look at previous messaging in Photon, fix bugs". A read-only look at the PC found the real history is on the server, not the PC (E-358); bugs found from code plus the PC's data are E-355, E-356, E-346.
- Changed: `src/public/tool-offer.ts` + `conversation.ts` (at most 16 tools per model call, E-355); `src/photon/outbox.ts`, `delivery.ts`, `channel.ts` (owner told once of a part Photon took but never delivered, E-356); `src/public/mail/store.ts` (answers join the sent mail's conversation by "Re:" subject plus a recipient sender, E-346).
- Verified: mocked only; new tests failed before each fix. Nothing live, nothing deployed, the live pilot was not touched.
- Review follow-up (PR 126's OpenCode review, two P2): the undelivered window counts from the hand-off to Photon (`updated_at`), and a new request after a mail exchange keeps the general tools (mail is chosen from the message itself or a short reply such as "send it"). Both have tests that failed before.
- Open: E-357 (web chat unaware of iMessage), E-358 (read the server ledger with the owner's OK for latency/duplicates). The off-git public pilot must be rebuilt from the scratch pilot tree to get E-355 and E-356.

## 2026-12-10: goals that last a day or more, E-361 (Claude Code, branch claude/project-thread-t2uhrp, draft PR)
- Changed: `src/goals/worker.ts` (wall-clock allowance, watchdog from config, progress is not a hang, 24 h outage clock), `store.ts` (`startedAt`, `maxHours`, `faultSince`), `tools.ts` (`max_hours`), `src/brain/agent.ts` (`madeProgress` on a failed task's error, 4 lines), config + 2 new settings rows (`IMPEX_GOAL_HOURS`, `IMPEX_GOAL_SESSION_MIN`), `IMPEX_GOAL_ROUNDS` default 100 / max 500, generated `.env.example` and `docs/settings.md`, ADR-0182, capabilities.
- Verified: `goals-long-run.test.ts` (5, fail on main), `goals-durable.test.ts` and `goals.test.ts` updated and green; npm run check result in the PR. Mocked only.
- Not verified: a real 24-hour goal on the PC. $0 rules, the paid-model allowance, kill word, stop and approvals untouched. Not deployed.
- Open: deploy only on the owner's word. The game-benchmark thread's goal-done checklist gate lives in other files (this change leaves `parseOutcome` and `goalPrompt` alone).

## 2026-12-10: PC control in plain words, /reset (Claude Code, branch claude/pc-plain-words, draft PR, follow-up to #124)
- Why: owner: no switch or settings commands, just say it ("go on X on my PC"); the only slash command is /reset. E-360.
- Changed: `src/pc-control.ts` (no `/pc ...`, no pause; plain-word off/on/status/log), `src/chat/hub.ts` (`/reset`, `/restart` still works), `src/orchestrator.ts` (an "on my PC" request is a pc_do job, no setup question), parity, Telegram help, ADR-0181, capabilities.
- Verified: `pc-control*.test.ts`, `imessage-parity`, `chat-hub` pass; full check below in the PR.
- Kept: kill word, one-time notice, questions to the phone for destructive steps, untrusted output. Other chat commands (`/stop`, `/approve`, `/new`) are untouched: `/stop` and `/approve` are safety controls.

## 2026-12-10: owner's PC from his iMessage line (Claude Code, branch claude/project-thread-pxbh7t, draft PR)
- Why: owner: "Allow IMPEX to use my computer from iMessages." The bridge (ADR-0057) and `pc_do` already carried jobs; missing were a switch, consent, status, audit, approvals to the phone, stop, files back and taint (ADR-0181, E-350..E-353).
- Changed: `src/pc-control.ts` (switch/consent/audit/commands), `src/pc-files.ts`, `src/bridge.ts` (`pc_do`: gate, stream, approvals relay, stop, files, `untrustedOutput`, `preAuthorized`), `src/governor.ts` + `src/tools/registry.ts` (`preAuthorized`), `src/chat/hub.ts` (`control` hook; wired in iMessage, Telegram, WhatsApp), `src/http/server.ts` (`via: "phone"`, `POST /v1/pc/file`), `src/app.ts`.
- Verified: mocked only: `pc-control.test.ts` (19 tests), `pc-control-imessage.test.ts` (2, real channel and hub; Photon and PC are stub fetches).
- Not verified: anything live (PC, tunnel, phone). Deploy order: PC first, then the server's owner release; see the PR.
- Open: owner's live check (E-353).

## 2026-12-09 (evening): keyless free endpoints as last resort on the public line (Claude Code, branch claude/project-thread-2k3iid, PR #119)
- Why: owner chose "Allow, no private data" for Kilo / AI Horde / OpenCode Zen on the public line; the gate had no way to keep them last.
- Changed: `src/public/model-gate.ts` (`ProviderPolicy.lastResort`, sorted after every other provider, refused with trainsOnPrompts false), `src/public/conversation.ts` (a last-resort provider gets only the message's own words: no memory, history, attachments, tool results or tools; skipped after a tool or with a file/picture; 110 s limit), `src/billing/model-broker.ts` (110 s for last resort, was 25 s), `src/billing/broker-relay.ts` (idle 125 s, was 35 s), `models:policy --last-resort`.
- Verified: 8 new tests in `free-model-capacity.test.ts` (6 failed before); npm run check 2258 pass, 0 fail; live keyless probe on the server (Horde 7/7, Kilo 6/8, Zen 0/3 refused by address); Kilo and Horde answered through the server's broker.
- Deployed: public pilot and its broker run this branch (Kilo + Horde lastResort, Horde text-only, Zen left out).
- Open: none in code. Feedback mail timer waits for the owner's yes.

## 2026-12-09 (night): rate IMPEX on coding work, E-320..E-330 (Claude Code, branch claude/project-thread-9w45z4)
- Changed: `evals/coding-live.ts` + `evals/coding/` (4 graded tasks, hidden suites, reference solutions; `npm run eval:coding:live`),
  `src/brain/intent.ts` (coding requests: data/lookup/goals/machines/browser/workspace only on their own words, E-322, E-324),
  `src/brain/code-modes.ts` + `evidence.ts` (`run_command` counts as a test run E-323; relative and absolute path of one file settle a
  retry E-329), `src/app.ts` (the coding prompt names the workspace folder, E-321), tests, `docs/evals/coding-rating-2026-12-09.md`.
- Verified: live on free models in a throwaway container (runs C before, D after; one run per cell): average 69 to 92.5 of 100 against
  a Claude baseline at 100; first call 71K to 39K characters; `npm run check`: 2186 tests, 2178 pass, 0 fail, 8 skipped, evals green.
  Each fix has a test that failed without it.
- Not verified: variance (one run each), t4's reminder step (private-safe models were all at their limit), any run on the PC.
- Open: E-325, E-326, E-327, E-330 (plan step never closed: `incomplete` on finished work); rerun on a machine with a free Groq key.

## 2026-12-09 (late): welcome sequence for a new person's first messages (Claude Code, branch claude/project-thread-ai0kbe)
- Why: owner wants the very first thing IMPEX sends to be a cool welcome ("Founded by Michael Haber"), then the banner picture and how to add the contact and set its poster.
- Changed: `src/public/contact-card.ts` (`welcome`/`howTo` options, `DEFAULT_WELCOME`, `defaultHowTo()`; `defaultContactCard()` now returns the welcome sequence with the portrait poster on, `welcome: false` / `poster: false` opt out), `src/public/imessage-os.ts` (`sendCard` is a resumable sequence: welcome text, poster, .vcf, steps; files uploaded before anything is sent; a `step` column records each bubble so none repeats; with `welcome` set it goes before the first answer, so it works with or without `introduce`), tests in `public-contact-card.test.ts` (+2) and `public-imessage-os.test.ts` (+5). Fixed text, no model call, $0. The owner's own line does not use this layer: no variant.
- Verified: mocked (stub Photon fetch) only. The iOS tap path in the steps text (Contacts, IMPEX, Contact Photo & Poster, or Edit then Add Photo) follows TidBITS' iOS 26 walk-through, not a phone.
- Open: deploy thread, no code change needed if the pilot already passes `defaultContactCard({ url })` and calls `pub.introduce(...)` (docs/public-impex.md); delete the `public_imessage_cards` rows of test chats first if you want a number to see the welcome again (or `pub.forget(account)`).

## 2026-12-09: Native email for every public account (Claude Code, branch claude/project-thread-hmhcag)
- Changed: `src/public/mail/` (address, mime, sanitize, attach, store, inbound, outbound, service, tools), `src/billing/mail-broker.ts` and broker routes,
  public wiring (`index.ts`, `server.ts`, `platform*.ts`, `abilities.ts`, `conversation.ts`, `web.ts`), settings rows (`IMPEX_MAIL*`, `IMPEX_BROKER_RESEND_*`),
  `docs/decisions/0171-native-email.md`, `docs/native-email.md`, `docs/cloudflare/impex-email-worker.js`, `deploy/impex-email-inbound.caddy`.
- Verified: mocked only (`test/unit/mail-*.test.ts`, stub fetch, in-memory SQLite); settings registry test passes. Nothing live: no real inbound message, no Resend send.
- Not verified / assumed: Cloudflare's retry behaviour (from its docs), the Worker contract, the Resend request shape and limits.
- Open: deploy thread deploys on the owner's word; the catch-all stays off until the test mail arrives (docs/native-email.md); E-306..E-309.

## 2026-12-09: iMessage chat background via Photon (Claude Code, branch claude/project-thread-66xqxh)
- Changed: `src/photon/background.ts` (24 Apple presets, `/background silver`), `capabilities.ts` (`space.background`, PATCH one space), `signals.ts` (`background`), `channel.ts` (owner command, no model call); ADR-0145 addendum; tests in `photon-background`, `photon-signals`, `photon-channel-os`.
- Verified: mocked only (stub fetch). Source: Photon live OpenAPI spec 2026-07-01 (UpdateSpaceRequest.background, SpaceBackgroundPresetName incl. colorSilver).
- Not verified: Photon accepting it on the shared line; Apple showing it on the owner's phone.
- Open: after deploy the owner texts `/background silver` to the IMPEX line; if Photon answers 422 the fallback is a wallpaper image the owner sets by hand.

## 2026-12-09: IMPEX contact card sent into the chat (Claude Code, branch claude/project-thread-4fyhxf)
- Changed: `src/public/contact-card.ts` (new: vCard 3.0 builder, `defaultContactCard()` with the site's 180px icon), `src/public/imessage-os.ts` (option `contactCard`; one sentence + `IMPEX.vcf` after the first answer of each chat, claimed once, 3 tries; `introduce(sender, account)` for the pilot's activation step; `forget` clears it), tests `public-contact-card.test.ts` (5) + 5 in `public-imessage-os.test.ts`.
- Verified: mocked only (stub Photon fetch). The card carries the line's number (a shared line's number differs per assignment), never the person's own.
- Not verified: how iOS shows the attachment and that "Add to Contacts" saves name, number and logo; only the owner's phone shows it. iOS never lets a sender write a contact, so it is one tap in the chat, not zero.
- Open: the off-git pilot passes `contactCard: defaultContactCard({ url })` to `createPublicIMessage` and calls `pub.introduce(...)` when the start phrase activates a seat (steps in `docs/public-impex.md`); the deploy thread deploys.

## 2026-12-09: iMessage wishlist gaps: inline replies in, status/pause/change-plan, public egress check (Claude Code, branch claude/project-thread-1nx1d7)
- Changed: `photon_outbox.preview` + `previewOf` (a reply to IMPEX's message is understood), `aggregate.ts replyContextLine`, `channel.ts`, `public/imessage-os.ts`;
  `chat/hub.ts` status / pause / continue / change-the-plan words (only while a task runs); `public/egress-check.ts`, `deploy/impex-public.service` (E-236).
- Verified: npm run check (Node 24); all mocked (stub fetch, FakeProvider). Not verified: any of it live; the owner's phone must try a reply to an old message, "status", "pause", "continue".
- Open: group chats and Stable-only effects stay out; no live-view stream.

## 2026-12-09: Photon read and typing API change (Claude Code, branch claude/photon-read-typing-api)
- Changed: `src/photon/signals.ts` (new: read receipt = message with message.read content and parentMessageId, typing = message with typing content), `channel.ts` and
  `src/public/imessage-os.ts` use it; `capabilities.ts` drops the removed routes and allows the typing content type.
- Verified: npm run check (Node 24): 2,129 pass, 0 fail, 8 skipped. All mocked (stub fetch); `photon-signals.test.ts` (4) and updated channel tests.
- Live (deploy thread): the message.read send answers 202 (the space /read route gave 422). Not verified: the owner-visible "Read" and typing dots. The SDK stays 0.10.0 (0.12.0 has markSpaceRead / SendTypingContent); bump separately when the check stays green.
- Open: owner phone test that "Read" and the typing dots show.

## 2026-12-11: backlog sweep (Claude Code, branch claude/project-thread-gr7n6v, ADR-0184)
- Why: owner said "build everything left"; picked open items on areas no open draft PR touches.
- Changed: `src/setup/autostart.ts` + chores `autostart`/`ollama-autostart` (E-362); `private` memory notes in `src/memory/store.ts`, `tools.ts`, `src/app.ts` (E-93 part); `src/business-os/legacy-optouts.ts`, `Crm.suppressLegacyHash`, CLI `import-optouts` (E-79); `test/unit/git-env.ts` + `scripts/measure-git.ts` (E-132 part); `src/photon/line-view.ts`, `imessage_status` tool, `App.imessage` (E-357).
- Verified: five new test files, mocked/temp files only. Not verified: a real Startup folder or reboot, the PC's git slowness, a real iMessage line, the server's old outreach files.
- Owner steps after deploy: press "Start IMPEX with Windows" and "Start Ollama with Windows" on the status page; run `npm run business -- import-optouts saunders` (dry run), then `--apply`, on the server's data before Saunders goes live; run `node scripts/measure-git.ts` on the PC and note the numbers in E-132.
- Next free: E-376 (E-362 used here; check open PRs), ADR 0185.

## 2026-12-11: review fixes on the backlog sweep (PR 132, Claude Code)
- OpenCode on PR 132: fixed `scripts/measure-git.ts` (credential.*/protocol.* values hidden, P1) and the legacy opt-out import (a ledger complaint is imported as `complained`; an old unsubscribe never softens a customer already marked `complained`; new test). Rejected P2 on `imessage_status`: `photon-chats.json` maps only the owner's paired chat (hub pairing), the tool already returns nothing when any message is `privateData`, and the texts are the owner's own.
- PR 133 review: `Crm.suppress` itself now never softens a complaint (suppression row and customer), so the plain-address import path is covered too; the import builds a Set instead of `includes` in a loop. New test failed before the fix.

## 2026-12-12: observers, watch-only connections (Claude Code, branch claude/project-thread-ijg4p7, ADR-0186)
- Why: owner asked for "connect to anything, working example Canvas, API or QR code, observer", then "build it with everything and anything".
- Changed: new `src/observer/` (guard, qr, pairing, presets, feeds, imap, observer, tools), `src/http/web/observe.html|js`, routes `/v1/observe/setup` and `POST /hook/observer/<id>/<secret>` in `src/http/server.ts`, wiring and the `observe` group in `src/app.ts`, an `observe` hint in `src/brain/intent.ts`, ADR-0186, E-384..E-387.
- Verified: `npm run check` (Node 24); all mocked (stub Canvas, a fake IMAP server on a local socket, HTTP end to end through `startHttpServer`). The QR encoder was decoded with OpenCV once, outside the repo.
- Not verified: any live Canvas, GitHub, mailbox, Microsoft or Google token; a phone opening the QR or the camera scan path; presets are from public docs.
- Owner steps: none needed to merge. To use: ask IMPEX to "connect my Canvas" (it returns a one-time link), make a Canvas token (Account, Settings, New Access Token), paste it on the page. For a phone to open the link, IMPEX needs an address it can reach (`IMPEX_PUBLIC_URL`).
- Next free: E-388, ADR 0187 (check open PRs).

## 2026-12-13: intent, planning and verification upgrade (Claude Code, branch claude/project-thread-pxgj44, ADR-0205/0206, E-330, E-490..E-492)
- Changed: `src/brain/plan.ts` (`closeFromEvidence`), `src/brain/deliverables.ts` (new), `src/brain/completion.ts` (`deliverable_incomplete`), `src/brain/agent.ts` (tracker note, deliverable nudge, closure before the completion decision), `evals/planning.ts` (+6 scenarios), tests `deliverables.test.ts`, `planning-engine.test.ts`.
- Verified: `npm run eval:planning` main 15/15 -> 21/21 (the 6 new ones: 4 red on main, 2 guards); new unit tests; `npm run check` in the PR. All mocked (scripted models); nothing live.
- Not verified / assumed: no live model run; no real browser opening of a generated page (E-490); word-list intent detection on real chats (E-492); unattended runs (goal sessions, scheduled tasks) are left out of the deliverable gate on purpose.
- Open: E-490, E-491, E-492; merge and deploy are the owner's.

## 2026-12-12: owner's "test IMPEX, find what it lacks, fix its external bugs and inconveniences" (Claude Code, branch claude/project-thread-9veqzj)
- Method: Node 24 container; baseline `npm run check` green (2,537 tests, 0 fail); `npm run serve` on keyless free models with a scratch data folder, probed over HTTP (13 prompts, a fuzz of the API), the web window, status page, Business page and public pages in a real browser (Playwright, screenshots), the one-shot CLI, and the live everyday pack (`npm run eval:everyday:live`, 17 of 20 jobs when this was written).
- Found and fixed (E-388..E-393, one draft PR): false `incomplete` after a retried image (new `Tool.repeatSafe`); `schedule_task` refusing agreeing `at` + `in_seconds`; the Business page could add only Saunders (now any business by name, id derived); `HEAD /health` 404; status/doctor pointing to a Settings control that does not exist; email tool text pushing weak models to draft instead of send.
- Verified: `npm run check` after the changes: 2,543 tests, 0 fail, 6 skipped, all seven evals pass. New tests failed before their fixes (repeat-safe, scheduler, business registry/tool/route, http HEAD, status). The Business form was also clicked in a real browser against the running app and created the business with the safe defaults. Live: the image retry and the reminder were seen live before the fixes; NOT re-run live after (the container's shared-IP free quotas ran out).
- Live pack result today (this container, not the PC): the failures were environmental or model quality, not IMPEX logic: OVH keyless rests until 2027 (private jobs `inbox-triage`, `remember-and-recall` have no private model), Open-Meteo 429 (weather fell back to a web page and said so), shops answering 403, search results off-topic (`research-doc`), a weak model drafting instead of sending (`send-email`, addressed by E-393 wording, not re-measured).
- Seen, not changed: the chat window forces Full access on every open (E-392, owner's 2026-12-01 choice); E-330 (a plan step the model never closes ends a finished task `incomplete`) also hit the live `reminder` job and still needs the planning-engine owner; a new API session answered with a number from an earlier session's chat (memory carries recent context into fresh sessions; left alone).
- Next free: E-394, ADR 0187 (0186 is the observers branch, PR 137, whose E-384..E-387 this avoids).

## 2026-12-13: durable missions and recovery (Claude Code, branch claude/project-thread-n26cbw, ADR-0200)
- Why: owner's master directive, sections 9, 24, 27, 30 (mission durability, resilience, performance, observability). Method: read the existing goals, scheduler, ledger and replay-guard code, then tried to break it with real SIGKILLs before changing anything.
- Found no defect in: goal store and ledger writes under a kill, a goal's payment replayed after a kill, concurrent scheduler passes, a model that answers only malformed tool calls (bounded at 32 calls). Those are now tests.
- Fixed (E-460, E-462, E-464, E-465, E-466): sent-mail ledger on the shared JSON store; one-off plain reminders delivered at least once; emergency stop (`src/shared/halt.ts`, tool guard in `app.ts`, goal worker, scheduler, `/v1/halt`, `/halt`, `/unhalt`); ops view (`src/ops/snapshot.ts`, `GET /v1/ops`, `/ops`); `withLogContext` correlation. New tests failed before the fixes (ledger damage, reminder kill).
- Changed: `src/email/sent-ledger.ts`, `src/scheduler/runner.ts`, `src/goals/worker.ts`, `src/shared/logger.ts`, `src/app.ts` (halt, ledger warn), `src/http/server.ts`, `src/cli/commands.ts`; new `src/shared/halt.ts`, `src/ops/snapshot.ts`, `scripts/perf-baseline.ts`, `test/fixtures/inject-child.ts`, `test/unit/{failure-injection,halt-ops,log-correlation}.test.ts`.
- Measured: `scripts/perf-baseline.ts` before and after (ADR-0200): nothing slower except the ledger write, +1 ms; no optimisation needed.
- Not verified: anything live (a real 24-hour goal, the deployed process killed, the stop from iMessage). Open: E-469 (breaker state), E-470 (iMessage outbox counts in the ops view).
- Next free: E-471 inside this thread's block (E-460..E-489), ADR 0201.

## 2026-12-13: iMessage as IMPEX's home (Claude Code, branch claude/project-thread-i6emng, ADR-0222..0224)
- Why: owner: iMessage is the only home; research it and apply it. Read ADR-0145, `src/photon/*`, `src/chat/hub.ts`, goals, scheduler, notifier first; Photon Beta facts from project memory (webhook only `message.received`, shared line direct chats only, person texts first).
- Gap analysis is in ADR-0222. Fixed (E-620..E-624, E-470): progress words from the live plan and tool names (`src/chat/progress.ts`); files a goal or scheduled job made now reach the phone (`NotifyOptions.files`, `sendOwnerFile` in `channel.ts`, `src/shared/reply-files.ts`); goal progress text every `IMPEX_GOAL_PING_HOURS`; quiet hours (`src/notify/quiet.ts`, `quiet_hours` tool, `IMPEX_QUIET_HOURS`); plain-word `/halt` `/unhalt` `/ops`; iMessage line and quiet hours in `/ops`.
- Changed: `src/chat/hub.ts`, `src/notify/{notifier,tools}.ts`, `src/photon/{channel,line-view}.ts`, `src/goals/{worker,store}.ts`, `src/scheduler/runner.ts`, `src/ops/snapshot.ts`, `src/app.ts`, `src/config/{index,registry}.ts`, `src/brain/intent.ts`; new `src/chat/{progress,plain-ops}.ts`, `src/notify/quiet.ts`, `src/shared/reply-files.ts`; tests `chat-progress`, `goal-ping`, `quiet-hours`, additions to `photon-channel-os`, `halt-ops`.
- Also fixed: E-625 (`src/photon/webhook.ts` reports unlisted content as `unsupported`; `channel.ts` answers once). Open: E-626 (nothing live-verified on a phone). Also: E-627 (one welcome text after pairing, ADR-0225). Next free in this thread's block: E-628, ADR 0226.

## 2026-12-13: benchmark tool and routing defects (Claude Code, branch claude/project-thread-vtrllk, ADR-0215, E-401, E-402, E-407, E-408, E-409, E-419)
- Why: PR 144's benchmark found these; each was read in source first, then a test written and watched failing.
- Changed: `src/tools/registry.ts` (`describeThrown`, capped failure text, long regexes out of specs), `src/brain/agent.ts` (`isSmallTalk`, `shortGroup`), `src/brain/intent.ts` (checkout/login/sign up, `delegation` and list words), `src/brain/delegate.ts`, `src/app.ts` (list tools in `schedule`, delegate/team in `delegation`), `src/setup/friendly.ts`, nine group descriptions shortened. New tests: `tool-failure-text`, `small-talk`, `prompt-size`, additions to `coding-eval` and `friendly`.
- Verified (mocked): `npm run check` green (typecheck, tests, seven evals); `npm run benchmark -- --label after-tools --write`: the six failing cases pass, none regressed (`docs/benchmark/RESULTS.md`). Plain-question tool specs 17,740 to 13,779 characters.
- Not verified: anything live; the server's 12,027-token first call (E-419 stays open, needs a request dump on the PC); whether free models still pick `team` or the lists as often when they load by words.
- Next free: E-570 block untouched here (nothing new found), ADR 0216.

## 2026-12-13: private-safe route for business data (Claude Code, branch claude/project-thread-szfl02, ADR-0221, E-610..E-613)
- Why: benchmark E-420: with strict private routing and only keyless providers, five of eight playbooks and `draft-reply` had no allowed model, and the task found out only after reading the mailbox. Decision (owner's standing rule, via the coordinator): serve business data from private-safe free routes only, never relax the rule.
- Changed: new `src/models/private-routes.ts` (report: Ollama, Groq, Cerebras, Cloudflare, OVH; states usable/tight/scarce/resting/off/not-set-up; `withPrivateRouteHold`); `src/app.ts` (`app.privateRoutes()`, the gate holds `privateOutput` tools while blocked); `src/setup/status.ts` + `from-app.ts` (a "Business data" item); `src/cli/doctor.ts` (offline line, `readPrivateMode`, local-Ollama finding carries `names`). Tests: `private-routes.test.ts` (18), `private-route-app.test.ts` (3, red before the wiring).
- Verified: `npm run check` (Node 24); everything mocked (FakeProvider, stub fetch). NOT verified: any live route. No Ollama, Groq, Cerebras or Cloudflare key was reachable from the cloud container, so whether the owner's CPU-only PC model answers a business step in time (E-129 timed out) is open (E-613).
- Facts used: Groq free plan 8,000 tokens a minute vs a business step of about 14,000 (E-109) = `tight`, not blocked (short steps fit); OVH anonymous = one request per model per year = `scarce`; Cerebras needs a card for new accounts (ADR-0160), so it is counted if the owner has a key but never suggested.
- Owner steps (free, none needed to merge): install Ollama + a small model on the PC, or add a free Groq or Cloudflare key on the Models page; then press Check now on the status page.
- Next free: E-614 inside this thread's block (E-610..E-619), ADR 0222.

## 2026-12-13: benchmark reliability and planning defects (Claude Code, branch claude/project-thread-vbkfgb, ADR-0218, E-404, E-405, E-406, E-410, E-411, E-421, E-422)
- Why: draft PR 144 (benchmark, ADR-0190) listed failing native cases and two live failures; each was checked against source and fixed with a test that failed first. This branch carries PR 144 (merged in) so the benchmark can be rerun.
- Fixed: E-404 (`evidence.ts` claim check counts source edits only), E-405 (`permission-claim.ts` "never ask ... before sending"), E-406 (`requirements.ts` quoted/forwarded/pasted text is data), E-410 (`hub.ts` plain "stop"), E-411 (`server.ts` `finishTitle`).
- E-421: budget-sheet reproduced offline (never-advanced plan steps; settling call fails, `catch` path ended incomplete): `plan.ts closeFromEvidence` now covers pending steps, `agent.ts closeStepsFromRecord` is used by the catch path too, 4 `eval:planning` scenarios (2 red before). a live repeat of budget-sheet (all plan steps done, file made by `data_table save_as`, status incomplete) found a third cause: `deliverables.ts` did not count `data_table` as a file maker (fixed, unit test red before). `plan-dates` did not reproduce in 5 live repeats (it passed, or answered with no date tool); `evals/live-kit.ts` now prints the plan and `incomplete` reasons of any task not done.
- E-422: the live total 3,634.48 was the tool's 3,694.47 less a suspected duplicate 59.99 the model removed itself (its last step was `calculate`), not an arithmetic slip. `expense-review` playbook text keeps a flagged duplicate in every total.
- E-407, E-408, E-409 were fixed here first and then dropped: draft PR 146 (tools thread) fixes the same three, and the two would conflict.
- Not touched on purpose: `registry.ts`, egress and code tools (other threads: E-400, E-401..E-403 still fail in the benchmark).
- Verified: unit tests per fix; `npm run eval:planning` 25/25; `npm run check` result and benchmark before/after in the PR text. Live: only plan-dates and budget-sheet reruns (before the closure change); nothing live after it.
- Next free in this block: E-590 (no new id was needed), ADR 0219.

## 2026-12-13: memory, research and business operations (Claude Code, branch claude/project-thread-s5fvmd, ADR-0255..0259, E-790..E-819)
- Done (all mocked, nothing deployed, nothing live): ten memory topics + last-confirmed + staleness/assumption words, public per-account expiry and isolation tests (0255); research ledger with credibility, dates, quote checks, cache and three tools (0256); checked lead dataset, safe CSV, drafts, preview that shares `screenAudience` with the send, `business_review`/`business_configure`/presets (0257); four-part lessons from a mistake fixed in the same task (0258); `IMPEX_CROSS_PROJECT_LINKS` (default off) links in `recall` (0259).
- Gotchas: always-sent tool specs are at the E-419 budget (14,300 chars) and the `load_tools` description at 2,400: no new always-sent params or long group lines; test hosts on `example.com` subdomains collapse to one registrable domain (use `name.example`); `mock.sent` counts campaigns, not recipients; public code must reach memory topics through `src/shared/`.
- Not built: competitor monitoring, pricing, inventory, orders, supplier research, reconciliation (E-817). Not measured: whether lessons change behaviour; the research engine on the real web (do after a deploy: research one real question and read `research_report`).
- Independent fresh-subagent review: no P1; P2s fixed with tests (E-818, E-819). Left open on purpose (P3): sentence-initial capitalised words can create false links; a model-rewritten note keeps its old confirmation date; expired public notes are never purged; `research_claim` output counts as untrusted because it echoes page quotes.
- The block E-790..E-819 and ADRs 0255..0259 are used up.
