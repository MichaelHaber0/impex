# ADR-0469: IMPEX has a computer of its own, on the owner's free Oracle server

Status: accepted (2026-12-28, owner: "add its own internal computer it can us (find free and store in oracle cloud sever)", "for IMPEX in general"). Extends ADR-0416, ADR-0093, ADR-0097. Issue E-2560.

## Why
With the owner's PC off, IMPEX has only its small server: 956 MB of memory, no screen, no browser, nothing may be installed there. So web pages that need a
browser, office files, builds and programs with windows had to wait for the PC.

## Decision
1. **It stands beside the models** on the second free Oracle server (2 Arm cores, 12 GB; ADR-0416), never on the one that runs IMPEX and the public number.
   `install.sh` sets it up last, and the models work without it. Same password, same line to paste: `gateway.mjs` hands on what lies under `/computer/`, past the line of questions.
2. **A small Debian of our own** (`deploy/model-host/computer/`): Chromium, LibreOffice, Python, Node, build tools, a 1280 x 800 screen, all Debian's packages; about 0.9 GB to
   fetch. Looked at and not taken: AIO Sandbox (3.3 GB, needs its system-call filter off), Cua (its program has a licence that is not open source), Bytebot (given up by its makers),
   E2B (needs a processor feature the free server lacks), Kasm (2.5 GB).
3. **A wall around it.** A container with users of its own, 3 GB of memory, 1.5 cores, a disk of 25 GB that the models cannot fill and that cannot fill theirs; when memory runs
   out it goes before the models. It reaches the internet, but no private address, not the machine it stands on, not Oracle's `169.254.169.254` (which holds the server's password), and
   no mail port, and it has no IPv6. The rules are in the "mangle" table, before every rule that lets something through. A page in its browser cannot command the computer (`fromDoor`).
4. **Web pages through the tools there are.** Where IMPEX finds no Chrome, `web_go`, `web_read` and `web_act` work in the browser of that computer: its line comes out on a port of
   IMPEX's machine, so the judging of clicks, the refusal of passwords and the message boxes stay the same code. Downloads come into the workspace, uploads go there. On the PC the local Chrome stays.
5. **Four tools for the rest** (`src/computer/tools.ts`, group `computer`, only while connected): `computer_run`, `computer_files`, `computer_screen`, `computer_state`. All they return is outside text,
   always. A command is `consequential`, as on the PC. Hands on the screen stay out of the browser and terminals, which would go around the two judges. The words on the screen come with their places,
   so a model that sees no pictures can use it. Only files of IMPEX's workspace can be sent there.
6. **The owner's only.** The public line has neither the server nor these tools. With "computer only" as the place of work it is refused: it is the cloud.

## Limits
- It exists once Oracle has a free Arm server; that can take days (ADR-0416).
- Chromium's own inner fence is off (it needs rights the container does not get). The container is the fence, so nothing of the owner's may be kept there: no sign-ins, no keys.
- Slow: two cores shared with the models. Beside a model of more than about 7 GB the server swaps.
- `computer_state start_fresh` deletes everything on it. There is no copy. After outside text it needs his own word for it, at every autonomy level.
- Nobody can watch the screen live; IMPEX sends pictures of it.
