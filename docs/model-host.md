# Your own model server on Oracle, free

One more Oracle server, inside what Oracle gives for free, that runs open AI models for IMPEX. No limits, no account with an AI company,
and what is asked there goes to nobody else. It is slow: two processor cores need a minute or more for an answer. So IMPEX asks it when no
other free model can answer, or when you name one of its models ("ask qwen3 8b: ...", "which models are on my own server?").

## Set it up (once, about 5 minutes of your time)
1. Open [cloud.oracle.com](https://cloud.oracle.com) and sign in. At the top right press the small `>_` sign, then **Cloud Shell**. Wait until a black
   window shows a line that ends in `$`.
2. Paste this one line there and press Enter:

   ```
   bash <(curl -fsSL https://raw.githubusercontent.com/MichaelHaber0/impex/main/deploy/model-host/create.sh) --unattended
   ```
   It looks at what your account uses, and stops if a new server would go above the free allowance. Free servers are often all taken, so your running
   server asks Oracle every five minutes from then on, for 30 days, and you can close the page. IMPEX tells you when the server is there; then paste
   the same line once more. (Without `--unattended` the page itself asks and has to stay open. Never do both at once.)
3. It then says DONE and prints one last line, an address and a password. About 10 minutes later open IMPEX, **Settings**, **Models**, **Your own model
   server**, and paste that line there. Put it nowhere else: whoever has it can use your server.

The server then downloads its models by itself for about an hour.

## IMPEX's own computer
The same server also carries a computer that belongs to IMPEX: Linux with a screen, a browser, an office and room for files, always on, also when your PC is off.
There is nothing more to do: the line you paste connects both. IMPEX uses it for web pages, programs and files when your PC is not there, or when you say so ("do it on your own computer").
Your sign-ins and files are not on it. "How is your own computer?" shows how it stands; "start your own computer fresh" deletes all that is on it.
It is ready about ten minutes after the models' door. Decision and limits: [ADR-0469](decisions/0469-impex-has-a-computer-of-its-own.md).

The always-on IMPEX on the first server needs the line as well: paste it there too (open IMPEX at its web address, **Settings**, **Models**), or be signed in to the same IMPEX account on both.

## What it is
`deploy/model-host/`: `create.sh` (asks Oracle for the server), `install.sh` (runs on it by itself), `ask.mjs` with
`impex-model-ask.{service,timer}` (runs on the owner's server and asks for the free one), `gateway.mjs` (the door: password, list, one question
at a time), `models.json` (the checked list), `computer/` (IMPEX's own computer). Decision and limits: [ADR-0416](decisions/0416-own-open-models-on-oracle.md). Test results:
[own-models-2026-12-27.md](evals/own-models-2026-12-27.md).

## What Oracle gives for free, and what is used
Oracle's list, read 2026-12-27: [Always Free Resources](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm).

| Free | Used for |
|-|-|
| 2 Arm cores, 12 GB of memory | all of it: the model server and IMPEX's own computer, once Oracle has one free |
| 200 GB of disk | all of it: the running server, and whatever is left (150 GB at most) for the models |
| 5 copies of a disk | up to 4: the same line lets Oracle copy the running server's disk every night (one a day kept a day, one a week kept eight days) |
| 2 small servers (1 GB each) | one runs IMPEX. A second one would take 50 GB of disk from the models and is too small to run one |
| 2 databases, 20 GB of file storage, a load balancer, 3,000 mails a month | nothing: IMPEX keeps its data in files on its own server, and none of these would make it better or faster |

To get the running server back from a copy: Oracle page, Storage, Boot Volume Backups, pick the newest, **Create boot volume**, then make a small server
(VM.Standard.E2.1.Micro) from it. A copy is a whole disk, so it needs free room in the 200 GB: remove the broken disk or the model server first.
The new server has a new public address: set it at duckdns.org for IMPEX's names.

## When something is wrong
- "in use already": the account has an Arm server. "only N GB are left": old disks take up the 200 free GB. Nothing was made in either case.
- "Locking the one paid kind of server": Oracle lists its paid A2 servers for free accounts too. The line switches them off for your account (a free rule,
  `impex-free-only`, under Governance, Quota Policies) and goes on when Oracle confirms it. Leave the rule there.
- The Models page cannot reach it after 20 minutes: in Cloud Shell, `ssh -i ~/.ssh/impex-models ubuntu@<address>` and `sudo tail -50 /var/log/impex-models-install.log`.
- "IMPEX's own computer is not running" after half an hour: there, `sudo journalctl -u impex-computer -n 40`; `sudo bash /opt/impex-computer/setup.sh build` sets it up again and keeps its files.
- To try all of it: `MODEL_HOST_KEY=... node scripts/probe-own-computer.ts --url https://<address>`.
- Asking without a page: `/var/lib/impex-model-ask.json` on the server says how it stands. To end it early, and always before
  you upgrade the Oracle account to a paid one, delete the policy `impex-models-ask` in
  Oracle's Identity page.
- To remove it: first press **Disconnect** on IMPEX's Models page (Oracle gives the address to somebody else later). Then Oracle page, Compute, Instances, `impex-models`, Terminate, with "permanently delete the attached boot volume".
