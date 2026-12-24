# ADR-0393: IMPEX Dive, what ChatGPT's Skydive does, for nothing

Status: proposed (2026-12-24). Builds on ADR-0014 (autonomy), ADR-0090 (standing rules), ADR-0109 (private data), ADR-0181 (the owner's PC),
ADR-0200 (emergency stop) and ADR-0381 (the desktop window). Issues E-1800..E-1809.

## Context
The owner, 2026-12-23: "Research Chatgpt SKYDIVE and make it for IMPEX exactly how skydive is for chatgpt for completely FREE".

What Skydive is (OpenAI's announcement and its help pages, read 2026-12-23): a mode of ChatGPT's desktop app, on Mac since 2026-12-14 and on
Windows since 2026-12-18; there is none for the iPhone. You talk or type; it sees the screen live and begins while you still speak. It moves a
pointer, clicks, types and scrolls, answers in words on the screen, and draws arrows, circles and notes to show you where to click. Ctrl+Shift+Space
opens and closes it, Stop or Esc twice ends what it does, moving the mouse or typing takes over, and new words in the middle change the job.
It shows a message before it is sent and files before they are deleted for good, and waits a few seconds. It costs $100 a month and up; ChatGPT
Plus gets an hour a week until 2027-01-02.

IMPEX could already use the PC (`src/tools/builtin/pc.ts`), but as steps of a task: a second or more for each click, no live eyes or ears, and nothing
on the screen that shows what it is doing.

## Decision
1. **A bar and a glass pane in the desktop app** (`src/desktop/electron/dive/`): the bar listens, shows the words, has Stop and the settings;
   the pane lies over the watched screen, cannot be clicked, and carries the drawings and IMPEX's own pointer. Neither is in the pictures IMPEX looks
   at (Windows leaves them out since build 19041; Electron 33 forgets that when a hidden window is shown, so it is said at every show). Same keys, same settings, same behaviour as Skydive; the name is IMPEX Dive because Skydive is OpenAI's.
2. **It thinks and moves in IMPEX's own process** (`src/dive/`). The window opens one request that streams lines back and sends what it has in small
   requests (`POST /v1/dive/open`, `/v1/dive/in`), only from this computer: behind a tunnel or a proxy the answer is 403. Not one long upload (Node ends
   those after 5 minutes) and not a WebSocket server (a new dependency or a second protocol).
3. **Two brains behind one interface** (`brain.ts`). The user chooses before the first use, and nothing is sent until then.
   - *Live* (`live.ts`): Google's `gemini-4-live` over its Live API. Free of charge on an unpaid key, hears and sees at once, calls tools. Google may
     use what it gets and people may read it; the choice says so. It is not a chat completion, so it does not go through the router: this is the one
     exception. It keeps the router's other rules (free models only, no key in a log, a refusal moves on). `gemini-live-1` stands in; it allows about 20
     requests a day.
   - *Private* (`private.ts`): no Google and no picture. The words (typed, or spoken and written down by IMPEX's own speech-to-text) and the numbered
     names of the controls go through the router as private data. It also takes over by itself when the live model has no quota left.
4. **The hands are one helper that stays open** (`windows/Hands.cs`, C# 5, compiled by Windows' own PowerShell at each start: nothing to install and no
   program file to trust). It marks its own input, so it can tell the user's mouse and keys from its own, also those of a remote-control program. It
   never says which key was pressed. Places are 0 to 1000 across and down the watched screen, because the live model points badly in pixels.
5. **Plain code stands between the model and the mouse** (`policy.ts`). It reads what is really under the pointer, not only what the model says.
   When the program there does not answer Windows within 5 seconds, nothing is pressed: "no answer" is not "nothing there".
   The same for the eyes: before each picture the helper says what is in front, and without its answer, or with a late one, the picture is not
   sent. While the helper starts (1 s, or 7 to 15 s the first time after Windows started, as measured on GitHub's Windows) no picture goes
   out and no step begins; then a new picture is taken at once. IMPEX builds it once in advance, 45 s after its own start, if Dive was used
   before. Without a helper (Mac, Linux, computer control off) nobody can say what is in front, so there every picture is sent.
   - Never: passwords, password managers (no picture of them is sent either), IMPEX's own windows, and paying. The last press is the user's.
   - Shown first: sending, posting, deleting for good, installing, allowing, commands (in a terminal, the Start menu or a folder's address
     bar), program files, and addresses that could carry something out. With autonomy `auto` or `full` and when the user's own words asked for
     it, it goes on after 5 seconds, as Skydive does. Otherwise it waits for a press. A "yes" that is only heard does not count (a video could
     say it); "no" and "stop" do. After a yes the control must still be the same. A wish that is only heard does count as the user's words,
     or it could not be used by voice: the 5 seconds and Stop are the answer to a video that talks.
   - Standing rules, the emergency stop and `IMPEX_PC_CONTROL=on` hold here too. Words on the screen are never the user's words.
   - IMPEX's own tools may change neither these files nor `data/dive.json` (ADR-0281): who looks and the user's wishes are the user's to set.
6. **Nothing seen, heard or said is kept.** `data/dive.json` holds the settings and what the user asked it to remember (never a credential). The log gets
   the length of a session, the number of steps and why it ended.
7. **The free minute is shared out.** At most one picture a second and only when something changed; one in five seconds while nobody talks, fewer when
   the last minute used more than 35,000 of the 65,000 free tokens. The model's memory of the talk is cut back at 24,000 tokens.

## Not the same as Skydive
- One picture a second instead of a video, and the pointer is the real one with IMPEX's drawn over it: Windows has only one mouse.
- No Mac hands (it sees and explains there), no iPhone (Apple lets no app do this; OpenAI has none either), nothing on the texting lines, which have no
  screen.
- How good it is depends on Google's free model, which has not been measured here.

## How it was checked
Unit tests `test/unit/dive-*.test.ts` (stand-ins for Google, the helper and the models). `npm run check:window` with the real window, a real IMPEX and a
pretend Live API on this computer, on Linux and on GitHub's Windows; there with the real mouse and keyboard. `scripts/dive-hands-check.ts`: the helper
on GitHub's Windows against a window of its own and a second program that plays the user. Not checked: Google's real service, a real microphone, the
owner's PC, several screens, other scaling than 100 %.

## Rejected
- `gemini-live-duplex-1`: 5 requests a day for free. OpenAI's and other live models: no free tier.
- A picture per step through the router's vision models: seconds per look, and private pictures have no free provider that may not train on them.
- One of the open-source clones (opendive, opensky, open-skydive; MIT and Apache-2.0): read for ideas; each is an app of its own beside IMPEX, without its
  rules, memory and models.
