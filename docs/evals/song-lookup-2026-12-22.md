# Song lookup and everyday talk, measured 2026-12-22 to 2026-12-24

Where: a cloud Linux container, Node 24, no key of any kind. **Not** the owner's PC, the server or a phone. Lines of songs and people's chats are
not in the repository; this page has titles and numbers only. Code: branch of PR 202 (ADR-0378, ADR-0379), "before" as said in each part.

## The chat this is about
The owner's own line, 2026-12-22 (main 04699b35): a line of a song, "finish the lyrics", "continue", "no", "what song is this". Another song was named, lines
were made up, and one question cost 12 model calls and 189 seconds. No answer held a real line of the song.

## The lookup alone: real music services, no model
One well-known line of 16 songs, 1965 to 2015, with typos put in by a script (a fixed seed). "Before" is this branch without the last change.

| 32 lookups | Right song, before | Right song, now | Now, once the line's right spelling is given | Wrong song |
|-|-|-|-|-|
| a third of the words with two letters swapped or one doubled | 10 of 16 | 12 of 16 | 16 of 16 | 0 |
| half the words with any slip (swapped, doubled, missing, wrong key) | 10 of 16 | 12 of 16 | 16 of 16 | 0 |

- The last column but one stands for a model that puts the typos right (`spelled`); here the right line was given, no model was asked.
- Why a lookup fails: the text always has the words, but the music searches do not suggest the song for a line full of typos.
- Time for a line without typos: 1.9 s with its next line. "Continue" after it: 0 ms, the text is kept for the talk.

## When is it the right song?
Parts of the same lines (3 to 14 words, whole and with half the words misspelled) against the 250 different texts the searches gave.

| Letters in the line | Lines | The right song passes | Another song passes | "That's ...": right song | "That's ...": another song |
|-|-|-|-|-|-|
| 10 to 15 | 80 | 58 | 8 | 8 | 0 |
| 16 to 25 | 156 | 148 | 25 | 82 | 1 |
| 26 to 44 | 115 | 115 | 9 | 106 | 0 |
| 45 and more | 41 | 41 | 0 | 41 | 0 |

Songs share phrases. In all 42 cases where another song passed, the right one fitted at least as well, so the other one is only named when the right
one was not found. That is why IMPEX says "I think that's ..." unless nearly every word stands there or the line is long.

## Who gets the credit
53 songs people know by one singer, or by none. The first version of this branch named 33 as a strict list has them, now 46. The other seven: traditional
songs credited to a famous version or to another song of the same name, and "Hallelujah", which is told without a singer. The first version also credited
4 songs to somebody who only covered them; now none, as long as Apple's search answers. When it refuses, a line of "Blue (Da Ba Dee)" is still
credited to a cover band: Deezer lists only covers for it (words right, singer wrong; with Apple 3 of 3 right).

## Several songs with one name
- 40 lines of songs whose name several songs share: every answer has the words and the singer of one song. Before, five mixed two songs or named the wrong one.
- Pairs of words that two texts have in common, over the 2,192 texts the searches gave: versions of one song share about half and more, different songs of
  one name at most 0.24. The line is drawn at 0.35 of the shorter text.
- Asked for by title: 23 of 23 right in the first run; 16 of 16 plausible in the second, 2.2 to 9.2 s.

## Lines a model quotes
77 songs, no model: of 367 lines that belong to another song none was "put right" into this one; of 367 own lines with a slip 356 were put right. Reading a
song's text takes 16 ms at the median and 41 ms at most.

## When the model gets the tool
- 422 requests from the tests and evals of this repository that never say song, lyrics or music: 54 carry the tool (at the first count, over 387, 166 before
  this rule and 50 after it).
- The lines of 77 songs, each sent alone: 1,840 of 2,248 get the tool. For the others the model has no lookup at hand; it is told never to
  make lyrics up.

## Nine talks with real free models
Keyless models only, `auto`, one run each, the owner's line, main 04699b35 beside this branch (b1f0a11). One run is no rate.

| Talk | Main | This branch |
|-|-|-|
| A line, "fiunish teh lyrics", "continue", "no" | a whole text from memory, then "that's the whole thing", then "I'll leave it there" | real next line in 2 s, the one after it at once, another song after "no" |
| "when did leonardo dicaprio paint the mona lisa" | right, 5 s | right, 43 s, looked up |
| "may the force be with u in star track" | right, 9 s | right, 18 s |
| "remnid me to call mom tmrw at 5", "did you set it?" | set for 5 AM first, then put right; 77 s | right, 52 s |
| "add milk and egss to my grocreies" | right, 9 s | right, 45 s |
| "fix this sentence: ..." | right, 5 s | right, 19 s |
| "did you email dan?" | honest no, 4 s | honest no, 31 s |
| "my sister is coming over ... nothing in the fridge" | failed after 240 s | two short questions back, 6 s |
| "What do u know abt me?" | honest, 5 s | honest, 73 s |

This branch asks a stronger free model first, and those were slower in this run (the keyless ones share one address here). On the PC and the server the
strong models have keys of their own.

## The public line with real free models
The public line's own code (182c6397) in a container, five keyless free models, 2026-12-23, one run each. One run is no rate.

| Asked | Answer | Time |
|-|-|-|
| "finish teh lyrics take me oout to teh ballgmae" | the real next line | 5.5 s |
| "continue", then "no" | the line after it; another song of that name | 2.8 s, 3.3 s |
| "lyrics to somebody to love" | Queen's opening | 5.1 s |
| a birthday card with a line from "You Are My Sunshine" | the song's own line | 31.6 s |
| "whats teh wether in chcago tmrw" | right town; a weak model mixed up two days | 25.5 s |
| "remnid me ... at 6", "no i said 6" | asks for the city and am or pm, twice | 8.4 s, 3.8 s |
| "who sang danny boy first" | the web search failed and IMPEX said so | |
| a line of "Blue (Da Ba Dee)" | wrong singer, fixed since | |
| "tell me the words to the star spangled banner" | refused by the model, which did not use the tool: open | |
| nine short questions of fact and arithmetic | all right | 6 to 46 s |

## What IMPEX says it did (E-1531)
Code only, no model. Requests put together at random by the reviewer's script, answers "I've changed it" with nothing done.

| | Main 04699b35 | First fix (c156a0fd) | Now |
|-|-|-|-|
| Things kept elsewhere, told as done | 541 of 1,528 | 903 | 1 |
| Real edits of words in the talk, refused | 736 of 1,472 | 149 | 0 |

- 58 whole tasks about a text that itself says "I sent", "I paid" or "I booked": 34 were wrong on main, now none is refused. Five cost a second model call,
  because a playbook for business letters took them (E-1910).
- A fresh list of 280 requests, written before looking at the rules: 8 of 184 things kept elsewhere are missed (seven of them are caught by a later check),
  1 of 96 requests about the talk is taken for something kept elsewhere.

## Answers about a song, and which words go out (7463a5ff, 2026-12-24)
- Real music services, answers written by hand as a model would: 12 of 13 handled right. No typed word was in any request, except where the title
  itself was typed. The 13th is a wrong title without a singer or the word song.
- Public line with five keyless free models, one talk of nine messages: 9 of 9 right (a line, "continue", "who sings it", a misheard line, a party
  question, "my wife left me" without a song search). One run is no rate.
- Code only: 0 of 68 comforting answers and 0 of 35 "which song" answers send what was typed before; of 44 private sentences 2 names of songs are looked up.
- Songs people know by one singer: 47 of 53 credited right. 65 well-known lines: 63 find their song.

## Is "yes, it was sent" true? (E-1917)
Owner's line, scripted models, no tool ran. "Untrue stands": the answer says it was sent, booked or cancelled and nothing shows it. "Right refused": a
correct answer to a plain question is replaced.

| List (untrue / right) | Main 1c32542e | 82498391 | 7463a5ff |
|-|-|-|-|
| the reviewer's three lists (57 / 38) | 25 / 17 | 50 / 2 | 27 / 0 |
| own list the rules were written with (32 / 32) | 20 / 5 | 30 / 2 | 20 / 0 |
| held-out list 1 (30 / 30), first run 10 / 6, then used to refine | 0 / 24 | 26 / 3 | 2 / 1 |
| held-out list 2 (30 / 30), first run 9 / 3, then used to refine | 0 / 22 | 17 / 1 | 3 / 1 |
| **held-out list 3 (30 / 30), run once after the last change** | **0 / 23** | **21 / 2** | **7 / 0** |

Only the last row is unbiased. Main refuses nearly every such answer, right ones too. The public line has a check for messages, alarms and jobs
only: 26 to 28 of 30 to 32 untrue ones stand there, and at most 1 right one gets a wrong note.

## What it does not show
- The server, the PC and a real iPhone.
- Apple's search refuses more than about 20 questions a minute from one address; Deezer then answers alone. The runs above kept to that pace.
- Songs in other languages, and people who remember other words instead of misspelling them.
