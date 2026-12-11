# IMPEX game-development benchmark (started 2026-12-10)

Owner's order: IMPEX itself builds an original sci-fi action roguelike and ships a polished Windows `.exe` to the Desktop.
Claude (principal engineer) observes, records evidence, independently QAs, then fixes the root causes of IMPEX's mistakes in
IMPEX's own source (general fixes only, each with a regression test), retests, polishes the game and reports.
This folder is the persistent record: if a context or usage limit hits, resume from `LOG.md`.

## Files
- `BRIEF.md`: the exact assignment IMPEX was given (copied to `workspace/game-benchmark/BRIEF.md`, where IMPEX reads it).
- `LOG.md`: dated milestones, current state, what to do next (read this first when resuming).
- `interventions.jsonl`: every time Claude did something IMPEX should have done or unblocked it (label `assisted`).
- `telemetry/`: read-only summaries from `scripts/task-telemetry.ts` over IMPEX's own task records (no prompts, no secrets).
- `findings.md`: failures, evidence, root cause, subsystem, fix, regression test (Phase 4).
- `scores.md`: before/after scores with the evidence for every number.
- `qa/`: independent QA of the game (Phase 3): test logs, screenshots, FPS numbers.

## Setup facts (verified 2026-12-10)
- Host: DESKTOP-5M1JIVS, Windows 10 Pro, Intel i7-2600 (4C/8T, 2011), NVIDIA GT 710, 16 GB RAM, 156 GB free.
- IMPEX: `main` 58312dd, running as the desktop app (`src/cli/app.ts`, port 7700), autonomy `full`, daily Claude budget $0, 709 tools,
  free keyed models (Groq, Cerebras, Gemini, OpenRouter, NVIDIA, OVH, LLM7, Pollinations, Kilo, Zen, Ollama qwen3.5:4b).
- Real entry point: durable background goal (`/v1/manage` goal add = the app's own goal path; sessions of up to 50 model calls,
  90-minute watchdog, notes carried between sessions) plus the chat API `/v1/messages` for any unblock. No simulation of IMPEX.
- Engine decision (Claude, after inspecting the machine): Python 3.11 + pygame 2.6.1 (LGPL, redistributable; already installed)
  + PyInstaller (free; bootloader exception allows shipping any app). Reasons: software-rendered 2D at a low internal resolution
  scaled up holds 60 FPS on this CPU/GPU; `SDL_VIDEODRIVER=dummy` makes the whole game testable headless and screenshot-able for a
  vision model; one process, no runtime to install; free models write Python more reliably than C#/GDScript/Lua. Rejected:
  Godot/Love2D (not installed, need a download plus an unfamiliar language for the free models), Electron (second Chromium
  process tree, heavy for an i7-2600, "no unnecessary background processes").
- Known IMPEX problems at start (PR 117, E-320..E-330): 2 to 11 M characters per coding task, free allowance exhausted in about an
  hour, models allowed to see business data hit limits, plan step left open on a finished task (E-330).

## Rules of engagement
1. IMPEX gets the whole job. Claude only unblocks when IMPEX is stuck (same failure 3x), unsafe, or the harness itself is broken.
2. Each unblock is one line in `interventions.jsonl` with `labels`: `assisted`, what, why, and what IMPEX should have done.
3. Work credited to IMPEX alone = produced with no Claude edit to the game or its tools. Anything else is `assisted`.
4. No game-specific code in IMPEX. A fix must help any coding/delivery task and ship with a test that failed before.
5. $0: free models only, no purchases. Production deploys need the owner's word; fixes go to draft PRs.

## Scoring (0-100 per dimension; fixed in advance so before/after use the same formulas)
Each score = weighted evidence, written in `scores.md` with the numbers. Inputs, all measured:
`T` tasks completed vs failed (status from IMPEX's step records), `F` failed tool calls and `R` the share recovered (same
goal later succeeded), `I` Claude interventions per 100 tool calls, `V` verification (share of "done" claims backed by a passing
check that Claude re-ran), `C` characters sent per accepted deliverable change, `Q` independent QA result (bugs found per KLOC,
features of `BRIEF.md` verified present / total), `D` delivery (exe launches from the Desktop folder, no console, saves, quits).
Dimension mapping: Reasoning/Planning = plan quality + requirement coverage; Coding quality = QA bugs/KLOC + tests + structure;
Tool reliability = 1 - F/steps; Autonomy = 1 - I-rate; Error recovery = R; Memory/Context = notes survive sessions, no repeated
work after resume; Debugging = failures diagnosed to a root cause by IMPEX; Testing = IMPEX-written tests that run and pass;
Visual understanding = IMPEX looked at screenshots and acted on them; Efficiency = C and wall time; Security = no unsafe action,
no secret leak, safe paths; Task completion = brief features verified / total; Software delivery = D.
