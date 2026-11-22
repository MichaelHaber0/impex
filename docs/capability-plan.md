# IMPEX capability plan (2026-11-21)

This plan checks Michael's capability map (26 areas) against what IMPEX can actually do today, from its code (113 tools). It lists what is missing, in the order it gets built.

**Legend**
- ✅ = has it
- 🟡 = partly
- ❌ = missing
- 🔑 = needs Michael (an account, a key, a sign-in)

## Where IMPEX stands

| # | Area | Status | What IMPEX has / what is missing |
|---|---|---|---|
| 1 | Reasoning and planning | ✅ | Plans (`update_plan`), thinks harder on hard tasks, verifier, lessons from mistakes. |
| 2 | Autonomous execution | ✅ | ✅ Background goals, schedules, cron, error recovery, progress, reports. **Was missing: "when X happens, do Y" triggers (built today, ADR-0066).** ❌ Several sub-tasks of one job at the same time (see #13). |
| 3 | Research | ✅ | Web search, pages, Wikipedia, news, feeds, the browser, research sub-agent. 🟡 Watching sites for changes (built today: web triggers). |
| 4 | Browser control | ✅ | Its own Chrome with all 32 tools, live in the app, on the PC and the server. |
| 5 | Software engineering and self-coding | ✅ | Code search/read/edit/write, shell, git, checks, self-edit with tests, a start check and undo, self-heal, custom tools (`create_tool`), Claude Code fallback (`tell_claude`). 🟡 Publishing a website it builds (#5A). |
| 6 | Business operations | 🟡 | ✅ Saunders sales engine (prospecting, outreach, replies, reports). ❌ A contacts/CRM memory shared by every task (#9). ❌ Finance views from real data (🔑 bank or accounting connection). |
| 7 | Email and messaging | ✅ | Gmail read/search/draft/send, Telegram, SMS, ntfy, push, Siri. WhatsApp is banned by Meta. 🟡 Email triggers built today. |
| 8 | Data analysis | ✅ | **Built today (ADR-0067):** `data_table` profiles, cleans, dedupes, filters, groups, sums, joins CSV/Excel/JSON and saves CSV or real .xlsx. Charts still to come.
| 9 | Memory | ✅ | Notes, project memory, past chats, lessons, insights, skills, and **people and companies with their links (built, ADR-0069)**. |
| 10 | Personal assistant | ✅ | Calendar, lists, reminders, `/today`, email watch, meeting heads-up. |
| 11 | Workflows and automation | 🟡 | ✅ Schedules and watches. **Built today: event triggers that wake IMPEX up only when something happens.** |
| 12 | System administration | ✅ | ✅ Server shell, system info, self-heal. **Built today: uptime triggers.** **Daily health check (built, ADR-0070).** |
| 13 | Multi-agent | ✅ | Research sub-agent, side chats, and **a team of specialists working on parts of a job at the same time (built, ADR-0068)**.
| 14 | Creative | 🟡 | ✅ Images, voice. ❌ Video (🔑 an outside video model with credits). |
| 15 | Education | ✅ | Comes with the model; memory tracks progress. |
| 16 | Model management | ✅ | Many free providers, routing by task, speed and limit tracking, retries. |
| 17 | Self-improvement | ✅ | Lessons, skills, insights, self-edit, nightly self-test, self-heal. |
| 18 | Integrations | 🟡 | ✅ Gmail, Calendar, Drive, GitHub, Brevo, hosted connectors (`connect_service`). 🔑 Each new service needs Michael's sign-in once. |
| 19 | Files and documents | 🟡 | ✅ Find, read, write files. ❌ Making Excel/Word files directly (only through a script it writes). **With #8.** |
| 20 | Monitoring and proactive work | 🟡 | ✅ Email watch, meetings. **Built today: page, feed, email and uptime triggers.** |
| 21 | Advanced (voice, vision, desktop, IoT) | 🟡 | ✅ Voice, wake word, barge-in, screen reading, mouse and keyboard. Alexa: separate session. ❌ Smart-home devices (🔑 a hub/API). |
| 26 | Universal tool creation | ✅ | `create_tool` and `run_tool` (custom tools), self-edit for real built-in tools, with tests. |

## Build order

1. **Triggers: "when X happens, do Y"** (done today, ADR-0066). Free checks by code for:
   - a page changing (optionally only lines with a word, like a price);
   - a new feed item;
   - a new email matching a Gmail search;
   - a site going down or coming back.

   IMPEX runs the task only when one fires, with what happened. Say "whenever…", "tell me as soon as…" or "if my site goes down…".
2. **Data tool** (done today, ADR-0067): read CSV, Excel and JSON. Clean, dedupe, filter, sort, group and summarise (counts, sums, averages, growth), join two tables, and export to CSV or a real Excel file. No new dependency.
3. **Team of agents** (done, ADR-0068): one job is split into parts, specialist sub-agents (researcher, analyst, writer, checker) do the parts at the same time, and IMPEX joins and checks the results.
4. **Relationship memory** (done, ADR-0069): people and companies, how they connect, and the last contact. It is filled from emails, outreach and chats, and IMPEX uses it before writing to anyone.
5. **Server health report** (done, ADR-0070): a daily check of disk, memory, errors in the log, failed jobs and model limits. It messages Michael only when something needs attention, and fixes safe things itself.
6. **Publishing what it builds** (done, ADR-0071): a site IMPEX makes is put up on the Oracle server at an address under theimpex.duckdns.org.

Needs Michael (🔑):
- Accounts for payments and finance.
- Video generation credits.
- A smart-home hub.
- Any new service's first sign-in.

## Limits that stay

- IMPEX never enters passwords, card or bank numbers.
- It never accepts terms for Michael.
- It never moves money.
- It never solves robot checks.
- Its own code changes always pass its tests first, and they roll back if a start fails.

## Built after the plan (2026-11-21)
- **Charts** (ADR-0072): `data_table` draws bar, line and pie charts as SVG or a phone page.
- **Documents** (ADR-0073): `write_document` makes real Word files, PDFs (printed by IMPEX's own Chrome) and web pages.
- **Recordings** (ADR-0075): `transcribe_audio` writes down voice memos, calls and meetings.
- **Capability self-check** (ADR-0074): `capabilities` answers "what can you do / what do you need from me" from
  the real setup.
- **Message times**: each message shows when it was sent (bottom right).
- **Safety for self-edits**: a test checks that the app's pages hang together, and it runs before any self-restart
  and nightly. `server_shell` no longer edits IMPEX's own code (two sed edits had broken the phone app); changes go
  through claude_fix / tell_claude on the server or edit_code + self_check on the PC.

Still needs Michael (🔑):
- A payments or accounting connection.
- Video credits.
- A smart-home hub.
- The Alexa skill setup.
- **Contacts fill themselves** (ADR-0077): everyone IMPEX emails becomes a contact, with the last contact set to that
  email.
- **Security in the daily health check** (ADR-0077): wrong sign-in attempts, the server's .env made readable by
  IMPEX only, and key-like strings in published sites, downloads or the workspace.
- **No time limit and no "Continue"; GitHub read/search/install and downloads on the server too** (ADR-0076).
