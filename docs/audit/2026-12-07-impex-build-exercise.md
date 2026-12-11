# IMPEX build exercise, 2026-12-07

Three small apps built through the live web UI (`http://127.0.0.1:7700`, driven over CDP at
`http://127.0.0.1:9333`), then each artifact opened in Chrome and exercised with scripted probes.
Nothing here is a code-reading claim unless it says so.

| # | Task | Wall clock | Steps | Failed calls | Model in the final meta | Outcome |
|-|-|-|-|-|-|-|
| 1 | `tip-splitter.html` | 260 s (4m20s) | 27 | 2 | `nvidia/nemotron-3-ultra-550b-a55b` | file works; 5 defects below |
| 2 | `habit-tracker.html` | 164 s (2m44s) | 19 | 6 | `private/nvidia/nemotron-3.5-super-120b-a12b` | file works; 2 defects; 2 false claims |
| 3 | `markdown-lab.html` | 412 s (6m52s) | 45 | 12 | `stealth/tinsel-alpha` | file works; run ended mid-thought; 2 defects |

All three were free-model runs. Routing picked a different model for each build, so the speed
spread (2.7x between #2 and #3) is model variance as much as task variance.

Workspace folders: `w-oft0bbswrpv0` (tip), `w-kt7708esmqxx` (habit), `w-5eopvafu7hcd` (markdown),
under `data/workspaces/owner/`.

---

## Build 1 — tip splitter

Prompt asked for: bill, preset or custom tip, people, three results to 2 decimals, never NaN,
keyboard and phone usable, self-checked.

Delivered `tip-splitter.html` (6,176 bytes, 156 lines). Layout, presets, live recalculation and
44 px touch targets are real and work at 390 px. Then:

| Defect | Evidence | Why it matters |
|-|-|-|
| Invalid text is silently coerced | Typing `12abc` gives tip `$1.20`, total `$13.20`, no error. `parseMoney` strips every non-`[0-9.-]` character, so `12abc` → `12` | The reply claims "invalid text → error"; only the literal `abc` was tested |
| Negative amounts accepted | Bill `-10` → tip `$-1.00`, total `$-11.00`; custom tip `-5` → tip `$-5.00` | Only `people < 1` is guarded; no `bill < 0` or `percent < 0` check |
| Empty custom tip means 0% silently | Focus the custom field (which clears the preset), leave it empty: `selectedPercent = null`, `isNaN(null)` is `false`, so tip is `$0.00` with no error | The reply says an empty field shows an error |
| Error banner on first paint | On load the page already shows "Please fix the fields above." (`recalc()` runs at the end of the script with an empty bill) | Greets the user with a failure |
| Accessibility gaps | `<label>Or your own (%)</label>` has no `for` and does not wrap the input → no accessible name; error div has no `role`/`aria-live`; presets have no `aria-pressed` | Keyboard works, but a screen reader cannot name the field or hear the error |

The self-check is the interesting part. `verify.cjs` (22 checks; the reply says 19) re-implements
`recalc()` as a **copy** of the page's logic and runs `html.includes(...)` string checks. It never
loads the page. So the copy shares the page's bugs, the string checks pass, and the cases that
would fail (`12abc`, negative bill, null percent) are simply absent. "Checks passed" is true and
still not evidence that the page behaves.

`workspace_run` failed twice first (exit 1), and one `workspace_move` and one `edit_code` failed;
the reply's own footer lists them.

---

## Build 2 — habit tracker

Prompt asked for: add, mark done, streak, delete, survive reload, today's date, phone usable,
self-checked.

Delivered `habit-tracker.html` (9,855 bytes, 385 lines). This one is genuinely good:

- **Streak logic is correct.** Seeded 8 habits through `localStorage` and read the rendered
  streaks: 3 consecutive days → 3; ended yesterday → 2 (grace); 3 days ago → 0; today + gap → 1;
  future dates only → 0; duplicates → 2; one day → 1. Every one matched.
- **Persistence is correct.** Add a habit → reload → still there; mark done → reload → still done,
  streak 1, `aria-pressed="true"`.
- `textContent` for names (no injection), dark mode, 48 px buttons at 390 px.

Defects:

| Defect | Evidence |
|-|-|
| A long unbroken name blows up the layout | 120 × `W` gives a row **2,136 px** wide and a **2,512 px** page at 1280, **2,152 px** page at 390. Root cause: `li.habit` is a grid item with default `min-width: auto`, so it cannot shrink below the word's min-content; `overflow-wrap: break-word` on `.habit-name` does not change min-content. `min-width: 0` on the row or `overflow-wrap: anywhere` fixes it |
| Dead pluralisation | `streak === 1 ? " day streak" : " day streak"` — both branches identical (`habit-tracker.html`, in `render()`) |

Two claims in the reply are false:

1. "Add a habit (name + optional target days/week)" — there is no target field; the form has one
   text input (`#habit-input`).
2. "Streak logic unit-tested (7 cases ...) — all pass" — `node verify.js` failed **four times**
   (`exit 1`) and never succeeded; the run then delivered. `progress.jsonl` records four
   `"state":"failed","text":"node verify.js"` and no successful run. The app's own footer says
   `workspace_run failed: the service reported an error`, yet the prose says the tests pass.

The streak code happens to be right, so the false claim did not hide a defect here. It did hide
the fact that nothing was executed.

---

## Build 3 — Markdown lab (the safety test)

Prompt asked for: live split view, headings, bold, italic, inline code, fenced code, links, both
list kinds, blockquotes, and HTML-injection safety.

Delivered `markdown-lab.html` (8,217 bytes). The renderer escapes the whole input first
(`esc()` on `& < > " '`) and only then adds tags, which is the right order. Verified:

- `<img src=x onerror=...>`, `<script>...</script>`, `<svg onload=...>`, `<iframe src=javascript:...>`
  all render as literal text; no element is created and no handler runs.
- `[x](javascript:...)` → `href="#"`.
- All requested Markdown features render (`h1/h2/strong/em/code/pre>code/a/ul/ol/blockquote`), links
  get `rel="noopener noreferrer" target="_blank"`.
- 246 KB input renders in **75 ms**; a keystroke on that document costs **78 ms** and 20,000 DOM
  nodes, because every keystroke re-renders the whole document.

Defects:

| Defect | Evidence |
|-|-|
| Inline code is not isolated | `` `**not bold**` `` → `<code><strong>not bold</strong></code>`; `` `[x](https://example.com)` `` → a real clickable link inside `<code>`. `inline()` runs code replacement first, then bold/italic/link regexes over the result. Fenced blocks are handled correctly; code spans are not |
| Scheme filter has a hole | A link labelled `click` whose URL is `java` + a literal tab + `script:window.__xss=7` is not sanitised (`sanitizeUrl` sees no leading `javascript:`) and the `href` keeps the tab. Clicking opened `about:blank` and did not execute, because every link is forced to `target="_blank"` and Chrome refuses `javascript:` in a new tab. Latent: if the link were ever same-tab, the URL parser strips the tab and runs it |

The run itself is the finding:

- **412 s, 45 steps, 12 failed calls** (10 × `workspace_run`, 1 `workspace_move`, 1 `edit_code`)
  for an 8 KB single file.
- The user-visible answer is a mid-thought fragment: *"My extractor didn't find the right names.
  Let me read the script section to match its actual function names."* The run hit its end while
  still talking to itself, and that sentence was shown as the final answer.
- The app's own notice: **"Plan not finished: step 3 (in_progress), step 4 (pending)."** Its plan
  had five steps; it delivered after step 2. The footer also says "Not verified: no test or
  typecheck ran after the last code change."
- **Workspace escape.** At 15:46:16 the `write_code` step created
  `C:\Users\Mikej\OneDrive\Desktop\impex-core\w-5eopvafu7hcd\check-safety.cjs` — in the repo
  root, not in `data/workspaces/owner/w-5eopvafu7hcd/files`. `git status` shows `?? w-5eopvafu7hcd/`.
  A later `edit_code` failed with `No such file: ...\impex-core\w-5eopvafu7hcd\markdown-lab.html`,
  the same wrong root. Root cause (code reading): `write_code` and `edit_code` do
  `path.resolve(i.path)` against the app's process cwd (`src/tools/builtin/code.ts:563` and
  `:500`) and `guardWrite` only blocks `data/`, `.env`, `.git`, `node_modules`, the lock file and
  protected control files — it never requires the path to be inside the workspace. A name that
  collides with a repo file (`package.json`, `src/...`) would be written or replaced there.

---

## Cross-cutting

1. **The self-check loop is the weak link, not the code generation.** Two of three builds spent
   4–10 tool calls on failed `workspace_run`s. The app reports those to the user as "the service
   reported an error" (a fixed phrase in `src/brain/evidence.ts:37`, used because workspace output
   is untrusted and described rather than quoted), so the model gets little to correct against and
   retries variations. In build 2 it gave up and claimed success.
2. **"Verified" means different things.** Build 1 ran a script that re-implements the logic; build
   2 never ran its script; build 3 ran scripts early and then changed the file. Only build 1's
   artifact got behavioural coverage, and that coverage missed the real bugs.
3. **Summaries overstate.** Two of three replies claimed a feature or a test result that the
   artifact or the step record contradicts. The app's footer does catch it ("Not done, from
   IMPEX's own record"), so the information is present — it just sits below a confident paragraph.
4. **Speed.** Small single-file apps: 2m44s to 6m52s. Time is dominated by model latency and
   retries, not tool execution: first plan at 5 s / 20 s / 50 s; individual writes 5–30 s; runs
   2–40 s. With free routing, the model changed between builds and the slowest build was also the
   one that failed most.
5. **Code quality is decent; edge cases are not.** All three files are readable, commented,
   responsive, dark-mode aware, and use `textContent` where it matters. The recurring misses are
   the same class: input validation (negatives, partial numbers, null), CSS intrinsic sizing
   (`min-width: auto`), and text-format isolation (code spans).
6. **Observed, not reproduced:** during build 1 a scheduled self-improvement report appeared as a
   second IMPEX message inside the build thread (separate session `e39ce16b…`, updated
   20:35:37Z, while the build session was `6cddac4c…`). It looked like background output landing
   in the open conversation. One occurrence; not enough to call a bug.

## Method

- Driver: `run-build.mjs` types the prompt into `#box`, clicks `#send`, and samples the thread
  once a second (steps, plan, reply, meta, notices), recording when each appears. It reads the
  first IMPEX message after the last user message, so a background report cannot be mistaken for
  the answer (the first run's parser did exactly that).
- Artifacts: `artifact.mjs` opens the file in a fresh Chrome tab at 1280×900 or 390×844, captures
  console/exceptions, then runs a probe in the page. `habit-reload.mjs` reloads for real to test
  persistence. `markdown-click.mjs` clicks a rendered link with real mouse events and checks for
  a new tab and execution.
- Probes and records: `impex-audit/probes/*.js`, `impex-audit/builds/*.json`.
- Not tested: other browsers, screen readers (only the accessibility tree attributes), file sizes
  above 246 KB, and the same prompts on a paid/stronger model.

## Suggested fixes

*Update the same day: the owner asked for the fixes; the `write_code`/`edit_code` containment
defect below is fixed and filed as E-121 (the owner's exception is recorded in
`docs/engineering/DECISIONS.md`). The three artifacts are files under `data/`, which the code
tools never change, so their defects stand as recorded here.*

- `write_code`/`edit_code`: resolve relative paths against the workspace `files` directory and refuse
  any path outside it (`src/tools/builtin/code.ts:500,563`); add a test that a `../` path is refused.
- `workspace_run`: return the failing script's stderr to the model (or a redacted first line) so a
  failed check is actionable; today the footer's fixed phrase is all the user sees.
- Build artifacts: require the self-check to load the page (headless or a DOM shim) instead of
  re-implementing the logic; a string-inclusion check should not count as "verified".
- Tip splitter: reject negatives, require a full numeric match, treat a null percent as an error,
  hide the error until the first input, label the custom field, add `aria-live`.
- Habit tracker: `min-width: 0` on `li.habit` (or `overflow-wrap: anywhere`), fix the ternary.
- Markdown lab: protect code spans before applying emphasis/link regexes; reject any URL whose
  scheme survives control-character removal.
