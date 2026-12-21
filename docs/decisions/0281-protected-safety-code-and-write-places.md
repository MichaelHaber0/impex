# ADR-0281: No tool changes IMPEX's safety code or permission state; documents are saved only where documents belong

Status: accepted (2026-12-16). Closes E-441, E-445, E-446, E-326. Widens ADR-0091 (protected controls).

## Context
ADR-0091 kept the code tools (`edit_code`, `write_code`) off a short list of controls: the governor, the standing rules and
five business policy files. Every other writing path ignored it. Reproduced on main febbc70 (2026-12-16): `write_file`
rewrote `src/governor.ts`; `write_code` rewrote `governor-refusals.ts` and `trust.ts`; `shell` ran `echo x >
src/governor.ts`; `write_document` wrote `src/public/index.html` inside IMPEX; `transcribe_audio` saved a transcript to any
path; `find -exec`, `awk system()`, `sed e`, `tar --to-command`, `xargs` and `timeout` counted as local programs, so what they
ran never tainted the task; and any folder named `tmp` or `temp` made a project third-party, so its edits asked (E-326).
At `IMPEX_AUTONOMY=full` a consequential write does not ask, so an injected or mistaken step could weaken the governor, lift
the emergency stop (`data/halt.json`), grant itself standing authorizations, or set `IMPEX_AUTONOMY=full` and
`IMPEX_PAID_SERVICES` in `.env`.

## Decision
One list and one check, `src/tools/builtin/protected.ts`, used by every writing path:
- `SAFETY_CODE`: the governor and its refusals, standing rules and authorizations, PC scopes, the business policy engine,
  the tool registry (paid-call refusal), the injection guard and exfiltration checks, the fence and checked opens, secrets,
  the logger, the egress proxy, the $0 rule and the settings table (defaults such as `IMPEX_AUTONOMY=ask`), the code and
  PC tools, and the check itself. Matched by path and by where a link really leads, case-insensitive.
- Permission state: `.env` (not `.env.example`) and, in the data folder, `authorizations`, `directives`,
  `directives-held`, `alert-mutes`, `pc-control`, `playbook-go-aheads`, `playbook-go-ahead-counts`, `halt`, `settings`
  and `hooks` (`.json`).
- File tools (`write_file`, `edit_code`, `write_code`) refuse both, and `write_file` also refuses the rest of IMPEX's
  own state (data folder, `.git`, `node_modules`), as the code tools already did.
- Commands (`shell`, `run_command`, `server_shell`, the `git` tool): a command that names a protected file and is not a
  plain read (`cat`, `grep`, `sed` without `-i`, `git diff`/`log`/`show`, `Get-Content`...) or that redirects into one is
  refused before it runs. Words are resolved against the command's folder and its own `cd`/`pushd`/`Set-Location`.
  A nested command (`bash -c "..."`, `powershell -Command "..."`) is judged the same way, inline interpreter code that
  names a protected file is a write, readers that write (`sort -o`, `uniq IN OUT`, `git diff --output`) are writes, and the
  data folder itself cannot be removed or renamed (E-1181).
- Backstop: the safety code is copied just before a command runs; whatever changed or went missing is put back after it,
  files that appeared in a protected folder are removed, and the step fails with the list. Running code keeps the
  modules it loaded at start, so a change is undone before any restart could load it. Permission state is not in the
  backstop: IMPEX writes those files itself while a command runs, so they cannot be put back blindly.
- `write_document`, `data_table` (save and chart) and `transcribe_audio` (`save_as`, now `.txt` or `.md` only) save in
  IMPEX's workspace or the user's own Desktop, Documents or Downloads, never inside IMPEX's folder or data; replacing an
  existing file outside the workspace is consequential. Reading input files is unchanged.
- `trust.ts`: `find -exec/-execdir/-ok/-okdir`, `xargs` and `timeout` are judged by the command they run; `awk` with
  `system()`, a pipe or `getline` from a command, `sed` with the `e` command or `s///e`, `tar` with `--to-command`,
  `-I`/`--use-compress-program`, `--checkpoint-action`, `-F`/info scripts or a `host:file` archive, and `zip -TT` taint.
  A script given with `-f` that cannot be read taints. `{}` and `\;` stay words of their command.
- Temporary folders (E-326): only the system's own (`/tmp`, `/var/tmp`, macOS `/var/folders`, `/dev/shm`, `os.tmpdir()`,
  `%LOCALAPPDATA%\Temp`, `C:\Windows\Temp`) count as where others' text lands; a project folder merely named `tmp` does
  not. IMPEX's own folder and workspace (`setOwnPlaces`, set at start) are never third-party because of their parents'
  names; inside them `node_modules`, `downloads`, `.git` and cloned repositories still are.

## Consequences
- IMPEX can no longer improve its own safety code, the code tools or the settings table; it says what it would change
  and Michael changes it. Ordinary source files stay editable (self-improvement, ADR-0065).
- A `git pull`, checkout or merge that IMPEX runs in its own checkout and that changes safety code is undone and fails.
  Updating IMPEX goes through the owner's deploy, as before.
- A command that only names a protected file to read it still runs; one that writes elsewhere while naming a protected
  file (`grep x src/governor.ts | tee out.txt` is fine, `sed -i ... src/governor.ts` is not) may be refused: use `read_code`.

## Limits
- The backstop cannot tell IMPEX's command from somebody else's change made meanwhile: an update of the checkout (a deploy)
  while a command runs has its safety files put back to the old version. Stop IMPEX before updating its folder.
- A detached process that writes after the command returned is not seen by the backstop.
- Permission state is checked by name only; a command that writes `.env` without naming it (a script) is not caught.
- `make`, `cmake` and `ninja` still count as local although their recipes run commands (E-912).
- Matching by name in a command is not a parser: a path assembled from variables is caught only by the backstop.
