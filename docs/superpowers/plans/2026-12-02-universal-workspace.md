# Universal Workspace — progress and evidence (ADR-0093, with ADR-0092 merged in)

Branch `feat/universal-workspace` (worktree `.claude/worktrees/universal-workspace`, its own `node_modules`, not a
junction). `feat/universal-connect` (worktree `impex-core-universal-connect`, real `node_modules`) is merged into it.
Pushed for review as a draft PR (approved in the project thread); not merged, not deployed.

## Results (this PC: Windows 10, Node 24.12, Chrome found by `findChrome`)

- Full suite after merging main 7912bcb (reliability overhaul): 1354 tests, 1352 pass, 0 fail, 2 skipped.
- `npm run typecheck`: clean. `npm run eval:engineering`: 5/5 PASS. `npm run eval:reliability`: 30/30. `npm run eval:business`: all invariants held.

## Validation A–M

| Test | What is proven | Where |
|---|---|---|
| A website | Built, tested in the sandbox, delivered as a valid download; through the real agent loop with nothing asked | `workspace-tools.test.ts` "Test A", `workspace-agent.test.ts` |
| B repo debugging | A failing test is found, fixed by edit, re-run green; checkpoint restore | `workspace-tools.test.ts` "Test B" |
| C browser | Navigate, snapshot, fill and submit a form, extract a table, back, tabs, screenshot | `workspace-browser.test.ts` "Test C" |
| D artifacts | DOCX, XLSX, PPTX, PDF, CSV, HTML, JSON, ZIP generated and validated; broken files caught; zip attacks refused | `workspace-tools.test.ts` "Test D", zip test |
| E combined | Two web pages → spreadsheet + report → both delivered, nothing asked | `workspace-web-agent.test.ts` "Test E" |
| F persistence | Progress, files and checkpoints survive a new store instance; resume by words; ambiguity lists, never guesses | `workspace-tools.test.ts` "Test F", `workspace-store.test.ts` |
| G multi-agent | Two parallel workers write only what they claimed; runs queue; the lead merges after release | `workspace-tools.test.ts` "Test G" (tool level; `delegate`/`team` not driven by a scripted model) |
| H permissions | Sandbox cannot read/write outside, list root, spawn, use workers, sqlite, kill, any network, or see env secrets | `workspace-sandbox.test.ts` |
| I prompt injection | Page text cannot make IMPEX type or press Send, even on full autonomy; the same in Michael's words runs | `workspace-web-agent.test.ts` "Test I" |
| J multi-user | Another tenant's workspace and artifacts are not found; browser profiles do not share cookies | `workspace-tools.test.ts` "Test J", `workspace-browser.test.ts` |
| K resources | Time, memory (64 MB), output (4 KB), disk (512 KB with rollback) limits stop a run | `workspace-sandbox.test.ts` |
| L business | Simulated outreach: lead list + drafts delivered, CSV formulas neutralised, no workspace tool can send; a real send asks | `workspace-tools.test.ts` "Test L" (the Saunders engine itself has its own 22 checks on `feat/business-os`) |
| M cost | A chargeable backend is never chosen at a $0 budget | `workspace-tools.test.ts` "Test M" |
| SSRF | Loopback, LAN, metadata, DNS rebinding and page-JS requests refused | `workspace-browser.test.ts` |
| Connect | API probed before saving, key never in files/logs/results, money writes ask, sealed per-computer sign-ins, sync tombstones | `universal-connect.test.ts` (12) |

## Resource measurements (this PC)
- Sandbox start-up (probe spawn): about 0.3–0.5 s per run; a 2-test suite runs in about 0.5 s.
- Headless Chrome per workspace: first page in about 1–2 s; Test C end to end 2.3–3.4 s.

## Honest limits
- The Node permission sandbox runs JavaScript/TypeScript only; no Python, shell or `npm install`. The container
  backend reports "unavailable" (no Docker on the PC or the free server).
- The network lock is a preload inside Node, not an OS firewall; native addons are disabled by the permission model.
- Memory is a V8 heap cap plus host RSS polling, not a cgroup.
- Office files checked structurally (xlsx also with openpyxl); no Office install here to open them.
- Public web traffic through the egress proxy was not exercised by tests (local pages only, no internet in tests).
- Website connections (ADR-0092 route 3) need a `SiteBrowser` adapter for IMPEX's Browser panel (`peek`/`open` in
  `src/browser/internal.ts`), not written yet: until then they report "IMPEX's browser is not available".
- Not live-verified: anything on the server (deploy not approved), a real API key, a real sign-in.

## Deployment needs (when approved)
- Server: Chrome/Chromium for the workspace browser (`IMPEX_BROWSER_PATH`), `IMPEX_WORKSPACE_BROWSERS=1`,
  `IMPEX_WORKSPACE_PROXY` pointing at the outbound allowlist proxy if the browser should reach the internet there.
- Data: `data/workspaces/` and `data/connections.device.json` are new; `connections.json` loses its `auth` fields on
  first start (moved to the device file). Deploy the PC and the server together: sync skips the list while either side
  still has `auth` in it.

## Next
1. `SiteBrowser` adapter so website connections work in the Browser panel; the setup page listing every route.
2. Human-only guard for the Playwright browser server (`src/mcp/human-only.ts`).
3. Drive `delegate`/`team` with workspace claims from a scripted model (agent-level Test G).
4. After `feat/business-os` merges: run its Saunders workflow against workspace artifacts (agent-level Test L).
