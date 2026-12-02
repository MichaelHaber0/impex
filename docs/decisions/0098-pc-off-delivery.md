# 0098: A reminder reaches the phone while the PC is off

Date: 2026-12-02. Status: deployed to the server 19:21 UTC. Verified there: a test reminder fired and the proxy
allowed web.push.apple.com, fcm.googleapis.com and ntfy.sh with no push failure logged. Backup and rollback.sh:
`~/impex-backups/pre-pcoff-20261202T191859Z/`.

## Context

The server already owns the schedule, so reminders fire with the PC off. They did not reach Michael:

- The runner pushed only through web push. The egress allowlist (ADR-0083) did not name any push service: the
  server's proxy log showed 20 refusals of `web.push.apple.com` and 8 of `fcm.googleapis.com` in 12 hours.
- ntfy (allowlisted and configured) was never used for scheduled messages.
- Telegram is deliberately not used for reminders (Michael, 2026-11-26).

So a reminder landed only in the app's inbox.

## Decision

- The runner sends every scheduled message through the notifier (web push, ntfy, any other push channel), skipping
  what the interface already handles (`covers`). Email and SMS only when no push got through. Nothing delivered:
  `schedule_not_on_phone` in the log. The chat-window-only runner no longer pushes twice.
- Web push with no subscribed device is a failure, not a delivery.
- The allowlist gains `web.push.apple.com`, `fcm.googleapis.com` and `updates.push.services.mozilla.com`. Payloads
  are encrypted for the subscribed browser (RFC 8291). Windows push hosts are per-region subdomains; none is
  subscribed, so none is listed.
- The server's egress proxy, relay and units are now in `deploy/`; `test/unit/pc-off.test.ts` simulates the
  server's network from that allowlist.

## How it was applied on the server

1. Back up `~/impex` and `/etc/systemd/system/impex-egress.service`.
2. Copy `git archive` of the commit into `~/impex`.
3. Install `deploy/impex-egress.service` to `/etc/systemd/system/`, `systemctl daemon-reload`,
   `systemctl restart impex-egress.socket impex impex-egress-relay`.
4. Check: schedule a reminder two minutes ahead with the PC off; the proxy log shows `allow web.push.apple.com`.
5. Rollback: restore both backups, `daemon-reload`, restart.

## Still PC-bound

- Background goals created on the PC run only on the PC (`data/goals.json` is not moved to the server). None was
  active on 2026-12-02.
- The PC's self-improvement routine stays on the PC by design.
- A server task cannot call `pc_do` unattended while the server is fenced (ADR-0091), and nothing can wake a PC
  that is off.
