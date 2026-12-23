# Live check on keyless free models, 2026-12-22

Where: a cloud Linux container, Node 24.24, no provider key at all (only gateways that answer without one), `IMPEX_AUTONOMY=auto`,
no notification channel, no mail account. A real IMPEX server, real models, real web, real headless Chrome. This is **not** the owner's PC: rows
that need a Groq key, a channel or the mail account cannot pass here. Command: `npm run live:verify -- --only <row>`.

| Run | Code | Research (Node LTS question) | One-shot website (coffee roaster) |
|-|-|-|-|
| 1 | main d00a93c | FAIL, 276 s: the end-of-life year was missing | FAIL, 715 s: 25 of 25 `site_build` calls refused, three workspaces, never checked |
| 2 | first fixes (E-1280..E-1287) | FAIL, 514 s: every fact right, but the task ran to its limit re-filing the same claims (E-1289) | FAIL, 3 s: "Provider returned error" ended the task (E-1288) |
| 3 | + E-1288, E-1289 | FAIL, 392 s: every fact verified in the report, then the answer was thrown away for one unopened address (E-1291) | **PASS**, 1,347 s: four pages, wholesale form filled and sent in Chrome, 10 site checks, last one PASS, 6 of 7 specs refused on the way, zip delivered. IMPEX still called its own task "incomplete" (E-1293, E-1294) |
| 4 | + E-1290..E-1292 | **PASS**, 349 s: official source cited, Node 26 and its end of life 2029-04-30 match the official schedule, no false contradiction | not run again |

The notification row was run once on d00a93c: the goal finished and the inbox recorded it; it fails here only because no channel is
configured. The everyday baseline on d00a93c for three jobs was 1 of 3 (two ran out of time); it was not run again.

## The owner's PC, the same night
Main c52ee8c, **without** this branch, with the PC's own free keys. Website FAIL (1,361 s): five of six picture searches failed ("Search is
currently too busy"), the model wrote the credits by hand and the check failed them for good (E-1295); four specs refused on the way
(E-1296). Both form and navigation flows passed in Chrome. Research FAIL (115 s): the right answer was refused because it linked the
github.com page of a file read from raw.githubusercontent.com (E-1291, fixed in this branch), then PASS on the rerun.
Asking Commons from the container showed a third fault: scaled pictures moved to thumb.wikimedia.org, which was refused (E-1297). After the
fixes `site_image` alone saved 2 of 3 pictures live there; the third was turned away (HTTP 429). The whole website test
then ran once more in the container on c686ee6 with every fix in: **PASS** (1,335 s, 2 of 3 specs refused, 5 checks, the last PASS, form and
navigation flows passed, zip delivered), without pictures: `auto` asks before `site_image` once the web was read, and nobody answered (E-1298).

## The owner's PC again, with PR 192 (main 58890260)
Research **PASS** (314 s, 11 web reads). Website **FAIL**: the row gave up after its 30 minutes; the task ended after 3,124 s as "incomplete".
Pictures and credits worked this time. 98 model calls (979 s), 18 site checks (1,271 s), about 780 s of waiting for rate limits. One major
finding was left in the last 16 checks: the wholesale form was never tested, because each flow named a control the page does not have
("Send Message", "Submit Inquiry", "textarea", an option) and the refusal did not say which ones it has (E-1299); each guess cost a whole
check (E-1390). The reply then called the site "fully built, tested, and verified" (E-1391). IMPEX's own record said incomplete.

## The container again, with the second part (4dfe009a)
Website **PASS** (976 s, keyless free models, `auto`): one build, 4 site checks, the last PASS, 58 model calls, zip delivered. The reply was
honest (sample content; the form was filled in, not sent anywhere). No pictures, so IMPEX's own record says "incomplete" (E-1298). An earlier
start of this run was stopped by hand after 10 minutes: the first wording of the new hints sent the model building things nobody asked for
(fixed in 4dfe009a). The quick recheck (E-1390) did not come up in this run; only its Chrome test shows it.

## The owner's PC with PR 198 (main 04699b3)
Website **PASS** (793 s, the PC's own free keys, `npm run live:verify -- --only live-site --limit-min 60`, 23:24Z): 4 pages, 2 builds (5 build
calls refused on the way), 2 site checks of 57 s, the first FAIL (a flow that waited for the wrong thing), the last PASS with the wholesale form
filled in and sent, 41 model calls, $0, no question asked. The task's own record says "incomplete" for one reason only: the picture search was
refused ("too busy"). Not covered by the PASS: the form posts to a made-up address and the reply did not say so; the pages use a real
roaster's public story without a mark; the reply says "thoroughly tested".

## The PC's other rows that day
On c52ee8c: `node-version`, `doctor`, `health`, `api` and the notification row PASS (a channel took the message; nobody saw the phone);
`owner-emails` FAIL (the setting is not set on the PC); `groq-private` FAIL (the call was answered with an empty reply).

## What it says
- The faults were IMPEX's own in every failed run, not only weak models: refusals that did not say what was accepted, a check that
  repeated itself, an error word read as proof, a right answer discarded.
- One run per row and version. Free models vary from hour to hour, so a pass here is one pass, not a rate.
