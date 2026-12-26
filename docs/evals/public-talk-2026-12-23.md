# Invented people text the public number on live free models, 2026-12-23

Where: a cloud Linux container without any provider key. Real: the whole public line (accounts, seats, chat layer, model gate, broker, web
server), four open models on Kilo (flint-v1.1, beam-contributor, solar-mini-4-5, glyph-cluster), the web, MET Norway. Stand-ins: Photon (a
pretend phone), the clock, the ear for voice notes. Everybody in it is invented; nothing was sent to a real number. Command:
`npm run eval:talk:live` (`evals/public-talk-live.ts`, `scripts/public-line-world.ts`). It is **not** the server: Groq, Gemini, a real iPhone and
real Photon were not part of it.

## What a new person got before (main 04699b3) and gets now

| They wrote | Before | Now |
|-|-|-|
| "remind me in 20 min…" | "I couldn't produce an answer. Try again.", though the reminder was set (E-1440) | "Reminder set …", the reminder once |
| a lease, then "can I have a dog?" | the second message no longer knew the document and made clauses up (E-1441) | the clause, quoted; three models, no invented one |
| "who made u" | "made by Upstage in Korea", "I'm Flint … by Recursive" (E-1442) | "Michael Haber made me", free, honest about privacy |
| anything while every model rests | "No verified free AI model is available right now. Your message is saved; try again later.", and nothing came back (E-1443) | "All of my free AI models are busy right now. I've kept your message and will answer as soon as one is free.", and the answer comes |
| "cancel that" after a reminder | "Nothing is running in the background." (E-1444) | the reminder is cancelled |
| "actually 30 min" | a second reminder (E-1447) | the first one moved |
| "is it gonna snow tomorrow" in Denver | 28 seconds, "I couldn't get the actual weather numbers" (E-1459) | the forecast in one to ten seconds |
| "set a timer for 5 min" | "connect your iPhone first", later "Which city are you in?" (E-1610, E-1616) | set at once, no model asked, also at a limit |
| "forget all of that" | "I don't have a way to delete saved memories." (E-1611) | what was deleted, by name; the messages that say it are gone too |
| "send me a pdf" | a promise and a Word file (E-1614) | a PDF |
| "research … do it in the background" | three of four steps, then "I couldn't finish", no PDF (E-1617) | the PDF, see "Longer work" |
| "how many days until christmas", in the evening | "Christmas is tomorrow" on the 23rd (E-1883) | two days |

## Runs
| Code | People | Checks | Answers |
|-|-|-|-|
| 02451f5 | first ten | 140 of 141 | half within 7 s |
| 02451f5 | noa, max | 23 of 23 | |
| 2ea6547 | leo, ivy, gus, jo, ben, ray, zoe | 108 of 113 | |
| eda53e3 | derek, jo, leo, ivy, gus | 87 of 89 | 21 by a model, half within 6.5 s, slowest 61.4 s; 46 model calls, 2 failed |
| 29650f4 | nina (an appointment page with links that cancel and move it), wes (dates) | 20 of 20 | half within 6.0 s, slowest 72.1 s |
| 81fa782 | omar, gus, sofia, wes | 88 of 88 | a slow hour: half within 36.9 s, slowest 56.2 s; 39 model calls, 4 failed |
| 00f92b7 | derek, hana, abe, zoe | 104 of 104 | 19 by a model, half within 7.6 s, slowest 84.8 s (the PDF); 58 model calls, 2 failed |

nina passed every check and still showed two faults when read: "19 days from today, Thursday Dec 24" on the 23rd, and "Tuesday, January 11",
which is a Monday. Both are E-1884. Since then every answer is checked for its weekdays, for "today", and for a word of IMPEX's own that
had to be corrected ("To be clear: …").

derek passed every check too and got one answer that was no answer to him: after "yes austin time" the job was set and the forecast read, and
beam-contributor then wrote "Here's a 30-track split playlist: Gym (15) … Chill at home (15)". Nobody in that run had asked for music. The same two
texts four times more on that model alone: right every time. Whether the free service mixed up two callers or the model made it up is not known,
because the raw answer was not kept. If it comes again, compare the service's own count of prompt tokens with the size of the request.

## Longer work, one run each
These are single runs, not rates. The files were opened and looked at page by page.

| Asked for | Code | What came |
|-|-|-|
| three robot vacuums under $300 compared, as a PDF, in the background | b2d8a26 | two pages with a table and sources after 83 s |
| the three best budget robot vacuums compared, as a PDF, in the background | 00f92b7 | the PDF after 85 s, with what could not be checked named in the message (this file was not opened) |
| a cover letter as a PDF, then "change it so it says 3 years, and add that i speak spanish" | 1f21f97 | the PDF after 133 s; the same letter with both changes on the second try, four minutes later by itself |
| a 1,500 word essay on phones and sleep | not noted | the whole essay (8,011 characters) on the second try, minutes after the first |
| a five-day road trip through Yellowstone as a PDF | 9f40e70 | four pages after 102 s. The run before had made a PDF of "I couldn't finish the rest" (E-1786) |
| five questions about dates ("how many days until jan 12") | 76133f6 | five right with one calculation each; before, two of four wrong or no answer in 70 s (E-1882) |
| eight facts on eight long real pages (hours, prices, rules) | b2d8a26 | reading the page found eight (six before), a research over the same pages six (two before) (E-1627) |
