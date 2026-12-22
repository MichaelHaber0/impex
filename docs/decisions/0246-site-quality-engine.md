# ADR-0246: The site quality engine: a real browser at four widths, file checks, behaviour flows, and what it does not prove

Date: 2026-12-13. Status: built (draft PR), real headless Chrome 158 on the cloud container; not deployed. Owner's directive (2026-12-13, sections 8, 11): visual and functional quality measured, not guessed.

## Decision (`src/sitebuilder/check*.ts`, `runner.ts`, `flows.ts`, `audit-script.ts`; tool `site_check`)
1. **File checks** (`check-static.ts`, own forgiving HTML reader): doctype, lang, charset, title, description, viewport (and that
   zoom is not blocked), favicon, landmarks, one h1 and no skipped heading levels, thin pages, placeholder text, picture alt
   text and size and weight and external source, link names and dead, broken and anchor links, `noopener`, field labels, button
   names, form action and submit, iframe titles, table headers, duplicate ids, aria references, missing assets, external
   resources, inline style, script and handlers, page weight, a 404, duplicate titles, orphan pages, sitemap, security headers,
   completeness against the kind of site, sample content. An app (`assets/app.js`) is judged by its views (`#/name` must exist)
   and its forms are JavaScript's, which flows test.
2. **A real browser** (`runner.ts`): headless Chrome, Edge or Chromium found on the computer (no download), in its own temporary
   profile, launched with `--host-resolver-rules` that map every host except 127.0.0.1 to nothing: an external request is
   recorded as a finding, never loaded. It runs through the server fence like IMPEX's other browsers and with a child
   environment stripped of IMPEX's keys. Every page is opened at mobile 360, tablet 768, desktop 1280 and wide 1920, then once
   in dark mode, then walked with the Tab key.
3. **What is measured in the page** (`audit-script.ts`): horizontal overflow and which element causes it, text contrast against the
   real painted background (including placeholder text), broken, blurry and distorted pictures, tap targets under 44px, text under
   14px, heading structure, a call to action above the fold, empty vertical bands, overlapping and clipped text, console
   errors and exceptions, failed requests, bytes, and on mobile with emulated Slow 4G and 4x CPU the largest paint and layout
   shift. A control that shows nothing when focused, and a keyboard trap, are findings.
4. **Behaviour** (`flows.ts`): `flows` (goto, click, type, select, check, press, wait, expect, reload) run with real mouse and
   keyboard events through the browser protocol. A control is found by its visible text, label, placeholder, aria-label or an
   explicit selector. A failed step fails the check and a screenshot of the failure is saved.
5. **No Lighthouse**: it needs its own unfenced Chrome, which could reach the network from a page under test, so it is not run
   (E-734). Nothing is estimated in its place; the report names only what IMPEX measured itself.
6. **The gate**: PASS means no blocker and no major finding. Scores are finding counts, not taste. `verification` is `browser` or
   `static`; with no browser only the file checks run and the answer says "NOT tested in a browser". `publishReady` needs PASS,
   a browser run and no sample content.
7. **An honest report** (`reports/site/site-report.md` and `.json`, screenshots): findings with where and how to fix, flows, the
   numbers, and a fixed section "What this does not prove" (a person's judgement of taste, screen-reader use, real devices, real
   network, content accuracy, anything behind a login).

## Found by the engine's own tests
- A dark-mode button for a mid-tone purple brand had 4.0:1 text contrast, because black and white both fail near that tone: the fill is now lightened until one passes.
- The header button in light mode was 3.5:1 (a link rule overrode the button colour); a menu that hid itself after load shifted the layout; both found by the browser audit and fixed.
- App pages were wrongly called thin or broken (hash routes, JavaScript-handled forms).

## Hardening from the independent review (fresh subagent, 2026-12-13; each has a test that fails without the fix)
- The test Chrome refuses every download (a page could write a file into the owner's Downloads folder), ignores proxy variables
  (`--no-proxy-server`), and every request is filtered through the protocol's `Fetch` domain so only the preview's own port is
  reachable (127.0.0.1 is open to name rules, so another local port was reachable before).
- `site_check` marks its output untrusted (it reads what a page says). Its report records the folder and whether it was
  complete (every page, all four widths, in a browser); `site_package` and the gate use only a complete report of the same folder.
- A page that does not finish loading is a finding; more than 20 pages are a finding, not a silent cut; text over a gradient or
  picture that could not be measured is listed and stops "publish-ready"; an empty `expect` step fails.
- A bad `_headers` file cannot crash the preview; spec errors name the field; `index` and `404` slugs and `//host` links are refused.

## Not done, on purpose
- Flows are written by the model; the engine does not crawl every clickable thing (E-739).
- No screen-reader run (E-739), no real devices, no visual-diff baseline.

## 2026-12-22: page measurements are kept for unchanged files (E-1390)
A check with flows reuses the page visits, accessibility tree and crawl of the last complete check when every file of the site has the
same content (SHA-256), that part had no blocker or major finding, and it is under an hour old. File checks and flows always run. It is
kept in memory only, never read from the workspace (a model could write there), and the report says so. A page part with a serious
finding is always measured again.

## 2026-12-22: a page's time limit starts when the browser asks for it (E-1393)
Measured on a GitHub Windows runner: in 3 of 567 fresh Chrome starts the first request was known to the browser after 8 ms and left it
only after 18.7 to 23 s; the server answered at once when asked. So the limit (20 s) and the reported load time count from the first
`Fetch.requestPaused`; the browser gets 60 s more for its own start, and if it never asks, the result says the computer is the problem. The
check opens `/robots.txt` once, unmeasured, before the first page, so the phone figure does not contain the browser's start either. A page
that is stuck still fails at its limit, now naming what it waits for.

## 2026-12-22: a form is tested when it was sent, not when the flow says so (E-1394)
How a flow is written proves nothing: "type, click, expect the heading" passes on a dead form. The runner now hears of every submission from
the browser (a binding taken off the window before any script of the page runs; events made by scripts do not count). A filled-in form
counts as tested in two cases: the browser carried it away (a submission nobody cancelled, `form.submit()`, a mail address opened by a
script), or an expect step of the flow holds now and did not hold just before sending. Which words sound like success is never judged.
A script that cancelled the sending and showed something no step asked for is "not proven" (major, with the words quoted). A form whose
address is a mail address or another site, stopped by a script that made no request of its own, has lost the message, also when the page
says thank you (E-1397). Where a script answered, the report notes that delivery was not tested. `{ do: "expect", sent: true }` is how the
ready flow ends for a mail or outside form service, where nothing appears on the page. Limits: a page with several forms needs one of
them sent; a flow that itself expects an error text is taken at its word.
