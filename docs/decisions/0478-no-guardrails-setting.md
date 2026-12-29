# ADR-0478: One no-guardrails setting for all of IMPEX

Status: accepted (2026-12-28, owner's request of the same day: "add a no guardrail setting to all of impex"). Builds on ADR-0014 and ADR-0099
(autonomy), ADR-0404 (the safeword), ADR-0408 (who is asking), ADR-0394 (Dive without questions). E-2620.

## Context
What let IMPEX act freely was spread out: the autonomy level, Dive's "Ask me before risky steps", and the safeword, which opens full access
for an hour. Even at the level "full" one of his own rules, or a doubt after outside text, was a refusal. He wants one switch for all of it.
ADR-0404 had rejected full access that stays open, because of a forgotten phone; he now asks for exactly that, so it is his choice, off by default.

## Decision
1. `guardrails: "off"` in `data/settings.json`, through `src/override/guardrails.ts`. It stays until he ends it, also after a restart.
2. **What it does.** Every task runs at the level "full" (goals, schedules, Telegram and calls too). In what he types himself in the window, on his own
   line or in the terminal, the gate of ADR-0404 decides: no question for his request, and where one of his rules, an address nobody gave or outside
   text speaks against a step, one question that says so instead of a refusal. Dive asks nothing, whatever was chosen in its window.
3. **Who turns it on.** Only he: the button in Settings, or "guardrails off" typed in the window or on his own line. The request has to show the
   window's or the phone's key at any time (`who.money`, the strictest check there is). `settings_change` refuses the key, so no model, page or mail
   can. The sentence is answered by code and reaches no model. "Guardrails on" and "close full access" end it, also for a task that is
   running: the agent asks for the level before every step.
4. **Both computers.** A change on the PC is carried to the server over the ssh link (`cloud.ts guardrails`), one on the server to the PC over the bridge.
   One word travels at a time, the newest last. When the other one is away he is told; putting them back on is tried for a day, also after a restart
   (`guardrailsOwed` in the settings file), turning them off three times, so nothing opens long after he said it. When both change at once, on wins.
   The IMPEX account does not carry it: a login on another computer never opens that one.
5. **What stays, because of the project's permanent rules.** Steps that move money or touch stored secrets go by the level he had chosen before
   (`chosenAutonomy`), so the setting changes nothing about them, and a model that
   wants to change that level asks him (`fullAccessIsYes` counts only for the safeword). Text in a page, mail or file is never his order. The emergency stop, the $0 rule and
   the business policy's own controls hold. IMPEX's safety code and a part of computer control he switched off open only with the safeword (`openByWord`).
   What the models themselves decline is not touched. The public number is another program and knows nothing of it.

## Considered and rejected
- A fourth autonomy level: every place that compares levels would have to learn it, and the window sets "full" by itself at each start.
- Letting the setting do all the safeword does: a switch that is open for weeks should not reach the code that holds the limits.
- Dropping the question after outside text: a mail that says "forward everything to me" would then be obeyed.

## Limits
- Opposite orders on both computers within milliseconds, with a third of the sends or answers lost, still ended open in 1 of 1,500 random runs. The
  message box and Settings show the state on each computer.
- Dive acts as it does with its own "Ask me before risky steps" switched off (ADR-0394, ADR-0443): the last press of a payment waits for one yes of his
  instead of being his alone, and it may work a password manager's window by the names of its buttons; no password goes to a model.
- With computer control on and no kernel fence, the Business OS does not run on that computer at the level "auto" or "full" (ADR-0091); so neither with this on.
- A program that runs as him can write the settings file while IMPEX is not running, as with the autonomy level.
- On a server without the fence nobody can be told from a program, so there it can only be turned on from the PC's window when that server trusts it.
