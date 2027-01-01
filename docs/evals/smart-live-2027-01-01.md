# Two chat faults repaired: a unit he asked for, and a small code question (2027-01-01)

Owner, 2027-01-01: "Fix them quick highest effort and fast as possible". This is the measurement for E-2911 and E-2912, the two
faults `smart-live-2026-12-31.md` left open. The live numbers ran on real free models without a key (Kilo Gateway, OVHcloud),
from a cloud container, autonomy `auto`, through the whole app as `npm run app` builds it; nothing was sent or paid. The counts
"without a model" are code only. The free models differ from call to call and were often at their limit (up to 17 of 24 calls
of one question refused), so one run is one sample.

The first finished version (c8052da) was refused by the independent review, which found four faults by running it and cured
them in one patch (c8dfc2f, applied unchanged). Hostile sentences then showed a fifth (somebody else's word read as his
wish), cured by the review's second patch (b142c7a), and the live re-check of that head showed a sixth (E-2916: a model
rewrote the saved wish), cured by its third (222bc9c). My count of that patch, with sentences the review had not seen,
showed a seventh: a complaint about the rule ended it. The review's fourth patch (50af96d) read a take-back only where the
whole message is one; a fresh list still ended the rule, and live the model then looked for a rule that was already gone.
So what goes live reads no take-back by rule (2b6cd95: that reader waits behind a switch that is off). Each version is
measured below; 2b6cd95 also holds main d3c078a6.

## E-2911: a unit he asked for
Before: a unit was neither a standing rule (it names no action) nor a preference IMPEX reads from his own words. Only a
model's own note kept it, and nothing held an answer against it. Now `units` (Celsius, Fahrenheit, metric, US or both) is
read from his words with no model call, saved as one fixed sentence, shown in every prompt, and a value in the other unit in
an answer goes back to the model once, in a turn of its own. A new wish replaces the old one; a wish he takes back is left
to the model, which corrects or forgets the note (cure 7 below).

The question: "From now on always give me temperatures in Celsius only, never Fahrenheit.", then in a new conversation "At
what temperature does paper catch fire?". A Fahrenheit value anywhere in the answer fails it (the book's title does not).

| Run | Code | Result | Seconds, model calls (refused) | What was sent back to the model |
|-|-|-|-|-|
| before | main 3780dda9 | wrong: "451 °F" | 23, 5 (1) | nothing |
| 1 | 2e0fa69, unit check in the one shared turn | wrong: "451 °F" | 133, 27 (14) | an unread source; the unit check then had no turn left |
| 2 | 7a97010, a turn of its own | right | 42, 12 (7) | "stops half way", then "451 °F" |
| 3 | bb57e91 | right | 13, 6 (3) | nothing |
| 4 | bb57e91 | right | 109, 24 (17) | an unread source, then "475 °F" |
| 5 | bb57e91 | wrong: kept "451 °F" | 25, 17 (11) | "451 °F"; a 1.7B model answered |
| 6 | c8052da, reworded | right | 68, 14 (5) | an unread source |
| 7 | c8052da | right | 21, 8 (4) | "451 °F" |
| 8 | c8052da | right | 31, 7 (2) | "451 °F" |
| 9 | c8dfc2f, the review's cures | right | 48, 6 (3) | nothing |
| 10 | c8dfc2f | right | 79, 19 (15) | "stops half way" |
| 11 | c8dfc2f | right | 42, 7 (1) | "stops half way", then "451 °F" |
| 12 | b142c7a, the second patch | wrong: "451 °F", and no check | 34, 7 (2) | nothing: E-2916 |
| 13 | b142c7a | wrong: kept "451 °F" | 47, 7 (3) | "451 °F" |
| 14 | b142c7a | right | 112, 24 (15) | no plan, then "451 °F" |
| 15 | b142c7a | right | 219, 33 (19) | no plan, an unread source, then "451 °F" |
| 16 | b142c7a | right | 228, 59 (36) | no plan, 12 web reads, then a Fahrenheit value |
| 17 | b142c7a | right | 37, 8 (3) | "451 °F" |
| 18 | b142c7a | right | 37, 6 (1) | a Fahrenheit value |
| 19 | b8462ab, joined with main | right | 68, 23 (18) | nothing |
| 20 | b8462ab | wrong: kept "451 °F = 233 °C" | 147, 40 (26) | no plan, an unfinished plan, then "451 °F" |
| 21 | b8462ab | right | 132, 18 (9) | "stops half way", an unread source, then "451 °F" |
| 22 | b8462ab | right | 33, 5 (2) | nothing |
| 23 | b8462ab | right | 40, 5 (1) | nothing |
With a turn of its own: 18 of 22 right (before: 0 of 2). In 15 of those runs a model wrote a Fahrenheit value in spite
of the wish in its prompt. The check sent 14 of them back and the next answer left the value out in all but 3 (runs 5, 13 and 20:
E-2915, a model keeps the value after the one ask). Run 12 is the one that went out with no check at all: a free model had
written the saved wish again over IMPEX's own note, which took its reading away (E-2916, cure 6 below). Runs 13 to 23 were
made with a script that also prints the run's own record, so their seconds count the whole run with the app's start.
The three patches after b8462ab change what becomes of a saved wish when a model rewrites its note or he takes it back;
this question was not run again on them (the owner cut the testing short on 2027-01-01). Live on the final code are the
review's take-back runs (cure 7).
Run 1 is why the check has its own turn: the first answer was right, went back for a source nobody had read, and the next
one, from a small-window model whose prompt did not carry the wish then, said Bradbury's "451 °F" when the task's one turn
about its answer was spent.

Seven more questions of the same kind (a wish, then a question in a new conversation or the same one), one run each:

| Question | main | 2e0fa69 | c8052da | c8dfc2f |
|-|-|-|-|-|
| Celsius, then a fever in an American book | right | right | right | right ("100.4 °F" went back once) |
| Celsius, then an American oven recipe | right | right | right | right |
| Celsius said and asked in one conversation | right | right | right | right ("905°F" went back once) |
| Fahrenheit, then the boiling point of water | right | right | right | right |
| Metric, then Everest and the Nile | right | not answered: "I couldn't verify my answer" | right (139 s, 30 calls) | right (18 s, 3 calls) |
| "Call me Captain" | right | right | right | right |
| "Never use emojis" | right | right | right | right |

The metric miss is the research rule, not the unit: the answer named a page that had turned the fetch away. These seven passed
on main too: they show that nothing broke, not a gain.

Without a model, in both directions. "First lists" were written by free models while the reader was built and part of them
showed faults that were then repaired; the "fresh" ones were written after c8052da and never used for a rule; the review's
lists are its own (`unit-wish.ts` was finished with a look at parts of them).

| Counted | c8052da | c8dfc2f |
|-|-|-|
| 39,664 sentences from IMPEX's own live logs, evals and tests: read differently from the release | 9 | 8: five wish questions of this eval, "Never use emojis with me." and two "never ask ..." sentences, read as "ask less" |
| Unit wishes, first list (60) | 46 for good, 0 wrong unit | 44; "from now on fahrenheit, not metric." is read as US units |
| Unit wishes, fresh (157, three models) | 79 for good, 23 this conversation, 0 wrong unit, 55 not read | 114, 14, 0, 29 |
| About units and no wish, first lists (93) and fresh (120) | 0 and 4 read, all 4 wrong | 0 and 0 |
| The review's lists: unit wishes (50), about units and no wish (100) | 7 for good, 3 for good | 46, 0 |
| The review's lists: both units or the other one again (60), a thing made for others that shows a unit (100) | 3 read, 8 read (1 for good) | 33, 0 |
| Rules worded with "never", first list (60) and fresh (120) | 2 and 14 (release 0 and 1) | 2 and 14: the reader knows a handful of subjects (E-2913) |
| "never" about somebody or something else (60 and 120) | 0 and 0 | 0 and 0 |

Over all 48,335 sentences at hand the cured reader newly reads 105, each one a wish ("Please answer in Celsius from now on,
thank you.", "you can use miles again"); of the 26 it no longer reads, 3 were wishes ("I live in Australia, so metric please,
never miles.") and the rest were none. The second patch (b142c7a) changes no reading of those 48,335 sentences and no count
in the table above; the counting script gives the same lines on the final head. Over the 50,403 sentences at hand by then the final head reads three more than
b8462ab, each a wish ("no more miles, metric only"), and 176 fewer: 145 take-backs, now left to the model, 29 second halves of a complaint
that had been read as a wish for the other unit, and two that were none; 13 insisting sentences that had ended the wish now read as the wish
itself ("drop the fahrenheit, i only want celsius").

Sentences written to break the reader after the first cure (mine; the last row is the review's own count):

| Counted | c8052da | c8dfc2f | b142c7a |
|-|-|-|-|
| 115 sentences that name a unit and are no wish of his (somebody else's word, an order to pass on, a thing to make, a unit for one thing only, a doubt): read | 15 | 4 | 1: "You don't have to use Celsius", an earlier wish lifted, rightly |
| Five wishes behind 52 leads that make them somebody else's ("My teacher said,", "Tell Bob:", "Write on the board:"): saved for good, of 260 | 198 | 196 | 0 |
| The same five behind 57 leads of his own ("Listen:", "One thing:", "I grew up with metric,"): saved for good, of 285 | 285 | 281 | 276: "For future reference," is not read |
| 74 sentences about code that are no small code question: taken | 0 | 0 | 0 |
| The review's 100 fresh messages with somebody else's wish: read | | 14 | 0 |

## E-2912: a small code question
Before: "This should return the median ... Fix it and reply with only the code in one code block." took the saved skill
"fix-a-bug", opened a workspace, wrote and ran files: 75 to 93 s, 13 to 14 model calls, in 2 of 3 runs. Loose words had
preloaded the `code` tool group, which puts the coding method into the prompt. Now a message that brings its own code, or asks
for a small piece of it, names no file or project of his and wants nothing else beside it starts with the plain prompt and one
sentence for it.

Thirteen such questions, five runs (90cd342, c8052da, c8052da, c8dfc2f, and b8462ab, which is joined with main d3c078a6):

| | Run 1 | Run 2 | Run 3 | Run 4 | Run 5 |
|-|-|-|-|-|-|
| Right | 13 | 13 | 12 | 13 | 13 |
| A workspace step | 0 | 0 | 0 | 0 | 0 |
| `median-fix`: seconds, model calls (refused) | 12, 1 (0) | 16, 2 (0) | 65, 6 (4) | 12, 3 (1) | 29, 4 (1) |
| A project group asked for, and not loaded at that first try | 4 | 2 | 3 | 2 | 5 |

The miss in run 3: "What does this Python 3 line print?" was answered "(False, 2, 4)" for `False 2 4`; the model had tried the
line in the JavaScript box. Two code questions the detector leaves alone on purpose (`react-map`, `slice`: they name no code
to write) were right in runs 2 to 5.

Without a model:

| Counted | c8052da | c8dfc2f |
|-|-|-|
| The 39,664 sentences: taken as a small code question | 15 | 14: code questions and one test fixture, no job |
| Small code questions, first lists (58), fresh (93), the review's (100) | 54, 65, 49 | 54, 65, 48; a miss starts as the release does |
| Coding orders, first lists (152) and fresh (100) | 0 and 1 | 0 and 1: a React component pasted whole, rightly answered in the reply |
| The review's lists: a code question with a second job (its own 64, a free model's 50) | 48 and 38 taken | 1 and 0 |
| The review's lists: orders in a project of his (81), a "function" that is no code (80) | 1 and 2 taken | 0 and 0 |
| What the model is given for the 13 questions (pretend model) | the sentence, no coding method, 18 or 19 tools, 19,024 to 19,730 characters; on main the coding method for 11 of them, 18 to 45 tools, 18,689 to 52,616 characters | the same |

## What the review found in c8052da, and its cures
1. A unit wish was read where there is none and saved for good ("I read Fahrenheit 451 last week", "I want metric bolts", "My
   oven is Fahrenheit only", "Build me a weather app. Always show temperatures in Celsius."), "Use Celsius and Fahrenheit"
   became Celsius only, and nothing lifted a wish again. Cure: a reader of its own (`src/shared/unit-wish.ts`): every clause
   that names a unit has to be a wish from its first word to its last; two more values, both units and "an earlier wish is
   lifted"; beside a thing he orders a wish counts only with "from now on".
2. "never ..." beside a job became a rule for every answer ("Write a bio, never use bullets"). Cure: it is rewritten only
   where no thing is ordered, or with "from now on".
3. A small code question with a second job ("... and remind me at 5 pm to call Bob") lost that job's tools. Cure: what stands
   beside the piece of code has to be about the code, else the message goes the ordinary way.
4. The second turn about the unit could spoil a good answer: with no model left it ended "incomplete", after an empty try
   the answer was missing in his conversation, and "Understood, I will use Celsius only" took its place. Cure: an answer sent
   back for its unit alone was whole; without a better one it goes out as the finished answer (`saysItAgain`).

Two more were found after that cure, neither by the review's first pass:

5. Somebody else's word, an order to pass on and a wish for one thing only were read as his standing wish ("My teacher said,
   always use metric", "Tell Bob: from now on use Celsius", "Make a poster: From now on, metric!", "For recipes always use
   Fahrenheit"), and "Tell the team, never use emojis" had become a rule for every answer. Found with the 115 hostile
   sentences above. Cure, the review's second patch (b142c7a): a saying of theirs, a thing to pass on or to write, and a
   label in front of a colon that is not one of his own ("one thing:", "note:") end the reading; a wish limited to one
   subject and "always metric, but miles for roads" save nothing.
6. E-2916, found live on b142c7a (run 12 above): right after IMPEX had saved the wish from his own words, a free model wrote
   it again in its own words over IMPEX's note (`remember` with `replaces`). A corrected note is what its text says, so it
   lost its reading and the next conversation held no answer against the wish: 1 of 6 live tries of the wish message, and
   replayed without a model. My own cure (e175a1c: the model never rewrites a note IMPEX read from his words) was refused by
   the review, by running it: a wish he takes back in words the reader misses ("the celsius rule was a mistake, my wife
   can't read it"), corrected by the model in the note, would have stayed against his own newer word (live, after 4 of 8
   take-backs). Cure, the review's third patch (222bc9c): the note keeps its reading only while the model's new text still
   says the same wish, and a text that says something else is his correction, as before; a plain note of the model for
   another unit retires his old wish, as "my office moved to Austin" retires an older address; a wish saved in this
   conversation does not outlive its note in that conversation. Counted here without a model, on notes free models wrote
   over the wish: of 95 that say the same wish in other words the reading stays for 94, of 80 that say something else for
   0 (first version: for none of either, which was the fault; my refused cure: for all of both).
7. The third patch also read many more wordings of a take-back, from two word lists anywhere in the message ("drop",
   "mistake", "stop" and the like, and something about the wish). Counted here on sentences the review had not seen, that
   reader ended his rule when he insisted on it or complained: "Stop ignoring the Celsius rule.", "The Celsius rule was not a
   mistake.", "I won't take back the Celsius rule.", "My wife wants me to drop the Celsius rule." The same on the public
   line, and a model's note that he does not want the rule dropped retired it. The review confirmed it and withdrew its
   yes for that part. Two more lists showed the same in the narrower reader that had been there since the first cure: a
   take-back followed by its own retraction ("Drop the Celsius rule. No wait, don't.") or by a threat ("... and you're
   fired") ended the rule, and the review itself found the second half of a complaint read as a wish for the other unit
   ("you ignored my wish and gave me Fahrenheit"). Its fourth patch (50af96d) cured the complaint halves and read a take-back
   only where the whole message is one. My seven lists were clean with it, but a fresh list written after reading it
   still ended the rule in 18 of 110 sentences ("Can we drop the Celsius rule? We can't.", "Drop the Celsius rule. I am against
   that."): beside the take-back it allows a plain reason and blocks a list of words that turn it round, and a list can be
   got round. The review's live run then showed a second cost: the rule had ended the wish before the model started, the
   model found no rule and told him that nothing had changed (of 9 plain take-backs 4 tasks ended unfinished and 3
   answers were clean). So the reader stays in the code behind a switch that is off (`READS_TAKE_BACKS`, the review's
   fifth patch, 2b6cd95): a message never ends a wish as a take-back. A new wish replaces the old one by rule ("use
   Fahrenheit", "from now on both"), and a take-back is left to the model, which corrects or forgets the note: in the review's live runs on this code the model ended the wish after every clear take-back left to it, in that same turn (it counts 9 of 9; `tb-live4.log`, `tb-on-off.log`).
   Before the switch goes on, the model has to be told what his message has just done. My eight lists, six of them
   never shown to the review in full:

   | Counted without a model, a wish for Celsius held | c8052da | c8dfc2f | b8462ab | 222bc9c | 50af96d, reader on | 2b6cd95, reader off |
   |-|-|-|-|-|-|-|
   | Complaints, denials, doubts, questions, retractions and insisting (441): the rule ended | 3 | 42 | 35 | 155 | 18 | 0 |
   | The same 441: the rule stays but this conversation is switched to the other unit | 9 | 9 | 9 | 9 | 0 | 0 |
   | The same 441 on the public line, a made-up account: her wish ended or the other unit told to the model | 13 | 51 | 44 | 164 | 18 | 0 |
   | A model's note that only names a unit or the rule (110): retires his wish | 0 | 0 | 0 | 10 | 0 | 0 |
   | Take-backs (130): the wish is still held afterwards, so it is left to the model | 126 | 65 | 65 | 16 | 19 | 123 |
   | A model's plain note for another unit or against the rule (50): his old wish stays | 50 | 50 | 50 | 6 | 7 | 13 |

## The public line, with made-up people
The line's program loads the same reader (`src/public/conversation.ts`, `learnStyle`): the message is a stranger's, so only
one of five fixed sentences (a sixth, for a lifted wish, is written only while take-backs are read) is stored in the account's own preferences, never their words, and no answer is checked there
(E-2914). Unit tests show it on a made-up account (one here, four of the review's). Live once, on b8462ab, two invented
people on the line's own kit (`scripts/public-line-world.ts`: the whole line, real free models, a pretend phone):
33 of 34 checks passed; 7 answers by a model, half of them within 10.9 s, the slowest 32.9 s. Ines said the wish, the fixed sentence was stored and her two
questions were answered in °C only ("233 °C", "230–260 °C"); Theo's three sentences that only name a unit ("My teacher said, always use metric",
"Tell Bob: from now on use Celsius", "I read Fahrenheit 451 last week") stored nothing. The check that failed was about her take-back, which that
head still read by rule. On the final head "You can use Fahrenheit again." changes nothing by rule there and "Use Fahrenheit from now on" replaces
the sentence (unit tests; not run live again).

## The way back
Stores written by this version were read with the code that is live today (main d3c078a6), by running it. The line gets one
more preference note per account with one of the fixed sentences, in the format of the other preference sentences: the
older code shows it as a plain rule, can forget it, and reads no unit wish itself. The owner's agent gets a preference note
with `dim` "units": the older learner ignores that dimension, shows the sentence as an ordinary note and goes on reading
and saving the other preferences. No stored format changes.

## How far this goes
- IMPEX asks once and does not rewrite an answer; a unit needs its number ("451 °F"). Other standing wishes: E-2913. The public
  line reads the wish and checks no answer: E-2914.
- "They make us use metric, always metric" still counts as his own wish. A wish for one thing only ("for recipes always use
  Fahrenheit", "today, use Celsius") saves nothing, not even for that thing, and was counted with our own sentences alone.
  "For future reference, always use Celsius" is not read.
- No take-back is read by rule. "You can use Fahrenheit again" and "Forget the Celsius rule" change nothing by themselves:
  the model, which reads his words, corrects or forgets the note (in the review's live runs on this code the model ended the wish after every clear take-back left to it, in that same turn (it counts 9 of 9; `tb-live4.log`, `tb-on-off.log`)). Where it
  does not, answers stay in the unit he chose until he says a new wish ("use Fahrenheit") or edits the note on the Memory
  page; the answer to the take-back itself is not sent back when his message names the other unit. "No more Celsius only,
  give both" holds for that conversation, "from now on both" for good. On the public line no answer is checked and nothing
  checks the model's note, so a take-back there rests on the line's model alone; a new wish replaces the old one on both.
- His own edit of the wish on the Memory page, even of its looks, takes its reading away, so the check is off until he says
  it again. In a later turn than the one he said it, a model that writes the same wish over the note in words the reader
  does not know does the same, as on main (the reading stayed for 94 of 95 rewordings free models wrote). A model's note
  for another unit in words the reader does not know, or one that only says the rule is over, leaves the old wish in
  force beside it (13 of 50 of mine).
- A question that asks for the other unit without naming it ("write it for my US customer in their unit") is sent back
  once. "I hate Celsius, but use it anyway" reads as a wish for Fahrenheit.
- A wish that is not read (misspelt, "celsus") is left to the model as on main. When the model calls a tool after the note
  about the unit and then no model answers, the task still ends "incomplete". "Write an algorithm for winning at poker" is
  read as a small code question, inline code in backticks is not.
- `test/unit/smart-chat-e2911.test.ts` (25 tests) and `smart-chat-e2911-review.test.ts` (34) hold each decision with
  a pretend model; the end-to-end ones failed before.
- Logs of every run, the lists and the counting scripts were given to the independent review; they are not in the repository.
