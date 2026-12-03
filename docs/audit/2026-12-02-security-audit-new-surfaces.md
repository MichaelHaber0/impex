# Security audit: new surfaces on main (2026-12-02)

Scope: everything merged up to PR #11 (`582a804`): the model broker for public AI (ADR-0100), the multi-tenant public
platform (ADR-0096, `src/public/`), the command fence (`src/shell/`, ADR-0091), goals on the cloud server (ADR-0100),
the Telegram standby (F-6), and the Codex/CI set-up (`scripts/codex-setup.sh`, PR #12's workflow).
Looked for: credential exposure, tenant isolation breaks, fence bypasses, SSRF, injection through pages and emails,
and spend leaks. Method: code read end to end, attacks reproduced with throwaway scripts, kernel fence tests run as an
ordinary user (Landlock active), then a regression test for every fix.

## Fixed in this change (each with a test that fails before the fix)

| # | Severity | Where | What was wrong | Fix |
|---|---|---|---|---|
| 1 | High | `src/shell/fence.ts`, `fence.py` | Every fenced process (any shell, `process_start`, a cloned repo's install script) could connect to port 9333, the debugging port of IMPEX's own Chrome whose profile holds Michael's sign-ins (dump cookies, open `file://` pages). Binding was not fenced at all, so a fenced process could also listen on 9333 or 7700 before Chrome or the API started and stand in for them. | Landlock now handles `BIND_TCP`: listening only on port 0 and the development ranges. 9333 left the default spec; only IMPEX's Chrome may listen there (`FenceExtra.bind`) and only the browser connector pointed at it may connect (`--cdp-endpoint` port, `FenceExtra.ports`). Kernel test: bind 9333 and the API port refused, bind 0 and 3999 still work. |
| 2 | Medium | `src/shell/fence.ts` | Fenced processes could make symbolic links in `/tmp`, `/var/tmp`, `/dev/shm`. A background loop swapping `/tmp/x` between a file and a link to `.env` races IMPEX's own path check (`read_code /tmp/x`: checked as a file, opened as the link). | Shared temporary folders take no links from a fenced process (`nolinks`). A browser keeps links in the folders it is given (`browserNeeds`, ui-check's profile), because Chrome's profile lock is a link. Kernel test: `ln -s data/vault.json /tmp/...` refused. |
| 3 | Medium | `src/shell/hidden.ts` | `hiddenInput` skipped what it could not check: a path value over 1,000 characters or with a line break, an input nested deeper than 5. `data_table` join `file: "./" x 500 + "../data/model-keys.json"` read the keys file's first line without a prompt. | Fails closed: a path-named value up to 4,096 characters is always checked, longer or multi-line ones are refused, and inputs deeper than 24 levels are refused. Ordinary long text under other keys is still text. |
| 4 | Medium | `src/billing/model-broker.ts` | The owner's emergency stop (`POST /v1/stop/all`) stopped model providers only until 00:00 UTC, then public AI resumed by itself; providers keyed after the stop were not covered. | Durable `model_stops` table (`*` for all), like the billing firewall's `billing_stops`; only the owner lifts it. The day-scoped stop stays for a provider's own billing complaint. |
| 5 | Medium ($0) | `src/public/model-gate.ts` `providerPolicies` | A model in the catalog's free list stayed eligible even when the owner's reviewed provider file listed it with a price: the catalog entry came first and won. Both the gate and the broker would call it. | A model the owner's file lists replaces the catalog entry. Broker test: a catalog-free model the file prices is refused "not free" and never reaches the provider. |
| 6 | Medium | `src/public/conversation.ts`, `platform-api.ts` | "Private" applied only to the one message: the next ordinary message sent it to a provider that may train on prompts, as history, as recalled earlier text and through memory. Background tasks dropped the private box silently. | Privacy is kept for the whole account once asked for (`storage.private`, migrated in place); background tasks carry `private`. Test: no request to a training provider contains the private text afterwards. |
| 7 | Medium | `platform-api.ts` `/api/password/reset` | The account was looked up before the wrong-code counter, so 21 wrong codes answered 429 for a registered email and 400 for an unknown one (who is registered). The same per-email counter let anyone lock a stranger out of reset and signup for a day with 20 requests and a made-up cookie. | The per-email wrong-code counter is gone; guessing is bounded by codes instead: 5 tries per code (as before) and at most 10 codes per email per day, taken before the account is looked up. Wrong codes always answer 400. |
| 8 | Medium | `platform-api.ts` `/api/login` | The per-email ceiling (100 failures an hour from all sources) blocked even the right password, so about 11 addresses could keep the owner out indefinitely. | Device cookies (OWASP): a browser that signed in to an email with its password is remembered for 90 days from that sign-in (a rolling expiry, not a rate-limit window) and is not held by the per-email ceiling; new places still are. A made-up device cookie earns nothing. |

## Open (not fixed here; reasons given)

- **Egress from fenced processes (medium): code done, server install pending.** `HTTPS_PROXY` was in every fenced
  child, and the server's allowlist (`deploy/impex-egress.service`) includes `ntfy.sh` and `api.telegram.org`, where
  anyone can publish, and since PR #12 (`IMPEX_EGRESS_PUBLIC=1`) any public web host. Follow-up: `IMPEX_FENCE_PROXY`
  gives what the agent can steer its own proxy (package registries only, `deploy/impex-egress-fence.*`) or none
  (`off`), and takes 3128 out of its ports; connectors and browsers keep IMPEX's own. Takes effect when those units
  are installed on the server (`docs/zero-cost-egress.md`, "Egress for fenced processes"). Residual: a registry where
  anyone can publish, and loopback development ports (the workspace browser's local proxy listens on one).
- **Chrome children got IMPEX's whole environment (low): fixed in the follow-up.** `browser/internal.ts`,
  `workspace/browser.ts` and `http/ui-check.ts` now start Chrome with `childEnv()` (no keys, tokens or `.env` values).
- **Task records kept credentials written into commands (medium): fixed in the follow-up.** `data/tasks.jsonl`
  stored step inputs as given; on the server a `server_shell` step kept an access key and secret written inline.
  Everything written to disk (`redactRecord`: task records, the open-task journal, logs) now also removes a value
  assigned to a name ending in key, secret, token, password or credential (`X_SECRET=...`, `"apiKey":"..."`,
  `?api_key=...`), the same as a command-line flag, AWS key ids, `user:password@` in URLs and a generated-looking
  token named in words. Records written before the fix still hold what they held: the owner can delete the old line.
- **In-process tools follow links after the check (low after fix 2).** Fix 2 removes the fenced way to plant a link
  in shared folders; checking the opened file (`/proc/self/fd`) would close the class for good.
- **Email allowance and hash queue can be exhausted (low, no spend).** `/api/register` with fresh emails uses the
  daily Brevo allowance (the firewall refuses before any charge, so $0 holds), and `exclusive()` in the broker drops a
  code requested while another is being sent. Parallel registrations from many /64s can keep the password-hash queue
  full. Fix: a global daily send cap with signup closed cleanly, a queue instead of a drop, and reserved hash slots for
  sources without failures.
- **The code slot (low).** An unexpired code held by another browser is never replaced, so an attacker can hold the
  slot (now at most 10 times a day per email). Fix: one code per (email, browser).
- **Landlock beyond ABI 4 (low).** `IOCTL_DEV` (ABI 5) and signal/abstract-socket scopes (ABI 6) are not handled;
  `RestrictAddressFamilies` and the systemd drop-ins cover the practical cases. UDP is not fenced by Landlock and is
  covered only by `PrivateNetwork`.
- **Supply chain (low).** `impex.mcp.json` runs `@playwright/mcp@latest` unpinned; the setup script checks the Node
  tarball against a checksum file from the same host (no signature).

## Checked and sound

- Model broker: strict request shape, fixed base URLs, keys never leave it, $0 and terms re-checked against its own
  root-owned file on every call, per-provider pool in SQLite, raw provider answers never returned.
- Public platform: every query bound to the session's account (foreign ids answer not found); HMAC search terms per
  account; cascading delete leaves nothing; 256-bit sessions stored hashed, 7-day expiry, `__Host-` SameSite=Strict
  cookies plus an exact `Origin` check on every POST; AES-256-GCM with a fresh IV and the account and row as AAD;
  scrypt with a dummy hash for unknown emails; admin answers counts only; backups encrypted.
- Cloud goals: the job text travels on stdin only; the SSH command is fixed (`machine | task | goal`) and the remote
  folder is validated; a goal runs `unattended` on the server, so it sets no standing rule and carries no owner words.
- Telegram standby: a reliability change; the chat allow-list is untouched.
- CI (PR #12's workflow): `pull_request` (not `_target`), `permissions: contents: read`, no secrets, GitHub's own
  actions.
- Fence: an ABI below 4 refuses to run (no silent unfenced fallback); the fence is proven with a canary at start;
  `/proc/$PPID/environ` is denied; commands are argv arrays; children get a minimal environment.
