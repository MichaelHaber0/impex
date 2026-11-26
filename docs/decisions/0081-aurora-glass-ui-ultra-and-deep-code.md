# ADR-0081: Aurora glass UI, Ultra code and Deep code

Date: 2026-11-26. Status: accepted. Michael: "redo the entire UI for IMPEX to be like this (PC and Phone) add the clean
animations too and native colors should be the color of the impeX PET and glass", and "make deep code a long coding
process from start to finish dosent stop until done and checked for bugs etc and uses the best coding models and ultra
code is like claudes ultra code".

## The look (src/http/web/aurora.css, index.html, app.js)
- From his reference picture, a chat app in "liquid glass": a deep teal aurora that drifts slowly, frosted bubbles
  with tails and the time inside (his on the right, lighter; IMPEX's on the left, darker), a centred glass pill with
  "IMPEX" and a status line, a round back button, and the pet as the avatar on the right.
- The bottom bar is separate pills: a bright "Menu" pill, attach, the message field, and the mic, which turns into
  send once there is text (and stop while IMPEX works).
- The Menu opens a glass sheet with the Ultra code and Deep code switches and everything the header holds on a big
  screen (new chat, chats, side chats, browser, hands-free, settings). On a phone the header keeps only the pet.
- Every colour comes from Electron, the desktop pet (src/pet/electron/pet.css). IMPEX's face is the pet: its glowing
  body, ink eyes that blink, its orbit ring, which spins in the spark colour while it works.
- Motion is transform and opacity only: bubbles slide in from their side, a three-dot typing indicator, presses
  give a little, the aurora drifts. All of it stops under prefers-reduced-motion. Safe-area insets keep the bar above
  the iPhone home indicator.
- It is a layer over app.css scoped to `[data-look="aurora"]`, so no feature or element was removed. The look setting
  moved to a new key (impex.skin4) so every device starts on it.

## Deep code (src/brain/code-modes.ts, agent.ts, router.ts)
- One long run: plan, implement, run tests and typecheck, review the diff for bugs, fix, repeat, then a DEEP CODE
  REPORT. Full effort on every call; the router puts the strongest coding models first (STRONGEST_CODERS) and does
  not demote a slow one, because strength matters more than speed here.
- No auto-continue cap and a three-hour time limit; the cost limit and the progress guard still hold.
- A finish gate: the task cannot end while code changed after its last passing run_checks, self_check or test
  command. It sends the model back (up to 6 times) with what is missing.

## Ultra code (src/brain/ultracode.ts)
- Like Claude Code's ultracode: the `ultracode` tool takes 2-4 parts or angles; investigators work in parallel with
  read-only tools (read_code, git diff and project_memory guarded call by call); an adversarial verifier tries to
  refute every finding against the code; a judge keeps only confirmed findings and writes a VERIFIED PLAN or a
  REVIEW. IMPEX implements, runs the checks, and calls it again in review mode on the finished diff.
- Bounded for free models: at most 4 parts, 3 sub-agents at a time, 6/5/2 steps per role, 3 minutes each, and a
  failed sub-agent is reported, not fatal.

## Turning them on
- The web toggles (header pills on a big screen, the Menu sheet everywhere), sent with each message.
- From any chat, Telegram on the server included: start the message with "ultracode", "deepcode" (or "ultra code",
  "/deepcode", "#ultracode", both in any order). The words are taken out of the request.
