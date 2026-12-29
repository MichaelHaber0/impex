# ADR-0416: Open models on a free Oracle server of the owner's own

Date: 2026-12-27. Status: accepted. Extends ADR-0111 (local Ollama) and ADR-0415.

## Context
The owner asked for 100 or more further models, open-source ones that Oracle Cloud can run, each proven to work. Limits: $0 (Always Free only, no
upgrade), the present 1 GB server also carries the public number and must not be touched, business work needs licences that allow it.
Oracle's Always Free today (docs.oracle.com, read 2026-12-27; halved in June 2026): 2 Arm cores with 12 GB of memory, 200 GB of disk in all.

## Decision
- **A second server** (`VM.Standard.A1.Flex`, 2 cores, 12 GB, up to 150 GB of disk), never the one that runs IMPEX. `create.sh` runs in Oracle's Cloud Shell,
  counts what the account uses first, and makes nothing that would pass the free amount. No billing upgrade is ever asked for.
- **Ollama behind a small gateway.** Ollama has no password, so it listens on the machine only. `gateway.mjs` (plain Node, no packages) asks for a 256-bit
  key, lets through the model list and chat, nothing else, works on one question at a time, and writes no question or answer to its log. Caddy puts
  HTTPS before it, under a name made from the address (sslip.io), because IMPEX's own egress proxy takes names on port 443 only.
- **The list is larger than the disk.** The server fills its disk with the best ones and fetches any other when it is asked for, removing the one used
  longest ago; the ones marked `keep` always stay.
- **Which models:** open weights of up to 9 GB, licence Apache-2.0 or MIT as their makers publish it, and right answers in at least two of three small
  tasks through IMPEX's own adapter (`src/models/own-probe.ts`). Llama, Gemma 1 to 3, Falcon and "research only" licences are left out.
- **Outside the rotation.** An answer takes minutes there and seconds elsewhere, so the router asks it only by name (`ownModel`, tool `ask_own_model`) or when
  every other model failed, up to 14 minutes a call; never for a spoken answer. It may take private data. The public line never uses it.
- Thinking is switched off there: on processors small models thought for minutes before the first word.

## What it is worth, plainly
A hundred small models do not add up to a good one. All are weaker than the free hosted models IMPEX uses already; the gain is work that must stay
private, and an answer on the days when every free allowance is used up. Hundreds more would not change that; more memory would.

## Consequences
- `create.sh --unattended` also gives the running server's disk a backup policy (at most 4 of the 5 free copies, only in an account that can have nothing
  paid). Never run on a real account; every call was parsed by Oracle's real program.
- Oracle takes idle free servers back (under 20% of processor, network and memory for 7 days). The kept model stays in memory, which is above that line.
- Free Arm servers are often sold out (2026-12-27: his first real run got that far), and Cloud Shell closes after 20 quiet minutes. So `create.sh
  --unattended` lays the exact order into a private bucket and lets the server that runs already send it (`ask.mjs`, signed as that machine, no key
  kept). The right covers only making a server, ends by itself after 30 days, and is given only when the account's limits allow no kind of server
  that costs money: a right to make one cannot name its size. It names nine single permissions and plain reads of what a server is made of, and Oracle's own launch recipe tied to the one call `LaunchInstance` (E-2187), so nothing can be changed or deleted with it. 
  One exception (E-2186, his real run on 2026-12-28): Oracle lists the paid kind A2 for his free account, and no other paid kind. When
  A2 is the only one, the script sets the account's own free quota `impex-free-only` ("set ... standard-a2-core-count to 0 in tenancy") and gives the
  right only after Oracle answers that nothing of A2 is left in any zone. Any second paid kind, or more A1 than is free, still stops it.
  The program looks for any Arm server before every try and reuses Oracle's retry
  mark after an unclear answer. Programs with a network of their own there (IMPEX, the public number) cannot reach the machine's pass.
  A timer starts it every five minutes for a few seconds; nothing stays in the 1 GB machine's memory.
  The order holds the new server's password, so whoever reads that bucket has it; only the owner and that machine can.
- The line is connected and disconnected only on the Models page, never by a tool: it names where private work goes, and text from a web page must not be
  able to change that. When the server is deleted its address goes to a stranger, so it is disconnected first.
- The gateway waits half a second after a question before its first byte. Without that, Ubuntu's Caddy 2.6.2 passed on an empty answer as a whole one in one
  of some 30 questions on GitHub's Arm machine, 5 of 20,000 on x86: it drops the line when an answer starts while it still closes the question's body.
- Caddy starts again by itself after a failed start. Ubuntu's unit does not, and once on GitHub's machine port 443 was taken at that moment (by
  a program of GitHub's own on 127.0.0.2, found later): the server would have stayed closed for good. The setup job holds the port on purpose now.
- sslip.io is a public name service: were it to lie about the address, Caddy's certificate could be made elsewhere. A name of the owner's own
  can be used instead (`MODEL_HOST_NAME`).
