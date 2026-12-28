# IMPEX in the Microsoft Store: what is handed in

Everything Partner Center asks for, ready to copy (ADR-0460). The owner opens the account, shows the ID and accepts the agreements; nobody else can do that.

## Order
1. Partner Center, Apps and games, New product, **MSIX or PWA app**. Reserve the name `IMPEX` (else `IMPEX AI`, `IMPEX Assistant`).
2. Product identity shows `Package/Identity/Name`, `Package/Identity/Publisher` and `PublisherDisplayName`. They go into `deploy/store.json` (they are public in
   every package), and `name` there has to be the reserved name.
3. Merge that, run the workflow `store-app`, take `IMPEX.msix` from the run (artifact `store-app`).
4. Fill in the pages below, upload the package, submit. A new version later: only the new package and "What's new".

## Properties
- Category: Productivity. Price: free, no trial, no purchases. Markets: all. Privacy policy: yes, <https://github.com/MichaelHaber0/impex/blob/main/docs/store/privacy.md>
- Website and support: <https://theimpex.duckdns.org>, <https://github.com/MichaelHaber0/impex/issues>
- Live generative AI: **yes** (policy 11.16). Accessibility: not claimed, it was not tested.
- System requirements: 8 GB of memory recommended, internet needed, microphone optional.

## Age rating (questionnaire)
Not a game. It has unrestricted internet access (it opens websites) and generative AI that answers in free text. No gambling, no purchases, no sharing of the
location, no chat between users.

## Restricted capabilities, with the reason to give
- **runFullTrust**: IMPEX is a desktop program (Electron and Node.js). It works on the files the user names, runs the programs they ask for and uses the mouse and
  keyboard for them.
- **unvirtualizedResources**: IMPEX carries out tasks for the user on their PC, for example "install this program" or "change this program's setting". What
  it writes into AppData or the user's registry for such a task has to be visible to the other programs of the PC, or the task is not done. IMPEX writes there only for
  what the user asked; its own files are in one folder, `%LOCALAPPDATA%\IMPEX-Store`. It adds nothing to start with Windows by itself.

## Notes for certification
No account or key is needed. Open IMPEX, type a name, press Start, wait until the window shows the chat (up to a minute), choose "Not now" on the login card, write
"What is 17 times 23?". The answer comes from free AI services; when they are busy it takes up to a minute. Closing the window leaves IMPEX beside the clock; right-click there
and "Quit IMPEX" ends it. "Report a problem or an answer" in the same menu is the way to report AI content. IMPEX does not change its own program.

## Listing (English)
**Short description:** A free AI assistant that works on your PC: ask it in plain words, and it does the job.

**Description:**
IMPEX is a free AI assistant that does things instead of only talking about them. Tell it in plain words what you need:

- find, read, sort and rewrite your files
- look things up on the web and sum them up with the sources
- write letters, reports, tables and small programs
- keep lists, notes and reminders
- work step by step on bigger jobs and show you what it did

In the settings you choose how much IMPEX may do without asking you first. Your chats and files stay on your PC.

IMPEX uses generative AI. What you write is sent to AI services on the internet to be answered. AI makes mistakes, so check what matters, and do not give IMPEX passwords
or other secrets. Free services are busy at times, and an answer can then take longer. You can add a free key of your own for faster answers.

No subscription, no ads, no purchases.

**Search terms:** AI assistant, agent, automation, chat, files, productivity, writing

**Pictures:** two of the real app with an invented name and invented bills (2732 x 1536) and the logo, in the project folder `store-page/`. The Store wants PNG, at least 1366 x 768.
