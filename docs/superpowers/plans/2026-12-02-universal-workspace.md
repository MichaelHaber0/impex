# Universal Workspace — progress (ADR-0093)

Branch `feat/universal-workspace`, worktree `.claude/worktrees/universal-workspace` (own `node_modules`, not a junction).
Not pushed, not deployed: both need Michael's written approval in the project thread.

## Done and verified (tests on this PC, Windows, Node 24.12)

| Part | Where | Evidence |
|---|---|---|
| P0 tenant-isolated workspaces, quotas, checkpoints, progress journal, claims | `src/workspace/store.ts`, `paths.ts` | `test/unit/workspace-store.test.ts` (9) |
| P0 sandboxed execution: Node permission model + network-locking preload, no child/worker/sqlite, minimal env; limits on time, memory, output, disk (rollback); global and per-tenant run limiter | `src/workspace/sandbox.ts`, `sandbox-preload.mjs` | `test/unit/workspace-sandbox.test.ts` (10): Tests H, K |
| P1 workspace tools (13), real DOCX/XLSX/PPTX/PDF/HTML/CSV/ZIP with validators, safe unzip, binary tenant-owned artifacts, capability registry with the $0 rule, `contained` governor flag | `src/workspace/tools.ts`, `artifacts.ts`, `capabilities.ts`, `src/tools/builtin/artifacts.ts`, `src/governor.ts` | `test/unit/workspace-tools.test.ts` (8): Tests A, B, D, F, J, M, zip attacks |
| P3 wiring into the app and agent loop, intent words | `src/app.ts`, `src/brain/intent.ts` | `test/unit/workspace-agent.test.ts` (3): Test A through the agent, nothing asked |
| P2 private headless Chrome per workspace behind an SSRF-blocking egress proxy; human-only guard; `web` group (`web_go`, `web_read`, `web_act`) | `src/workspace/egress.ts`, `browser.ts`, `browser-tools.ts` | `test/unit/workspace-browser.test.ts` (6): Test C, SSRF, CAPTCHA, profile isolation; `test/unit/workspace-web-agent.test.ts` (3): Tests I and E |

Full suite after P2: 1155 tests, 1153 pass, 0 fail, 2 skipped. Typecheck clean.

## Honest limits

- The Node permission sandbox runs JavaScript/TypeScript only; no Python, no shell, no npm install inside it. A container
  backend is reported "unavailable" (no Docker on the PC or the free server).
- Network in the sandbox is closed by a preload, not by the OS. Native addons are disabled by the permission model.
- Memory is enforced by the V8 heap cap plus host RSS polling (not a cgroup).
- Office files were checked structurally and xlsx with openpyxl; no Office install on this PC to open them.
- The browser needs Chrome/Edge/Chromium on the machine; on the server it runs headless with `--no-sandbox`
  (one live browser there). Public web traffic was not exercised by tests (local pages only).

## Next

1. Connect flow: finish the uncommitted universal-connect code (worktree `impex-core-universal-connect`), commit on
   `feat/universal-connect`, then register connectors as capabilities.
2. P4/P5: Test G (workers with claims through `delegate`), Test L (simulated Saunders workflow on `src/business-os`
   interfaces, mock integrations, no real sends).
3. Validation A–M sweep, regression, docs (ADR status, CLAUDE.md status line), project memory, final report.
