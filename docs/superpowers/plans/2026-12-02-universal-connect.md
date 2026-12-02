# Universal connect: plan and findings (resume file)

Date: 2026-12-02. Branch `feat/universal-connect`, worktree `Desktop\impex-core-universal-connect` (off main `61d3067`,
own `node_modules`, not a junction). ADR number reserved: **0092** (0091 is Business OS).

**State when paused (04:25Z): inspection and design finished, no code written yet.** Paused by the owner's priority
change; the "Universal Workspace" thread covers the same interaction ladder (API, integration, MCP, browser, visual) and
should fold this in. Baseline on this branch before any change: `npm test` 1116 tests, 1114 pass, 0 fail, 2 skipped;
`npm run typecheck` clean.

## The request (owner's wording, relayed)
"Connect to this" (any app, service or site): IMPEX connects whatever it is and gets full access, finding a way in this
order: **official API, then MCP, then browser automation** (his own browser, email and logins). Passwords, one-time
codes and CAPTCHA or policy bypass are **not** automated: he types credentials and codes himself in the browser or the
vault; nothing of that kind is stored in memory or logs. Never print secrets. Connections live in the vault, survive
restarts, sync between PC and server, report honest status, and work on the server with the PC off where possible.
Reuse the connector manager, vault, browser tools, multi-Gmail pattern and the auto-approve rules (ADR-0087); the
untrusted-content gate stays.

## What already exists (verified by reading the code, not assumed)
- `src/connections/manager.ts`: hosted MCP connections (OAuth with dynamic registration, or a key header kept in the
  vault as `connector.<name>.<ref>`), single-endpoint HTTPS API connections (`apiMethod`, one tool `<name>__request`),
  honest `verified` (true only after a real request succeeded), `waitingForVault`, reconnect on vault unlock.
- `src/connections/tools.ts`: `find_connectors`, `connect_service`, `list_connections`, `disconnect_service`.
  For an unknown name `connect_service` already runs `discoverService` (MCP registry, then a web search for API docs,
  then a website whose host label equals the name) and returns a one-time setup link.
- `src/connections/setup.ts` + `src/http/web/connect.{html,js}`: the private setup page (vault unlock, key entry,
  registry choices, docs links, "Website: sign in with the IMPEX browser").
- `src/secrets/vault.ts` (AES-256-GCM, scrypt), "remember this device" (DPAPI on Windows, key file on the server),
  `syncVault` in `src/cli/sync.ts` (sealed file only, agreed-version rule, ADR-0084).
- `src/browser/internal.ts`: IMPEX's own Chrome with a persistent profile (`data/browser-profile`), driven by the
  Playwright MCP server (`impex.mcp.json`, `uiControl`, group `browser`). On the server `preferRemote` shows the PC's
  Chrome in the panel, but the server's tools drive the server's own headless Chrome.
- Governor (ADR-0087): on `auto`/`full` a tainted call still runs when everything it carries is in Michael's words; a
  URL counts as his when its brand label is in his words and it has no query string.

## Gaps found (this is the work)
1. **Website sign-in leaves no connection.** `submit({browserUrl})` opens the page and deletes the draft: nothing is
   stored, no status, nothing after a restart.
2. **No multi-endpoint API connection.** `apiMethod` fixes one URL and one method, so "full access through the official
   API" is not possible; there is no table of known official APIs and no check that a key works.
3. **Order is MCP first today** (catalog, registry, docs, website), not API first.
4. **OAuth sign-ins are plain text in `data/connections.json`** (`auth.tokens`, client secret), not in the vault.
5. **The connection list does not sync** (ADR-0084 lists it as a follow-up; it needs removal tracking).
6. **No code guard** against typing into password or code fields or touching a robot check; only skill text and a
   seeded lesson say so.
7. **Server reality (ADR-0083):** the server reaches named hosts only (egress allowlist proxy). A connection to any
   other host fails there until the host is added to the allowlist. Status must say so; adding hosts is Michael's call.

## Decisions (made; reasons in one line each)
- **Order `api, mcp, browser`, overridable with `IMPEX_CONNECT_ORDER`.** Honest note for the ADR: for services with a
  one-click OAuth MCP (Notion, Linear) API-first is more work for him (create a key) but it is the route that syncs to
  the server, works with the PC off and does not expire. The setup page lists every route found, best first, each with
  that trade-off in one line, so the other route is one click.
- **Vendor key-based MCP endpoints (GitHub, Brevo `keySetup`) stay the first route for those two**: same key as the
  REST API, typed tools instead of one raw request tool, and the existing tested flow is kept. Not added to the API table.
- **Unknown names never auto-act.** Discovery results are third-party text; a wrong or look-alike address could collect
  his password. An unknown name gives one setup link whose page shows the routes with addresses for him to confirm
  (`connect_service` stays `read_only` for that case, as today). Auto-acting (`reversible`) only for: the vetted
  catalogs, a stored key, or a URL the call itself carries (ADR-0087 then decides whether that URL is his).
- **"Official" is decided in code**: an API base or registry MCP URL is official when its registrable-domain label
  equals the service name (or the site he gave), or the registry namespace is the reverse-DNS of that host. Anything
  else is shown as "community, review before connecting".
- **API connections take a base address**: new `api: { headers?, probe?, docs?, money? }` on the stored connection,
  `url` is the base. One tool `<name>__request {method, path, query?, body?}`; the URL must stay under the base (no
  `..`, no other host, redirects are errors); risk by method (`GET` read_only, else consequential, `noReplay`). A key
  is checked with the probe (a harmless `GET`) **before** it is saved; a rejected key is not stored.
- **Money services** (`money: true`: Stripe, Square, Wise, Lemon Squeezy): every non-GET call sets `mustAsk`, which no
  autonomy level skips ("never enable unauthorized spending"). The key page text recommends a restricted key.
- **No AI-model APIs in the table** (OpenAI and the like bill per call; models go through the router).
- **Browser connections are stored**: `browser: true`, `url` is the site origin. Tool `<name>__open` (read_only, returns
  only booleans, counts and a host name, so it does not taint). Status from a page check through CDP that returns no
  page text: sign-in form present (`input[type=password]`), code field (`autocomplete=one-time-code`), robot check
  (reCAPTCHA, hCaptcha, Turnstile, Arkose frames).
  - `sign_in`: a form or robot check is showing; only Michael can do that step.
  - `connected` + `verified`: a sign-in form was seen earlier for this connection and is gone now (the transition is
    the evidence; kept per device).
  - `configured`: no form showing but no transition seen (a public landing page proves nothing).
  - While waiting, the current tab is checked every 15 s for up to 15 minutes **without navigating** (he may be typing).
  - Browser sign-ins are per computer (each has its own Chrome profile). On the server the open tool says so and points
    to `pc_do` while the PC is on. Cookies are **not** copied between computers (sites tie sessions to a device; moving
    them looks like session theft to anti-abuse systems and is the kind of bypass he ruled out).
- **Secrets by kind:**
  - API and MCP keys: vault (already), synced sealed, usable on the server once its vault is remembered.
  - OAuth grants: **per computer** (the registered client is tied to that computer's return address, and refresh-token
    rotation makes one shared grant break the other copy). Moved out of `connections.json` into
    `data/connections.device.json`, sealed with the vault key (`vault.seal` / `vault.unseal`, AES-256-GCM, own AAD),
    never synced. Why not the synced vault file: it syncs whole-file, and two computers rotating tokens would keep
    overwriting each other. Existing plain grants keep working and are sealed the moment the vault opens.
  - Passwords, codes: never held by IMPEX at all.
- **List sync**: `connections.json` holds only non-secret settings plus `updatedAt` and tombstones
  (`{name, removed: true, updatedAt}`, pruned after 90 days). Added to `FILES` in `src/cli/sync.ts` (newer wins per
  name, like directives). Sync skips the file whenever either side still has an `auth` field (a copy on old code), so a
  staggered deploy cannot leak or delete tokens. The manager gets `refresh()`: absorb a changed file (hash compare),
  connect new entries without opening pages, drop removed ones, and retry key connections whose key has just arrived.
  Called after each sync on the PC and in the existing 60 s vault-reload timer on both.
- **Honest status**: view gains `route` (`api` | `mcp` | `browser`), `needs` (the one thing only Michael can do, if
  any) and an allowlist hint when `HTTPS_PROXY` is set and the host cannot be reached. New tool `check_connection`
  runs the probe now instead of repeating the last known state.
- **Human-only guard in code** (`src/mcp/human-only.ts`, applied to `uiControl` servers before the call): refuses
  typing or filling when the target's label (the model's description or the snapshot's name for the ref) reads as a
  password, passcode, PIN, one-time or verification code, card number or CVV, and refuses any action on a control that
  reads as a robot check. Refusal text tells the model to hand that one step to Michael in the Browser panel. Limits to
  state plainly: label-based and English; a script-injection tool could still set a field, which is why the model is
  never given a password in the first place.

## Files to touch (in order, tests first each time)
1. `src/secrets/vault.ts`: `seal`, `unseal`. Test in `test/unit/universal-connect.test.ts`.
2. `src/connections/apis.ts` (new): `API_CATALOG`, `findApi`. Candidates, each to be checked live once (an
   unauthenticated probe must answer 401 or 403, never 404) before it is kept: stripe, notion, airtable, hubspot,
   calendly, asana, clickup, sendgrid, cloudflare, vercel, netlify, digitalocean, gitlab, sentry, postmark, pipedrive,
   typeform, webflow, figma, discord, intercom, pagerduty, render, supabase, apify, huggingface, klaviyo, kit, beehiiv,
   bitly, square, wise, printful, printify, shippo, lemonsqueezy. Left out on purpose: Slack (answers HTTP 200 on a bad
   key), GraphQL-only and store- or subdomain-specific APIs (reached through the generic base route), basic-auth APIs.
3. `src/connections/api.ts`: `apiBaseTool`, `joinApiUrl`, `probeApi`.
4. `src/connections/device-store.ts` (new) and `manager.ts`: device store, `api` and `browser` kinds, `signIn: false`
   on `add`, `check`, `refresh`, tombstones, `route` / `needs` in the view.
5. `src/browser/internal.ts`: `peek()` (current tab, no navigation) and `session(url)`.
6. `src/mcp/human-only.ts` (new), hooked in `src/mcp/tools.ts`.
7. `src/connections/routes.ts` (new): `planRoutes`, `isOfficial`, order from `IMPEX_CONNECT_ORDER`.
8. `src/connections/setup.ts`, `connect.html`, `connect.js`, `setupInput` (`route` index): the page lists routes.
9. `src/connections/tools.ts`: universal `connect_service` (optional `route`, `apiBase`, `apiHeader`), `check_connection`.
10. `src/brain/intent.ts`: `registerNeeds` so a browser connection's group also loads `browser`.
11. `src/cli/sync.ts`, `src/cli/boot.ts`, `src/app.ts`: sync entry, `refresh()` calls, wiring.
12. Docs: `docs/decisions/0092-universal-connect.md`, CLAUDE.md status line, the "connect" skills in
    `src/memory/skill-library.ts` (they still say MCP first).

## Tests to write (names say the behaviour)
- a known official API is offered first, then the hosted connector, then the website
- an unknown name only produces a setup link; nothing is contacted or opened before he confirms
- an API key is probed before it is saved; a rejected key is not stored and never appears in a file or a log
- a base API tool cannot leave its base address; a non-GET call on a money service always asks
- a website connection is stored, survives a restart and says "sign in" while a sign-in form shows
- a sign-in seen and then gone marks it connected; a public page alone does not
- IMPEX refuses to type into a password or code field and to touch a robot check
- OAuth grants are not in `connections.json`; sealed when the vault is open; a legacy file is migrated
- a connection added on one computer appears on the other after a sync; a removed one does not come back
- sync skips `connections.json` while either side still holds an `auth` field
- a key connection whose key arrives later connects by itself

## Not possible, to be said plainly in the ADR
- Signing in for him, reading a code from his mail to type it, solving a robot check: ruled out by him and by design.
- A browser session on the server with the PC off, unless he signs in once in the server's own browser.
- Any connection from the server to a host outside its outbound allowlist.
- Proof that a key works for an API without a harmless read to probe: it stays "configured" until the first request.

## Rules for whoever resumes
Do not push, switch the running folder or deploy without Michael's written approval. Do not touch `src/business-os`.
Never `git worktree remove` a worktree whose `node_modules` is a junction (this one is a real folder).
