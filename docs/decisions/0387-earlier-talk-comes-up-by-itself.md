# ADR-0387: What was said earlier comes up by itself, on both lines

Status: accepted (2026-12-24). Builds on ADR-0055, ADR-0109, ADR-0135, ADR-0305 and ADR-0366. Issues E-1670..E-1680.
Every number, live answers and what went wrong: [`docs/evals/recall-2026-12-23.md`](../evals/recall-2026-12-23.md).

## Context
The owner asked for "better active recall in chat". A made-up person with ten weeks of talk then asked 40 things whose answer was in it.
On the owner's line the earlier words were in front of the model for 2 of them, those said in the last six hours. On the public number it was
25 of 40, by exact words only, and for 15 of 30 messages that had nothing to do with it something came up all the same. "Plan a dinner"
never brought up an allergy on either line. The `recall` tool searched notes only, so on the owner's line what was not saved as a note was
gone, although every chat is kept.

## Decision
1. **One engine for both lines** (`src/shared/recall.ts` with `words.ts`, `days.ts`, `lasting.ts`, `meaning.ts`, `notes.ts`), pure code, no model
   call. An exchange is what they wrote, what IMPEX answered and what it was said in reply to, so "14, two of them kids" is known to be about
   the garden party. It is found by
   - the word stems it shares with the message, near words (a small list: vendor, supplier), the one word a mistyped one can have been;
     rare words count more, their own things ("my supplier") and names they gave ("my dog Rex", "the kids") count more;
   - the day: "yesterday", "last week" for what was said then; "what do I have on Friday", "who is coming on the 27th" for what was said *for*
     that day ("tomorrow at 9", "every Wednesday"), on the person's own clock;
   - what matters for it (point 3) and what it means (point 4).
   A message that leans on the one before ("how much was that", "yes do it") is read together with it.
2. **It stays silent when nothing fits.** One shared word is not enough unless they ask about the past or their own things. A greeting, thanks, a sum,
   a translation, a question about the world bring nothing up. This was measured as strictly as what is found.
3. **What matters comes up without a shared word** (`lasting.ts`): eighteen kinds of lasting things people say about themselves, and what each
   matters for: an allergy or a fast for a dinner, a shoe size for sneakers, an expiring passport for a trip abroad, a wheelchair for a place to
   eat. What does harm when it is forgotten (health, food, body, access) comes first, also when it is about somebody they name. Fixed rules,
   not a guess of a model.
4. **By meaning, without a model** (`meaning.ts`, `meaning.br`): "who's taking the pictures" finds "our photographer is Jonah". A table of 27,558
   English words and word pieces with 128 small numbers each; a text is the sum of its words. 1.6 MB in the repository, about 4 MB in memory, some
   20 microseconds a message. It only ranks: nothing is decided, sent or deleted by it. At most four lines come up by it alone (one or
   two unless they ask for a fact of their own), and the model is told that they only come near. Made by `scripts/build-meaning.ts` from
   potion-base-8M (Minish Lab, MIT, in turn from BAAI/bge-base-en-v1.5, MIT).
5. **What the model reads**: at most four lines, six when they ask about the past or their own things, two or three for a model with a small
   window, each with its day, their words and, when it is wanted, the answer. What is in view already is left out; a change of mind stands
   after what it changed. When they refer to something that is nowhere, the model is told to look for it with other words and never to
   make it up; asked about a day on which nothing was said, it is told so, with what was said nearest to it (E-1680).
6. **Saved notes are matched the same way** on both lines, so "whos our knife vendor" finds "Our supplier for knives is ...".
7. **The owner's line** (`src/memory/talk.ts`) reads the saved chats (app, iMessage, Telegram, calls, older parts too) into memory, in small
   steps after a start, at most three million characters; nothing is written a second time. `recall` searches and opens past talk, `forget`
   hides it for good (`data/forgotten-talk.json`, ids only). Not recalled: texts IMPEX, a helper or another program wrote, and anything that
   looks like a credential.
8. **Security of the prompt**: an answer given after something from outside was read is never quoted into the system prompt, only named; the
   `recall` tool opens it as outside text, which taints the task. A chat with private business data is not quoted into one that may go to
   other providers (S-02): there the model gets the id, and opening it makes the task private.
9. **The public line** (`src/public/talk-index.ts`): a search index in the sealed store, words only as keyed marks under the account's own key,
   each row bound to its account and message. It goes with the message (deleted, forgotten, account closed). Old messages are read in 200
   at a time. What a message means is worked out in memory only, for the accounts that wrote last (at most 10,000 exchanges, 2.5 MB), and
   dropped when anything of the account is deleted. A message with a credential is never brought up; one about a password only when they
   ask for one. A step in the background gets notes, no talk. Words of earlier talk do not go into web searches after a page was read, as with
   notes. One person's talk is never looked at for another: the account is part of every query and of every key.

## Measured
| | Owner's line before | now | Public number before | now |
|-|-|-|-|-|
| First made-up person: found, of 40 | 2 | 40 | 25 | 40 |
| something needless, of 30 | 0 | 0 | 15 | 0 |
| Second made-up person: found, of 35 | 0 | 35 | 25 | 35 |
| something needless, of 25 | 0 | 0 | 9 | 0 |

`npm run eval:adaptive` (part of `npm run check`) measures this each time and fails under 90 of 100 found or over 10 of 100 needless. The engine
knows both people by now, so this only shows that nothing gets worse. How it does on people it has never seen: twenty-one more were written, three
at a time, and tried once before anything was changed for them. The last six: **80 of 108 found, something needless for 8 of 48** plain messages.
Their misses were then worked on too, so there is no such number for the last state of the code.

An outside measure is LoCoMo (long talks and questions by other people; CC BY-NC, so not in the repository). On the half whose misses were never
looked at (776 questions) the line that holds the answer is among the first four for 57.7 % (exact words, as before: 40.2 %), among the first ten
for 68.5 % (50.0 %).

@LIVE@

Cost: no model call; on average 65 to 130 characters a message. @SPEED@

## Tried and not taken
- **The word vectors IMPEX has** (`src/memory/semantic.ts`): they need Ollama on the PC, so neither the server nor the public number has them. A
  local model of that kind takes 100 MB and more where the public line has 180, and a hosted one would send people's words to one more company.
- **Other word tables**: GloVe puts brother next to sister and cat next to dog; fastText and Numberbatch are CC BY-SA.
- **A model that picks the memories** for every message: one more call out of the free allowance, and seconds of waiting before each answer.
- Lines found by meaning for any question that says "I" (6 more needless lines, none found more), a lower limit for them (3 found, 5 needless),
  meaning added to the words' own score, and joining messages that follow each other and share a word (LoCoMo 57 % to 49 %).

## Limits
- On people it has never seen not everything comes up: see above. What takes two steps of thought ("who is filling in for Tomas" when it says "while
  he's gone") mostly does not. `recall` and `search_memory` are there for those.
- A line can come up on two shared words, or because it is near in meaning, and still be beside the point; the model is told that it is context.
- Near words, the kinds of lasting things and the meaning table are English. Other languages are found by their own words.
- Names in small letters are known from phrases that give them ("my sister noa", "called rex") or an answer to "what's her name".
- Without a known or likely time zone a day is taken half a day wider on both sides, and lines say "3 weeks ago" instead of a date.
- What is asked to be forgotten is hidden in the chats of the machine it was asked on (E-1678).
- The index is not counted into a person's storage allowance on the public line (E-1679).
- On the public line an old answer is quoted like the last dozen messages: as data, not in the system prompt, and it may repeat what a page said.
- A weak free model may still pass over a line it was shown: in one live run it was asked for sneakers and did not mention the shoe size.

## Way back
The public tables `talk` and `talk_terms` are made at the first start. The release before ignores them, and its deletes still clear them through
triggers; messages it stores in between are read in when the new one is back, but the older one does not find what the new one stored,
because that is no longer written to its own search table. The owner's line writes nothing but the list of what is forgotten.
