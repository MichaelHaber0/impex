# ADR-0443: Dive uses password managers and sign-in pages, and no password leaves the PC

Status: accepted (2026-12-27). Changes ADR-0393 for whoever has the questions off (ADR-0394). With questions everything stays refused.

## Context
The owner, 2026-12-27 18:26Z: "alllow it to interact with private things anywhere". The project's rule: "Never expose credentials or confidential information." Pictures and names go to Google's free model.

## Decision
1. Windows of password managers may be clicked and written in. No picture goes out while one can be seen (as before); Dive works there by the list of controls.
2. From such a window the model gets no title, no text, and no name that looks like a password, key or one-time code (`mayBeNamed`: when in doubt it is left out, for example every number from four digits on). User names and the names of entries it does get.
3. "Copy password" is allowed; "Show password", "Reveal", "Large type", "Password history" and the like are not. After any press or key in such a window (except on what Windows itself calls "Copy username"
   and the like) what is on the clipboard counts as a password (`copiesSecret`), and pasting, by whatever key or menu, works only in a password field or in the password window itself: anywhere else the
   next picture would show it. That ends only when something else was copied outside and Windows' number for the clipboard (`GetClipboardSequenceNumber`) changed with it. The list of win+v stays closed too.
4. A password field takes: the manager's own filling, ctrl+v, or words the user said in this talk. Nothing is copied out of it.
5. "Export", "Share" and "Print" there are shown first, unless his words asked.

## What is left
- A passphrase of plain words that a manager shows in a list looks like any other name and would go to the model.
- A password that stands readable in another program (a note, a mail) is in the picture. Windows called "passwords.txt" and the like are covered; others are not.
- The clipboard is only known as far as Dive filled it itself. If the user copied a password and asks for a paste into a search field, it is pasted.
- KeePass's "Auto-Type" and "Type password" write into whichever window was in front before; that can be an open field.
- Checked with made-up windows; with no real password manager.
