# ADR-0530: A first start that says where things are, and a download page that offers your own system first

Date: 2026-12-31. Status: accepted and built; the page is live only once the public line's unit is moved to this code.

## Context
Somebody who downloads IMPEX sees a greeting and an empty box (E-2948). Nothing says that it can use accounts, the screen, a
schedule or what another assistant already knows, and the old first-run hint pointed to "Settings, Setup status", a row that no
longer existed. In a copy without a name the greeting read "Good evening, friend" (E-2942). On a phone the rows of Settings
squeezed their text beside the buttons (E-2949). The download page (E-2950) showed three buttons with their full help texts in
a column, in the same order for everybody, said nothing about what IMPEX does, opened with "Public iMessage signups are closed"
in bold, and told a visitor on a phone nothing about the fact that there is no phone app.

## Decision
1. **Welcome.** When no conversation exists and `impex.welcomed` is not set, the chat page shows five or six tiles under the
   message box: ask for a result (fills the box), connect accounts, let it use the screen (only where Dive exists), a reminder
   or daily task, bring what ChatGPT or Claude knows, make it faster with a free key. "Got it" sets the flag; a tile only goes
   where it says. A copy that has a conversation sets the flag silently, so the tiles are gone after the first real use. The flag is one of the `impex.*`
   keys the account already carries to a second computer.
2. **Settings.** A "Comfort" group on the General page: text size (in the desktop app), keyboard shortcuts, and Setup status,
   so the first-run hint is true again. Under 560 px a row puts its control below its text.
3. **Download page.** With its script the visitor's own system is first and its button filled; the other two fold into
   "Other systems". Chromium tells the chip when asked, so an Intel Mac or an Arm Linux gets its own file as the main button;
   Safari and Firefox keep the usual file with the other one linked beside it. A phone or tablet is told that IMPEX is for a
   computer and can send itself the link. The long help ("Windows does not know the publisher", "Open Anyway") sits in a fold
   under its button. Below: one real picture of the window (made with the practice model, in the mode a download starts in)
   and six short statements, each true of a downloaded copy today, including that the free models are sometimes busy and that
   Dive does not work on Wayland. Without the script the page is the three downloads in the old order, all visible.
   Closed sign-ups are a footnote under the downloads; open ones stand where they stood.

## Rejected
- Guessing the Mac's chip in Safari (through the graphics driver's name): wrong on some Macs, and a wrong file does not open.
  The Apple file stays the default there, with the Intel file one link away.
- A tour with steps and arrows: it is skipped by habit. Tiles that do the thing are shorter and stay useful as a menu.
- Drawing the app in HTML for the page: a picture of the real window cannot promise something the window does not have.

## Consequences and limits
- One new served file, `/app-window.jpg` (114 KB), under the site's existing content rules (`img-src 'self'`).
- The picture is a photograph of a moment: it has to be retaken when the window's look changes.
- Not seen: Safari, Firefox and a real phone (headless Chrome with their names was used); the page on the live address.
- Tests: `test/unit/web-keys.test.ts` (welcome shown, dismissed, absent with a conversation), `test/unit/public-landing.test.ts`
  (3: the detection table, the page without script, the real site in a real browser with the picture loading).

Added 2027-01-01 (E-2954): the site's front door (Caddy on the server) names every address it lets through, so the picture needs one line there, placed by hand. The page does not depend on it: a picture that cannot be loaded takes its frame with it.
