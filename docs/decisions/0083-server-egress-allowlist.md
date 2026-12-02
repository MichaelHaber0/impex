# 0083: Server egress allowlist (applied 2026-12-02)

Date: 2026-12-02. Status: applied 2026-12-02 00:15 UTC (the owner said "run with it" and the cloud-move wait was dropped).

## What was installed on the server

- `/usr/local/libexec/impex-egress-proxy.js`: allowlist CONNECT proxy (port 443, named hosts only, refuses private addresses), run by `impex-egress.service` as user `impex-egress-proxy`, socket `/run/impex-egress.sock` from `impex-egress.socket` (group `impex-egress`).
- `impex-egress-relay.service`: joins the impex namespace, listens on `127.0.0.1:3128`, forwards to the proxy socket.
- `/etc/systemd/system/impex.service.d/96-egress.conf`: `HTTPS_PROXY`, `NODE_USE_ENV_PROXY=1`, `IMPEX_OLLAMA_ONLY=0`, `IMPEX_DISCOVER=on`.
- Backup of all `impex*` units: `/home/ubuntu/impex-backups-egress/units-20261202T001324Z.tgz`.
- Rollback: `systemctl disable --now impex-egress.socket impex-egress-relay`, delete `96-egress.conf` and the three new unit files, `daemon-reload`, restart `impex`.
- Do not name the group the same as a DynamicUser service: `impex-egress.service` first failed with status 217/USER for that reason.

## Verified

Model call (Groq and Gemini, cost $0), Telegram send, a scheduled reminder fired on the server and was delivered to the inbox, `api.twilio.com` and direct internet refused.

## Known leftovers

Web push to browsers fails (arbitrary endpoints are not allowlisted, by design). Hugging Face is blocked. The PC and the server both poll Telegram with one bot token, causing `telegram_conflict` every minute.

## Finding (read-only check of the Oracle server, 2026-12-02)

- The private `impex` service runs with `PrivateNetwork=yes` (`/etc/systemd/system/impex.service.d/90-zero-cost.conf`, see `docs/zero-cost-egress.md`). It has loopback only.
- Result: no model calls since 2026-11-29, Telegram `getUpdates` failing about 17,000 times a day since 2026-11-30, Gmail sign-in failing every cycle, sales reply step failing, and every notify channel (Telegram, ntfy, web push) failing on 2026-12-01.
- The scheduler still fires reminders (30 so far, the last on 2026-11-30), but delivery fails. The server's schedule file is empty today.
- Free-only operation is confirmed on the PC: the last 3,000 model calls all cost $0.

## Decision: option A

Allow outbound traffic only to an allowlist, through the existing free broker or an allowlist proxy:

- the free model providers IMPEX uses (Gemini, NVIDIA, Groq, OpenRouter, OVH, Cerebras, Mistral),
- Telegram (`api.telegram.org`),
- Gmail and Google OAuth,
- ntfy.

Everything else stays blocked, and the loopback-only namespace stays for tools, browsers, MCP children and sub-processes. No paid provider is on the list (`IMPEX_DAILY_BUDGET_USD=0` stays).

## When

Originally planned for the cloud move, after the bug fixes. Applied early instead (2026-12-02 00:15 UTC, see Status): the
owner said "run with it". The bug-fix release (`release/2026-12-02`) still has to be deployed to the server; the
acceptance checks below are run again after that deploy.

## Acceptance checks (after the release is deployed)

- A model call, a Telegram message both ways, a Gmail read and an ntfy push succeed from inside the service.
- A request to any host outside the list fails from inside the service and from a child process.
- A reminder scheduled a few minutes ahead fires and is delivered while the PC is off.
- `impex-network-check` is updated to test the allowlist, not only loopback.
