# IMPEX Dive

Talk to your computer and IMPEX does it with you: it sees the screen, moves the mouse, types, and draws on the screen to show you things.
It is what Skydive is in ChatGPT, at no cost. How it works: [ADR-0393](decisions/0393-impex-dive.md).
Not tried yet with Google's real service, a real model for Private, a real microphone or on Michael's PC.

## Start
1. Open the IMPEX window on your Windows PC once (it can stay by the clock).
2. Press **Ctrl+Shift+Space**, or right-click the IMPEX icon by the clock and choose **Open Dive**.
3. The first time it asks who may look at your screen:
   - **Live**: sees and hears you as it happens, with Google's free Gemini. Google may keep what it gets, and people there may see it.
   - **Private**: nothing goes to Google and no picture leaves the PC. Slower, and it only knows the names of buttons and fields.
4. Say or type what you want. You do not have to wait until it is done: new words change the job.

Does it work here? Settings, **Setup status**, row "Dive": ready or not, and what is missing. If another program holds the keys it says so there and in the bar;
Open Dive from the tray and choose other keys, or close that program and IMPEX takes them by itself.

## What you can say
- "Open Notepad and write a shopping list with eggs and milk."
- "Where do I turn on dark mode here?" It draws an arrow and a note and leaves the click to you.
- "Rename these files the way the first one is named." "No, the other column." "Stop."

## You stay in charge
| You want | Do this |
|-|-|
| Stop it now | the Stop button, **Esc twice**, or say "stop" |
| Take over | move the mouse or type; it goes on when you pause |
| Say yes or no | before it pays, and with "Ask me before risky steps" also before it sends, deletes, installs or allows something |
| Close it | Ctrl+Shift+Space again, or the X |

- **Without questions** ("Ask me before risky steps" in its settings is off; that is how it starts when `IMPEX_AUTONOMY=full`): what you asked for it does at
  once. A send, a delete, an install or a command that you did not ask for it shows for 5 seconds and then goes on, unless you press No. It still waits for you before
  a press that pays, and for what you said you want to do yourself ("write it, but don't send it yet").
- **With questions**: if you asked for exactly this send or delete yourself, it goes on after 5 seconds unless you say no. If you did not ask for it, it waits for your click, or for "yes" typed into its box. A "yes" that it only hears does not count, because a video could say it.
- When you click or type somewhere else while it asks, it waits until you come back.
- While you type into its box it does nothing. Send your words and it goes on with them.
- It never types passwords, never opens password managers and never presses in IMPEX's own window, where its own limits stand. A payment needs one click from you.
- It does not look while a password manager or a page with passwords can be seen anywhere on the screen, and says so. It looks again by itself once that is gone.
- It keeps nothing it saw or heard. If you say "remember that I use Firefox", it keeps that sentence; the settings can forget all of them.
- After 15 quiet minutes it closes by itself. When IMPEX restarts, Dive finds it again for ten minutes; after that, press Enter to connect.

## What it needs
- To see and draw: the IMPEX window. For Live also the free Gemini key that IMPEX already uses (`GEMINI_API_KEY`). It costs nothing as long as
  billing is off for that key at Google; never switch it on, or Google charges for every minute.
- To move the mouse and type: Windows, and `IMPEX_PC_CONTROL=on`. On a Mac or Linux it sees and explains only. On a Linux desktop with Wayland it does
  not see either: IMPEX cannot tell there whether passwords are on the screen.

## What it cannot do
- It looks about once a second, so it misses things that move fast. There is one mouse, so you see your own pointer move.
- Work on the iPhone or by text message. Apple lets no app see or press other apps, and a text message has no screen.
- Know every button. It reads names, best in English. If a button lies about what it does, or has only a picture, watch the step and press Stop.
- Go on when Google's free allowance is used up: it then says so and goes on in the private way.

## If something is wrong
- "My eyes and hands are starting": the first time after Windows started this takes a few seconds. What you say meanwhile is not lost.
- "I can't hear you": Windows Settings, Privacy, Microphone, allow desktop apps.
- The keys do nothing: another program has them. Choose others in Dive's settings.
- For developers: `npm run check:window -- --only=Dive:` runs the real window against a pretend Google (`scripts/fake-live.ts`).
