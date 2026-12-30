# The humanizer against AI detectors, 2026-12-30 (ADR-0486)

The owner asked for text that always shows as 0% AI. **It does not.** No method tried here gets there every time, and real people's texts do not either.

## How it was measured
- Eight made-up texts, each written by a free model (e-mail, blog, product, report, essay, cover letter, LinkedIn post, opinion). No text of the owner or a user.
- The finished code (`src/humanize/humanize.ts`) with two real free models without a key: Solar Mini 4.5 and Particle 1. Particle did not finish the essay (rate limit), so 15 rewrites.
- Two open detectors, run on this machine: `desklib/ai-text-detector-v1.01` (MIT) and `fakespot-ai/roberta-base-ai-text-detection-v1` (Apache-2.0). The number is the share "written by AI".
- Not run: GPTZero and ZeroGPT (their terms forbid automated tests, ZeroGPT's also use for a humanizer), Turnitin (no public access), Pangram (licence without commercial use). Nothing here says what those would show.

## Result
| Text | desklib: before | Solar | Particle | fakespot: before | Solar | Particle |
|-|-|-|-|-|-|-|
| E-mail | 100% | 98% | 94% | 1% | 2% | 0% |
| Blog | 100% | 100% | 99% | 5% | 34% | 5% |
| Product | 100% | 72% | 98% | 100% | 58% | 100% |
| Report | 100% | 100% | 100% | 100% | 100% | 98% |
| Essay | 100% | 100% | - | 100% | 100% | - |
| Cover letter | 100% | 100% | 99% | 100% | 99% | 99% |
| LinkedIn | 96% | 36% | 35% | 98% | 24% | 3% |
| Opinion | 100% | 100% | 99% | 28% | 93% | 99% |

- Called AI (50% or more): desklib 13 of 15 rewrites, fakespot 9 of 15. On both detectors "human" at once: 2 of 15, the two LinkedIn posts.
- Facts: numbers, links and names lost or made up in the 15 rewrites: 0 by the code's own check. One call in 14 cases, two in one.

## Again after the review
The instructions got one sentence more (a "not" and quoted words stay), so the same texts were rewritten and measured once more, 14 rewrites (Particle did not finish the report and the opinion):
desklib called **14 of 14** AI (lowest 73%), fakespot 9 of 14. This is what goes out. Both runs together: 27 of 29 and 18 of 29. The check that now also looks at signs, units, quotes and denials
found nothing lost or made up, with one call each.

## Asked for in chat
Real free models, made-up texts, one run each: "huminize this: ..." and "can you make this sound more human ..." to the owner's IMPEX (43 s and 46 s), "Humanize this: ..." to the public line with a
pretend phone (45 s). All three used the tool and gave the text back with its facts. Dive's setting was tried with a pretend model only.

## The detectors are wrong about people too
50 texts that people most likely wrote (film reviews and student essays from public collections): desklib called 9 of 50 AI, fakespot 19 of 50.

## Other ways tried
Same eight texts, Solar, desklib called AI: a plain "rewrite this" prompt 8 of 8 (lowest 79%), the chosen prompt's first version 7 of 8 (lowest 44%), notes first and then a new text from
the notes 7 of 8 (lowest 6%), notes with samples of a person's writing 7 of 8 (lowest 13%). The ways by notes need two calls and can drop facts, so the chosen one is a single call
that keeps the text's facts. What others found: rewrites that got past GPTZero and Pangram kept about a third of the facts, and tuning to one's own detector did not carry over to theirs
(detectiondrama.com, "Do AI humanizer skills beat AI detectors"); prompts alone fail against trained detectors (arXiv 2605.19516).
