# ADR-0514: One list of the owner's accounts; Google permissions asked one by one; YouTube by its API and by the signed-in browser

Status: accepted (2026-12-31, owner's specification "Universal personal account access", also for Dive). Part 1 of several. E-2850..E-2856.

## Context
The owner wants IMPEX and Dive to act as him on the services he already uses, without signing in again each time, without ever handing a password to a model, and without the wrong account being used unseen.
Most of the machinery existed and is kept:
- Google sign-in (OAuth 2 with PKCE, refresh token in the encrypted vault) for Gmail, Drive and Calendar (`src/connections/setup.ts`), further Gmail accounts side by side (ADR-0085);
- connections by three routes (ADR-0092): an official API with a key, a hosted connector with its own OAuth sign-in (sealed per computer), a website signed in to in IMPEX's own browser, whose profile folder keeps the session;
- watch-only connections (ADR-0186); the vault (ADR-0374) and the saved account (ADR-0424);
- Dive works the owner's real screen, so it sees the browser he is already signed in to.
Missing were: YouTube; a way to ask Google for one more permission without a new connection; a check that a later sign-in is the same person; one place that says which accounts exist, as whom, what they allow and whether they work.

## Decision
1. **No second account system.** `src/accounts/registry.ts` owns no sign-in and no secret. It reads the Google connection, the further Gmail accounts and every connection and says them in one shape: service, who is signed in, method (OAuth, API key, connector, browser session), state, permissions in plain words, the tool groups that use it, when it last worked, which one is the default. The model reads it with `my_accounts` (group `connections`), the window with `accounts` in `GET /v1/overview`. A new service needs no change there: it arrives as a connection.
2. **A Google permission is asked for by itself** (`src/connections/google-services.ts`). A sign-in for Gmail says nothing about YouTube. `connect_service {"name":"youtube"}` asks to read his YouTube account (`youtube.readonly`); `permissions: ["youtube_manage"]` asks for changing playlists and subscriptions (`youtube`). Google's incremental authorization keeps what he allowed before. Only permissions IMPEX has tools for can be asked. A first connection asks for the service that was named and nothing else ("youtube", "gmail", "google drive", "google calendar"); "google" means mail, files and calendar together, as before. Where the mailbox comes from `.env` (`GMAIL_*`), a first connection always asks for these three too, because it takes that mailbox's place (E-2858, E-2859).
3. **A later sign-in must be the same person.** The address Google names for a sign-in is kept with it in the vault. Adding a permission or renewing an ended sign-in compares the address of the new answer with the kept one and refuses another account with nothing changed; when neither the old sign-in nor a kept address can say who it was, the answer is refused too. Switching accounts is a disconnect and a new connection, which he sees. An answer of Google counts only while the vault holds the same Google entry as when the link was opened: after a disconnect, a newer sign-in or an entry from his other computer it is an old answer and changes nothing (E-2857). The mailbox of `.env` counts as the account in use when one more permission is asked for.
4. **YouTube is three different things and stays three** (`src/tools/builtin/youtube.ts`, group `youtube`): public search (`youtube_search`); his account by Google's API (`youtube_mine`: channel, subscriptions, playlists, a playlist's videos, liked videos, uploads; `youtube_playlist_change` and `youtube_subscription_change`, both consequential and written so that a repeat does nothing twice; once the task has read somebody else's text they need his own words for it, also with full access, E-2865); and what Google gives to no app (Watch later, history, the home page), for which the tool names the page to open in a signed-in browser and never answers "empty".
5. **A refused sign-in is noticed where it happens.** Google's answer to every request for a new access token goes to the account list (`onSignIn`): accepted, or refused with a class word. The list then shows "needs sign-in", the window and `list_connections` say the same (E-2866), and `connect_service` gives a link for the same account again instead of "connected". Further Gmail accounts are watched the same way (E-2863). A key YouTube turns away before its hour is over is replaced once before that counts (E-2861). Kept in `data/accounts-health.json`: two times and one word per account, nothing of the service's answer.
6. **Nothing new touches a password, a cookie or a token.** Tokens stay where they were (vault, sealed device file). No tool returns one, no error text carries one (tested), the account list holds none.
7. **No way around a provider's own checks.** A sign-in form, a code field or a robot check stops the work and asks him, as before (ADR-0092).

## Left out of part 1 (planned next, in this order)
- Dive: reading the account list before a job that names an account, and checking on the page who is signed in (agreed with the Dive thread; `src/dive/` is theirs).
- The account page in the window (connect, disconnect, permissions, choose the default).
- Who is signed in on a website in IMPEX's own browser (today only "a sign-in was completed").
- Going on with the same task by itself after he signed in again.
- Microsoft, Spotify, Dropbox and GitLab by their own APIs: they connect today through a hosted connector, an API key or the website.
- Learning from account content (with the learning thread).

## Part 2 (2026-12-31)
- The Connectors page begins with "Your accounts": each account with who is signed in, how, what he allowed, when it last worked and its state in a word, said to him and not to the model. "Add YouTube" and "Sign in again" open the same setup page as the chat (a new sign-in asks for the permissions the old one had); connecting, removing and retrying stay on the rows that had them.
- Dive works his real screen, so the browser there has sign-ins of its own. After his own standing rules (Dive keeps twelve lines, none of his falls out) its instructions get one line made by code (`forDive`), never by a model: when he names an account, see first which one is signed in and switch to it there; when he names none, use the one that is signed in and say afterwards with which account something was sent, bought or deleted; a code sent to him and a human check stay his. Passwords and sign-in pages stay as ADR-0443 has them. The line goes in through the rules Dive already takes from the app, so nothing in `src/dive/` changed.
- That line names no account of his: `my_accounts` is private, and Dive's live model is Google's free one, which may learn from what it gets (E-2868).
- Measured on 2026-12-31 with three free text models, Dive's real instructions and made-up windows ("hand in my essay with my school account", another account signed in, the school account in the menu): without a line 3 of 9 tries used the school account; with a first version (list of accounts, stop on another account) 3 of 21; with this line 8 of 12, the other four all by the weakest model; with a one-time hold in code before the press 12 of 12. So a line alone does not make it certain: the hold belongs in `src/dive/session.ts` (E-2854 stays open for it).

## Limits
- Disconnect deletes the sign-in from the vault. Google itself keeps the permission until he removes it on its page; IMPEX says so and does not do it for him, because Google then ends the sign-in on every computer of his at once (E-2864).
- A second Google account can be added for Gmail only (ADR-0085), not for YouTube, Drive or Calendar.
- The account is recognised by its address. Google advises its own number for an account (`sub`), which outlives a changed address.
- Every test of part 1 runs against a pretend Google. No real Google account, YouTube channel or revoked sign-in has been tried yet; that needs the owner at Google's page once.
- Google's project of the sign-in must have "YouTube Data API v3" switched on, and should be in "Personal mode" or "In production": in "Testing" Google ends every sign-in after seven days (Google's help, "Manage App Audience", read 2026-12-31).
- YouTube's free daily allowance is per Google project; a search costs far more of it than a list.
- A Google account with several YouTube channels chooses one on Google's page; IMPEX sees that one.
