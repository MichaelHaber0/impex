# ADR-0092: Universal connect — API first, sign-ins per computer, only Michael signs in

Status: accepted, partly built (branch `feat/universal-connect`, not deployed). Plan and full reasoning:
`docs/superpowers/plans/2026-12-02-universal-connect.md`.

## Decision

A connection is one of three routes, tried in this order for a service IMPEX knows:

1. **Official API** (`api` on the stored connection, `url` is the base address). Two tools, `<name>__read` (GET,
   read-only) and `<name>__write` (consequential, never replayed). A request never leaves the base address; redirects
   are errors; the key is scrubbed from every result. A key is checked with one harmless read **before** it is kept;
   a rejected key is not stored. Services that can move money (`money: true`) ask on every write at any autonomy.
   The catalog of official bases is `src/connections/apis.ts`. This route works from the server with the PC off.
2. **Hosted MCP connector** (unchanged), chosen with `connect_service {route: "connector"}` or when no API is known.
3. **Website in IMPEX's own browser** (`browser: true`). IMPEX opens the site; Michael signs in himself. "Connected"
   is claimed only when a sign-in form was seen and is then gone; a public page proves nothing.

Secrets by kind: API and MCP keys in the vault (synced sealed). OAuth grants and website sign-in state belong to one
computer: `data/connections.device.json`, sealed with the vault key (`vault.seal`, AES-256-GCM with its own AAD),
never synced. Passwords, one-time codes and robot checks are never handled by IMPEX.

`connections.json` holds settings only, with `updatedAt` and tombstones, and is synced (newer wins per name). It is
skipped while either side still has a copy with sign-ins in it (older code). After each sync, and every minute on
both computers, `connections.refresh()` takes in what changed and connects keys that have arrived.

## Built and tested

`vault.seal/unseal`, `apis.ts`, `joinApiUrl` / `probeApi` / `apiBaseTools`, `device-store.ts` (copies in and out:
fixed a bug where in-place token updates were never saved), manager routes, `check()`, `refresh()`, tombstones,
`route` / `needs` in the view, `connect_service` API-first with the key on the private setup page, `check_connection`,
sync entry with the sign-in guard, `registerNeeds` (a website group loads the browser tools).
Tests: `test/unit/universal-connect.test.ts` (12), full suite 1126 pass, 0 fail.

## Not built yet

- The setup page does not yet list every route side by side; it shows the key panel for an API and the existing form
  otherwise.
- The human-only guard for the Playwright browser server (`src/mcp/human-only.ts`). The workspace browser
  (ADR-0093) has its own guard in code.
- `IMPEX_CONNECT_ORDER`, and the "official" check for registry results.
- No catalog entry was re-checked live in this round: every key is proven by its probe when entered.

## Not possible, said plainly

Signing in for Michael, reading a code from his mail to type it, solving a robot check. A website session on the
server with the PC off unless he signs in once in the server's own browser. Any request from the server to a host
outside its outbound allowlist.
