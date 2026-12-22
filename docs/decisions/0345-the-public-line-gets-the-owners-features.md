# ADR-0345: The public iMessage line gets what the owner's line has

Status: accepted (2026-12-22, owner: "push everything to the public IMPEX also"). Builds on ADR-0170, ADR-0283, ADR-0305, ADR-0316, ADR-0320,
ADR-0321 and ADR-0340. Issues E-1320..E-1323.

## Context
Live calls, voice notes on request, the iPhone through Shortcuts and long jobs were built for the owner's own line only. The public line
is another program (`src/public/`) for strangers: up to 25 seats, 180 MB of memory, free models only, and nothing of the owner's agent,
PC, files, mail or accounts within reach. So the features could not simply be switched on: each needed a form in which every
person has their own.

## Decision
1. **What comes over, per account.** Calls ("call me"), voice notes (once or always), the person's own iPhone (alarms, timers, events,
   notes, settings, texts from their number), jobs of up to 6 steps in the background with progress and the result by text, repeating
   jobs (up to 3) at the person's own clock time, a time zone, reading Word, PowerPoint, Excel and PDF files, `status`, `help`, chat
   backgrounds, and a word of progress when an answer takes longer than 25 seconds.
2. **What stays with the owner, on purpose:** the PC, its files, mail, contacts, other connected accounts, admin words, self-editing and the hosting
   of made websites. A test keeps the owner's modules out of `src/public/`; what both need moved to `src/shared/` (`local-time`, `office-text`)
   and `src/iphone/jobs.ts`.
3. **Shared code, separate state.** The call desk, call page and iPhone protocol are the owner line's own code. The public line makes one desk
   and one iPhone link for each account; codes, zones and jobs are sealed rows that go with the account (`account_state`, `work`).
   A call link, its cookie or an iPhone answer of one person is worth nothing in another's chat.
4. **Whether the server's voice works is learned once for the line; how much a person may use is counted per person** and asked first, so one
   used-up allowance never silences the others. The phone's own voice speaks when the server's cannot, and always for private accounts.
5. **Text from a page, a file or an earlier step is never an order.** After it was read, a turn cannot start or schedule work, set the time zone
   or send a text. A text from the person's number goes only to a number they typed. A step of a job has only looking-up and
   file-making tools; earlier results reach it as marked data.
6. **One step at a time for the whole line**, queued fairly between accounts, resumed after a restart at the step it was in. A job that
   cannot finish says so with what it has. A reply that claims an alarm, a text or a job that no tool did gets a correcting sentence
   (`claims.ts`): small free models do claim that.
7. **"Stop" stops work; only `STOP` in capitals leaves (E-1320).** Any "stop" used to delete the account, while IMPEX's own texts say "send
   stop to cancel". The welcome, help and stop texts now name the difference.
8. **New tools are offered only when the message is about them**, at most 16 a request: free models refuse more.

## Limits
- Mocked: Photon, the models and speech are stand-ins in the tests. The iPhone actions need iOS 27 and shortcuts the person makes once by hand;
  no stranger has done it yet. No call on the public line has been made from a phone.
- The server's own voice needs a free Cloudflare token in the line's broker, and there is none on 2026-12-22: until then calls are spoken
  by the phone, voice notes cannot be made, and the help does not offer them. With it: about 7,000 characters a day for the whole line.
- PDFs need `pdftotext` on the server and must hold text: a scan is answered with "no text in it".
- Calls: 4 at once. Longer jobs: 2 running a person, 5 started a day.
- A step interrupted after its file was sent may send that file twice.

## Way back
The call page needs `deploy/impex-public-call.caddy` in the public site; without it a call link answers 404. `IMPEX_PUBLIC_CALLS=off` switches calls off. The older release ignores the two new tables; repeating jobs then wait.
