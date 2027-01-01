# ADR-0525: A Linux-style command line is run as the PowerShell it means

Date: 2026-12-31. Status: accepted and built; real Windows PowerShell 5.1 on GitHub's Windows machine, the owner's PC not yet
(E-2920). Extends ADR-0094 (what a step did is taken from facts) and the exit-code question of E-1549 (`src/shared/exit-codes.ts`).

## Context
The owner asked (2026-12-31) to improve every aspect of IMPEX. This part is how well it finishes work on its own, and the
instruction was: measure with real jobs first, improve what matters most, measure again.

The records of the owner's PC (`data/tasks.jsonl`, 782 jobs) hold 1,545 commands that IMPEX ran with `run_command` and `shell`.
404 failed (26%; `shell` 34%, `run_command` 21%). About 125 of the 404, in 31 of the 170 jobs that ran a command, failed for one
reason: the model wrote bash and the PC runs Windows PowerShell 5.1.

| Form | Failed on the PC |
|-|-|
| `a && b`, `a \|\| b` (a parse error in 5.1) | 73 and 36 of the lines that held them |
| `2>/dev/null` | 27 of 33 |
| `\| head -20`, `\| tail -5`, `\| grep x` (no such programs) | 27, 5 and 21 |
| `ls -la` (no such parameter) | 22 of 29 |
| `find . -name "*.ts"` (Windows' `find` is another program) | 21 of 23 |
| `curl -s -H ...` (`curl` is Invoke-WebRequest there) | 10 of 11 |

Both tools already say "This is Windows PowerShell 5.1, not bash: no head, tail, grep, ls -la, find or &&". Models write bash
anyway. Each such failure costs a model call or more, and often leaves a failed step in the record that the evidence check then
holds against the job.

## Decision
1. **`src/shell/for-powershell.ts` rewrites a command line before it runs, on Windows only**, in `run_command` (`pc.ts`) and
   `shell` (`code.ts`). Not for IMPEX's own scripts, which are PowerShell already.
2. **Only what cannot work is rewritten.** Every form above is a parse error, a missing program or a parameter that does not
   exist in Windows PowerShell 5.1. `ls -l src`, `ls -R`, `ls -h`,
   `curl https://...` and `curl -Uri ...` are PowerShell's own and stay. One exception is said in the code: `mkdir -p x` works
   in PowerShell until the folder exists; it becomes `New-Item -Force`, which is what `-p` means.
3. **The line is read as PowerShell reads it** (quotes, backticks, comments, brackets, `$( )`). What stands inside a quote is
   never touched: `ssh host "cd /srv && ls -la | head -5"` is the commonest line on the PC and runs on the other machine.
4. **When in doubt, nothing.** An unclosed quote, a here-string, a chain inside a block (`if (...) { a && b }`), an option the
   reader does not know (`grep -c`, `find -exec`, `tail -f`), a pattern bash would fill in (`"$name"`): the line goes out as it
   was written and fails as before.
5. **A program that is there is used.** With Git for Windows on the PATH, `head`, `tail`, `grep`, `wc` and `which` exist and are
   left alone; without `curl.exe` nothing is handed to it.
6. **Chains keep bash's meaning.** Each part runs or not by how the chain stands, left to right; a part passed when its program
   ended with 0, or, where it ran none, when PowerShell says so (`$?`). A program that wrote to stderr and ended with 0 has
   passed (5.1 says otherwise). A chain that failed ends the script with code 1.
   Behind a pipe into `grep` the hits decide, as in bash: `npm test | grep FAIL || npm run deploy`.
7. **Nothing that deletes gets a new meaning.** `rm -rf build` is no PowerShell and fails on Windows today. It still does.
8. **The guards judge what the model wrote.** `runGuarded`, `commandIsThirdParty`, the governor and the step record see the
   original line. The rewrite adds no ability: every result could have been written as PowerShell in the first place.
9. **A failure says what ran.** Behind a failed rewritten line stands one note with the script as it was run, so the model
   reads the error against the right text. A line that worked says nothing more than before.
10. **A line that was refused as a whole runs only when each of its parts says the same in both shells** (review of PR 515).
   PowerShell 5.1 reads a script to its end before it starts, so one `&&` kept everything in the line from running, the
   statements before and behind the chain too. Brought to life part by part, 43 of 44 tried lines did something bash does not:
   `test -f .env || cp .env.example .env` wrote over the file (no `test` on Windows), `OUT=dist` left `$OUT` empty for the
   delete behind it, `{ echo failed; exit 1; }` was printed and the deploy followed, `diff a b && rm b` always deleted, `>>`
   put UTF-16 behind UTF-8 text. `same` looks at every statement of such a line: a command Windows lacks or has under the same
   name with another meaning, an option or a number of things PowerShell's command does not take (`cp -rf`, `cat a b`), an
   unset variable, a group, `$( )`, a file written by `>`, quotes behind `\`, and, where another part hangs on it, what passes
   either way (`ls *.zip`, `Test-Path`, a folder copied without `-r`). One of them, and the line stays refused, as before.

## Consequences
- A model that writes bash on the PC gets its result at the first try for the forms above.
- Not covered, and still failing as before: heredocs (`cat <<EOF`), `VAR=x command`, a chain broken over two lines, `rm -rf`,
  a line that writes into a file behind a chain or a rewritten command, `curl ... | bash`, `sed`, `awk`, `xargs`, nested `node -e` quoting, timeouts and wrong paths (the other 280 failures, which are not syntax).
- Outside a chain `grep` finds lines as `Select-String` does: with no match the step passes with no output, where bash ends with 1.
- `rm *.tmp && npm test` goes on when nothing matched, where bash stops: nothing is lost by it.
  `find` prints full paths, not relative ones.
- A `grep` over several files prints text, "path from here:line number:line". As an object PowerShell would lay each hit out
  for a window 120 wide and break a longer line in two.
- A line that always failed in PowerShell 5.1 and runs now is judged as before: the guards and the governor read the line as the
  model wrote it, as they do on Linux and the Mac. The translation gives no ability those platforms lack.
- Timeouts were a cause of their own (59 on the PC, 38 at the default limit): E-2927, `src/shell/time-limit.ts`.

## Verification
`test/unit/for-powershell.test.ts`: the rewrites as text on every platform (made-up lines; valid PowerShell, quoted text and
unreadable lines unchanged), both tools with a stand-in shell, and two tests that run chains, pipes, listings and searches in the real Windows PowerShell 5.1
(`windows.yml`, GitHub's Windows machine; skipped elsewhere).
