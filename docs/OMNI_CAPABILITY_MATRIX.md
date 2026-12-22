# IMPEX as an iMessage super agent: capability matrix (Project Omni, 2026-12-21)

What the owner's Omni specification asks for against what the code does. Ids in `code` are rows of
[`capabilities.json`](capabilities.json), which holds paths, checks and gaps; this page does not repeat them. Companions:
[Photon Beta](omni/photon-beta.md), [competitors](omni/competitors.md), [voice](omni/voice.md).

**Labels** (Omni section 42): **live** = seen working on the real service or phone; **local** = real program run on a test machine;
**mocked** = automated tests with a scripted model or service only; **provider** = the provider does not allow it; **infra** = needs hardware
or an account IMPEX does not have; **cost** = switched off because it is not $0.

| Omni section | Have | State | Missing or weak | Next |
|-|-|-|-|-|
| 5 Photon Beta | `imessage-photon`: text, files, voice notes, typing, read marks, native replies, background, signed webhook, allow-list that refuses billable calls | live for text on the owner's line; rest mocked | Tapbacks, edit, unsend, polls, app cards are now listed for shared lines and are not used | P2: tapback instead of "On it" text; first check on a phone, the docs contradict each other |
| 6 Messaging reliability | outbox with retries, duplicate and stale webhooks refused, order kept, queue survives a restart | mocked + real process kills | public line under load | load-test thread owns it |
| 7 Onboarding | pairing code, welcome text, public sign-up over text | mocked | two-minute first success never timed with a real person | P1: time it on a phone |
| 8 Conversation | steering while working, "never mind", status, pause, resume, context across messages; this change adds "how's the website coming", "pause everything", "continue where you left off" | live for plain chat; rest mocked | short words not on the lists go to the model | extend from real chats |
| 9 Autonomy | `governor-and-autonomy`, standing permissions, traceable recipients | mocked; core rules live | none known without a finding | findings in `engineering/ISSUES.md` |
| 10 Mission engine | `mission-object`, `durable-goals`, `interrupted-task-resume`, `evidence-based-completion`, `emergency-stop` | mocked + real kills; emergency stop live | `worker-leases` planned; long goal never finished live on free models | P1: live run (`live:verify`) |
| 11 Live voice call | **new**: "call me" gives a one-time link, talk in the browser, interrupt, mute, hang up and be texted the result (ADR-0320) | **local**: real Chromium, real speech both ways, scripted model | not tried on an iPhone, not deployed; a phone-number or FaceTime call: **provider** and **cost** | P1: deploy, one real call |
| 12 Voice notes | in: transcribed; out: on a voice note, on "say that out loud", or always after "from now on answer with your voice" (ADR-0321) | mocked | spoken answers longer than 200 characters were cut off and voice replies were refused by Photon; both fixed here | P1: one real voice note |
| 13 Call screen | **new**: dark page, one red accent, waveform, large Mute and End, words on request | local (phone-size Chromium) | Safari on iPhone | with 11 |
| 14 Pictures | vision through free models, text in pictures | mocked | accuracy never measured | P2 |
| 15 Documents | `documents-and-spreadsheets`, up to 10 MB in | mocked | Photon allows 100 MB | P3 |
| 16 Finished work by text | files, links and previews sent to the chat, `outbound-notifications` | mocked | big files as a link | P2 |
| 17 Browser agent | `browser-control` | partly live on the PC | server has no Chrome (1 GB RAM): **infra** | - |
| 18 Remote computer | `pc-control` with switch, scopes, stop | mocked, partly live | PC must be on; other people's PCs: Windows app unfinished | after roadmap |
| 19 Websites | `website-builder`, checked in a real browser, published by `site_publish` | live once: built and passed its check, task still ended "incomplete" | contact facts, speed on free models (502 s) | P1: live rerun |
| 20 Software | `code-tools-and-sandbox`, `self-edit` | live evals on free models | large projects | - |
| 21 Business | `business-os`, `business-analyses`, `business-playbooks` | mocked; playbooks partly live | Saunders sending stays off until the owner approves | owner |
| 22-24 Assistant, proactive, schedules | `scheduler-and-reminders`, `opportunity-engine`, quiet hours, calendar, mail | reminders live, rest mocked | - | - |
| 25-26 Memory, personalization | `long-term-notes`, `adaptive-preferences`, `memory-lifecycle` | mocked, notes live | project memory with sources: planned | P2 |
| 27 Models | `model-router`: many free providers, limits learned, business data only to providers that do not train on it | live | keyless models answered nothing on 2026-12-21 (E-304); Groq and Gemini keys carry the load | P1: keep keys working |
| 28 Teams | `subagent-delegate`, reviewers | experimental | gain only measured with scripted models | P3 |
| 29-30 Skills, self-improvement | `skills`, `mcp-client`, `capability-acquisition` | mocked | - | - |
| 32 Verification | `evidence-based-completion`, `goal-acceptance-audit`; it flagged this change's own scripted "website is ready" as unproven | mocked + live | `model-graded-verification` planned | - |
| 33 Security | taint, egress, secrets, protected safety code, signed webhooks | mocked attack suites | outside review | see [voice](omni/voice.md#security) for calls |
| 34 $0 | `zero-spend-guard` | live | - | - |
| 35-36 Speed, many users | idle CPU checks, isolation suites | mocked | one 1 GB server: tens of people, not thousands: **infra** | load-test thread |
| 37 Admin panel | status page, ops view, costs | local | - | - |

## Order of work
1. Deploy this change and make one real call and one real voice note from the paired iPhone.
2. Live runs of a long mission and of the website builder on the free models (`npm run live:verify`).
3. Tapbacks and edits on the shared line, once a phone test shows which of Photon's two pages is right.
4. "Call me" on the public line: the voice page for signed-in web accounts exists (ADR-0176); it needs a link per iMessage account.

## Acceptance
Voice: text "call me", tap, ask for a change to a running job, hang up, get the finished result as a text; nothing asks for a password
and nothing is billed. Every other row: the checks named in `capabilities.json` and the 15 tests in `docs/acceptance/`.

## Infrastructure
| Setup | Enough for | Cost |
|-|-|-|
| Today: 1 GB server, home PC, Groq and Gemini free keys | the owner and a small pilot; speech runs at Groq and in the phone | $0 |
| Speech on the server itself | needs about 1 GB free RAM: does not fit | $0 but not possible today |
| Free 4-core, 24 GB Arm server (Oracle, when it has capacity) | own speech and own browser on the server | $0 |
| Dedicated iMessage line | group chats, contact name and picture | $250 a month: **cost** |

The scorecard of Omni section 41 is not filled in here: IMPEX's measured scores come from `npm run benchmark` and are in
`docs/benchmark/`. No number is claimed for voice quality before a real call.
