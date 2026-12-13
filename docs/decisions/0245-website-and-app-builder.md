# ADR-0245: One website and app builder: a spec in, a tested static site out

Date: 2026-12-13. Status: built on `claude/project-thread-plng71` (draft PR); tested with scripted calls, a real headless Chrome on
the cloud container, and never against a live model; not deployed. Owner's directive (2026-12-13, sections 7, 8, 11): one request
to a finished, responsive, accessible, tested website or web app, built by a reusable pipeline and not by hard-coded examples.

## Problem
A model asked for "a website" wrote one free-form HTML file: no design system, colours chosen by taste (low contrast), no
mobile layout, no labels or alt text, an inline script that a strict policy blocks, and nothing ever opened it (E-490). The
deliverable gate (ADR-0206) could only say "never opened in a browser".

## Decision (`src/sitebuilder/`, group `site`, loaded by words in `src/brain/intent.ts`)
1. **The model supplies words and facts; the renderer owns everything else.** `site_build` takes a zod spec (pages made of sections:
   hero, features, steps, stats, pricing, testimonials, faq, gallery, cta, contact, text, team, list, info, html; or an app with
   views). `specProblems` refuses the whole spec at once for placeholder text (Lorem ipsum, `[Your name]`, John Doe, example.com),
   dead links, pictures that do not exist or have no alt text, a contact form with nowhere to go, and duplicate slugs. A section the
   owner has not given real facts for is marked `sample: true`: it shows a visible "Sample content" notice and the site is never
   called publish-ready while one remains.
2. **A design system that is accessible by construction** (`design.ts`, `colors.ts`): seven moods, an optional brand colour, light
   and dark palettes whose every text pair is computed to WCAG AA (the colour is moved until it passes, a button fill is
   lightened when neither black nor white fits), a fluid type scale, system font stacks (no font download), reduced-motion and
   print rules, a visible focus ring, tap targets of 44px. Tests assert the pairs for every mood and eight brand colours.
3. **Stack: static first** (`kinds.ts`). Zero-dependency HTML, CSS and JS with no build step and no server runs anywhere and
   hosts free. `static+free-backend` (a form service the owner set up) or `framework` are named only when the request needs
   them; a stack that costs money is never chosen. A framework project is built with the code and shell tools, then
   `site_check` is run on its built folder.
4. **Security by default** (`render.ts`): everything the spec holds is escaped; no inline script, style or handler; one strict
   Content-Security-Policy in a `_headers` file (host-honoured on Cloudflare Pages and Netlify), `nosniff`, a referrer policy;
   no external request (no CDN, no font service, no analytics).
5. **A complete site, not a page** (`kinds.ts` `site_plan`): nine kinds (restaurant, local-service, saas, portfolio, shop, event,
   nonprofit, blog, web-app) say what pages, facts, legal pages and goals a finished one needs; the static checks measure the
   site against that list.
6. **Rebuilds never destroy the model's work.** `assets/custom.css` and `assets/main.js` are written once and never overwritten;
   files a previous build made and the new spec no longer makes are removed (manifest); the spec is saved at `.site/spec.json`.
7. **Apps** get a hash router, a small `localStorage` store (`App.store`), a toast and `App.on`; the model writes the logic in
   `assets/main.js` and `site_check` flows click it through.

## Not done, on purpose
- No paid stack, image service or hosting; no new runtime dependency (the browser is the one already on the computer).
- No live-model run: whether free models write good specs is E-733.
- Pictures are files already in the workspace; no image sourcing or generation yet (E-736). The hero art is generated abstract SVG.
