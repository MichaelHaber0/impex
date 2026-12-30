# ADR-0484: Dive finds what it clicks, shows what it sees, and never answers half a question

Date: 2026-12-30. Owner: "It should not guess where a button is. It should FIND the button. ... It should VERIFY the result." His whole list has 14 phases and 12 tests.

## What was wrong
Followed from the film to the mouse: the pictures, the size of the screen, the thousandths and the helper's coordinates (per-monitor DPI, the whole virtual desktop) agree; no place was computed wrongly. But:
- a click went where the live model's eye put it, in a picture of at most 1600 points; the window's own list was asked only for what lay within 44 points and held no sizes;
- several clicks in one act used the places from before the first one, though the first answer can move the page;
- the list of open questions named the choices, not what is asked, and a question cut off by the edge was "to be answered first". Google's real model then took the first choice in view:
  12 of 12 answered, 6 right (1080b842, the owner's PC, 02:58Z; earlier run 11 right).

## Decision
1. Every click that names its target (not in games) goes to the control with exactly that name in the window's list, inside its real borders (`src/dive/aim.ts`). A number of an older list is looked up anew; gone, switched off or
   another answer is refused with the reason. Places belong to the page before the act and are carried over by the control's own id. "True" under many questions is never taken from the question beside.
2. What the window does not name is read off the screen by Windows' own reader (`Windows.Media.Ocr`, on the computer). Only then the picture alone counts, the model is told so, and the result is looked at.
3. The helper presses only when the mouse really is at the place (within one point).
4. Each open question comes with its words. One that is cut off is not to be answered: the amount to scroll until it is whole is told, and a scroll down stops there. Before handing in, all answers are read back once with their questions.
5. "Show me what Dive sees" in the settings (off at first): the film, the controls with their borders, the target and what found it, the mouse, the time of the picture and what came of the click. Drawn on this computer; nothing of it is sent.
6. No access to a page's DOM: the browser makes its accessibility tree from it, so the window's list says the same, in every program.

## Checked
`scripts/dive-aim-check.ts` (Windows in CI): the real session and helper press in a real Edge page while the pretended eye is up to 35 points off; the page itself says what was hit.
First run (a6fb9f68): 72 of 72 clicks right at 1280 x 720, 1366 x 768 and 1920 x 1080, at 100, 125 and 150 % (200 % only inside Edge), at most 0.9 points from the middle; a drawn button found by its words each time;
30 questions, 30 right, handed in, 49 s, with a pretended model.
Google's real model on the owner's PC (a6fb9f68, a made-up page in a hidden window), three runs in a row: 12 of 12 right and handed in each time, 40 to 49 s.

## Limits
- No reader of words on the Mac. Two monitors: computed places only, GitHub's computer has one.
- A program that names nothing and draws its words as pictures the reader cannot read is still pressed by the picture.
