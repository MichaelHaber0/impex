# Two steps only the owner can do

Everything else is built and runs by itself. Neither step is urgent; IMPEX works without them. Neither may cost anything.

## 1. The free server for your own AI models
1. Close any old Cloud Shell page. Then do steps 1 and 2 of [model-host.md](model-host.md) (one line to paste, ending in `--unattended`).
2. Close the page. Your server asks Oracle every five minutes for 30 days. IMPEX writes to you when the server is there, when asking has ended,
   and when it could not ask for a whole day. Each message says what to do next.
3. After "Oracle gave you the free server": paste the same line once more, and paste the one it prints in IMPEX, Settings, Models, "Your own model server".

## 2. Vaaya and OrcaRouter for the public number
1. Look in both accounts: no payment card, no credit. Zro is for you only, its terms forbid serving other people.
2. Paste both keys in IMPEX on your PC, Settings, Models. Your own IMPEX uses them at once. Never put a key in a chat.
3. The public number does not get them by itself, on purpose: nothing in IMPEX's own data folder may change the public number's secrets. They are
   carried over once, by hand. If that was not done yet, open the project and write "the keys are pasted, the accounts have no card and no credit".
   For whoever does it: `VAAYA_API_KEY` and `ORCAROUTER_API_KEY` from `data/model-keys.json` on the PC go through a pipe, never shown, into
   `/etc/impex-pilot-broker/broker.env` as `IMPEX_BROKER_VAAYA_API_KEY` and `IMPEX_BROKER_ORCAROUTER_API_KEY`; then restart `impex-pilot-broker`.
   Their models rest in the line's list until then and are used within ten minutes after. Then ask each one once.
