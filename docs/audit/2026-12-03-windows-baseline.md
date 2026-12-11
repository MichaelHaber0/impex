# Windows baseline (E-06, task Q1), 2026-12-03

First `npm run check` on Windows, by `.github/workflows/windows.yml` on GitHub's `windows-latest` runner, Node 24, for
PR #45 at commit `1d15c50` (run https://github.com/MichaelHaber0/impex/actions/runs/47104410559).

## Result
- 1672 tests: 1666 pass, 1 fail, 5 skipped. The evaluations did not run (the test step stopped the job).
- The one failure was a new test of PR #45 (`public-passwords.test.ts`): its ordering bound was too tight. It said the
  owner's hash finishes third at the latest; on Windows the stranger that started on the other freed slot finished
  first, so the owner came fourth, which the design allows. The bound was corrected (3 finish before it, at most) and
  re-run; it is not a Windows defect.

## The six Windows-only tests (skipped on Linux): all ran and passed
| Test | File |
|-|-|
| Windows: a bare command resolves to its .cmd shim (npx) | `test/unit/handy.test.ts` |
| in the app: coding requests load the code tools and the engineering prompt | `test/unit/coding.test.ts` |
| without self-improvement the code tools leave IMPEX's own source alone | `test/unit/coding.test.ts` |
| arguments reach the server intact through a .cmd shim (like npx) | `test/unit/mcp.test.ts` |
| the real PowerShell keeps accents and returns readable errors | `test/unit/pc.test.ts` |
| Windows: the real account sealer round-trips a key and hides it | `test/unit/vault-sync.test.ts` |

The sealer test took 66 s: its first PowerShell start timed out at 45 s and the one retry (E-34) succeeded. It passes,
but a cold start on a busy machine can exceed 45 s; worth watching.

## Skipped on Windows (5, each Linux- or POSIX-only by design)
- as root there is no fence (Linux as root only)
- kernel: a disguised command cannot read keys... (needs Linux with Landlock)
- the UI check's Chrome gets no IMPEX keys or tokens (a shebang script stands in for Chrome)
- runProcess: a timeout kills the whole process group... (process groups are POSIX)
- runProcess: cancelling settles at once too (POSIX)

So every test now runs on at least one platform in CI; the Linux-only ones run in `check.yml`, apart from the
root-only fence test (CI does not run as root).
