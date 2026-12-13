# ADR-0247: Preview a built site on this computer and let the workspace browser open it (closes E-490)

Date: 2026-12-13. Status: built (draft PR); `web_go` opening a preview tested with a real Chrome; not deployed.

## Problem
E-490: "test the website in a browser" could not be done for a generated site. The workspace browser reaches https addresses
through an SSRF-blocking egress proxy, and `localPorts` in its policy had no caller.

## Decision
1. `site_preview` (start, stop, status) serves a workspace folder on **127.0.0.1 only** (`serve.ts`): GET and HEAD only, no
   dotfiles, no traversal, no symlink out of the folder, the site's own `_headers` applied, `404.html`, and a single-page-app
   fallback for apps. At most three previews, each stops by itself after 30 minutes and on shutdown.
2. The ports of live previews are one array shared with the workspace browser's egress policy (`policy: { localPorts }` in
   `src/app.ts`). The proxy reads it per request, so a preview is reachable by `web_go` while it runs and refused when it stops.
   Any other local port, the local network and cloud metadata stay closed (tests: another local server, a stopped preview).
3. `site_check` starts its own preview on a free port for the run, so a check needs no `site_preview`.
4. `src/browser/internal.ts` got `Cdp.on` (browser protocol events: console, network, page) for the engine; nothing else about
   how a browser is found or launched for IMPEX's other tools changed.

## Consequences
The deliverable gate (ADR-0206) no longer has to say "not opened in a browser" for a site made by the builder; a site not made
with it is judged as before.
