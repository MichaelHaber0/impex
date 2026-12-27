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

## What it is
`deploy/model-host/`: `create.sh` (asks Oracle for the server), `install.sh` (runs on it by itself), `ask.mjs` with
`impex-model-ask.{service,timer}` (runs on the owner's server and asks for the free one), `gateway.mjs` (the door: password, list, one question
at a time), `models.json` (the checked list). Decision and limits: [ADR-0416](decisions/0416-own-open-models-on-oracle.md). Test results:
[own-models-2026-12-27.md](evals/own-models-2026-12-27.md).

## When something is wrong
- "in use already": the account has an Arm server. "only N GB are left": old disks take up the 200 free GB. Nothing was made in either case.
- The Models page cannot reach it after 20 minutes: in Cloud Shell, `ssh -i ~/.ssh/impex-models ubuntu@<address>` and `sudo tail -50 /var/log/impex-models-install.log`.
- Asking without a page: `/var/lib/impex-model-ask.json` on the server says how it stands. To end it early, and always before
  you upgrade the Oracle account to a paid one, delete the policy `impex-models-ask` in
  Oracle's Identity page.
- To remove it: first press **Disconnect** on IMPEX's Models page (Oracle gives the address to somebody else later). Then Oracle page, Compute, Instances, `impex-models`, Terminate, with "permanently delete the attached boot volume".
