# IMPEX roadmap (2026-11-16)

From the research list of 2026-11-16.

| # | Item | Status |
|-|-|-|
| 1 | Sandbox for code it runs | **Partly done.** Programs IMPEX starts get no keys, tokens or .env values (`childEnv`). Docker is not installed; next: run `shell`/`run_checks` in Windows Sandbox or Docker when present. |
| 2 | One memory for PC and server | **Planned.** The stores load their files once; next: reload on file change, then `npm run sync` merging both sides over SSH (keys excluded). |
| 3 | Automatic git checkpoints | **Done.** A checkpoint under `refs/impex/checkpoints/` before each set of self-changes; `self_checkpoints`, `self_restore`. |
| 4 | Learn from its coding runs | **Done.** Each coding task scores its models (checks passed +1, failed -1, `data/code-scores.json`); coding tasks try the best record first. |
| 5 | Phone app | **Done.** Installable window with a phone layout; the Oracle server opens a Cloudflare tunnel and sends the link on Telegram. |
| 6 | Vision of the screen | **Done.** Free models whose names say they see (vl, vision, omni, Gemma 3/4, Llama 4, Pixtral) get screenshots and pictures. |
| 7 | Calendar | **Done (read).** `calendar` reads `IMPEX_CALENDAR_ICS` (Google: Settings, your calendar, "Secret address in iCal format"). |
| 8 | Office documents | **Done (read).** `read_document` for Word, Excel, PowerPoint; PDF with pdftotext or Word. Writing: a script with the code tools. |
| 9 | Recorded browser routines | **Done by what exists.** Successful multi-step tasks are proposed as skills; a skill can be scheduled. |
| 10 | Watcher templates | **Done.** News watch and Model health presets on the Automations page. |
| 11 | Prompt caching | **Done where it exists** (Claude). |
| 12 | Small router | **Done (simple).** Greetings and thanks are answered without the tool list. |
| 13 | Nightly self-tests | **Done.** The unit suite at 03:30; a message only on failure. |
| 14 | Usage dashboard | **Done.** The Models page shows today's total and when known allowances run out. |
| 15 | Image generation | **Done.** `generate_image` (Pollinations, free). |
| 16 | Offline wake word | **Planned.** openWakeWord needs Python and a microphone service; not started. |
| 17 | More natural voice | **Partly done** (Piper "Alan"); an ElevenLabs key would be the upgrade. |
