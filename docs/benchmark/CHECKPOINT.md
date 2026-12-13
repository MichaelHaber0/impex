# Engineering checkpoint: benchmark and inventory thread

Read this first when resuming. Updated 2026-12-13 against main a1ed6ad, branch `claude/project-thread-d0fdcm` (draft PR).

## State
- Done and committed: benchmark runner and 12 categories (`evals/benchmark/`), 155 native cases, adapters for 7 existing suites,
  live case definitions (33), baseline JSON (`docs/benchmark/results/baseline-2026-12-13.json`), methodology, inventory, research,
  gates, results, ADR-0190, issues E-400..E-419, CLAUDE.md pointer.
- Measured at a1ed6ad: `npm run check` green (2,543 tests, 6 skipped Windows-only, 7 evals); coverage src 95.0 % lines, 84.5 % branches;
  `npm audit --omit=dev` 0; booted `serve.ts`: health 200, 401 without token, one real answer at $0.
- Live baseline (everyday 15 of 20, playbooks 2 of 8, weighted 90.8): `RESULTS.md`, record `live-results.json` for commit ff74bb9.

## Open, in order
1. The 13 failing native cases are product defects owned by other threads (E-400..E-412): security (E-400, E-403 are P1),
   tools (E-401, E-402), reliability (E-404, E-408, E-410, E-411), planning/memory (E-405, E-406), small ones.
2. Gates not met: security tests 100 %, critical branch coverage 90 % (E-417), tool success 99 %, category scores at 90 (see `GATES.md`).
3. Not built and not measured: soak test, load test beyond one box, pass^k repeats of live jobs, Windows CI, a request dump that
   explains the 12 K-token first call (E-419).
4. Re-run after other threads merge: `npm run benchmark -- --label after-<topic> --write`, then compare to the baseline by case id.

## How to continue
`PATH=$HOME/.local/node24/bin:$PATH bash scripts/codex-setup.sh`, then `npm run benchmark`. Live: `npm run eval:everyday:live -- --report`
with `env -i` and only the proxy variables (`NODE_USE_ENV_PROXY=1`, `HTTPS_PROXY`, `NODE_EXTRA_CA_CERTS`) in a container; never `--host`;
`TMPDIR` outside `/tmp`. Record results in `docs/benchmark/live-results.json` (see README).
