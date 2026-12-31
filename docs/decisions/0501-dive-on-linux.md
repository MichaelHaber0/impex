# ADR-0501: IMPEX Dive on Linux

2026-12-31. Status accepted. E-2761. Builds on ADR-0393 (Dive), ADR-0463 (Dive on a Mac) and ADR-0500 (the Linux app).

## Context
Dive's brain and bar already ran on Linux; it had no hands there (no mouse, no keyboard, no reading of other windows). The owner asked for Dive on Linux.

## Decision
1. **One helper in Python** (`src/dive/linux/hands.py`), speaking the same JSON lines as `Hands.cs` and `Hands.swift`. Only what comes with Python, and the
   desktop's own libraries through `ctypes`: libX11 and XTest (mouse and keys), XInput 2 (to notice the user), XFixes (the clipboard's number), AT-SPI (what
   programs say about their windows), gdk-pixbuf for picture files where it is there. Nothing is compiled or installed: it is a file in the app's package,
   started as `python3 -I`.
2. **X11 only.** On Wayland a program cannot move the mouse, press keys in or place other programs' windows by itself. GNOME and KDE give mouse and keyboard through their permission dialog (`org.freedesktop.portal.RemoteDesktop`, asked once, remembered by a token; read 2026-12-31, not tried), but no program learns where other windows stand, so a control found by name has no place on the screen there. That way is not built (E-2765).
   There Dive says so (`noLinuxHands`) and shows where to click instead, as it did before. A way through the desktop's own "remote desktop" permission
   would be a second helper and is not built.
3. **One set of rules.** The helper names controls as Windows does; `linux/apps.ts` gives programs the names `policy.ts` knows (every file manager is
   "explorer", every console "terminal", keyrings and password prompts the ones the rules have). Keys are as on Windows.
4. **Its own input is told from everybody else's by a list**, not by a time window: each move, button and key it sends is noted and ticked off when the
   desktop reports it. Whatever else arrives, also through the same test extension (a remote desktop's user, `xdotool`), is the user taking over.
5. **Browsers describe their pages without a switch.** A Chromium browser shows bare windows until somebody asks for the attributes of one, as a screen
   reader does; the helper asks. It sets `IsEnabled` on the accessibility bus and never "a screen reader runs", which would start one on GNOME.
6. **The helper's environment** is `childEnv` plus `XAUTHORITY`, `DBUS_SESSION_BUS_ADDRESS` and `XDG_SESSION_TYPE`: paths and addresses that the wall
   against secrets takes away by their letters.

## Checked
`scripts/dive-hands-check-linux.ts`, 22 parts on a real X11 screen with the real mouse and keyboard, in a container and in `linux.yml` on GitHub: what is
under a point and a small miss; click, right and double click; writing with letters no keyboard has; the list of controls; the words around a point;
scroll and drag; the screen's lightness; a held key and a turning mouse; copy and paste; the user takes the mouse or types and it lets go, says when they
are done; a question does not count as taking over; Esc twice stops; what was looked at is compared before a press; IMPEX's own window is never pressed;
passwords seen, covered, and remembered; eyes only; a real page in Chrome started without any switch (fields by name, an answer chosen, written, sent);
it ends with IMPEX. `window-check.ts "--only=Dive:"` with hands on Linux: 15 of 15. `test/unit/linux-app.test.ts`.

## Limits
- X11 only (see 2). Most new GNOME desktops start on Wayland; where the sign-in screen offers "on Xorg" or "X11", that session has Dive's hands.
- Never with Google's real model on Linux, on a person's desktop, with Firefox, Qt or LibreOffice, several screens or a scaled screen.
- A key the user presses while a step goes on is not held back and given to IMPEX's box (X11 cannot hold keys back); it stops the step, as the mouse does.
- No list of a closed drop-down's entries without opening it, no files by their real names in a file manager, no "saw" events (ADR-0472): pictures do that.
- The screen's lightness (`grey`, for drawings) includes IMPEX's own windows.
