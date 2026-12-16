# ADR-0261: Machine-readable capability inventory

2026-12-13. Status proposed. Master directive section 28.

## Decision
`docs/capabilities.json` lists what IMPEX can do in five classes: `fully-tested` (a mocked check passes AND it was seen working for
real, with a dated `liveEvidence`), `partially-verified` (code and mocked checks, live proof missing or failing; `gaps` says which),
`experimental` (off by default or unproven), `blocked` (`blockedOn` names the owner decision or credential), `planned` (not built: no
paths, no checks, an owner). Each entry names its source paths, its checks (benchmark case ids, offline suites, unit tests, live case
ids) and the open `E-` issues that limit it. `test/unit/acceptance.test.ts` fails when a path, check or issue no longer exists, or
when an entry claims more than its fields support (fully-tested without live evidence, planned with code), so the file cannot go
stale silently. The pull request that changes a capability edits its entry. It complements `docs/capabilities.md` (area-by-area
description) and `docs/benchmark/INVENTORY.md` (dated prose verdict of 2026-12-13, now superseded for status).

## Limits
The file is current as of main a00bf0a; `liveEvidence` is cited, not re-run. A class is a claim about evidence, not about quality.
