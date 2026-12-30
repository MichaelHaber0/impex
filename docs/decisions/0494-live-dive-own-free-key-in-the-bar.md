# ADR-0494: Live Dive takes each person's own free key, in the bar; no key is shared

Date: 2026-12-30. Status: accepted for the part that is built; the owner's choice between the ways below is open. Extends ADR-0393.

## Context
The owner asked to make his Gemini key public so that everybody who uses Dive gets Live without a key of their own. A key is never
published (repository, download, page or log): the project's permanent rule, and Google switches off keys it finds in public.
The other way to share it was read in Google's documentation on 2026-12-30 (not tried live):
- **Short-lived passes work.** `POST /v1beta/auth_tokens` gives a token for one Live session (one use, a minute to start, 30 minutes to
  talk, lockable to model and setup); `gemini-4-live` is named. The server would hold the key and hand out passes.
- **One free key carries about one Dive.** The free tier allows `gemini-4-live` 65,000 tokens a minute for the whole Google project, and
  about five sessions at once. One Dive already slows its pictures near that minute (`session.ts`, `EASY` and `TIGHT`). Everybody would
  share it with the owner.
- **Google's terms for an unpaid key** (effective 2026-03-23): Google uses what is sent and people there may read it, so "do not submit
  sensitive, confidential, or personal information"; users in the EEA, Switzerland and the UK only on paid services; no app that people
  under 18 are likely to use. Other people's screens on the owner's unpaid key break the first, and the other two cannot be kept by a download.
- A paid key (tier 1: 250,000 tokens a minute, 100 sessions, no training) is allowed and costs money for every minute of every user.

## Decision
- **No shared key and no pass service at $0.** It would serve one person, slow the owner's own Dive, and put his key at risk.
- **A key of one's own is one minute's work in the bar** (`key.cjs`, `bar.html`): where Dive asks who may look, a new user gets
  "Open Google's key page", a field to paste into and "Use it". IMPEX on that computer tries the key at Google and stores it
  (`POST /v1/models/key`, as the Models page does); Live can be chosen at once. The settings say the same when Live has no key.
  Each person then has their own allowance and their own agreement with Google; the bar's words on what Google may do with it stand.
- The key is typed into a password field, leaves it once IMPEX has it, and is in no word that comes back to the bar.

## Consequences
- Not zero steps: a Google account is needed. Private Dive works without any.
- Open, the owner's: a paid key for everybody (breaks $0), or sharing the free key against the findings above.
- Not tried: the real window with a real new key (the page in Chromium and the step's logic are; the route is the Models page's own).
