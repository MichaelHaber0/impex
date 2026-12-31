# ADR-0529: The window can be used from the keyboard and by a screen reader, and answers are drawn in full

Date: 2026-12-31. Status: accepted and built; checked in headless Chrome and with axe-core 4.14, not with a real screen reader.

## Context
An automated accessibility scan (axe-core, WCAG 2.1 A and AA) of the 11 screens of the window found 19 failures on main
c0be8441 (E-2947): no top heading on most screens, the chosen kind of a new reminder at a contrast of 1.06 to 1 (dark on dark),
message times dimmed under 4.5 to 1, fields without a name on the Scheduled page, a list role the browser rejects, and a heading
level that jumped. The index page still carried the markup of a command palette and a shortcut list that no script had served
since the redesign (E-2946), the Settings tabs could only be reached with the mouse, and Esc in any dialog would also have
stopped a running answer. Separately, answers lost structure (E-2940, E-2941): a table whose rule line had one dash per column
(`|-|-|`, what most free models write) was shown as lines of pipes, a list under a list was flattened, a numbered list with an
empty line between its points started at 1 again, and check boxes, the smaller headings and a code block's language were text.

## Decision
1. **One top heading and honest roles.** `h1` "IMPEX" (visually hidden) on the page, the greeting an `h2`; the reminder kind is a
   named group of buttons with `aria-pressed`; every field on Scheduled has a name; the menu sheet is a named dialog.
2. **Contrast.** The selected segment and the message time are readable (at least 4.5 to 1, tested from the computed colours).
   `mono.css` is a cascade layer full of `!important`, and a layered `!important` beats any rule outside the layer, so these
   repairs sit in a second `@layer mono` block at the end of the file. New classes that override nothing stay outside it.
3. **A command palette, Ctrl or Cmd with K**, in the markup that was already there: every page, the modes, a new chat, Dive and
   T3 Code where they exist, and the newest chats by title. Arrow keys, Enter, Esc; while it is open the page behind is inert and
   focus returns where it was. **A shortcut list** (Ctrl with /, and a row in Settings): new chat Ctrl+Shift+O, settings Ctrl+,
   the sidebar Ctrl+B, `/` to the message box. Keys are handled in the capture phase and stop there, so Esc closes the dialog
   and does not also stop an answer. They are off while the login card, the menu sheet, the built-in browser or another modal
   dialog has the keyboard, and during text composition.
4. **Settings tabs** follow the tabs pattern: one tab stop, arrows, Home and End move and open, the open tab scrolls into view.
5. **Answers.** The markdown part of `app.js` now draws tables with any rule line (in a box that scrolls sideways and that the
   keyboard reaches, with column alignment and header cells marked), lists inside lists, numbered lists that count on across
   empty lines or start at another number, check boxes, all six heading levels, a code block's language as its label, bold
   italic, and a picture as a link that is never loaded (an answer must not make the window fetch an address). Everything an
   answer says is still escaped first; no tag of an answer reaches the page.

## Rejected
- A markdown library: the renderer is 150 lines, has no dependency and is tested directly; a library would bring HTML
  pass-through that then has to be switched off again.
- A light theme: the look is dark by the owner's design and every colour would need a second value. Not asked for.

## Consequences and limits
- Scan after the change: 0 failures on 11 screens of the window and 4 pages of the site. A scan finds about a third of real
  barriers; VoiceOver, NVDA and Narrator were not tried, and the built-in browser panel and Dive's bar were not scanned.
- Tests: `test/unit/web-markdown.test.ts` (8; 6 fail on the old code), `test/unit/web-keys.test.ts` (4 in a real browser, all
  fail on the old page). The scan itself is not part of `npm run check` (axe-core would be a new development dependency).
