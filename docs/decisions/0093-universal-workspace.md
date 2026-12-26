# ADR-0093: Universal workspace (projects with files, sandboxed runs, artifacts, isolated browser)

Date: 2026-12-02. Status: accepted, built on `feat/universal-workspace` (not deployed).
Brief: "IMPEX Universal Workspace — Autonomous Digital Work Environment" (owner, 2026-12-02), with the
"Unified Autonomous Execution Engine" brief as supporting spec. Universal connect (ADR-0092) is folded in.

## Context (what existed, verified by reading the code)
- `src/tools/builtin/code.ts`: code tools on any folder of the PC, `shell` and `git` run on the host (consequential,
  ask). No sandbox: a script IMPEX writes runs with Michael's full rights.
- `src/engineering/`: durable engineering jobs (ADR-0082) on an in-memory snapshot; its only executing check needs a
  pinned Docker image, which neither the PC nor the server has, so it reports "unavailable".
- `create_artifact` (text, md, json, csv only), `write_document` (docx, html, pdf through Chrome), `data` tools (xlsx,
  csv) all write into one shared `workspace/` folder: no projects, no owner, no quota.
- Browser: Playwright MCP on Michael's own Chrome profile (`data/browser-profile`). One profile, no URL policy in code.
- `src/public/`: a multi-account cloud chat that deliberately has no execution tools.

## Decisions
1. **A workspace is a project folder owned by one tenant**: `data/workspaces/<tenant>/<id>/` with `files/` (the work),
   `checkpoints/`, `meta.json` (title, objective, status, progress), `progress.jsonl` (planned, attempted, completed,
   verified, failed, blocked, each with evidence). Under `data/` so the unsandboxed code tools can never write it.
   Created only when a task needs files (no infrastructure for ordinary chat). Idle workspaces expire to `archived`
   and are deleted after a retention period; quotas per workspace and per tenant (files, bytes, workspaces).
2. **Tenant isolation is by construction, not by a parameter**: tools are built for one tenant
   (`workspaceTools({ tenant })`); no model-visible input names a tenant or an absolute path. Ids are random, checked
   against the tenant's own index, and paths are resolved with a component-by-component `lstat` that refuses `..`,
   absolute paths, drive letters, alternate data streams, device names, links and junctions.
3. **Sandboxed execution backend `node-permission` (default, free, PC and server)**: `node` with `--permission`,
   reads and writes allowed only in the workspace, no child processes, workers, addons, WASI or inspector, plus:
   - `--no-experimental-sqlite`: probe on Node 24.12 showed `node:sqlite` opens and creates files **outside** the
     allowed folder despite `--permission` (a gap in Node's permission model).
   - a preload (`src/workspace/sandbox-preload.mjs`) that locks the socket, DNS, UDP and server entry points
     (`net.Socket.prototype.connect`, `dns.*`, `dgram`, `Server.listen`): Node 24's permission model does not cover the
     network (`fetch` reached example.com in the probe). Locked with non-writable, non-configurable properties; probe:
     fetch, http, tls, dns and listen all fail with `ERR_ACCESS_DENIED`, reassigning or deleting throws.
     2026-12-22 (E-1437): that left doors open. Named imports (`import { lookup } from "node:dns"`) kept the old functions,
     a `Resolver` could ask a server of its own, and the native objects behind a socket, a server and a resolver could be
     reached and used. The preload now locks every lookup function by name, the native prototypes too, and republishes the
     modules' exports. `status()` tries every door before the first run: one that opens closes the sandbox, not the check.
     2026-12-23 (E-1760): the names of test files come after `--`. Without it a file named `--require=x/y.test.js` was a switch,
     and what it names ran before the preload.
   - `process.kill` and `os.userInfo`/`networkInterfaces` are locked; the environment is empty (no keys inherited).
   - a program that tries to start another one is told so when it ends, also when its code hid the refusal (E-1438).
   - Resource controls: wall-clock deadline, V8 heap cap (`--max-old-space-size`), resident-memory watch from the host
     (kills on breach), output cap, disk-quota watch during the run (kills on breach and rolls the files back to the
     run's start checkpoint), per-tenant and global concurrency limits.
   **Honest limit**: this is a process sandbox inside Node, not an OS boundary. It runs JavaScript and TypeScript only
   (Node strips types). It is strong enough for code IMPEX writes for Michael's tasks; it is not a boundary for hostile
   native code. `npm install`, Python or a compiler need the `container` backend.
4. **Backend `container`** (Docker or Podman with a pinned image, `--network=none`, read-only root, caps dropped) is
   described in the capability registry and used only when configured; today neither machine has it, so it says
   "unavailable: no pinned image" instead of pretending.
5. **Capability registry** (`src/workspace/capabilities.ts`): every execution backend states `available`,
   `unavailable`, `unauthorized`, `unsupported` or `failed`, why, and its cost class. A `chargeable` backend is never
   chosen while the budget is $0, whatever the model asks (Test M). The agent's tool output says which backend ran.
6. **Artifacts are real files with receipts**: `workspace_deliver` validates a file by type (xlsx/docx/pptx zip parts
   and XML, PDF header/xref/trailer, JSON parse, CSV column count, HTML, ZIP), copies it to the artifact store with its
   owner tenant, size, sha256 and validation result, and returns a `/v1/artifacts/<id>` download (now binary-capable)
   plus a local path the chat channels can attach. Generators without new dependencies: xlsx (existing `writeXlsx`),
   docx (existing `toDocx`), pptx (new), pdf (new minimal text PDF writer, so the server can make PDFs without Chrome),
   zip (existing `zip`). Archive extraction refuses absolute paths, `..`, links and oversize expansion.
7. **Browser sessions per workspace** (`src/workspace/browser.ts`): headless Chrome over the DevTools protocol with the
   existing `Cdp` client, a profile in the workspace folder but outside `files/` (never Michael's profile, never
   another tenant's, never readable by sandboxed code), started on first use, closed when idle, a global limit on live
   browsers (oldest closed first). All traffic is forced through an egress proxy on 127.0.0.1
   (`src/workspace/egress.ts`, loopback included via `--proxy-bypass-list=<-loopback>`, WebRTC limited to proxied
   UDP) that resolves every host itself and connects to the address it checked: loopback, private, link-local
   (cloud metadata), CGNAT and multicast addresses are refused, also when a public name resolves to one (DNS
   rebinding) and also for requests made by page JavaScript. A workspace may allow only its own local preview port.
   On the server it can chain to the outbound allowlist proxy (`IMPEX_WORKSPACE_PROXY`). Pages are read as a compact
   snapshot with refs kept in an isolated JavaScript world the page cannot touch; clicks are real mouse events at the
   element's centre after checking nothing covers it. A human-only guard refuses typing into password, one-time-code
   and card fields and touching robot checks. Downloads land in the workspace's `downloads/` (quota-checked, marked
   untrusted). Tools `web_go` / `web_read` (read-only, untrusted output) and `web_act` (reversible, not contained:
   it follows ADR-0087; a control the page names Send/Buy/Delete/… or an upload is consequential) in group `web`.
8. **Conversations and tasks**: the tools are one group (`workspace`, loaded by intent words). `workspace_open` resumes
   by id or by words ("continue building the website"): one match resumes it, several matches return the list and
   nothing is guessed. Progress entries are the durable state a restart resumes from; "verified" needs evidence
   (a passing sandbox run or a validated artifact) recorded by the tool, not by the model.
9. **Reuse, not duplicates**: the agent loop, governor, router, task journal and scheduler stay as they are; the
   reliability thread's engine and the Business OS (`src/business-os`) are consumed, not rebuilt.

## Consequences
- IMPEX can build, run and test JavaScript/TypeScript projects without host access and without asking, because the
  sandbox makes those runs reversible; anything outside the sandbox still goes through the existing governor.
- No new runtime dependency. No paid infrastructure. Docker remains optional.
- Server reality: 1 GB RAM, so at most one live workspace browser there (`IMPEX_WORKSPACE_BROWSERS`, default 1 on Linux
  without a display, 2 elsewhere) and small run limits by default.

## Implementation notes (2026-12-02)
- `workspace_deliver` is `contained`: the file becomes a private download (served as an attachment with `nosniff`),
  nothing leaves the computer, so handing over a report after browsing does not ask.
- Parallel workers claim files with `workspace_claim` and pass their worker name to write/edit/move; a claimed file
  cannot be written by anyone else, the lead included, until released. Runs queue per tenant (1) and globally (2).
- Each connection (ADR-0092) is a `connector` capability with its real state, read fresh on every look.
- Every capability has a test; see `docs/superpowers/plans/2026-12-02-universal-workspace.md` for the A–M map.
