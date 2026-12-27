# ADR-0375: a program that opens a stranger's file has its own small limits

Date: 2026-12-23. Status: accepted (PR #203). Issues: E-1500, E-1501, E-1502, E-1513. Builds on ADR-0170, 0305, 0345.

## Context
The public iMessage number runs in 180 MB, and anyone may send it a file. Since ADR-0345 it reads PDF, Word, Excel and PowerPoint, and
opens pictures and voice notes with `ffmpeg`. Measured with the real line process under the kernel's own limit (2026-12-22): one prepared
75 KB spreadsheet, Word file, PDF or picture used all of it. The kernel then ended the line for everybody.

## Decision
1. **Office files are read piece by piece.** Only what a message can carry is kept (`src/shared/office-text.ts`); a sheet that unpacks to
   hundreds of megabytes is read to that point and left.
2. **One program at a time** for pictures, voice notes and PDFs together, at most four waiting. More get "couldn't open".
3. **The program has less than the service**: memory for an ordinary file (`prlimit --data`: PDF 24 MB, voice 80, picture 96), a small
   stack, no file above 16 MB, 30 seconds and then the end, no environment (it holds keys), and it is the first one the kernel takes
   (`choom -n 1000`). `--data` and not `--as`: the second also counts what threads only reserve, so ordinary files failed on a busy machine.
4. **None starts that would not fit** beside the line at that moment (`process.constrainedMemory()`). The person reads "couldn't open".
5. **30 documents a day** for one account.
6. **The unit gives memory back**: `deploy/impex-public-memory.conf` (three `MALLOC_*` values, `OOMPolicy=continue`). Without it the line
   held 163 MB after a few files, with it 122. The service says at its start when it runs without these settings.
7. **A call holds three sentences at most** (E-1513): two callers with 40 long sentences each ended the line the same way.

8. **Added 2026-12-27 (E-2244)**, `src/shared/room.ts`: before "couldn't open", what is no longer used is cleared away and the room looked at
   again, for up to six seconds; 12 MB stay free for the line itself; `pdftotext` gets no more than is free, a page of a scan is drawn only where
   all of its 24 MB are, an Office file only where the 20 MB its reading takes are. Eleven files wait, not four; once one takes over ten
   seconds only four, until one is quick again, because a waiting file holds a place in which texts are answered. The
   service sets the memory values of point 6 itself (it begins again once, as the same process), now with 64 KB instead of 128, the size
   in which downloads arrive. With the same new beginning it gets `--no-regexp-tier-up`: V8 translates large word patterns at once instead of in
   two steps, two of them took 21 MB for a moment. Never switch that flag in a running process: a pattern used before then ends it (80 of 80).

## Checked
`node scripts/load-imessage.ts badfiles --limit-mb 180` repeats the attack against the real process with simulated models; `--bare` runs
it without the settings of point 6. `slowfile`, `bigfiles`, `voicenotes` and `callers` are the other scenarios.

## Limits
- On a machine without `prlimit` and `choom` (Windows, macOS) points 3 and 4 fall back to the time limit alone. The public line runs on Linux.
- Not checked with the server's own `ffmpeg` and a voice note from a real iPhone.
- iPhone pictures in HEIC are not opened (E-1694).
