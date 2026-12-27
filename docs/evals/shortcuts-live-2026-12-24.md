# Shortcuts on real free models, 2026-12-24

The public number's chat (`src/public/conversation.ts`) in a cloud container with ONE free model that needs no key, the real signer and the real
web. Nobody's phone. "Right" = every step read by Claude Code against the wish; nobody else judged, and each wish ran once a round, so
these are counts, not rates. The deployed line has a pool of models with the strongest first; it was not measured.

| Wishes | Model | Code | Right | With a drawback | Wrong or no file |
|-|-|-|-|-|-|
| 14 | solar-mini-4-5-free | first version | 6 | | 8 |
| the same 14 | same | after the fixes | 12 to 13 | | 1 to 2 |
| 16 new | same | same | 12 | | 4 |
| 24 new | same | d4f32646 | 15 | 3 | 6 |
| the 10 worst again | same | after the fixes | 8 | | 2 |
| 24 new | same | 01376974 | 8 | 3 | 13 |
| 15 of those that failed or were half right | nemotron-3.5-lightning | after the fixes | 10 | 3 | 2 |
| 12 new | same | same | 6 | 3 | 3 |
| the 6 weak ones again | same | after the fixes | 4 | 1 | 1 (the model did not answer) |

- Wishes nobody had fixed for are the honest figure: 12 of 16, 15 of 24, 8 of 24, 6 of 12 fully right.
- The owner's agent with nemotron: "make me a shortcut that splits the bill with a tip" in 29 s, "make it ask for the number of people first" in
  37 s, both files signed and right.
- What went wrong most: a value picked by the person where a random one was wanted, "done" said when a timer starts, a moment ("when I stop my
  alarm") turned into a tap, asking back instead of deciding. Each has a test (`shortcut-promises`, `shortcut-phone`, `shortcut-tools`, `shortcut-public`).
