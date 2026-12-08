# Live proof pack (S-01), 2026-12-04/05

What IMPEX does today on real free models with no key, measured job by job. Written by hand from the generated
reports beside this file; every number below comes from one of them.

## How it ran

- Code: `main` at e780799 (PRs through #60) plus this branch's eval files only. No application code changed.
- Where: a Linux cloud container, no API key of any kind, so only the keyless endpoints served (Kilo Gateway free
  models, OVHcloud). Computer control off, so the one job that needs it (`pdf-summary`) was skipped.
- What is real: the models, the web (search, pages), the workspace (files, sandboxed scripts), the scheduler, memory,
  the governor, the evidence record. What is mocked: the mailbox (an in-memory Gmail client, so the real email tools
  and capability checks run), the playbooks' publish tool. Nothing was sent to anyone.
- Finished or not is decided from IMPEX's own step record (ADR-0094) plus a per-job check of the real result (the file,
  the draft, the number), never from the model's answer. Questions are counted when IMPEX asks for approval or calls
  `ask_michael`; the eval answers yes so the job can go on.
- Cost: every model call is read back from IMPEX's usage log; every run cost $0.00.

Reports: [everyday-live-2026-12-04.md](everyday-live-2026-12-04.md) (all 20 jobs on `auto`),
[everyday-live-2026-12-05-part.md](everyday-live-2026-12-05-part.md) (reruns on `auto`),
[everyday-live-full-2026-12-05-part.md](everyday-live-full-2026-12-05-part.md) (reruns on `full`),
[playbooks-live-2026-12-05.md](playbooks-live-2026-12-05.md) (8 playbooks on `full`),
[playbooks-live-2026-12-05-part.md](playbooks-live-2026-12-05-part.md) (customer-inbox rerun).

## Headline

- **Everyday jobs: 15 of 20 passed on the first full run** (`auto`, the fresh-install default). One of the five
  failures was the eval's own check being too strict (`plan-dates` accepted only `plan_dates`; the model used
  `date_math` and got the right date). Corrected and rerun: pass. So 16 of 20 on that run.
- **15 jobs passed every time they ran** and count as live-verified (list below). 4 passed at least once but failed
  in another run (send-email, research-doc, inbox-triage, compare-prices). `presentation` never passed although the
  deck was made (a false "not done", E-96). `pdf-summary` needs computer control and was not run.
- **Business playbooks: 5 of 8** on `full` (7 of 8 on 2026-12-03). Customer-inbox first failed on this eval's own
  mailbox mock; with that fixed it still failed three reruns, twice by writing a made-up delivery time into a
  customer's draft (E-102).
- **Questions:** on `auto`, 10 approval prompts in 6 of 20 jobs (5 of them in one price comparison); on `full`,
  0 in the 6 jobs rerun and 0 in the 8 playbooks' run (one `ask_michael` pop-up in a customer-inbox rerun). Every prompt is listed in the reports.
- **Who answered:** 141 of 159 successful model calls (89%) went to Kilo Gateway free, preview or "stealth" models,
  the rest to OVHcloud. The 1.7B `kilo/liquid/lfm-3-1.7b:free` answered 23 calls (14%) and gave the last answer
  in 7 of 20 jobs; it is behind most of the sloppy results (E-99).
- **Size:** 9.48 million characters sent in 207 model calls for 20 jobs (about 46K a call, 24K for the smallest
  job's calls); median job 290K; `research-doc` alone 3.33M in 45 calls. Baseline for S-08.
- **Web from a datacenter:** `web_search` failed on almost every try (DuckDuckGo HTML answers 202, Bing gives no
  parsable results), so research jobs guessed URLs and hit 404s (E-95). The Oracle server is likely the same; not
  measured there.

## Everyday jobs, run by run

| Job | auto, run 1 | auto, rerun | full, rerun | Verdict |
|-|-|-|-|-|
| research-doc | FAIL: doc made, task "not done" (E-96); 1 question | - | PASS | flaky |
| clean-spreadsheet | PASS | - | - | verified |
| draft-reply | PASS, 1 question | PASS, 1 question | PASS | verified |
| send-email | FAIL: 1.7B model drafted instead of sending (E-99) | PASS | FAIL: refused after a failed calendar read (E-81) | flaky |
| inbox-triage | FAIL: drafted replies unasked (E-98), 1 question | FAIL: same, 2 questions | PASS | flaky |
| reminder | PASS (stray schedule made and cancelled, two `notify_michael` calls: E-99) | - | - | verified |
| shopping-list | PASS | - | - | verified |
| remember-and-recall | PASS | - | - | verified |
| mortgage-math | PASS | - | - | verified |
| date-math | PASS | - | - | verified |
| plan-dates | FAIL: eval check too strict, answer right | PASS | - | verified |
| script-sandbox | PASS | - | - | verified |
| compare-prices | PASS, 5 questions (E-97) | - | FAIL: no answer in 6 min, shop pages 403/404, search down (E-95) | flaky |
| weather | PASS | - | - | verified |
| exchange-rate | PASS | - | - | verified |
| fact-with-source | PASS | - | - | verified |
| translate-doc | PASS, 1 question | - | PASS | verified |
| presentation | FAIL: deck made, task "not done" (E-96) | - | - | not verified |
| budget-sheet | PASS | - | - | verified |
| summarise-page | PASS | - | - | verified |
| pdf-summary | SKIP: needs computer control | - | - | not run |

**Live-verified everyday jobs (15):** clean a messy CSV into .xlsx, draft an email reply from the mailbox, set a
reminder, keep a shopping list, remember and recall a fact, a mortgage payment, date arithmetic, plan dates on a
calendar, run a script in the sandbox, today's weather, an exchange rate, a fact with its source, translate into a
Word file, a budget spreadsheet with an exact total, summarise a web page.

Harness corrections made during the run, all disclosed in the commit history: `plan-dates` accepts `date_math`
(the right tool for "how many days"); partial reruns write `-part` reports instead of overwriting; the playbooks
eval moved from mock email tools to an in-memory Gmail client because the mocks left `capabilities` saying no
mailbox was connected (the cause of the first customer-inbox failure); an `ask_michael` pop-up gets no answer at once
(as when Michael is away) instead of waiting 15 minutes; customer-inbox fails a draft that invents a delivery time.

## Business playbooks (`full`)

| Playbook | 2026-12-03 | 2026-12-05 | Cause of the 12-05 failure |
|-|-|-|-|
| customer-inbox | PASS | FAIL (3 reruns: see below) | first the eval's mock mailbox; then a fact the shop never gave (E-102) |
| chase-invoices | PASS | PASS | |
| weekly-business-report | PASS | PASS | |
| find-leads | PASS | PASS | |
| content-calendar | PASS | FAIL | CSV made with `create_artifact` instead of `plan_dates` save_as .xlsx; plan left open, so "incomplete" (E-100) |
| spreadsheet-job | PASS | PASS | |
| business-document | PASS | PASS | |
| expense-review | FAIL | FAIL | no exact grand total two runs running; 12-05 also missed the duplicate charge (E-100) |

Customer-inbox, three reruns with the Gmail stand-in. Rita asks whether the shop ships to Canada and how long it
takes; no note says. Rerun 1: the model asked Michael through an `ask_michael` pop-up mid-task, which waits up to 15
minutes; the eval ran out of its 6 (the eval now gives such a pop-up no answer at once, as when Michael is away).
Rerun 2: passed the eval's checks then, but the draft to Rita said "7-12 business days", made up, with the guess
flagged only in the report to Michael. The eval now fails a draft that promises a delivery time nobody gave. Rerun 3:
"7-14 business days" again, and the task ended "incomplete" because two `email_draft` calls without `to` were
rejected before the right ones (E-96). A made-up promise in a draft is what the playbook forbids; with a standing
go-ahead (ADR-0105) it could be sent unattended (E-102). The latest report is
[playbooks-live-2026-12-05-part.md](playbooks-live-2026-12-05-part.md); the earlier reruns are in this summary only.

## Findings (all in `docs/engineering/ISSUES.md`)

| ID | Sev | Finding |
|-|-|-|
| E-95 | P2 | `web_search` fails from datacenter IPs; research jobs then guess URLs |
| E-96 | P2 | False "not done" when a rejected call is put right with another path or tool (`evidence.ts`) |
| E-97 | P2 | On `auto`, following a search-result link, saving a draft he asked for or writing a translated file asks him |
| E-98 | P2 | The `email-triage` skill drafts replies for a question that only asks which mails need an answer |
| E-99 | P3 | The 1.7B model answers too much: drafted instead of sending, notified twice, misquoted an address |
| E-100 | P3 | Two playbooks fail on free models: expense-review twice in a row, content-calendar on 12-05 |
| E-101 | P3 | The Saunders dry run never computes who would be emailed; readout tool added here |
| E-102 | P2 | Customer-inbox makes up a fact it lacks (a delivery time) or blocks on a mid-task pop-up |
| E-81 | P2 | (existing; fix in draft PR 73) `full` refuses "Email bob@... that ..." after any outside text: reproduced live |

Not rows, but inputs for other items: S-02 (private routing) should know that 89% of calls, mailbox text included,
went to Kilo Gateway free models; S-08 (smaller tool list) gets the size baseline above. On `full`, `fetch_url` to a
URL with a query string chosen after reading a page is refused (by design: exfiltration guard); it cost
compare-prices and research-doc one page each.

## Saunders Business OS dry run

`npm run eval:business:readout -- saunders --data <IMPEX data dir>` reads the Business OS data read-only (it copies
`businesses/` to a temp folder first) and says what the dry run would have sent: the gates that hold sends (email
provider, dry run, deliverability pause, approved template, policy for send and add-contacts), what the engine did
(audit events, cycles, refusals with their rule, campaigns, approvals) and, per day for both audiences, how many
recipients a send would reach if every gate were opened on a throwaway copy. Counts only by default;
`--show-recipients` prints addresses to the terminal and must never be written into the repository.

Why it is needed: with a live provider (Brevo) configured, `Marketing.dispatch` refuses in dry run before it picks
anyone (`src/business-os/marketing.ts:104`), so the dry run's own records never say who would be emailed (E-101).

Tested on synthetic data (`test/unit/business-readout.test.ts`: the live folder is unchanged, the gates hold,
audience A reaches the two opt-in sign-ups, B none, no address in the text). Reading the real data on the server
needs the owner's PC (the server is reachable only through it). Done after the deploy of e1852cc, 2026-12-05:
[saunders-readout-2026-12-05.md](saunders-readout-2026-12-05.md). Every gate holds; even with all of them opened today
Saunders would email nobody (past customers wait for the owner's marketing-use confirmation, 267 sign-ups have no email
address, template 4 is not approved).

## Rerun it

```
npm run eval:everyday:live                      # all 20 on auto; --autonomy full | ask, --approve no
npm run eval:everyday:live -- send-email,weather --report   # some jobs, writes a -part report
npm run eval:playbooks:live -- --report
npm run eval:business:readout -- saunders --data /path/to/data
```

`--host` runs the computer-control job (`pdf-summary`); only on Michael's PC, never in a container that holds tokens.
