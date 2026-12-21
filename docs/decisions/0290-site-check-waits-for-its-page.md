# ADR-0290: The site check waits for the page it opened, and ends when its browser is gone

2026-12-18. Status accepted. Closes E-1040, E-1041, E-1042.

## Context
`main` (29b519b) went red on the Windows workflow: the site builder's test "a website is requested in plain words ... built,
tested in a browser, packaged and staged" failed (`Flow "menu" (desktop): FAILED at step 2: Expected: the text "Roast carrots"
is not on the page`), and "E-741: site_check stops when the task is stopped" had failed once before on the same runner (30.9 s
after a stop at 1.5 s). Neither showed on Linux CI, and no Windows run covered a pull request that touched `src/sitebuilder`.
The owner's rule is to fix causes, not to raise a timeout or skip a test.

## Findings (measured, not guessed)
1. **E-1040, a flow step read half a page.** After a click, a typed Enter or a choice, `flows.ts` waited a fixed 120 ms. A click
   on a link makes Chrome commit the new page as soon as its first bytes arrive, and `Runtime.evaluate` then answers at once on
   a document that is still being parsed. Probe on Linux with a server that sends the head of `/menu.html` and the rest 900 ms
   later: the evaluate returned 24 ms after the click with `"Menu"` only; the text came 890 ms later. A fast computer parses
   the whole page inside the 120 ms; a loaded Windows runner (the check was already running a crawl and 3,200 other tests)
   does not. The test's message is exactly that: the click worked, the expectation ran on a page without its text yet.
2. **E-1041, a stopped task waited out a page load.** `PageSession.navigate` polls for the load event up to its time limit
   (20 s; 30 s for the throttled mobile load) and never looked at whether the browser was still there. `SiteBrowser.kill()` (the
   task's stop) ends the process; the sockets closed 14 ms later (logged), yet the poll went on until its limit, so a stop that
   landed inside that load cost 30 s. Reproduced on Linux without a slow machine: stop at 0.8 to 1.2 s, 31 s every time; stop
   at 0.1 to 0.7 s or after 1.5 s, 0.1 s. Which case a run hits depends on how fast the computer is, which is why it was flaky
   on Windows only.
3. **E-1042, the Windows check did not run on site-builder pull requests.** `windows.yml` runs on pull requests only for a list
   of paths, which left out `src/sitebuilder` and `src/browser`, so the two defects first showed on `main`.

## Decision
- `PageSession` follows the page's own navigations (`Page.frameRequestedNavigation` for the main frame, finished by the load
  event, `frameStoppedLoading` or `navigatedWithinDocument`). `navMark()` before a step and `settle(mark)` after it wait for
  a navigation the step started (up to 15 s, then the step fails saying the page did not finish loading), then for a quiet
  network, and return at once when the step opened nothing. Click, type (with Enter), choose, check, press and reload use
  it; the 120 ms stays only as the pause for changes inside the page. `reload` now waits for the load. The browser's report that
  a navigation was asked for can reach the runner after the click returns (the first version of this fix failed on Linux CI for
  that reason), so a click on a link or submit button and Enter inside a form first wait up to 1.5 s for that report.
- `navigate` and `settle` stop as soon as the page's connection is closed and throw "The browser tab closed.", which the
  check already turns into "stopped".
- `windows.yml` runs on pull requests that touch `src/sitebuilder/**`, `src/browser/**` or `test/unit/sitebuilder-*.test.ts`.

## Not decided here
- The automatic crawl (`crawl.ts`) clicks and then observes after its own fixed 220 ms and recovers from a changed document
  by reloading; it was not seen failing and was left alone.
- Timeouts were not raised and no test was skipped.

## Verification
`test/unit/sitebuilder-e1040.test.ts` (four tests; each fails on main with the Windows message or the 30 s, passes with the fix),
the existing site builder tests, a sweep of stops at twelve moments of the full check (every one ends in under 200 ms after the
stop), `npm run check`, and the Windows workflow on this pull request. Mocked: none of it uses a model; a real headless Chrome
and a local server.
