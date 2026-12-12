# ADR-0186: Observers: connect IMPEX to anything it can read, in watch-only mode

Date: 2026-12-12. Status: built on `claude/project-thread-ijg4p7` (draft PR), mocked tests only, not deployed, nothing live-verified.
Ask (owner, "get IMPEX being able to connect to anything, working example Canvas, in any way, API or scanning a QR code, to be
observer", then "build it with everything and anything"): a generic way to attach IMPEX to an outside service so it can look and
report (courses, due dates, grades, events, mail headers) and can never act there. Constraints: $0, credentials only in the
vault, no new dependency, no new outbound host beyond the service the owner names, read-only enforced in code.

## Decisions

1. **An observer is a new, separate layer, not a mode of the existing connections.** `src/connections/` keeps its read and
   write tools and its MCP routes (ADR-0092); a watch-only source has no write tool to hide because its code has no way to
   write. `src/observer/` is its own folder, state (`data/observers.json`, json-store, no secrets), secrets (vault entry
   `observer.<id>`) and group (`observe`, four tools).
2. **Read-only is a property of the code, checked by tests, not a request to the model.**
   - `guard.ts` is the only HTTP door: `observerGet` takes no method; it sends GET, only over https to a public address
     (the fetch_url destination guard), never follows a redirect, caps the answer and cuts the secret out of it and of errors.
   - `imap.ts` is the only mail door: EXAMINE (the server's own read-only open), an allow-list of seven command shapes checked
     before every send (STORE, COPY, APPEND, DELETE, EXPUNGE, MOVE, SELECT cannot be written), FETCH only as `BODY.PEEK`
     so reading never marks mail as seen.
   - A source test scans `src/observer/*.ts` and fails on any write verb, a `method:` other than GET, or any network access outside
     those two files. `observe_read` has no `method` field (an unknown field is refused by its schema).
   - A next-page link is followed only on the same host under the same base path: a token never goes to another address.
3. **Kinds (all $0):** `api` (a bearer or header token on a service's API: presets Canvas, GitHub, GitLab, Todoist, Microsoft
   Graph, Google APIs, and `generic` for any API), `feed` (RSS, Atom, iCalendar: a Canvas calendar feed is one), `imap`
   (read-only mailbox, app password), `page` (any https JSON or page, optional token), `webhook` (events other services post to an
   address with a secret in it; stored as untrusted text, 16 KB each, 60 a minute, newest 200 kept).
   A **preset** knows a service's documented base address, the header its token goes in, a harmless probe read, and named **views**
   (a view is a fixed GET path plus the fields worth showing). Canvas views: courses (with current score and grade), todo, upcoming,
   missing, assignments (per course, with submission state), announcements, inbox. Rows are reduced to short `field: value` text
   so a free model with an 8K minute budget can read them.
4. **Two ways in, one flow.** (a) API token: `observe_connect` makes a one-time setup link (15 minutes, 64 at most, never carries
   a secret); the page asks for the token (or password) and the vault passphrase, proves the credential with one harmless
   read (a 401 or an unreachable service saves nothing) and keeps it in the vault. (b) QR code: the setup page shows its own
   address as a QR code **made on this computer** (`qr.ts`, byte mode, level M, versions 1 to 10; the existing `qr_code` tool sends
   its text to a third-party service, which is wrong for a one-time link), so a phone opens the same page and the token is typed
   on the phone; and a page can **scan** a pairing code (`impex-observe://connect?k=api&p=canvas&h=...&t=...`) with the browser's
   `BarcodeDetector`, or take it pasted, which only fills the form: nothing is sent until the owner presses Connect. A scanned
   code with an unknown or doubled field is refused whole.
5. **Webhook secrets** are shown once and kept as a SHA-256 hash in the observers file, so events are accepted while the vault is
   locked (a restart does not drop them); a wrong id and a wrong secret both answer 404.
6. **Output is untrusted and private.** `observe_read` sets `untrustedOutput` (the task is tainted like any web read) and
   `privateOutput` (S-02: courses, grades and mail go only to providers that do not train on them).

## Not done, on purpose
- No OAuth sign-in for these sources (a lasting Google or Microsoft sign-in is the Google Account connector / hosted MCP route
  that already exists); pasted Graph and Google tokens last about an hour and the setup page says so.
- No POST-for-read APIs (GraphQL, search endpoints that need a body): a watch-only source sends GET only. A service that
  can only be read with POST needs its own, reviewed, view; none is shipped.
- No push of observed changes ("tell me when a due date appears"): a scheduled task calling `observe_read` does that today.
- Phone scanning of a QR code with IMPEX's page needs `https` (browsers allow the camera only there) and a browser with
  `BarcodeDetector` (Chrome, Android, recent Safari); otherwise paste the code or use the phone's own camera app.

- The IMAP host is checked by name (public address rules) before connecting, not by the resolved address as `fetch_url` does; only
  the owner adds a source (on the setup page), so a model cannot choose the host. On the server, port 993 and each service host must
  be allowed in `deploy/impex-egress.service` (ADR-0098) before an observer there can reach them.

## Not verified
Everything is tested against stubs: a Canvas in a function, a fake IMAP server over a local socket, a fake webhook sender. No
live Canvas, GitHub, mailbox or phone camera was used (no credentials were available). Preset paths and fields come from each
service's public documentation and are proven by the first real token (the setup page says "not yet proven by a read" until a
real read succeeds). The QR encoder was decoded with OpenCV's `QRCodeDetector` for versions 1, 5, 6, 7, 8, 10 and a non-ASCII text
when written (outside the repo; `observer-qr.test.ts` locks the output), not with a phone.
