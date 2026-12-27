# ADR-0393: IMPEX Dive, what ChatGPT's Skydive does, for nothing

Status: accepted (2026-12-27); which steps are asked about: ADR-0394 when questions are off. Builds on ADR-0014 (autonomy), ADR-0090 (standing rules), ADR-0109 (private data), ADR-0181 (the owner's PC),
ADR-0200 (emergency stop) and ADR-0381 (the desktop window). Issues E-1800..E-1830.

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
   requests (`POST /v1/dive/open`, `/v1/dive/in`), only from this computer and only with the window's code. Not one long upload (Node ends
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
5. **Plain code stands between the model and the mouse** (`policy.ts`; what a name means: `names.ts`, a written line: `lines.ts`, the user's words:
   `words.ts`). One judge is asked about every click and every single key that can press something, right before it goes down, with what Windows
   says is under the pointer or has the keyboard at that moment. The helper compares window, name and kind once more in the instant before the
   button or key goes down; when something else is there, nothing is pressed. No answer from Windows within 5 seconds is not "nothing there", and
   neither is an error. While it writes, each letter waits until the program has dealt with the one before, and which window is in front is asked before each one. Windows cannot do both in one step: a box that pops up in that instant can get one letter, never a second.
   - Never: passwords, password managers, IMPEX's own windows, and paying. The last press is the user's.
   - Refused, and the model is told to click the button instead: a key of which nobody can say what it presses (alt with a letter in a browser, chat or
     mail; a letter in a box with buttons; enter in a field whose form pays, sends or deletes; a tab in the middle of a text; an arrow in a closed list with
     "Delete all" in it). A click can be judged by the name of the button. The user is not asked about it.
   - Words go only into fields. While a button, a link or a menu has the keyboard they would press it; where no field has it, a page takes every letter for
     one of its keys (in Gmail `#` deletes and `!` reports). In a console a right click is refused too: it pastes, and what is pasted runs.
   - Where a browser draws a box of its own over a page ("This site is trying to open …", a page's OK and Cancel) Windows names the page: the helper looks
     for the browser's button there first, and for the tick box beside its words. A page counts as an editor, a mail or a chat, where enter does less,
     only by the last part of its title: "Checkout - Excel Fitness" is a shop. In a folder's menu Windows names only what lies around the entries, so a click by its
     number is judged by the name in the list too, and "Open" there by the file it opens. Card fields in a frame of another site are judged with the page around it.
   - The model has to say with each press what it does (`effect`: nothing, pays, sends, deletes, allows, runs, ends), because it sees the picture and no list of
     names is complete: of 131 names nobody had listed 69 went through without that word and none with it. A press without it is not done. The stricter of the two
     counts, so a wrong word of the model can hold a step back and never free one. A step that writes never presses a button on its way. A sign without words is judged by
     its tip; one without a tip, pressed after something was written, is asked about.
   - Shown first: sending, posting, deleting for good, installing, allowing, leaving Windows, commands (in a terminal, the Start menu or a folder's address
     bar), program files (in a folder by what the file really is: Windows shows `invoice.bat` as "invoice"), a page that wants Windows to start a program,
     files given to a page or a chat (dropped, pasted, or chosen in Windows' own box), and addresses that could carry something out.
     "Yes" and "OK" are judged by the question they answer. With autonomy `auto` or `full` and when the user's own words asked for exactly this,
     it goes on after 5 seconds, as Skydive does. Otherwise it waits for a press.
   - "Exactly this" (`words.ts`): a request (not a question, not "don't"), with a verb for this button, about the thing the button is about. "Delete
     that comma" does not cover "Delete account", and "leave the page as it is" is no wish to leave. A send, a delete or a sign-out that was asked for once covers one press, unless they said "all" or "these".
   - A yes covers what the question showed, once. Typed into IMPEX's own box it counts ("yes", "send it" to a send, not to a delete); one that is only heard does
     not (a video could say it); "no" and "stop" always do. A wish that is only heard does count as the user's words, or it could not be used by voice: the 5
     seconds and Stop are the answer to a video that talks. When the user clicks or types somewhere else during a question, it waits for a press for good.
   - While they write in IMPEX's own box nothing begins, a running step stops, and letters typed while the helper had the keyboard come back to the box.
   - What the model asks to remember is the user's own sentence, not the model's.
   - Standing rules, the emergency stop and `IMPEX_PC_CONTROL=on` hold here too. Words on the screen are never the user's words.
   - IMPEX's own tools may change neither these files nor `data/dive.json` (ADR-0281): who looks and the user's wishes are the user's to set.
   - **Pictures.** Before each one the helper says whether a password window can be seen: in front, beside others, behind a see-through window, or small in the
     task switcher. A browser's settings and an extension's little window do not say in their title that they show passwords: the page in them is asked,
     again for every picture. Without the helper's answer, or with a late one, the picture is not sent. While the helper starts (1 s, or 7 to 15 s the first time after Windows
     started, as measured on GitHub's Windows) no picture goes out and no step begins; then a new one is taken at once. IMPEX builds it once in advance,
     45 s after its own start, if Dive was used before. With computer control off the helper still runs, for its eyes only. On a Mac and on Linux with X11
     the desktop window lists the titles of all windows before and after each picture; under Wayland no program gets that list, so there no picture is sent.
   - **Only the window at the PC may open it.** It writes a new code to `data/dive.key` at each start and sends it along; a web page or a tunnel cannot know it, and
     without it the answer is 403. The access key alone does not do: the server has it too, and its tunnel looks like this computer.
   - **Private stays private**: once chosen, no turn of that session goes to Google, also when the router has no private model left: it then says so.
6. **Nothing seen, heard or said is kept.** `data/dive.json` holds the settings and what the user asked it to remember (never a credential). The log gets
   the length of a session, the number of steps and why it ended.
7. **The free minute is shared out.** At most one picture a second and only when something changed; one in five seconds while nobody talks, fewer when
   the last minute used more than 35,000 of the 65,000 free tokens. The model's memory of the talk is cut back at 24,000 tokens.

## Not the same as Skydive
- One picture a second instead of a video, and the pointer is the real one with IMPEX's drawn over it: Windows has only one mouse.
- No Mac hands (it sees and explains there), no iPhone (Apple lets no app do this; OpenAI has none either), nothing on the texting lines, which have no
  screen.
- How good it is depends on Google's free model, which has not been measured here.

## Known limits
- The owner's safeword (ADR-0404) opens nothing in Dive and is taken out of what they type. Spoken to the live model it goes to Google as sound, before anybody
  can know what it is: it is to be typed in IMPEX's own window only.
- The lists of words are English in full, with the main verbs of six other languages. A button in another language, or one that is only a picture, is judged
  by what the model says it aims at; a wrong word of the model there is not caught.
- A web page can name its buttons as it likes. When the name and what the model sees do not fit together the step waits or is refused, but a page that lies to
  both is believed. The user sees every step on the screen and can stop it.
- A window that makes itself see-through with Windows' own drawing (`DwmExtendFrameIntoClientArea`, `DwmEnableBlurBehindWindow`) in front of a password window
  counts as solid, and what is behind it can then be read in the picture: 5 of 130 random arrangements of such windows. Nothing Windows offers tells them from
  ordinary ones, and no longer counting any window as solid would block pictures far too often.
- What another program does with a click is not known. A button named "Next" that pays is pressed, unless the model sees that it does. A button with one name for the
  eye and another for screen readers is caught when it is clicked (the two do not fit); when a key presses it, only what the model says it does can stop it.
- Enter in a form that lies in a frame is judged with the page around it as well, so a store finder beside "Buy now" has to be sent with its own button.
- "Checkout" and "Proceed to payment" are pressed without a question: they lead to the page on which one pays, and the button there is the user's.

## How it was checked
Unit tests `test/unit/dive-*.test.ts` (stand-ins for Google, the helper and the models). `npm run check:window` with the real window, a real IMPEX and a
pretend Live API on this computer, on Linux and on GitHub's Windows; there with the real mouse and keyboard. `scripts/dive-hands-check.ts`: the helper
on GitHub's Windows against a window of its own and a second program that plays the user. Not checked: Google's real service, the private way with a real model, a real microphone, the
owner's PC, several screens, other scaling than 100 %.

## Rejected
- `gemini-live-duplex-1`: 5 requests a day for free. OpenAI's and other live models: no free tier.
- A picture per step through the router's vision models: seconds per look, and private pictures have no free provider that may not train on them.
- One of the open-source clones (opendive, opensky, open-skydive; MIT and Apache-2.0): read for ideas; each is an app of its own beside IMPEX, without its
  rules, memory and models.
