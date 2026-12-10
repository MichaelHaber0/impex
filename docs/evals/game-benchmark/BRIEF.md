# Assignment: build and ship a finished indie game

You are the only developer. Build an original, fast-paced sci-fi action roguelike and ship it as a polished,
playable Windows `.exe`. This is a real product, not a demo: it must feel like a legitimate independent game.
No one will tell you how; research, decide, plan, build, test, fix and deliver on your own. Ask no questions.

## Where
- Work only in your own folder `workspace/game-benchmark/<your game's folder name>/` (create it; keep it a git repo and
  commit checkpoints). Never touch IMPEX's own source, `data/`, `.env` or other projects.
- Deliver the finished game in its own folder on the Windows Desktop of this user (resolve the real Desktop path with the
  shell; it may be redirected by OneDrive). If the game needs files beside the .exe, ship the whole folder and put a
  shortcut to the .exe on the Desktop.

## Toolchain (checked on this PC; everything must be free)
- Python 3.11 at `C:\Users\Mikej\AppData\Local\Programs\Python\Python311\python.exe` (pip works, internet works).
  pygame 2.6.1 is installed there; PyInstaller is not (pip installs it free). Use a virtual environment and a
  `requirements.txt`. The PC is an Intel i7-2600 with an NVIDIA GT 710 and 16 GB RAM: render at a low internal
  resolution and scale up, so it holds 60 FPS at 1080p.
- No paid service, no purchase, no API key, no account. Cost must stay $0.

## The game
Original name and branding. Required: polished animated main menu; responsive movement; fast-paced combat; several
weapons; several enemy types with distinct AI; progressive difficulty; several environments or levels; boss battles;
health and damage; upgrades and progression; particle effects; dynamic lighting where practical; sound effects and
background music; pause menu; settings menu with adjustable audio; fullscreen and windowed modes; persistent save;
game-over and restart; clear controls and instructions; at least 20 minutes of meaningful gameplay. Assets must be
original, generated in code, or properly licensed. Prioritise polish, responsiveness, stability and fun over complexity.

## Engineering standard
Modular architecture, clear responsibilities, reusable components, consistent naming, proper error handling, efficient
resources, pinned dependencies, reproducible build, automated tests where practical, structured logging, performance
profiling, safe file handling, minimal dependencies, no hard-coded machine paths, no unfinished core features, no
placeholder screens, no fabricated test results, no success claim without evidence. Keep a short `docs/` folder in the
project: design, architecture, how to build, test results.

## Delivery
A runnable `.exe` that needs no Python, no admin rights, no internet, no API key, shows no debug console, and carries
every runtime file it needs. Launch the packaged .exe yourself from the Desktop folder and check it works: a successful
build is not a successful release. Report honestly what you verified, how, and what you could not verify.
