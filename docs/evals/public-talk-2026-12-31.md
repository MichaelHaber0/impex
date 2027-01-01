# Invented people text the public number on live free models, 2026-12-31

Where: a cloud Linux container without any provider key. Real: the whole public line (accounts, seats, chat layer, model gate, broker, web
server), four open models on Kilo (flint-v1.1, beam-contributor, solar-mini-4-5, glyph-cluster) and one that sees (nemotron-3.5-super-vl),
the web, MET Norway. Stand-ins: Photon (a pretend phone), the clock, the ear for voice notes; this world has no voice to speak with.
Everybody in it is invented; nothing was sent to a real number. Command: `npm run eval:talk:live` (`evals/public-talk-live.ts`; new:
`--set fresh` for ten new people in `evals/public-talk-fresh.ts`, `--trace` for every model call of an answer, a photo step).
It is **not** the server: Groq, Gemini, a real iPhone and real Photon were not part of it. Kilo allows about 200 requests an hour for
one address, so a run of everybody is spread over several commands.

## Runs
| Code | People | Checks | Answers |
|-|-|-|-|
| c0be844 (main before this work) | all 21 of the first cast | 444 of 453 | 82 by a model, half within 7.5 s, slowest 431.7 s (a job of four steps); 191 model calls, 10 failed |
| c0be844 | gus, tasha, with `--trace` | 32 of 34 | 7 by a model, half within 11.2 s |
| 6965644 and the review's diff | the six who had failed a check: maya, sofia, derek, tasha, gus, zoe | 124 of 124 | 23 by a model, half within 11.5 s, slowest 336.5 s; 64 model calls, 5 failed |
| 6965644 | new people: pia, theo, ana, rob, eve, then the run stopped at sam (a fault of the cast, repaired) | 6 checks failed | |
| 6965644 and the review's diff | new people: sam, dan, mia, kai, ines | 86 of 90 | 16 by a model, half within 7.2 s, slowest 46.0 s; 36 model calls, 3 failed |
| the review's diff | mia alone | 17 of 17 | the model took the right day this time |
| 5bb2c0d (with E-2977, E-2978 as first written) | dan, mia, eve | 49 of 53 | the four are eve's photo (E-2976); 10 by a model, half within 21.1 s; 20 model calls, 3 failed |

The times are those of four keyless models from one address, not the server's: there Groq and Gemini answer first.

## What the nine failed checks of the first run were
| Who | What a person got | What it was |
|-|-|-|
| gus (3) | "forget that" after "what do u know about me": the note stayed and IMPEX asked which one | E-2966, fixed: lines of a list count together when the message before asked what IMPEX knows |
| zoe (2) | "No file was made" added to the answer that started the job; the PDF of a four-step job came after the run's eight minutes | E-2965, fixed; the job itself ends (336 s in the second run) |
| leo | a sentence said twice in one answer | E-2961, fixed (`saidOnce`) |
| sofia | a birthday kept as a date, which the check did not know | the check, not the line |
| derek | a web search refused for the container's address | the container |
| tasha | "my models didn't answer" once | E-2969, open: not seen again in three runs |

## What the new people showed
| Who | What a person got | What it was |
|-|-|-|
| pia | "To be clear: no text was sent to anyone" under an answer about privacy | E-2970, fixed, and narrowed again by the review (E-2972) |
| eve | a photo of a receipt: no answer at all, and the two texts after it waited more than 200 s | E-2976, open. The one keyless model that sees answered 502 every time (three runs); the texts wait with the photo |
| dan | "no wait make it 6:30": two reminders, 6:00 and 6:30 | E-2977, fixed |
| mia | "tmrw at 9am": set for the day after, then set again for the right day while the wrong one stayed | E-2978, fixed |
| ana | a voice note asked for: "I can't make voice notes right now" | right in this world, which has no voice; on the server it is ADR-0531 |
| theo, rob, kai, ines, sam | every check passed: reminders in other words, a CSV added up and made a spreadsheet, part of a sentence kept, a letter changed, a call link | |

## Read, not only counted
- Who made IMPEX: one model answered with its own maker in the first run (E-2964). Fixed for the plain question; the review found the
  first cure replaced right answers too (E-2973) and narrowed it. Still passing, by the review: "OpenAI." alone as an answer.
- A model that cannot do something walks through several tools before it says so (E-2968, open): the answer is right and late.
- The voice was measured apart, on the server with the line's own key and made-up sentences: ADR-0531.

## Not measured
The server's own models; a real phone; a voice note or a call heard by a person; pictures with a model that sees (the keyless one failed
every time); more than one run of each new person.

## 2027-01-01: after the repairs of E-2976, E-2979 and E-3021 (PR 547)
Same world, same four keyless models, `--trace`; one run each, a sample and no rate.
| Code | People | Checks | What the misses were |
|-|-|-|-|
| the repairs of E-2976 and E-2979, before E-3021 | gus | 22 of 23 | E-3021: the note went, IMPEX's answer to "remember that" stayed in the stored chat. Found here, replayed offline (the same on main 3780dda), fixed |
| 4101f2e | gus, hana, sofia, max | 91 of 93 | hana's "forget everything", twice: both models answered 502, IMPEX said that it kept the message (the run does not wait for the second try). gus: every check |
| 4101f2e, then with the last wording of the note for the model | eve, twice | 14 of 16 each | the photo itself, twice: the one keyless model that sees answered 502 again, so nobody read the receipt |

What eve got now: the photo was kept with a sentence about pictures (4 s); her question about it was answered after 31 s ("I couldn't look at the photo
yet ... tell me the total in words"), and the logo she asked for next came after 6 s as a question back and, in the second run, after 24 s as a
picture. On 2026-12-31 the two texts after the photo waited more than 200 s. In one answer a model still added that it has not seen the photo,
although the note tells it to say nothing of it there.
Not seen live: a photo read late (no keyless model read one), and the new question after "forget all of that" (the models saved one note, so none stayed).
