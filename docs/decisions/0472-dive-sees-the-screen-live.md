# ADR-0472: Dive sees the screen live, and can hide

Date: 2026-12-28. Status: accepted (owner's order of the same day). Extends ADR-0393.

## Context
The owner wants Dive to see his screen as in a live screen share: scrolling, clicks, windows, changes, and what followed what; easy to
switch off, with a clear sign, without slowing the PC. And a key that hides the bar and brings it back while Dive goes on.
Google's live model takes at most one picture a second, and the free tier 65,000 tokens a minute. More pictures can't be sent, by anyone.

## Decision
- **Looked at here ten times a second** (`bar.js` `glance`, `motion.js`): two small grey pictures are compared on the PC. The gap between
  looks grows with what a look costs, so it takes at most a twelfth of one core. A screen that stands still gives no pictures and costs nothing.
- **Sent once a second at most, and never the wrong one.** What changed too soon after the last picture waits for its second, here and in
  `session.ts` (`late`). Before, such a picture was dropped and the model could stay with an old one.
- **What lay between goes along**: after a movement one picture shows up to six small ones of the last seconds in their order, with their
  times and what happened in words. It is marked "never to take places from" and is not sent while IMPEX works.
- **What the user did, in words** (`Hands.cs` `Notice`, `noticed.ts`): click and place, wheel, that keys were pressed, windows opened, closed, moved,
  resized, minimized, in front, another page. The program's name only: titles are private and can carry orders to the model; which keys or
  how many is never told (it could be a password). The model gets it with the user's next words or a tool's answer, so it never talks by itself about it.
- **The eye** in the bar shows live, slow, not looking (passwords), lost or off, and switches it (`watch` in `data/dive.json`). Off: no film, no
  picture, no notes; Dive works by the names of controls. A lost picture is said at once and tried again (2 to 30 s apart).
- **Hiding** (`tuck` in `dive.cjs`): Ctrl+Alt+H, taken only while Dive is open, changeable. Everything goes on. A small sign on the pane says
  that IMPEX sees and hears, and shows what it answers; it can't be switched off, because a hidden Dive that watches must be noticed. Without
  a key to bring it back, it does not hide. A question that needs an answer brings the bar back; Esc twice still stops.

## Consequences
- Pictures still go to Google only in Live, and none while passwords can be seen; notes of such a time are thrown away.
- On the Mac there is no helper that tells clicks and windows: pictures, scrolling, the last seconds, the eye and hiding work without it.
- On the Mac a password window that is open for less than 0.7 s can slip into a small picture.
- Google's real model has not been tried with it.
