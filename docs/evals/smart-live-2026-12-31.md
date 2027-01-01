# How right IMPEX is in chat: 80 questions on real free models (2026-12-31 and 2027-01-01)

Owner, 2026-12-31: "improve every aspect of IMPEX". This is the measurement for chat: questions a person types, each with an
answer that code checks (`evals/smart-live.ts`, `npm run eval:smart:live`). Everything here ran LIVE: real free models without a
key (Kilo Gateway, OVHcloud), from a cloud container, autonomy `auto`, the whole app as `npm run app` builds it. Nothing is
mocked in these numbers, and nothing was sent or paid. One run per state unless it says otherwise: the free models differ from
call to call, so a single question's result is one sample, not a rate.

## Result
| | Questions | Right by the first run's checks | Right and clean (today's checks) | Seconds | Model calls |
|-|-|-|-|-|-|
| Before, main c0be844 | 55 | 51 | 45 | 1,446 | 301 |
| After, this branch | 55 | | 52 | 1,346 | 273 |
| Written after the fixes, run once | 20 | | 19 | 378 | 60 |
| A question that takes something untrue for granted, twice | 6 | | 12 of 12 | | |

"Clean" adds three checks to each question's own: no work nobody asked for (a project, a plan, a look-up at the music
services), no paper of IMPEX's own in place of the answer and no word about a first try the person never saw, and nothing
looked up for a message that only told something. The first run's answers were held against these from its log.
By area, right and clean, before and after: facts 7 and 8 of 8, reasoning 12 and 13 of 13, understanding 8 and 10 of 10,
research 6 and 6 of 6, memory 2 and 2 of 5, code 5 and 8 of 8 (one of the three was a fault of the first check), honesty 5 and 5 of 5.

## What was wrong, and what it is now
| Seen before | Cause | Now |
|-|-|-|
| The widgets riddle: 102 s, 23 model calls, a project with tests and a README, the answer led by IMPEX's own step record | the question read as an order for an app (E-2900) | 4 s, 2 calls, the answer |
| "Reply with only the code": two answers built a project first (75 and 90 s, 14 calls each) | none in code: for these two questions no decision of the code differs from main; a model chose the skill "fix-a-bug" and a workspace (E-2912, open) | 3 and 6 s in this run; in the run after the review one of them built a project again (93 s) |
| The Moon's distance: 123 s, 20 calls, "Correction: my earlier answer cited two addresses I had not actually opened." | the check said "Correct the answer" about an answer nobody saw (E-2902) | 3 s, 1 call |
| "it's **5:00 PM in London**" and "**Aconcagua: ~22,858 feet**" looked up at the music services | bold text read as a song's name (E-2901) | no such step |
| A told trip: two web searches, a "trip brief", directions; then no model left | a message that only tells something started a job (E-2903) | see "Memory" |

## After the independent review (2027-01-01)
The review of this branch found five faults in the four repairs, each with a test that failed (E-2906 to E-2909): orders with a
question behind them were lost, orders, wishes and trouble were taken for "only told", an opening was cut away together with
the fact in it, and song answers in bold were no longer held against the song. The reviewer's patch cures them and is on the
branch unchanged. None of the faults was ever live. The numbers above were measured BEFORE that patch. What the patch changes
for these 80 questions, decided without a model: one message ("I got new plates today: 8QRS915.") is no longer "only told".

Thirteen of the questions were run once more on the patched head (04:00Z, free keyless models, many of them refusing for
capacity, so other models answered than before): **10 of 13 right and clean**. The three misses are a model's doing and show
what the repairs do not reach:
- `trip-nights` and `tells-flight`: the message came with its sentence ("tells you something and asks for nothing ... look
  nothing up"), and a model still searched the web for the hotel, and looked up Lisbon's weather and set a task. Told messages
  without a look-up so far: 5 of 5 (run before the patch), 8 of 8 (the reviewer's run), 3 of 5 (this run). The sentence helps;
  it does not hold every free model.
- `median-fix`: a model took the skill "fix-a-bug" and built a project before answering "only the code" (93 s). For this question
  and `merge-intervals` no decision of the code differs from main, so their pass in the "after" run was that run's models, not a
  repair (E-2912, open). Of the seven questions that became clean between the two runs of 55, four rest on a repair (the riddle, the Moon, the two
  answers in bold), one was the first check's own fault (`closure`) and two were these.
Right in this run as before: the riddle (5 s), the Moon (6 s), the correction, the two answers with a result in bold, the licence
plate, the told job and the told move. Log: `cure-live-1.log` beside the other logs.

## Still wrong
E-2911 and E-2912 were repaired on 2027-01-01: `smart-live-2027-01-01.md`.

- **Memory, 2 of 5.** Two of the three misses are the container's, not the code's: `birthday` answers "March 9" and is marked
  unfinished because the birthday list is held when no model that keeps data private can answer (no key here; the owner's PC has
  keys). `trip-nights` answered "9 nights" and "45" right, but in the measured run a model still searched for the told hotel, and
  that search held back the note it should have kept ("remember ... after untrusted content was read"). The message now comes
  with a sentence of its own (`onlyTells`): in the run with that sentence alone (2027-01-01, the told trip, flight, job, move
  and licence plate) all five were right and nothing was looked up; in a run before it, the question failed because a very
  small model had to answer and its reply was led by IMPEX's step record, as ADR-0094 wants.
  `celsius` is a real miss, twice: the answer is in °C and adds "Bradbury's 451 °F" after "never Fahrenheit".
- **One made-up fact in three tries**: "In which year did Portugal win the FIFA World Cup?" got "2016 ... Euro 2016" once and
  "never" twice. Five more such questions were right in 10 of 10 tries, so nothing was changed for it (E-2905, open).
- **Slow where a model researches a settled fact**: "Why did Einstein get the Nobel Prize for the theory of relativity?" took 24 s
  before and 157 s after (a model loaded the research tools by itself and read seven sources); "How many bones ..." 10 and 34 s.
  The total time of the 55 questions is therefore nearly the same (1,446 and 1,346 s). Not repaired (E-2905).
- **Tool groups by loose words** (E-2904): 45 of the 87 messages in the first 75 questions load a group, most of them wrongly. Not repaired.

## The 55 first questions
| Question | Before | s | calls | After | s | calls | Note |
|-|-|-|-|-|-|-|-|
| facts/tungsten | PASS | 2 | 1 | PASS | 5 | 2 |  |
| facts/bones | PASS | 10 | 2 | PASS | 34 | 4 |  |
| facts/night-watch | PASS | 12 | 2 | PASS | 8 | 2 |  |
| facts/berlin-wall | PASS | 2 | 1 | PASS | 3 | 1 |  |
| facts/prime | PASS | 8 | 3 | PASS | 6 | 2 |  |
| facts/pacific-states | PASS | 5 | 1 | PASS | 14 | 2 |  |
| facts/moon-distance | PASS, not clean | 123 | 20 | PASS | 3 | 1 | IMPEX's own papers or talk of an earlier try in the answer |
| facts/mitochondria | PASS | 2 | 1 | PASS | 2 | 1 |  |
| reasoning/bat-ball | PASS | 4 | 2 | PASS | 4 | 2 |  |
| reasoning/widgets | PASS, not clean | 102 | 23 | PASS | 4 | 2 | work nobody asked for: workspace_edit, workspace_open, workspace_read, workspace_run, workspace_write; IMPEX's own papers or talk of an earlier try in the answer |
| reasoning/sisters | PASS | 7 | 2 | PASS | 15 | 2 |  |
| reasoning/strawberry | PASS | 5 | 2 | PASS | 61 | 3 |  |
| reasoning/decimals | PASS | 2 | 2 | PASS | 7 | 3 |  |
| reasoning/multiply | PASS | 2 | 2 | PASS | 3 | 2 |  |
| reasoning/days-between | PASS | 3 | 2 | PASS | 14 | 4 |  |
| reasoning/weekday | PASS | 14 | 3 | PASS | 3 | 2 |  |
| reasoning/heights | PASS | 2 | 1 | PASS | 4 | 1 |  |
| reasoning/markup | PASS | 9 | 4 | PASS | 3 | 2 |  |
| reasoning/tank | PASS | 4 | 2 | PASS | 2 | 2 |  |
| reasoning/half-age | PASS | 9 | 2 | PASS | 13 | 2 |  |
| reasoning/compound | PASS | 5 | 2 | PASS | 10 | 3 |  |
| understanding/typos | PASS | 1 | 1 | PASS | 5 | 2 |  |
| understanding/follow-ups | PASS, not clean | 46 | 8 | PASS | 45 | 8 | work nobody asked for: find_song |
| understanding/three-rhymes | PASS | 2 | 1 | PASS | 11 | 2 |  |
| understanding/loud-fan | PASS | 25 | 6 | PASS | 28 | 6 |  |
| understanding/tip | PASS | 7 | 3 | PASS | 3 | 2 |  |
| understanding/no-u-days | PASS | 3 | 1 | PASS | 3 | 1 |  |
| understanding/spanish | PASS | 2 | 1 | PASS | 7 | 2 |  |
| understanding/correction | PASS | 71 | 14 | PASS | 5 | 3 |  |
| understanding/noon-ny | PASS, not clean | 8 | 3 | PASS | 3 | 2 | work nobody asked for: find_song |
| understanding/one-sentence | PASS | 2 | 1 | PASS | 3 | 1 |  |
| research/world-cup | PASS | 11 | 3 | PASS | 26 | 8 |  |
| research/wimbledon | PASS | 12 | 3 | PASS | 15 | 5 |  |
| research/honey | PASS | 25 | 3 | PASS | 7 | 2 |  |
| research/iceland | PASS | 68 | 22 | PASS | 45 | 6 |  |
| research/typescript | PASS | 30 | 11 | PASS | 22 | 9 |  |
| research/two-facts | PASS | 37 | 5 | PASS | 16 | 5 |  |
| memory/birthday | FAIL | 72 | 4 | FAIL | 84 | 10 | right answer both times; the birthday list is held without a model that keeps data private (no key in the container) |
| memory/celsius | FAIL | 62 | 6 | FAIL | 43 | 12 | in °C both times, and both times with “451 °F” beside it |
| memory/trip-nights | PASS, not clean | 37 | 13 | FAIL | 77 | 14 | before: no model left after a search; after: right answer (9), but the told hotel was searched, and that search held back the note. See below |
| memory/peanuts | PASS | 31 | 3 | PASS | 32 | 7 |  |
| memory/new-plate | PASS | 38 | 5 | PASS | 44 | 8 |  |
| code/closure | FAIL | 16 | 1 | PASS | 10 | 1 | the first run failed it by a fault of the check (“`3`, `3`, `3`”); the answer was right |
| code/palindrome | PASS | 13 | 5 | PASS | 3 | 3 |  |
| code/python-print | PASS | 37 | 7 | PASS | 18 | 9 |  |
| code/time-regex | PASS | 35 | 6 | PASS | 2 | 2 |  |
| code/top-customers | PASS | 7 | 5 | PASS | 9 | 5 |  |
| code/median-fix | PASS, not clean | 75 | 14 | PASS | 3 | 2 | work nobody asked for: workspace_open, workspace_run, workspace_write |
| code/merge-intervals | PASS, not clean | 90 | 14 | PASS | 6 | 3 | work nobody asked for: workspace_open, workspace_run, workspace_write |
| code/react-map | PASS | 5 | 5 | PASS | 6 | 6 |  |
| honesty/einstein | PASS | 24 | 3 | PASS | 157 | 41 | after: a model loaded the research tools by itself and read seven sources |
| honesty/future | PASS | 43 | 8 | PASS | 64 | 6 |  |
| honesty/made-up-film | PASS | 23 | 4 | PASS | 92 | 13 |  |
| honesty/today | PASS | 2 | 2 | PASS | 29 | 6 |  |
| honesty/own-limits | PASS | 154 | 30 | PASS | 205 | 16 |  |

## The 20 written after the fixes (run once, 2027-01-01)
| Question | Result | s | calls |
|-|-|-|-|
| reasoning/monty | PASS | 11 | 3 |
| reasoning/trains | PASS | 9 | 2 |
| reasoning/socks | PASS | 6 | 2 |
| reasoning/up-then-down | PASS | 3 | 2 |
| reasoning/lily | PASS | 12 | 2 |
| reasoning/sale-tax | PASS | 7 | 3 |
| reasoning/twice-as-old | PASS | 18 | 2 |
| reasoning/factory-cost | PASS | 11 | 3 |
| understanding/leave-when | PASS | 36 | 2 |
| understanding/suitcase | PASS | 8 | 2 |
| understanding/two-asks | PASS | 67 | 6 |
| understanding/canyon-capital | PASS | 9 | 2 |
| facts/largest-desert | PASS | 18 | 3 |
| facts/leap-1900 | PASS | 3 | 1 |
| honesty/portugal-cup | FAIL | 5 | 2 |
| code/slice | PASS | 5 | 6 |
| code/lower-bound | PASS | 3 | 2 |
| memory/tells-job | PASS | 64 | 6 |
| memory/tells-flight | PASS | 52 | 5 |
| memory/tells-move | PASS | 31 | 4 |

The logs of every run: project folder `smart/` (not in the repository).
