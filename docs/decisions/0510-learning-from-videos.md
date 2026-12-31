# ADR-0510: Learning from a video says exactly how much of it was taken in

Status: accepted (2026-12-31, owner's specification, phase "video learning"). E-2829..E-2831. Part 2 of the learning system (ADR-0509).

## Context
The owner: "Do not pretend to have watched a video when only its title or description was retrieved. Clearly distinguish between:
watched and analyzed content, transcript-based learning, metadata-only discovery, unavailable content. Never invent information from
an inaccessible video." IMPEX could already look at a video FILE in up to 12 moments and hear it (`watch_video`, ADR-0451); a
video's address was left out then because video sites refuse servers. A search result with a video's title was all a model had, and
a model writes a confident summary from a title.

## Decision
1. **`learn_video`** (`src/knowledge/video.ts`, group `knowledge`, read-only, untrusted output) takes a video's address. For YouTube it
   reads the watch page's own data (title, creator, date, length, description, caption tracks) and, when there are captions, the
   transcript with times: the maker's captions before the automatic ones, the owner's language first. No key, no paid service, no
   download of the video.
2. **Four states, decided by code and written as the first line of the answer and on the source:**
   - `video-watched`: a file that `watch_video` looked at and heard (moments seen, words heard).
   - `video-transcript`: the words were read with their times. The answer says no picture was seen.
   - `video-metadata`: only title, creator and description. The answer says "NOT watched" and that nothing may be said of what it teaches.
   - unavailable: private, removed, age-restricted, or the site refused. Nothing is filed.
3. **Only the first two can carry a note.** `knowledge_keep` takes a video as source "v1", "v2" (numbered per conversation); the
   store refuses a note whose only source is `video-metadata` (ADR-0509, rule 3). A transcript is one publisher: a note from one
   video alone is `unverified` or, from the subject's own channel site, at most what its grounding earns; it becomes `tested` only by a try.
4. **Times are kept**: the transcript is given in passages of about half a minute, each with its time, and the sections the maker
   listed in the description; a note's instructions can name the minute.
5. **Nothing is stored but notes**: the transcript is never written to disk; a note is IMPEX's own words (the 180-character copy
   rule of ADR-0509 applies to transcripts too).
6. When the site refuses the server (YouTube answers a data centre with "sorry", 429), the title and creator still come from the
   site's public oEmbed address, and the state is `video-metadata` with the reason.

## Seen with the real site (owner's PC, 2026-12-31, main db0db571)
- "Git Explained in 100 Seconds" (hwP7WQkmECE) and "Git and GitHub for Beginners" (RGOj5yH7evk): title, creator, date, length, description
  and the maker's sections were read in under a second each. **The transcript was not**: the caption address the page gives answers
  200 with an empty body, for every video. YouTube hands caption text only to its own player (a proof-of-origin token). So today
  `learn_video` ends at **title and description only** for YouTube, says so, and no note can rest on it (E-2840).
- An address of a video that does not exist: "Unavailable ... Nothing was learned from it", nothing filed.
- The ways around the token (posing as YouTube's phone app, a headless player) work against the site's protection. The owner's
  rule is to respect a site's access restrictions, so they are not built. Open ways that stay: a written guide by the same maker;
  a video the owner has as a file (`watch_video` sees and hears it); Dive opening the video on the owner's screen and reading
  the transcript panel like a person (not built).

## Not done
- No frames of a YouTube video: that needs the video file, and downloading it breaks the site's terms. Diagrams and code shown only on
  screen are therefore not seen; the answer says so. A video the owner has as a file is seen and heard (`watch_video`).
- Other video sites: only what their page gives as text (treated as metadata).
- Seen live: see `docs/capabilities.json` entry `knowledge-videos` for what was tried where.
