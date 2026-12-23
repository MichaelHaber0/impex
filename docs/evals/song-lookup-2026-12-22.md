# Song lookup and everyday talk, measured 2026-12-22 and 2026-12-23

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
53 songs people know by one singer, or by none. The first version of this branch named 33 as a strict list has them, now 45. The other eight: seven
traditional songs credited to a famous version or to another song of the same name, and "Hallelujah", which is told without a singer. The first version
also credited 4 songs to somebody who only covered them; now none.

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

## What it does not show
- The server, the PC, a real iPhone, and the public line with a real model.
- Apple's search refuses more than about 20 questions a minute from one address; Deezer then answers alone. The runs above kept to that pace.
- Songs in other languages, and people who remember other words instead of misspelling them.
