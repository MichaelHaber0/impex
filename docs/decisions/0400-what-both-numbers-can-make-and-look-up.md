# ADR-0400: What both numbers can now make, work out and look up, for $0

Status: accepted (2026-12-24). Builds on ADR-0345, ADR-0170. Issues E-1846..E-1859. New runtime dependency: `quickjs-wasi`.

## Decision
| What | How | Issue |
|-|-|-|
| Web page, CSV, code, calendar event, contact card, QR code, chart | `src/tools/builtin/makers.ts`, one code for both lines | E-1846 |
| Small programs: sums, dice, puzzles, files | QuickJS as WebAssembly in a process of its own: no files, network or clock but what it is given; time and memory limits. Only the text the user sent goes in | E-1847 |
| "Tell me when the price drops" | a job that watches and texts only when it happens | E-1848 |
| Pictures | Pollinations Classic, free, no key; one every 45 s for everybody; no real people, nudity, gore, fake papers | E-1849 |
| Time elsewhere; places, hours, ways; money; news | clock; OpenStreetMap; Frankfurter and open prices; Wikipedia's current events and Hacker News | E-1850..E-1854, E-1858 |
| PowerPoint; GIF, MP4, MP3 | own writer; frames drawn as SVG by a boxed program, made into a film by ffmpeg | E-1855, E-1857 |
| One-tap links, 17 kinds | the right site opened filled in; the last tap is the user's; no payment links | E-1856 |
| Kept lists on the public number | since 2026-12-27 the to-dos of ADR-0422 (`todo`), which hold any list; what stays from here is the check that a reply about a list is so (`src/public/lists.ts`) | E-1859 |

Everything read outside taints the turn as before. The public line has its own daily allowance for each tool.

## The map service: merging this is the owner's decision
Places are looked up at the public Nominatim server. Its
[usage policy](https://operations.osmfoundation.org/policies/nominatim/) asks for an "informed decision" of whoever runs the app: at most
**one request a second for all users together**, credit to OpenStreetMap under the answer, an own user agent, results kept, only for what a
person asks now (so background jobs may not use the map), no lists of places collected, and a way to switch it off without a release.
All of that is built: one queue for the whole process, a cache, the credit line, and `IMPEX_EGRESS_DENY=nominatim.openstreetmap.org` on
the server. The user's address goes there as written, so the privacy page says so. The two lines are two processes: each waits
two seconds between requests, so both together stay within one a second. The [route service](https://routing.openstreetmap.de/about.html) has the same limit. If many
people use the public number, an own or paid map server is needed.

## The box
18 hostile programs (endless loops, memory, prototype tricks, reaching for the host) could not get out, crash IMPEX or fill the disk. It
starts in 0.13 s and takes 31 to 56 MB, so it only starts when there is room. `quickjs-wasi` has no dependencies and no install script.
Rejected: Node's `vm` (no wall), a container (the server has 1 GB).

## Links: which a program could open (2026-12-24, invented trips and numbers)
- Opened: UPS, FedEx, OnTrac, Amazon parcels, 17TRACK, Google Flights and Hotels, FlightStats (also read by IMPEX for the status), Lyft,
  Uber, Amazon, Google Shopping, Target, IKEA, Costco, Home Depot, Instacart, JustWatch, Fandango, YouTube, Apple Music, Spotify, App
  Store, LinkedIn, WhatsApp.
- Refused a program, so the form comes from documents and was **not seen working**: USPS, DHL, OpenTable, DoorDash, Uber Eats, eBay, Etsy,
  Walmart, Best Buy, Ticketmaster, Indeed, Zillow.

## Limits and the way back
- ffmpeg with librsvg and libmp3lame must be on the server for films and tunes; without it the tool says so. Not checked there, nor whether
  the public line's 180 MB leave room for the box.
- Opening hours are what volunteers wrote; the answer says when a day is a holiday. Pollinations' terms are not known to be private: only
  the description of the picture goes there. Photos the user sends cannot be edited yet.
- Way back: the previous release. Lists stay in the database unread; nothing else is stored in a new form.
