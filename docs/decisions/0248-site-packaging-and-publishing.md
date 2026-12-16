# ADR-0248: Package a tested site; publishing stays the owner's

Date: 2026-12-13. Status: built (draft PR); mocked and real-browser tests; nothing was published anywhere.

## Decision
1. `site_package` refuses a site with no test report, a failed report, or files newer than the report (checked by file time), so
   an untested or since-changed site is never handed over as tested. It writes `dist/<name>.zip` in the workspace: the site, `TEST-REPORT.md`,
   key screenshots and `PUBLISHING.md` (free hosts only: GitHub Pages, Cloudflare Pages, Netlify; set `baseUrl` and re-check
   after publishing; read every page first). The answer says "not publish-ready" when sample content remains or no browser ran.
2. `stage: true` also copies the tested files, as a plain folder, to the host's `workspace/outputs/` so IMPEX's existing,
   consequential `site_publish` (its own address) or `cloudflare_pages_publish` can publish them. Those tools ask first (or the
   owner's own autonomy setting decides); packaging itself publishes nothing, spends nothing and uses no account.
3. The deliverable gate reads the site builder's own record (`siteBuilderStatus` in `src/brain/deliverables.ts`): a site built and
   never `site_check`ed, or whose last check failed or predates the last build, is a problem that sends the model back (twice at
   most, as for any deliverable); a check that only read files, an app tested with no flows, and sample content still on the site
   are said as "not verified" under the answer. The result comes from the tool's answer, never from the model's words.
4. Never present a mock as live: a deployed site is announced only with its address and a check run against that address.

## Not done
No live deployment was made or verified (E-737). Deploying is outward-facing and belongs to the owner.
