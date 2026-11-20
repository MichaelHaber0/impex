# ADR-0062 and ADR-0063: interrupting IMPEX, and IMPEX's own browser

Date: 2026-11-19. Status: accepted. Code comments cite them by number.

## ADR-0062: barge-in
Michael asked to be able to interrupt IMPEX while it speaks. In a voice conversation the microphone now keeps
listening while IMPEX talks (`bargeIn` in `src/http/web/app.js`).
- **Detecting him, not IMPEX.** Browser echo cancellation removes most of IMPEX's own voice; what is left is
  measured against a meter on IMPEX's output (the median ratio over three seconds). His voice must rise 2.5x
  above that leak and above an absolute floor for about a quarter second.
- **Keeping his first word.** A ScriptProcessor keeps the last second of raw microphone sound; on an interruption
  the last half second is kept and the rest of what he says is added. It is sent as 16 kHz WAV.
- **"Stop", "wait", "never mind".** These leave IMPEX quiet and listening. "Cancel" and "never mind" also drop the
  queued voice requests and stop the running one. Anything else is the next request.
- **False alarms.** Nothing intelligible, or only IMPEX's own words: IMPEX carries on from the sentence it was
  interrupted in. After two false alarms in one reply, that reply plays to the end.
- Tapping the orb stops IMPEX too. The conversation stays open while IMPEX works or talks.

## ADR-0063: IMPEX's own browser
Michael asked for an internal browser (Google), on the server too, not only when the PC is on.
- **One Chrome inside IMPEX** (`src/browser/internal.ts`), driven over the DevTools protocol with Node's own
  WebSocket: no new dependency. Its profile is `data/browser-profile`, the one IMPEX's browser always used.
  Debugging listens on 127.0.0.1:9333 only.
- **Shared with IMPEX's tools.** The Playwright MCP server is given `--cdp-endpoint` to that Chrome instead of
  starting its own (`useInternalBrowser`), so what IMPEX does in its browser is what Michael sees.
  `IMPEX_INTERNAL_BROWSER=off` restores the old behaviour.
- **Seen and used in the app.** A Browser panel (globe button) shows the current tab about twice a second.
  Clicks, drags, the wheel and typing go back to the page, and the address bar takes a web address or a Google
  search. The tab shown is the active one (Chrome lists it first), so the panel follows IMPEX from tab to tab.
- **Not headless where there is a screen.** Headless Chrome is sent to Google's robot check. On the PC it is an
  ordinary Chrome whose window sits off-screen, and Google answers it normally. The server has no screen, so
  there it is headless (Playwright's Chromium). From a cloud address Google may ask Michael to prove he is
  human; he can do that himself in the panel. IMPEX never solves those checks.
- **On the server**, the panel shows the PC's Chrome through the bridge while the PC is on (a home address, his
  sign-ins), and the server's own Chrome when it is off (`preferRemote`).
- **Full control** (2026-11-19, Michael: "full access"). IMPEX gets every Playwright tool, not an allowlist of 11:
  screenshots it can see (MCP pictures now reach the model), clicking by position (`--caps vision`), PDFs,
  tabs, uploads, dialogs, JavaScript. Page text stays marked untrusted. The server, which ran with no MCP
  servers at all, now starts the browser one (systemd drop-in `impex.service.d/browser.conf`).
- **Beside IMPEX, not over it** (2026-11-19). The browser docks on the right (drag its edge to resize; top half on a
  phone), and Chrome lays the page out at the panel's own size.

## ADR-0064: side chats
Michael asked to run many chats at once and to have side chats. A side-chat panel (the button left of the globe)
holds up to five conversations, each its own IMPEX session, running at the same time as the main chat and each
other (the server already runs different sessions in parallel). A tab pulses while it works and turns blue with a
new answer. Side chats keep working when the panel is hidden, come back after a reload, and any chat in the list
opens in one with "side". With the browser open too, the two share the right side and the left sidebar folds away
so the main chat keeps room. On a phone the side chats are a sheet over the lower part of the screen.

## ADR-0065: self-heal
On 2026-11-19 a change to IMPEX's code on the server that never went through self_check sat unnoticed until the next
restart, which then crashed in a loop. Now both entry points (`src/cli/agent.ts`, `src/cli/app.ts`) start IMPEX
through `src/self/guard.ts`, which uses Node built-ins only. A start that has run for a minute saves its source as
"last good" (`data/self-heal/last-good`). If a start fails twice in a row within ten minutes (including code that
cannot even load) and the source differs from the last good one, the broken source is saved aside, the last good
source is put back, and on the next start Michael is told. It does nothing when the code is not what changed.
