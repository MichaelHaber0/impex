# Long goals, live on free models, 2026-12-22 to 24

Where: a cloud Linux container, Node 24.24, **no provider key at all** (only gateways that answer without one), `IMPEX_AUTONOMY=auto`, nobody
there to answer a question, no notification channel, no mail account. A real IMPEX server (`src/cli/serve.ts`, started with an empty environment
and its own data folder), real models, the real web, real headless Chrome, the real project sandbox. **Not** the owner's PC, not his keys, not
Windows. The goals were started over the HTTP API and then left alone, except where it says "by hand". Cost: $0.

| | 1. A course on roasting coffee | 2. A small expense program | 3. Six invoicing tools compared | 4. The course again |
|-|-|-|-|-|
| Asked for | ten linked Markdown files, each with fixed parts | three modules, tests for each, a README whose every example is true | a note for each tool with its page's exact words, a CSV, a report, a list of sources; only the companies' own sites | the same as goal 1, in a folder of its own |
| Code | main 5889026, without any of this work | this branch, newer after each clean restart | this branch, newer after each clean restart; from 23:51 with the follow-up (E-1796 to E-1798) | this branch with the follow-up (to E-1954), from 05:35 with E-1957 |
| From, to (UTC) | 22:48:06 to 23:01:59 | 23:03:16 to 13:47:18, of which about 3 h 50 min running | 04:27:00 to 00:11:37, of which about 4 h running | 00:19:20 to 10:05:45 (24 December), of which 1 h 46 min running |
| Work sessions, final checks | 2, none | 7, 4 | 10 (one after "resume goal"), 4 | 2, 2 |
| Answered model calls | 57 | 838, and 145 in a part taken back (see below) | 803 | 277 |
| Tokens in, out | 367,105, 23,315 | 9,091,659, 272,184 | 12,929,611, 334,891 | 3,452,067, 83,166 |
| Failed calls | 56 | 454 | 443 | 298 |
| Ended as | **finished** | **finished** | "needs you" at 23:46:33, wrongly (see below); **finished** after I had told it "resume goal", as its message says | **finished**, without a word from anybody |
| Looked at afterwards | a script of mine: all ten files complete, every link works | its own 49 tests pass; 28 of 29 checks of mine pass | 43 of 43 checks of mine pass (every file, column and address; each figure of the table stands in its tool's note); of the 106 passages the notes quote, 102 stand in what IMPEX had read | the script of goal 1: all ten files complete, every link works, all 26 words of its glossary stand in the lessons; the archive he gets holds these ten files, equal to the project's, and nothing else |

"Running" leaves out what the container was switched off for. The four passages of goal 3 found nowhere are two of three words ("Get started free",
"free invoice limit") and two with a full stop added or a sentence left out. The program of goal 2 has one fault my checks found: `help` for a command that does
not exist ends in an error of the program. It also takes an impossible date (2026-02-30), which nobody had asked it to refuse.

## What happened to goal 2 on the way
| UTC | What | What IMPEX did |
|-|-|-|
| 23:08:01 | killed by hand with SIGKILL, started again 23:08:09 | went on by itself one second later, from the saved conversation |
| 23:16 to 23:25 | models at their limit, one after the other | 16 waits of up to a minute inside the request, then went on with the next free model |
| 23:25:02 | every free model at its limit | the goal went to sleep for 38 minutes although the model that did its work was free sooner (E-1433). **I moved its next start by hand** to 23:29:33, so a goal that gets over such a limit entirely by itself has not been seen live |
| 23:34 to 23:57 | its tests started the program they test, which the sandbox refuses without a word | stuck for 23 minutes (E-1438) |
| 00:21:49 | the container was cut off (nothing could say goodbye) | started again 03:45:28 and went on with its final check from the beginning (E-1562) |
| 03:56 to 04:39 | three final checks, each refuting something else (E-1569) | what was really wrong was repaired; one fault came from a file IMPEX had shown cut (E-1568), and three of the last four were not there (E-1578) |
| 05:01:34 | cut off again | started again 08:41:29; a small model that was sent only the word "continue" (E-1703, E-1704) made up five requirements, and the finished goal began to rebuild its program (E-1702) |
| 09:03:42 | **stopped by hand, and the state of 04:52:07 put back** with that fixed | went on 09:25:49 from there |
| 09:38:16 | the last free gateway was resting for 27 s more | the final check was given up and began again from nothing (E-1709) |
| 09:56:20 | cut off a third time | started again 13:45:09, went on in the same check and gave its verdict, "0 failed of 7", two minutes later |
| 13:47:18 | finished | handed over one archive, equal to the project file by file. The message with it was only "OK" (E-1757) |

Clean stops by hand to put newer code under it: 23:29, 23:57, 00:05, 04:00, 04:25, 04:52. It went on by itself after each, a second or two after the start.

## What happened to goal 3 on the way
| UTC | What | What IMPEX did |
|-|-|-|
| 04:31, 04:50 | two harmless commands needed a yes, and nobody was there | waited ten minutes for each (E-1577); the second question was never announced (E-1700) |
| 04:53 | asked to stop while that question was open | did not stop (E-1579). Killed by hand 04:55:13, started again, went on 04:55:17 |
| 05:01 | the container was cut off | started again 08:41:28, waited five minutes in case it was the goal that takes IMPEX down, went on 08:46:29 |
| 08:57 | the pages it had read no longer fitted a small model's request | the notes got quotes that stand on no page (E-1756) |
| 09:29:59 | first final check | killed by hand in its middle 09:31:17, went on 09:31:24; 09:38 a gateway that was back in half a minute was waited for; about 09:50 "5 failed of 8", sent back for its plan "8 of 8" (E-1755) |
| 09:56 | cut off again | started again 13:45:09 and took the verdict that was saved; the second look kept seven faults of eight |
| 14:07:56 | the conversation was over its limit | summarised, the full text kept; from then on true quotes were "not found" (E-1762) |
| 14:20:04 | second final check | 13 of its 44 calls went into its own plan (E-1761). Seven faults, and all seven stood: some true (an address missing from the list of sources), some that nothing could have ended, because the pages gave it only their menu now (E-1764) |
| 14:49:27 | "done" after two edits it had already made before a restart | refused for them (E-1791) |
| 14:50 | cut off a third time | started again 18:51:35. Its twelve hours were over at 16:27; the four without power are not counted now (E-1792), and it went on at once. Told which quoted words it had never read, it looked, found them nowhere and took them out (E-1764). Square's product page had been "no text" each time it was opened (E-1793) |
| 19:09:19 | "done" after 18 minutes | refused for one edit of thirty that had come without a path, although the next one had it and worked (E-1795): a sixth session |
| 19:20:27 | third final check | "7 failed of 8": it had copied the findings of the check before, which were repaired. The second look disproved all seven, but it had a word only for a fault, so all seven stood (E-1797) |
| 19:40 | cut off a fourth time | started again 23:43:51 and went on |
| 23:46:33 | three checks in a row had found no less than the one before | ended "needs you", with a message nobody can read on a phone (E-1798) |
| 23:51:44 | told "resume goal", as that message says | resumed, and a free model did the goal's work a second time in the chat, on the same files, for three minutes (E-1799). I cancelled that |
| 23:55:29 | fourth final check, with a word for "holds" (E-1797) | six of seven hold, the second look cleared the seventh |
| 00:11:37 | finished | the message had the real report, but one file of ten: only what had changed since the resume (E-1952) |

Clean stops by hand to put newer code under it: 09:25, 14:06, 14:44, 19:15, 23:51. Each took two to three seconds.

## What happened to goal 4 on the way
| UTC | What | What IMPEX did |
|-|-|-|
| 00:30:45 | every free model at its limit | slept five minutes, woke by itself, was refused once more and slept again. The container was cut off in that second sleep, at 00:37 |
| 04:44:23 | started again | went on with the work; the four hours without power are not counted |
| 04:59:08 | "done", with all ten files | the final check judged the ten lines of its checklist and six pieces of the request (E-1954) |
| 05:29:06 | that check had every answer after 20 minutes, looked on and was cut off without a word (E-1957) | began the round again and circled. Stopped by hand 05:35:50, started again with that fixed: told to give its verdict when its results answer every item, it gave it after three minutes |
| 05:39:12 | 14 of 16 hold | the second look cleared one of the two and kept the other: 19 of the 26 words of the glossary stood in the lessons as they are (21 when "agitate" counts for "agitation"), and the request wants 20 "that the lessons really use". True, and no line of its own checklist asked for it: only the piece of the request did |
| 05:49 | cut off again, in the session that repairs | started again 09:42:21 and went on the same second |
| 09:52 | the seven words stand in the lessons, in sentences that say something | took its check script out of the folder, as it is told to since E-1955 |
| 10:05:44 | the second final check looked at that one point: it holds | finished: a report for a person and one archive with the ten files, dated right (E-1955, E-1956) |

Clean stops by hand to put newer code under it: 04:50, 05:35. It went on by itself a second after each start.

## Goal 5: a launch kit for a one-person mobile car wash in Austin, Texas (2026-12-24)
Asked for: four real competitors with two quoted prices each, a price list, a budget of twelve months, a plan of two to three pages (.docx), four emails not to
send, a one-page summary; the numbers have to agree. Started through the API, on the code of the follow-up up to E-1959. The container stood still for hours twice.

| UTC | What happened |
|-|-|
| 10:07:48 | begun; the first list of competitors was made up, the look-up of quotes (E-1756) named every invented price and it went to search |
| 14:54 | "done"; the first final check found one of the four is a drive-through, not mobile (true), and one fault that was none, from an old unpacked copy of the plan |
| 15:26 to 20:16 | replaced it with a mobile one, made the plan anew, saw that it had lost parts, wrote it again; cut off once |
| 22:04:56 | the second final check held after another stop of the container: finished, one archive with six files |

Judged by a script written before it ended, and by eye: 26 of 30 checks. Right: every file, all prices on the competitors' own pages (11 of 12 quotes found; the
twelfth is a slogan, no price), the budget adds up in every row, the summary's totals are its sums (845 jobs, 69,290 income, 14,670 costs, 54,620 profit).
**Wrong: the plan has 363 words, one page instead of two to three, and names one way to the first twenty customers.** The final check passed it, because
nothing in a project could read a Word file (E-1999, fixed after it). The other two of the four are the script's own: 13 prices where it wanted 8, and sums that stand in no single cell.

## Goal 6: the same kit, asked in a chat message (2026-12-24 to 25, finished, $0)
"yo work on this in the background while i'm at work ...". Twice of twice the models did the work inside the chat answer and started no goal (E-2005). With that
fixed the goal ran 88 seconds after the message; the first brief was sent back for what it left out, and the second one held his message word for word (E-1998).
It ran about an hour in three sessions with one final check. The server was stopped twice in its first session (once by the container, for half an hour, and once on
the owner's word, for two and a half hours); both times the goal went on by itself after the start. 142 model calls, all $0. All six files are there, 29 of 30 checks of
a script written before it ended pass, and all 18 quotes in competitors.md stand on the four pages. **What is wrong with it, and passed the final check:**
- The budget is for January to December 2026, which was over. The models had it right (2027), then turned the year twice; the last turn stayed. Prices.md says so too.
- The closing message says the end cash is $16,544; the file says $17,840, which is right. The number came from the model's own small script, which printed the row before the last.
- Two of the four prices are below every competitor for the same work, and the file says so, where the request was a price between them. summary.md does not name the assumptions.
Seen once, not cured (E-2008): the final check asks if each piece is there and if the files agree, not if a plan for the future lies in the past.

## Goals 7 and 8: the course again, each in an IMPEX of its own (2026-12-25, `npm run live:verify -- --own --only live-goal`, $0)
The same goal as 1 and 4, started and judged by one command, in a copy of the committed code with an empty data folder. Nobody touched the runs.

| | 7 | 8 |
|-|-|-|
| Code | main b17560e6 with E-2145 to E-2148 | the same with E-2149 and E-2150 |
| From, to (UTC) | 07:44 to 08:10, 26 minutes | 08:15 to 08:52, 37 minutes |
| Work sessions, final checks | 2, 2 | 2, 2 |
| Answered model calls, failed ones | 141, 85 | 197, 81 |
| Verdict of the command | **FAIL**: the goal said done, but lesson-03.md has about 338 words of teaching, not 350 | **PASS**: all ten files complete, handed over with a report |

Run 7 counted the words of the whole file, and its final check took that over (E-2150); what he would have been sent began with a cut-off list of steps (E-2149). In run 8
the final check refused "Use free models only", a line IMPEX itself had added to the goal, since no file can prove it: one more work session and check for nothing. Cured
after the run (E-2151), so with that cure no goal has run live yet. One run each: that the words are now counted right may also be luck.

## `/goal`, 2026-12-27 (ADR-0448)
Cloud container, free models without a key, $0, one run each. Judged by reading what came out and adding the sums by script.

| Goal | Where | Result |
|-|-|-|
| A school bake sale on 16 January 2027: plan, budget, flyer | own IMPEX, window's way in | **Done** in 42 min, 3 sessions, 2 checks, 155 answered calls. The first check found that the closing message gave other times than the plan; the next session put that right. 16 costs add up to the $93.25 it says, revenue $630.00, no date in the past. One slip passed both checks: "3 lb (3 x 12 oz bags)" is 2.25 lb |
| Compare three free ways to learn Spanish, four week plan | made-up person on the public line | **Done** in about 10 min, first check. With sources; it says itself which two facts it could not look up |
| One page cat guide as a PDF | the same | **Done** in about 10 min after one round of mending, 32 cans is right, but the file was called "What I did" and began with a report of the model (E-2421). Fixed |
| The same cat guide twice more | the same | First: **stuck** when the text got long, because the request was over the broker's limit (E-2422, fixed). Second: used up its 24 turns of the day, said so, went on by itself after midnight (clock moved forward), and was still being mended after nine checks: 1, 4, 3, 1, 3 points left. That circle had no early end (E-2423, fixed with a scripted test; not run live again) |

On the owner's PC: the course goal of 2026-12-25 did not finish. Its work was done in 10 minutes (54 calls, all files there, quality not judged); then its check found no free model
twice and the PC went off. No verdict, so a goal on the PC is still **not proven**. Not seen either: a `/goal` over a night, on a phone, or one that ends with "cannot be done" live.

## What stopped them
Every one of these was IMPEX's own fault, not only a weak model's; each has a row in `docs/engineering/ISSUES.md` and a test that failed before the fix.

| Where | What | Rows |
|-|-|-|
| What a goal knows of itself | the session that only checks the work was refused for saying what earlier sessions did; open boxes passed, or a checklist of somebody else held it back; "resume" left it with no check | E-1423, E-1425 to E-1427, E-1430, E-1432, E-1434 to E-1436, E-1570 |
| The final check | not run, cut off or without a verdict counted as passed; it worked in the project itself; it found something new each time; it was made to say its verdict twice, and to keep a plan; it could not prove what a page said hours ago; it had no word for "this is right" | E-1439, E-1562 to E-1566, E-1569, E-1572, E-1578, E-1702, E-1709, E-1755, E-1761, E-1764, E-1797 |
| Nobody is there | ten minutes for a question nobody answers, twice; the second question never announced; no stop while one is open | E-1577, E-1579, E-1700 |
| Limits of free models | a free model not asked again, a goal asleep for the wrong one, a gateway given up half a minute too early | E-1431, E-1433, E-1709 |
| Limits of time | hours without power, paused or halted counted as hours of work | E-1792, E-1796 |
| What a small model is sent | not the summary, not the task after "continue", half a file as if it were whole | E-1568, E-1703, E-1704 |
| After a kill | code blacked out in the saved conversation, a browser or a program that runs on alone, an empty page without a word | E-1560, E-1567, E-1575, E-1576, E-1708 |
| Its tools | refused calls that could mean only one thing, pages that broke each other, a project inside itself, sentences with holes, pages without text or with only the text of their first screen, tables without links, an edit that was made already | E-1420, E-1422, E-1429, E-1438, E-1561, E-1573, E-1574, E-1705 to E-1707, E-1758, E-1791, E-1793 to E-1795, E-1950, E-1951 |
| What he gets | the name of a folder inside IMPEX, "OK", nothing when it ended unfinished, one folder without the report beside it, after a resume one file of ten; doubts nobody can read; quotes no page holds | E-1424, E-1571, E-1756, E-1757, E-1762, E-1763, E-1790, E-1798, E-1952 |
| What he says | "resume goal" needed a model, and the model did the goal's work itself; "in the background" started no goal, and a goal knew only a model's brief of his message | E-1799, E-1998, E-2005 |
| Files it makes | nobody could read a Word, Excel or PowerPoint file of the project, so a plan of one page passed for three | E-1999 |
| Safety, found on the way | three ways out of the project sandbox, caution lost between sessions, a page that renames its own "Pay now" | E-1437, E-1701, E-1759, E-1760 |

## Live or not
- **Live** (real free models, real web, real processes): the six goals above; the kills, stops and cuts in them; the waits at a model limit within a
  request; the final checks and the second looks, since the last one of goal 3 with a word for "holds" (E-1797), in goal 4 with the pieces of the request
  (E-1954); a check that goes on after a cut and gives its verdict at once (E-1957); the hand-over of goals 2 and 4 and the reports of goals 3 and 4 (E-1757).
- **Real pages, no model** (2026-12-23 and 24): how much of a page's text IMPEX's private browser gives, on 22 public pages. Before E-1950 and E-1951, then
  after: figma.com 38% of its sentences, 100%; vercel.com 17%, 64%; the demo page of a scroll library 33%, 54%; framer.com 79%, 87%; the others alike.
- **Real but without a live model**: the sandbox and its doors (real Node processes and real listeners), the browser tests (real headless Chrome with pages
  of our own), the kills in `test/unit` (real SIGKILL of child processes), the look-up of quotes played back over the saved conversation of goal 3.
- **Scripted models only** (`FakeProvider`, stub `fetch`): every other test the rows name, among them "resume goal" without a model (E-1799) and all files after a
  resume (E-1952), which were found in goal 3 and fixed after it, and the call for a verdict five minutes before a check's time is up (E-1957).
- Goals 2 to 4 ran with a local copy of the plan fix that belongs to PR 204 (E-1462, here E-1421 and E-1428).

## What this does not show
- Anything about the owner's PC, Windows, his own keys, his phone: `npm run live:verify` there after the deploy.
- A goal that sleeps through "every model at its limit", wakes by itself **and goes on with its work**, live (tested with scripted models only). Goal 4 woke by
  itself, but the models were still at their limit, and then the container was cut off.
- A rate. Five goals, one run each; free models differ from hour to hour.
- A page's text beyond what the reader sends: 14,000 characters, long pages with lines cut at 160 (the cut shows); text in pictures and tooltips.
- That goal 1 was right by an independent check: it had written no checklist, so nobody looked but the session that did the work. And goal 3's four
  final checks never looked at its report, for which its checklist had no line. Both are E-1954, fixed after these goals (ADR-0392).
