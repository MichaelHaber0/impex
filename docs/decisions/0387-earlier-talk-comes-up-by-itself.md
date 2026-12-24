# ADR-0387: What was said earlier comes up by itself, on both lines

Status: accepted (2026-12-23). Builds on ADR-0055, ADR-0109, ADR-0135, ADR-0305 and ADR-0366. Issues E-1670..E-1679.

## Context
The owner asked for "better active recall in chat". A made-up person with ten weeks of talk then asked 40 things whose answer was in it.
On the owner's line the earlier words were in front of the model for 2 of them, those said in the last six hours. On the public number it was
25 of 40, by exact words only, and for 15 of 30 messages that had nothing to do with it something came up all the same. "Plan a dinner"
never brought up an allergy on either line. The `recall` tool searched notes only, so on the owner's line what was not saved as a note was
gone, although every chat is kept.

## Decision
1. **One engine for both lines**, pure code without a model call (`src/shared/recall.ts`, `words.ts`, `days.ts`, `lasting.ts`, `notes.ts`).
   An exchange is found by the word stems it shares with the message, by near words (a small list: vendor, supplier), by the one word a
   mistyped one can have been, by names the person gave ("my dog Rex"), and by a day ("yesterday", "last week") on the person's own clock.
   Rare words count more, the person's own things ("my supplier") count more, the answer counts too when it is what they want.
2. **It stays silent when nothing fits.** One shared word is not enough unless they ask about the past or their own things. A greeting,
   a sum, a translation, a general question bring nothing up. This was measured as strictly as what is found.
3. **What matters comes up without a shared word**: an allergy, a diet or a dislike for a dinner, a shoe size for sneakers, an expiring passport
   for a trip abroad. Fixed topics in `lasting.ts`, not a guess of a model.
4. **What the model reads**: at most four lines (six when they ask about the past, two for a small model) with the day, their words and,
   when it is wanted, the answer; what is in view already is left out; a change of mind stands after what it changed. When they refer
   to something that is nowhere, the model is told to look for it with other words and never to make it up.
5. **Saved notes are matched the same way** on both lines, so "whos our knife vendor" finds "Our supplier for knives is ...".
6. **The owner's line** (`src/memory/talk.ts`) reads the saved chats (app, iMessage, Telegram, calls, older parts too) into memory, in small
   steps after a start, at most three million characters; nothing is written a second time. `recall` searches and opens past talk, `forget`
   hides it for good (`data/forgotten-talk.json`, ids only). Not recalled: texts IMPEX, a helper or another program wrote, and anything that
   looks like a credential.
7. **Security of the prompt**: an answer given after something from outside was read is never quoted into the system prompt, only named; the
   `recall` tool opens it as outside text, which taints the task. A chat with private business data is not quoted into one that may go to
   other providers (S-02): there the model gets the id, and opening it makes the task private.
8. **The public line** (`src/public/talk-index.ts`): a search index in the sealed store, words only as keyed hashes under the account's own key,
   each row bound to its account and message. It goes with the message (deleted, forgotten, account closed). Old messages are read in 200
   at a time. A message with a credential is never brought up; one about a password only when they ask for one. A step in the background
   gets notes, no talk. Words of earlier talk do not go into web searches after a page was read, as with notes.

## Measured
| | Owner's line before | now | Public number before | now |
|-|-|-|-|-|
| Talk it was built with: found, of 40 | 2 | 40 | 25 | 40 |
| something needless, of 30 | 0 | 0 | 15 | 0 |
| Talk it was not built with: found, of 35 | 0 | 33 | 25 | 33 |
| something needless, of 25 | 0 | 0 | 9 | 0 |

`npm run eval:adaptive` (part of `npm run check`) measures this each time and fails under 90 and 80 of 100 found or over 10 of 100 needless.
I wrote both talks and the code, so an outside measure as well: LoCoMo (long talks and questions by other people, not in the repository, its
licence is non-commercial). @LOCOMO@
@LIVE@
Cost: no model call; on average 60 to 100 characters a message. Owner's line about 1 ms. Public store of 5,900 messages (727,000 characters):
0.6 ms to store one, 0.1 to 36 ms to recall, 0.94 MB of index beside 1.89 MB of messages.

## Not done, and why
- **Embeddings.** A local model takes 100 MB and more on a server where the public line has 180; a hosted one would send people's words to one more
  company. The outside measure says what that costs: questions that share no word and no topic with the answer stay unanswered.
- **A model that picks the memories** for every message: another call out of the free allowance and seconds of waiting before each answer.

## Limits
- A line can come up on two shared words and still be beside the point; the model is told that it is context, not an instruction.
- Near words and topics are English. Other languages are found by their own words.
- Names in small letters are known only from phrases that give them ("my sister noa", "called rex").
- `data/forgotten-talk.json` is not part of the PC and server sync: what is forgotten on one is hidden on that one.
- The index is not counted into a person's storage allowance on the public line.

## Way back
The public tables `talk` and `talk_terms` are made at the first start. The release before ignores them, and its deletes still clear them through
triggers; messages it stores in between are read in when the new one is back, but the older one does not find what the new one stored,
because that is no longer written to its own search table. The owner's line writes nothing but the list of what is forgotten.
