# ADR-0394: Dive does it without asking

Status: accepted (2026-12-27). Changes ADR-0393 point 5 for whoever switches the questions off.

## Context
The owner after his first real use, 2026-12-27: "skydive works give it no restrictions" (18:26Z) and "stop it from asking for permission it should just
do" (18:28Z). ADR-0393 waited for a press whenever his words had not asked for exactly this step, and made him watch 5 seconds when they had.

## Decision
1. A setting, "Ask me before risky steps" (`asks` in `data/dive.json`). Not chosen, it follows IMPEX: off only where `IMPEX_AUTONOMY` is `full`. The default for
   everybody else stays: it asks. Models cannot change the file (ADR-0281).
2. Off means, in `judge` (`policy.ts`), one place after the rules, so the rules themselves stay as they are:
   - what his words asked for (`words.ts`) is done at once (`go`), with no question and no 5 seconds;
   - anything else that ADR-0393 would hold is shown for 5 seconds and goes on by itself. No and Stop work as before;
   - a press that pays is no longer refused. It waits for one yes from him (kind `pay`), whatever his words were: the project's rule on spending stands, and a
     price can be another one than he thinks. A button that may move money without saying so ("Send" in Venmo, "Approve" in a wallet, "Launch instance") counts
     as one (`mayCost` in `names.ts`): one yes too many is cheaper. It outranks every other reading of the same button;
   - what he said he does or sees himself ("don't send it yet", "delete them but ask me first") still waits;
   - the setting and IMPEX's autonomy are read at each step, so "asks first" counts at once;
   - locking or leaving Windows is possible, as a step like the others.
3. Unchanged: his standing rules and the emergency stop come first; the model must name the effect of each press; what cannot be judged is done another way (the
   model is told to click the button itself; he is not asked). Refused as before: IMPEX's own windows (Dive could answer its own questions and lift its own
   limits), showing a password on the screen, opening anything but apps and web addresses, password managers and password fields.

## Risks taken, for him to know
- A page or a mail that talks the model into something gets 5 seconds of his attention and no more. That includes commands and programs. Words on the screen are still
  never his words, so such a step is always the shown kind.
- Voice counts as his words: a video that says "send it" while a message stands ready can send it.

- What counts as money is a list of places and names, plus an amount in his own words ("send mom 50 dollars"), plus the model's word `pays`. A bank nobody listed, asked
  "send it" with no amount and with a model that says "sends", sends without his yes. The list errs the other way on purpose: it asks once at "Submit" on a page called "Order of the Phoenix".

## Rejected
- No sight of steps he did not ask for: then nobody would ever learn that a page steers the PC. 5 seconds need nothing from him.
- Payments without a press: "Never enable unauthorized spending" is a permanent rule of the project.
