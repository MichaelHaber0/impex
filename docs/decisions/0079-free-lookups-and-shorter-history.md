# ADR-0079: free lookup tools, shorter conversations, pasted keys

Date: 2026-11-25. Status: accepted. Michael: "1. Make the IMPEX AI better and 2. make it used best on telegram (make
sure everything impex can do can be done from telegram no pc on needed) 3. research and add free tools to IMPEX so it
can be better".

## Free lookups (group `lookup`)
Thirteen tools with no key or sign-up, each checked live on 2026-11-25 (`node scripts/smoke-lookup.ts`):
find_place and directions (OpenStreetMap Nominatim and OSRM, plus a Google Maps link), translate (MyMemory),
define_word (dictionaryapi.dev, then Wiktionary), public_holidays (Nager.Date), research_papers (OpenAlex),
find_books (Open Library), qr_code (api.qrserver.com, saved in workspace/images and attached in chat), domain_info
(RDAP), market_price (Yahoo's chart feed and CoinGecko: information only, never trading or advice), package_info
(npm, PyPI), wayback (Internet Archive) and air_quality (Open-Meteo, with sunrise and sunset). They are an on-demand
group, preloaded by words like "directions", "translate", "bitcoin" or "QR code", so they cost nothing in the prompt
otherwise. Tried and left out: Overpass (timed out), restcountries (v3.1 retired), Stooq (no keyless CSV any more).

## Shorter conversations
The Telegram conversation had reached 430 messages and 271k characters. It is summarized past 120k, but every summary
came back empty (a reasoning model used its whole output budget thinking), and compactHistory then gave up silently.
So every message paid for a wasted summary call and still sent about 30k tokens. That size rules out Groq's fast
models (8k tokens a minute) and leaves the slow ones (30 to 50 seconds). Now:
- The summarizer gets more output room (3000 tokens) and a smaller transcript (30k characters).
- When no summary comes back or the call fails, a deterministic digest replaces the old part: Michael's messages and
  IMPEX's replies, newest kept, each clipped. The history always gets shorter, and the full copy is still archived.
- `compact_digest` is logged with the reason.

## Pasted keys
The log redactor now recognizes common key shapes (OpenAI, Pollinations `sk_`, Stripe, NVIDIA, Cerebras, Hugging
Face, Brevo, Google, GitHub, Slack, Telegram bot tokens). In Telegram, a message containing one is deleted before
IMPEX reads it, and Michael is pointed to `/vault` and `/key <name> <key>`.

## Telegram without the PC
Everything except PC control runs on the server and works from Telegram: chat and side tasks (several at once),
voice notes, photos and files, files sent back, /screen and /browse for the server browser, the vault, admin commands,
schedules, triggers, goals, outreach, self-status and self-fixes (claude_fix). Only `pc_do` (the Windows desktop,
files kept only on the PC, its signed-in Chrome) needs the PC.
