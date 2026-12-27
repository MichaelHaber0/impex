# ADR-0378: a line of a song comes from the song's own text

Date: 2026-12-23, last change 2026-12-24. Status: accepted (draft PR 202). Issues: E-1520, E-1539, E-1911 to E-1913, E-1916, E-1918. Both lines. Measurements: `docs/evals/song-lookup-2026-12-22.md`.

## What went wrong
Asked to finish the lyrics of a line, IMPEX named another song and made up a line; "continue" made up more. Three causes:
1. A short message went to the smallest free models (E-1521). They know few songs by heart, and none says so.
2. Nothing looked the words up: there was no tool for it, and the general rule "do not invent" does not stop a model from
   writing something that rhymes.
3. The made-up line stayed in the chat as an answer, so the next search looked for words that exist nowhere.

## Decision
1. **`find_song`** (`src/tools/builtin/song.ts`; the reading of words in `src/shared/song-words.ts`): Apple's and Deezer's public
   music searches suggest songs for the words, LRCLIB has the text. No key, no account, $0. Only words the person typed go out, and
   of those only the ones the request is about: the line in the same message, or the message right before it when that one could be
   sung and they then ask "finish the lyrics" or "what song is this". What stands before a request ("my boss is sick, ...") stays
   here (review finding 202-3).
2. **A song is named only when the words are found in its text.** Slips are allowed for, the shorter the line the fewer (`fits`).
   The line that comes next is copied out of that text. No match: IMPEX says so and asks who sings it. It never fills the gap.
   Songs share phrases, so a short or half-fitting line gets "I think that's ..." (`surely`).
   Songs also share names. Two texts are the same song when enough of their pairs of words are (versions of one song share about
   half and more, different songs of one name at most a quarter), so a singer never gets another song's words.
3. **The runtime makes this call itself** when the message asks for nothing else ("finish the lyrics ...", "what song goes ..."):
   the person's own words are looked up before any model is asked, and the tool's finished sentence is the reply. No model
   can swap the line, and it takes about two seconds. "Continue" and "no" right after it stay on that song.
   When the music searches do not know a line full of typos, a model may give its right spelling (`spelled`) or the song it
   thinks it is (`guess`). Both only steer the search: the song's text still has to have the words as they were typed.
4. **A bare line** ("im blue da ba dee") could be a private sentence, so code never sends it to a music service. When a model's answer
   names a song for it, that song is looked up by its **title and singer only**, and the typed words are held against its text here
   (`src/shared/song-named.ts` reads which song an answer names; E-1912, review findings 202-9 and 202-11). The text decides:
   the words are in it and the answer made up the next line, then the song's own words are the answer; they are not in it and the
   answer says so, then the model writes another one, once. An answer that only speaks of a song ("“Fix You” says it better than I
   can") is comfort: nothing is looked up, and "which song?" after it sends nothing they told before. The tool itself refuses words
   they only told, and words that may be out of private data (E-93) are only compared here.
5. **Who gets the credit:** the singer with the most texts, then the most played recording. A song many people sing gets no
   singer, and a "(Summer Version)" is the same song, not a second answer. A song that goes by two names ("Blue" and "Blue (Da Ba
   Dee)") is counted under both, so a cover band with a title of its own does not win. When the same words stand in songs of different
   names, the one clearly more singers have sung is meant ("oh say can you see" is the anthem, E-1911). A singer they name is that
   singer ("africa by weezer", E-1918). A song hardly anybody plays is only likely: a model may name the known one, which is checked.
6. **A song asked for by its title is opened at its first line,** titles of one word too ("lyrics to hello"). A model also gets the
   line that comes back most, the one people want on a card, and "no" finds another song of that name.
7. **What a model quotes is held against the song** (`src/shared/song-quotes.ts`, E-1539). In a longer request, "a birthday card
   with a line from Daisy Bell", a model writes the answer, and a free one made a line up with the real ones in front of it. Now a
   half-remembered line gets the song's own words, without another model call. A line that is not in the song, or a card without
   the line that was asked for, goes back to the model once with the right line in hand. If it stays, IMPEX says that these are
   its own words. A line quoted without any lookup goes back to be looked up. Titles, a few words, what the person wrote, a card's
   own greeting, a Bible verse and a line of a file are left alone, and so is everything when other words are wanted ("a funny version").
8. **"Continue" goes on behind the last line they read,** also when the model left out a line it was given (E-1918).
9. **Six lines of a song at most in one conversation,** then a link to the full words, counted for each song over the whole talk, also
   when another song comes in between. The count is kept for an hour. Lyrics belong to somebody, and whole texts are never sent.
10. **The model gets the tool** when a message is about a song or could be sung, not with requests for work. A sentence about a song
   ("this song reminds me of my dad") is talk, not a lookup. An inline reply ("continue", "no" on an older answer) goes on from the
   song that answer was about.
11. **No model left after the song was found:** the song's own answer is sent, on both lines (E-1916).

## Not done, on purpose
- No paid lyrics service, and no reading of lyrics pages by web search (tried: the free searches refuse a server's address).
- No list of songs in the repository. The test texts are from songs in the public domain.

## Known limits
- Apple answers about 20 questions a minute from one address, Deezer 50 in 5 seconds. When one refuses, the other answers.
- An answer that names a wrong title for a typed line, without a singer and without the word song, stands: a book of that name reads the same.
- A model that by itself calls the tool with a typed line sends that line, as with a web search. Code never does.
- A song LRCLIB has no text for is only said to be likely, without a line.
- When Apple refuses, the covers Deezer lists may be all there is, and one of them is named. The words are right even then. A standard
  like "Auld Lang Syne" may name one popular singer.
- In a longer request the model makes the call. A made-up line that stands in the answer without quotation marks, next to a real one,
  is not noticed, and neither is one in a request that never says "song" when the model looked nothing up.
- The server needs lrclib.net, api.deezer.com and itunes.apple.com. The owner's agent may reach any public host
  (`IMPEX_EGRESS_PUBLIC=1`); not tried from the server yet.
