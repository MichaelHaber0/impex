# Moving the public iMessage line to a release

For `impex-imessage-pilot.service` (the line) and `impex-pilot-broker.service` (its broker). Real people use this line: nothing here prints
a text, a name, a number or an id. Restarting either unit needs the owner's word.
Since 2026-12-25 the server's updater moves this line (ADR-0409, `deploy/live.json`). This is the way by hand, for when the updater is switched off:
it adds a newer drop-in, and the updater refuses to work while systemd uses another one than its own.

1. `git -c core.autocrlf=false archive --format=tgz <commit> -o release.tgz`, copy it and this folder to the server.
2. `sudo bash prepare.sh <old> <new> release.tgz <fingerprint>`: two new folders beside the running ones, checked, and a backup folder with
   the scripts, the drop-ins and the way back. Nothing running changes. If it stops half way, look, then remove the new folders by hand.
3. The try: `media-try.mjs` in the new line folder, under the line's memory limit and settings: made-up voice notes, a picture and a PDF through the server's own ffmpeg and pdftotext.
   When it passes: `sudo touch <backup folder>/media-ok` (the switch refuses to start without it).
4. `sudo bash <backup folder>/switch.sh; sudo cat <backup folder>/result`: waits until nobody is talking, copies the broker's database and moves the broker, copies the line's data,
   moves the line, compares the counts. It finishes or goes back by itself, also when the connection is lost. Log: `switch.log` beside it.
5. By hand: `sudo bash <backup folder>/rollback.sh`. Line first, then broker. It never touches data.

The test is `test/unit/public-line-move.test.ts` (Linux): the same scripts on a made-up server.

The broker goes first on the way there and last on the way back: an old line works with a new broker, the other way round some background
jobs fail.
