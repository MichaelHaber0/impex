---
name: impex-verify
description: Verify an IMPEX change end to end (typecheck, tests, evals, fuzz, real-server probe) and report honestly what is mocked and what is live.
---
# Verify an IMPEX change

1. `export PATH=/opt/node24/bin:$PATH` (Node 24 is required; 22 cancels tests). `npm ci` if `node_modules` is missing.
2. Re-run only what failed while fixing; run the whole `npm run check` once before saying done (about 7 minutes).
3. `npm run qa:fuzz` (add `QA_FUZZ_SEED=<n> QA_FUZZ_N=1500` for a wider run) and `npm run qa:probe`.
4. A defect: reproduce, write the test, see it fail, fix the root cause, see it pass. Add an `ISSUES.md` row (next free id).
5. Report with the command and its output. Say which results are mocked (`FakeProvider`, stub `fetch`) and which are live;
   never mark a capability verified from a mock. Never merge or deploy without the owner's word.
Details and results: `docs/qa.md`, `IMPEX_QA_REPORT.md`.
