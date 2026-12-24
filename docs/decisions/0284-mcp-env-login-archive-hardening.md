# ADR-0284: MCP schemas, child environments, sign-in and session archives

Status: accepted (2026-12-16). Closes E-442, E-443, E-447, E-449, E-457 (audit of 2026-12-13, ADR-0195, reported by an
Explore agent and never reproduced). Plan item 5 of `next-work-2026-12-16`. E-457 is narrowed by ADR-0365: the text of a
project's own files keeps lines that only look like a named value.

## Context
Each finding was reproduced first: `test/unit/hardening-e442-e457.test.ts`, 11 tests, all failing on `main` febbc70.
- E-442: a nested `description` of 10,000 characters went to the model unchanged (schema 70,831 characters).
- E-443: `childEnv` passed `SMTP_PASS`, `DATABASE_URL`, `SENTRY_DSN` and `redis://u:p@...`; MCP `baseEnv` passed every
  `NPM_CONFIG_*` (including `_authToken`) and a proxy URL with a password.
- E-447: OAuth discovery fetched `https://169.254.169.254`, `10.0.0.7` and followed a redirect to `192.168.1.1` when a hosted
  MCP server's documents named them, and registration and token requests posted to private addresses.
- E-449: `/v1/login` hashed with `scryptSync` on the event loop; the server answered any `Host` (DNS rebinding); nothing said
  that a proxy in front without `IMPEX_TRUST_PROXY` puts every client on one 127.0.0.1 lock-out.
- E-457: the compaction archive (`data/sessions/archive`) was written raw always, and the live session store skipped
  redaction when the secrets list was empty.

## Decision
- MCP input schemas (`src/mcp/tools.ts` `boundedSchema`): descriptions and titles cleaned of control, zero-width and
  direction characters and cut to 200 characters at every depth; other strings cut the same way; `examples` and long string
  defaults dropped; more than 12 levels deep or over 24,000 characters skips the tool with the reason; argument names stay
  exact (changing them would break the call) or the tool is skipped. The tool description loses invisible characters too.
- Child environments (`src/shared/child-env.ts`): names ending `_PASS`, `_PWD` (not `PWD`), `_DSN`, `DATABASE_URL`, and any
  value that is a URL with a user and password, never reach a program IMPEX starts. MCP children get only `NPM_CONFIG_`
  `CACHE`, `PREFIX`, `REGISTRY`, `STRICT_SSL`, `CAFILE`, `UPDATE_NOTIFIER`, `FUND`, `AUDIT`, `YES`.
- MCP OAuth (`src/mcp/oauth.ts`): for a hosted server, discovery reads through `fetchPublicFollowing` (every hop checked,
  real network connects only to checked addresses), and a private authorization server, token, registration or
  authorization endpoint is never taken; registration and token POSTs refuse a private address before sending and use the
  checked connect on the real network. A server on this machine (loopback URL) keeps local addresses: `AuthServer.local`.
- Sign-in (`src/http/server.ts`, `src/http/host-guard.ts`, `src/cli/doctor.ts`): async `crypto.scrypt`. Requests to the
  window, API, sign-in and OAuth callback whose `Host` is a name other than localhost, `*.localhost`, this computer's name
  (and `.local`), the hosts of `IMPEX_PUBLIC_URL`, `IMPEX_SITES_URL`, `IMPEX_WEB_PUBLISH_URL`, `*.trycloudflare.com` while
  `IMPEX_TUNNEL=on`, or `IMPEX_HTTP_HOSTS` (new setting; `*` turns it off) get 421 with a message naming the fix. IP
  addresses always pass (rebinding needs a name). Webhooks, `/health` and `/sites/` are not checked: they have their own
  secret or are public. `npm run doctor` warns when `IMPEX_PUBLIC_URL` is set and `IMPEX_TRUST_PROXY` is not, and lists the
  allowed names; the server logs `proxy_not_trusted` once when a loopback request carries forwarded headers and no proxy
  is trusted.
- Archives (`src/sessionlog/archive.ts`): written through `redactValue` + the record redaction (key shapes, AWS ids, URL
  logins, passwords in words) every time; the session store is redacted the same way with or without a secrets list.

## Limits
- Mocked only: stub `fetch` for OAuth, a local HTTP server on 127.0.0.1 for the Host check, `node:test` for the rest. Not
  run against a real hosted MCP server or behind the real Caddy.
- Deploy risk: if the server is reached by a name that is not the `IMPEX_PUBLIC_URL` host, the window and API answer 421
  there until it is added to `IMPEX_HTTP_HOSTS`. Run `npm run doctor` on the server before switching; it lists the names.
- An MCP server's words still reach the model (they are its documentation), only shorter and visible; a 200-character
  instruction is still possible. Tool output stays `untrustedOutput`, which is what taints a task.
- A hosted MCP connection saved before this change has no `local` flag; if its sign-in addresses were private, its next
  token refresh is refused and it asks for a new sign-in.
