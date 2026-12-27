# Public IMPEX beta

Public IMPEX runs as an independent service on Oracle Cloud. Its SQLite database stores keyed indexes of email addresses and phone numbers and encrypts private account data such as chats and notes. The web interface supports local account commands. Public hosted inference is disabled. Full Access starts on by default. Ask First is an optional setting that requires explicit approval before a note changes. Native email (ADR-0171, off by default) gives each account a private address and mailbox; see `docs/native-email.md`.

## Oracle Cloud setup

- Put the public code and production dependencies in `/opt/impex-public`, readable by the `impex-public.service` dynamic user. Node 24 is required. Run only one copy of this service against the database.
- Set the public environment variables from `.env.public.example` in `/etc/impex-public/impex.env`. Keep this file root-readable only. The `IMPEX_PUBLIC_DB` service default uses the service's private state directory. Back up the database using SQLite's backup command with a separate, secure backup of its encryption key.
- Install `deploy/impex-public.service`, the associated ingress socket and service, and the network check described in [Hosted IMPEX network boundary](zero-cost-egress.md). Include the public service's runtime imports from shared source, including `src/scheduler/time.ts`. Use a dedicated HTTPS hostname with the `deploy/impex-public.caddy` example. With that proxy in place, set `IMPEX_PUBLIC_TRUST_PROXY=1` so the signup rate limit can identify the original client IP.
- Use the deployed WhatsApp webhook URL and set the `IMPEX_PUBLIC_WA_*` variables using the verified production phone number ID. `IMPEX_PUBLIC_WA_DISPLAY_NUMBER` is the business phone number users message, in international format. General-purpose public WhatsApp AI stays gated pending Meta authorization. Account support can reply only to a verified inbound webhook sender within a messaging window and after the firewall authorizes a zero-cost text message. [WhatsApp Business Solution Terms](https://www.whatsapp.com/legal/business-solution-terms/)
- Use the isolated provider broker for verification email. It requires the stable Brevo account ID, credential fingerprint, verified sender, provider-side spending stop, and an allowance that accounts for other consumers. The public app keeps signup paused until the broker reports that enrollment is available. [Brevo account details](https://developers.brevo.com/reference/get-account)
- Users enter their email and WhatsApp number and agree to receive a verification email. IMPEX sends a six-digit code for the original browser. The code expires after ten minutes, is single-use, and locks after five incorrect attempts. The verified code yields a one-time WhatsApp link that expires after ten minutes. IMPEX verifies Meta's signature and checks the sender against the submitted number when the user sends the prefilled message. The original browser then finishes sign-in. The linking flow requires zero outbound WhatsApp messages. [WhatsApp click to chat](https://faq.whatsapp.com/5913398998672934/)
- Returning users verify the same email and phone again to recover their account. An existing phone-only account can enroll its email from an active, authenticated web session and must independently verify both identifiers. Verify the existing user's identity before assisting with recovery when a prior web session or enrolled factor is unavailable.
- Users can disconnect WhatsApp on the web, send STOP from WhatsApp, or delete their public account in the web UI. Public users can read these controls and the provider disclosures under `/privacy`.

Check `/health`, `/api/bootstrap` and `/privacy` on the public hostname. Run `npm run typecheck` and `node --import ./test/temp-sandbox.ts --test test/unit/public-impex.test.ts` locally. The tests use simulated providers. Complete live signup only after verifying that each provider operation is free. Keep WhatsApp outbound disabled while account-specific pricing or quota is unverified.

## Platform accounts (ADR-0096)

`/app` is the multi-user web app: email + password accounts (verified by an emailed code), conversations, layered memory the user can view, edit, turn off, export and delete, background tasks, and account deletion. It needs only verification email delivery; WhatsApp is not required. Design, isolation and the capability matrix: [multi-tenancy](multi-tenancy.md). The $0 rules for its AI: [zero-cost policy](zero-cost-policy.md). Measured capacity: [capacity report](capacity-report.md). Backups and recovery: [disaster recovery](disaster-recovery.md). Progress and next steps: [implementation progress](archive/implementation-progress.md).

## Billing & Usage

Set `IMPEX_BILLING_ADMIN_TOKEN` to a separate random 64-hex-character secret and use it at `/admin/billing`. The dashboard shows the platform budget, estimated authorized cost, remaining verified allowances, reservations, blocks and emergency stops. Confirm actual charges and provider subscriptions in the provider consoles. Keep the optional policy file root-owned and outside the application workspace. Unavailable, withdrawn or expired policies disable new requests. A persistent emergency stop must be investigated before an operator restores the operation.

## Windows installer

Build with `./scripts/build-public-windows.ps1 -Origin https://public.theimpex.duckdns.org`. The default output is `data/public/IMPEX-Setup.exe`. Apply an Authenticode signature for distribution, place the installer in a service-readable directory, and set `IMPEX_PUBLIC_INSTALLER` to its path. Running the downloaded installer opens the standalone cloud window and a local PowerShell terminal. Its tray icon can reopen either one, and starting at Windows sign-in is enabled by the installation prompt. Oracle handles cloud messages even while Windows is off.

## IMPEX contact card in the iMessage chat

A new user should not have to type the line's number into Contacts. `createPublicIMessage` takes an optional `contactCard` (build it with `defaultContactCard({ url })` from `src/public/contact-card.ts`: name, company, website, the 180 px app icon). With it set, the first answer in each chat is followed by one sentence and `IMPEX.vcf` (vCard 3.0) built from the line number the person was assigned, so a tap on the card and "Add to Contacts" saves IMPEX with its name, number and logo. It is sent once per chat (claimed before sending, three tries, cleared by `forget`) and never carries the person's own number. Without the option nothing changes.

### Welcome sequence (2026-12-09)

`defaultContactCard({ url })` now makes a new person's first messages from IMPEX a fixed welcome (no model call, $0), in this order: the welcome text ("Welcome to IMPEX. You dream. IMPEX builds." ... "Founded by Michael Haber."), the portrait poster picture, the `IMPEX.vcf` card, and the steps (tap the card, Add to Contacts; touch and hold the poster, Save; Contacts, IMPEX, Contact Photo & Poster or Edit then Add Photo, choose it, Choose, Done). With `welcome` set the sequence goes out before the first answer, so it works whether the pilot calls `pub.introduce(...)` at activation (best: it arrives with the "you're in" reply) or not. Files are uploaded before anything is sent; every bubble is recorded as sent so none repeats, and a failed bubble resumes after the next answer (three tries). `defaultContactCard({ url, welcome: false })` is the older order (one sentence, card, optional poster); `poster: false` drops the picture and its step. The owner's personal line does not use this layer and gets no welcome.

### Card art (2026-12-09)

`npm`-free, $0: `sh scripts/make-contact-art.sh` rebuilds all four files in `src/public/web/` from `logo/IMPEX-logo-2048.png` with ImageMagick. `contact-photo.png` (256 px, transparent, mascot at 90% of the frame; the card's PHOTO) replaces the opaque 180 px app icon; `contact-icon.png` (512 px, same picture) is for the website's "Save IMPEX Contact" button; `contact-poster.jpg` (1170x2532) and `contact-banner.jpg` (1600x640) are the poster and the wide banner. The public server serves `/contact-icon.png`, `/contact-banner.jpg`, `/contact-poster.jpg`.

What iOS supports: a vCard carries a contact photo (PNG/JPEG) and nothing else visual. It cannot carry a Contact Poster; iOS shows a poster only from a person's own Name and Photo Sharing, and a user can set any picture as a contact's photo/poster by hand (Contact > Edit > Contact Photo & Poster). So the poster is optional: `defaultContactCard({ url, poster: true })` sends `IMPEX-poster.jpg` as a second attachment right after the card (off by default, one extra bubble; a failed poster is logged, not retried). A transparent photo is drawn by iOS over its own contact background, so how it looks there is only visible on a phone.

Wiring (in git since ADR-0283, `src/public/imessage-line.ts`): the line passes `contactCard: defaultContactCard({ url })` (the landing origin, else `IMPEX_PUBLIC_ORIGIN`) and calls `introduce(...)` when the start phrase activates a seat, so the card arrives with the "you're in" reply. The site's "Save IMPEX Contact" button stays as the fallback. A shared line cannot text first, so the card always follows the person's first text.

## Accounts of the desktop app (ADR-0424)
`POST /api/saved/{hello,create,login,recover,password,recovery,rev,get,put,logout,delete}` (`src/public/saved.ts`), on whenever the platform is. No setting. The service
keeps encrypted boxes it cannot open: 4 MB each, 128 MB in all (192 MB for boxes that are already kept), three moving at a time, one for each address; `saved_accounts`, `saved_pieces` and `saved_devices` go with the account's row.

## The iMessage line (ADR-0112, in git since ADR-0283)
Off unless `IMPEX_PUBLIC_IMESSAGE` is `operator` (only `IMPEX_PUBLIC_IMESSAGE_TEST_HANDLES` may start) or `public` (also needs
`IMPEX_PUBLIC_IMESSAGE_VERIFIED=1`), with the line's own Photon project (`IMPEX_PUBLIC_PHOTON_PROJECT_ID`, `_API_KEY`,
`_WEBHOOK_SECRET`). A visitor enters the iPhone number they text from on `/messages-landing`; IMPEX takes a Photon shared-line
assignment for it (at most `IMPEX_PUBLIC_IMESSAGE_CAPACITY`, 25 on the free plan) and shows the line and a one-time phrase
(10 minutes). Texting the phrase from that number makes a channel-only account; STOP releases the seat and deletes it.
Webhook: `POST /photon/public-webhook`; Start: `POST /api/imessage/start` (also from `IMPEX_PUBLIC_LANDING_ORIGIN`).
Set `IMPEX_PUBLIC_TRUST_PROXY=1` behind Caddy: proxied requests are refused without it (E-451).
Under load (ADR-0305): 12 turns at once, first come first served; a message waits up to 150 s for a free model; at most 16 MB of
attachments in memory; 15 messages a minute and 150 an hour per person; what a killed run had not started is answered by the next one.
Memory: install `deploy/impex-public-memory.conf` as `/etc/systemd/system/<unit>.service.d/90-memory.conf` for this line's unit and for
`impex-public`, then `daemon-reload` and restart (ADR-0375). The service takes the same memory settings by itself when its unit lacks them; `OOMPolicy` only the unit can set (E-2244).
Free day (ADR-0376): one person gets what they need until three quarters of a provider's day are gone; the rest is for people who used less than
a tenth. Listening is counted by length, about 90 sentences or voice notes a day for everybody together; then people are asked to type.
Test it with simulated people: `npm run load:imessage -- steady kill --users 25` (local, fake model, $0; numbers in `docs/capacity-report.md`).
What a stranger could send: scenarios `badfiles`, `bigfiles`, `slowfile`, `voicenotes`, `callers`, each with `--limit-mb 180` (needs root on Linux).
Before the line moves to another release: `node scripts/rehearse-public-line.ts --old <running folder> --new <new folder>` (local, made-up people; about four
minutes) runs both on one data folder, there and back. Move its model broker first (ADR-0340), and switch when nobody is being answered.

### What a person can count on there (ADR-0366 to 0368)
- **Every message ends with an answer.** At a model limit IMPEX says so once, keeps the message for a day and answers by itself when a model is free,
  not at night. A photo waits for a model that sees pictures.
- **Times are the person's own.** Until they said where they are, "today" is the likely day by the area code of their number; a clock time still
  asks for the city once. "In 20 minutes" and a plain timer ask nothing, and the timer needs no model.
- **What IMPEX promises is set.** An answer that speaks of a reminder is held against the queue before it goes out; an action nobody confirmed (a text to
  somebody else, a mail, the iPhone) is never repeated and is told as unconfirmed.
- **"Forget that" deletes** the note and the messages that say it. Only the person's own order to IMPEX counts; a pasted text or an unclear "delete all" is
  asked about once, and a plain yes means that question. STOP in capitals deletes the account.
- **Files**: documents stay with their chat for 90 days (the newest five, sealed). PDF, Word and Excel files are made here, also when no model manages it, and
  can be changed afterwards. Background jobs end with their file.
- **The web**: search, long pages read where they fit the question, two links of a page for one message, none that books or cancels. Weather from MET Norway.
- **On the disk** messages, notes and what was sent are sealed with the account's key; an answer lies in plain text only until Photon has taken it.
- Someone who writes that they may harm themselves always reads a help line.

Try it with invented people on live free models: `npm run eval:talk:live -- nina,wes` (free, 5 to 40 minutes, a sample and no rate; last results:
`docs/evals/public-talk-2026-12-23.md`). New hosts the server must reach: `api.met.no`, `mwmbl.org` (`deploy/impex-egress.service`).

## Feedback: wishes people text IMPEX (ADR-0172)
Off until `IMPEX_PUBLIC_FEEDBACK=1` in `.env.public`. When someone texts a wish for something new ("IMPEX should...", "it would be great if...") the service
writes down one cleaned sentence (no phone number, address or link) with a vote count, answers "Passed to Michael", and mails the owner a capped digest.
- Public side: `IMPEX_PUBLIC_FEEDBACK=1`, optional `IMPEX_PUBLIC_FEEDBACK_DIGEST` (`first-then-daily` default | `daily` | `each`), `IMPEX_PUBLIC_FEEDBACK_MAX_EMAILS` (3), `IMPEX_PUBLIC_FEEDBACK_SPOOL`. The process calls `feedbackFromEnv(...)` and `platform.feedback?.start()` (`src/public/index.ts` does; a pilot that builds its own platform must too).
- Owner side (the machine that holds the Gmail sign-in, `npm run gmail:auth`): `IMPEX_FEEDBACK_EMAIL=<owner address>` and, only if the folders differ, `IMPEX_FEEDBACK_SPOOL`. Run `npm run feedback:mail` every ten minutes (systemd timer or Task Scheduler). It sends at most 2 emails per run and 6 per day.
- The owner address lives only in `.env`, never in git. The native email system (ADR-0171) is a possible later sender; today the mail goes out from the owner's Gmail; to swap, give `createPlatform` a different `FeedbackMailer` (ADR-0172 §6).
