# ADR-0271: The site check crawls by itself, reads the accessibility tree, isolates flows and honours a stop

Date: 2026-12-13. Status: built (draft, uncommitted working tree); tested with a real headless Chromium on the cloud container,
never against a live model; not deployed. Closes E-739 (the automated part) and E-741. Extends ADR-0246.

## Problem
The quality engine clicked only what the model's flows named: a dead button or a link to a missing page that no flow touched
passed (E-739). Accessibility was judged from the source and the rendered page, never from what the browser hands assistive
technology. The independent review (E-741) found six leftovers: flows shared cookies and storage with each other and with the
page visits before them (order could change a result); `scanSite` skipped `reports/`, `node_modules/` and dot folders and stopped
silently at 3000 files while `site_package` shipped all of them; report screenshots were written past the workspace quota;
`site_check` ignored the task's stop; an app's `views[].html` got none of the html-section checks; and an entity-encoded
`javascript:` link (`jav&#x61;script:`, `java&Tab;script:`, `&#0000106avascript:`) passed both the spec and the file check.

## Decision
1. **Automatic crawl** (`crawl.ts`), after the flows, at the mobile and the desktop width, each width in a fresh private
   browser context: every page reachable through the site's links (and `#/view` routes of an app) is opened; every same-origin
   address found is requested once (a 4xx/5xx or no answer is `dead-link`, major); every visible button, summary, tab, menu
   item and in-page link is clicked with real mouse events. Not clicked, on purpose: submit, reset and image buttons of a form,
   links to other sites, `download` links and links to another window. A click that throws is `crawl-js-error` (major). A
   button whose click changes nothing (no navigation, no DOM mutation, no focus move, no dialog, no aria-expanded / pressed /
   selected / checked / hidden or details change, no scroll, no title change) and that has no click listener on itself or any
   ancestor (`DOMDebugger.getEventListeners`) is `dead-button` (major); with only a delegated listener further up it is
   `button-no-response` (minor). Bounded: pages (default at least 30), clicks per page (30), wall clock (180 s), the stop signal;
   whatever a bound left out is listed and is `crawl-limited` (minor).
2. **Accessibility tree** (`a11y.ts`): `Accessibility.getFullAXTree` of every page at the desktop width. Major: a control,
   link or field with no accessible name; a picture with no text alternative that is not marked decorative; no level-1 heading;
   no main landmark; a focusable element inside `aria-hidden` or with a presentational role. Minor: several h1, a skipped
   heading level, missing or duplicated banner / contentinfo, no navigation landmark (only when the page has no `nav` at all:
   a menu collapsed behind a button is not missing), positive tabindex, no skip link, and the tab order against the reading
   order (a heuristic: Tab moving up-and-left, or left on the same line; a warning only). A problem the file check already
   reported on the same page is not reported twice. The report and the tool answer say plainly that this is **not a screen-reader
   pass** (no NVDA, JAWS, VoiceOver or TalkBack; no person listened) and **not a WCAG conformance claim**.
3. **Complete means all of it**: `complete` (the only check `site_package` and "tested" may rest on) now also needs the
   accessibility tree of every page, a crawl the bounds did not limit, and no stop. PASS is unchanged: no blocker, no major.
4. **E-741 fixes**, each with a test that failed before: flows run in their own browser context
   (`Target.createBrowserContext`, downloads denied there too); `scanSite` reports `truncated` (finding `too-many-files`, major)
   and what it left out (`files-left-out`, info), and `site_package` ships exactly `scanSite`'s list; report files and
   screenshots go through `ws.write` (the quota) via `saveFile`, screenshots only while room for the report remains and never
   past 24 MB a run, old ones removed first, and the answer says how many were left out; `checkSite` takes the stop signal,
   kills the browser at once and answers `stopped` (never a pass, recorded as `attempted`); `htmlProblem` checks html
   sections and app views alike (script and style elements, style attributes, on* handlers, iframe/object/embed/base/meta
   refresh, and any code address after decoding character references, with or without `;`, and removing whitespace and
   control characters); the file check uses the same decoding for `link-javascript` on every element; the packaged
   PUBLISHING.md says GitHub Pages ignores `_headers` (no security policy there) and recommends Cloudflare Pages or Netlify.
5. Found on the way (E-860, fixed): the overlap measure counted the hidden answer of a closed `<details>` as text on top of the
   next question (new Chrome gives it a box); `checkVisibility()` now excludes what the browser does not paint.

## Not done, on purpose
- No human screen-reader or real-device run (owner's part of E-739). The tree check finds only part of real problems.
- The crawl does not submit forms, follow external links or judge whether a change was the right one: flows do that.
- Links to other pages are opened, not clicked one by one; a JavaScript-only navigation is clicked like a button.
