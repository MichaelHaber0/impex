# ADR-0018: Desktop app, PC control and browser control

Date: 2026-11-11. Status: accepted.

## Context
IMPEX was reachable from a terminal and from chat apps that need accounts Michael has not created yet. He asked for
something he can open with one click, and for IMPEX to work on his computer and in his browser (run things, manage
files, fill in sign-up forms), not only inside `workspace/`.

## Decision
1. **Chat window.** The local HTTP server serves one static page at `GET /` (`src/http/ui.html`, no framework, strict
   CSP). The page holds no secret: the launcher passes the API token after `#`, which browsers never send. Approvals,
   which the HTTP API used to deny, are asked in the page: `POST /v1/messages {interactive: true}` registers each
   question, `GET /v1/approvals` lists them, `POST /v1/approvals {id, approve, remember?}` answers. Silence for ten
   minutes, or the request ending, declines. `remember` is Michael saying yes to that one tool for the rest of that
   one task (a sign-up is dozens of clicks); it never outlives the request. Callers that do not send `interactive`
   behave as before.
2. **Launcher.** `npm run app` starts every configured interface unless IMPEX already answers on the port, then opens
   the page as an app window (Chrome or Edge `--app`). `npm run setup:desktop` adds `IMPEX_API_TOKEN` and
   `IMPEX_PC_CONTROL=on` to `.env` if missing (never changing existing values) and creates the desktop shortcut;
   `--autostart` adds one to the Startup folder.
3. **PC control** (`src/tools/builtin/pc.ts`), Windows only, off unless `IMPEX_PC_CONTROL=on`: `run_command`,
   `read_file`, `write_file`, `list_dir`, `open_app`, `list_windows`, `focus_window`, `keyboard`, `mouse`,
   `screenshot`. PowerShell is the single way out of the process (script passed base64-encoded, no shell quoting) and
   is injected, so unit tests never start it. No new runtime dependency.
4. **Browser control** is the Playwright MCP server in `impex.mcp.json` (configuration, not a dependency), driving the
   installed Chrome with its own profile in `data/browser-profile` so logins persist. Only eleven of its tools are
   allowed; `browser_evaluate`, `browser_run_code_unsafe` and file upload are left out.

## Risk levels
- `run_command`, `keyboard`, mouse clicks, `write_file` outside the workspace: consequential, always ask.
- `read_file`: read-only, except files that hold secrets (`.env`, keys, browser login stores), which ask, because
  reading sends the content to the model provider. Its output, like a command's and window titles, is untrusted.
- `open_app`: reversible, and asks once the task is tainted (a URL can carry data out).
- Browser: reading the page is read-only; navigating, clicking and typing are consequential. Page text taints the task.
- The default autonomy stays `ask`.

## Consequences
- Every model request carries the tool list. With the `files` MCP server, PC tools and all 18 Playwright tools it was
  about 11K tokens, over the free Groq tier's per-minute limit, so every call failed. The `files` server was removed
  from this PC's `impex.mcp.json` (the built-in file tools replace it; the example file keeps it for hosts without PC
  control) and the browser list was cut to eleven. On free Groq a multi-step task still waits about a minute between
  steps, and a large page snapshot can exceed the limit; browser work realistically needs Claude credit.
- `screenshot` saves a file IMPEX cannot look at: messages carry text only. Seeing the screen needs image input in
  `ChatMessage` and the adapters; until then desktop work goes through `list_windows`, `focus_window` and `keyboard`.
- Passwords and CAPTCHAs: the browser window is visible, so Michael types them himself. IMPEX stores no passwords.
- With only the HTTP interface, scheduled tasks still have nowhere to deliver results.

## Verified
409 unit tests; live on 2026-11-11 with Groq: `list_dir` on the Desktop, and a browser task whose
`browser_tabs` call was approved through `/v1/approvals`.
