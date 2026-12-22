# Capacity report (public platform)

**Measured on Michael's Windows PC, not on the Oracle server.** Node v24.12.0, win32/x64, `scripts/load-public.ts`, 2026-12-02. The AI provider is a mock that answers after 40 ms, so these numbers are the platform itself (HTTP, sessions, SQLite, recall, quotas, gate), not inference. The load generator runs in the same process, so CPU and memory include the client side. Each synthetic user has 2 messages and 1 memory before the run and sends 5 messages during it. Model turns are capped at 12 at once (backpressure).

## Results

| Registered | DB size | Bytes/user | Concurrent | Requests | Failed | p50 ms | p95 ms | Req/s | Peak RSS MB |
|---|---|---|---|---|---|---|---|---|---|
| 100 | 4.4 MB | 46,158 | 10 | 50 | 0 | 123 | 317 | 60 | 117 |
| 100 | | | 25 | 125 | 0 | 288 | 561 | 82 | 112 |
| 100 | | | 50 | 250 | 0 | 1,309 | 2,423 | 31 | 134 |
| 100 | | | 100 | 500 | 0 | 814 | 1,224 | 118 | 176 |
| 1,000 | 6.8 MB | 7,110 | 10 | 50 | 0 | 57 | 491 | 66 | 186 |
| 1,000 | | | 25 | 125 | 0 | 470 | 515 | 73 | 190 |
| 1,000 | | | 50 | 250 | 0 | 609 | 1,051 | 67 | 229 |
| 1,000 | | | 100 | 500 | 0 | 2,124 | 6,156 | 35 | 258 |
| 10,000 | 31.6 MB | 3,314 | 10 | 50 | 0 | 73 | 170 | 108 | 122 |
| 10,000 | | | 50 | 250 | 0 | 259 | 319 | 176 | 141 |
| 10,000 | | | 100 | 500 | 0 | 517 | 586 | 185 | 181 |

Bytes/user at 100 users is dominated by SQLite's fixed overhead; 3–7 KB per lightly used account is the better figure. Password hashing: about 0.4–0.6 s per hash on the PC; 10 sign-ins at once take about 2.2–2.4 s because at most two hash at a time.

The runs vary a lot between repetitions on the PC (OneDrive, antivirus and other processes share it); latencies are indicative only. No request failed in any run.

## What this does and does not show

- **Shown:** the platform code handles 100 simultaneous active users without errors, queues rather than fails beyond 12 concurrent model turns, and stores a light user in a few KB.
- **Not shown:** the Oracle server's capacity (1 GB RAM, `MemoryMax=180M` for the public service, ARM or AMD shape not checked). Peak RSS above 180 MB here includes the load generator; the server must be measured before any capacity claim.
- **Real inference capacity** is bounded by the free providers, not the server: for example Groq's free plan is documented per model at about 30 requests a minute and 1,000 a day; OpenRouter's free models share 50 requests a day per account. With `userRequestsPerDay=25` a single 1,000-a-day pool serves about 40 fully active users a day. No provider is enabled for public use yet ([zero-cost-policy.md](zero-cost-policy.md)).

## Storage estimate

At ~5 KB for a light account and the default 25 MB per-user quota, the binding limit is the server's free disk minus OS, updates, the database's own working space and 7 encrypted backups. Rule of thumb until the server is measured: data + 7 backups ≈ 8× the database size must stay under 50% of free disk.

Re-run: `node scripts/load-public.ts 100 1000 10000 -- 10 25 50 100` (temporary folder, mocked model, no network).

# The public iMessage line under load

**Simulated, on a cloud container (4 processors, Linux, Node v24.22.3), 2026-12-21, `scripts/load-imessage.ts` (ADR-0305).** The line runs as its own process, as `index.ts` wires it, held to the service's 180 MB. Photon is a stand-in, the model is a fake that answers in 0.75 to 3 s. Each text carries a marker, so loss, repeats, order and mix-ups are counted. "Before" is the code of PR 163. More than 25 people needs a seat ceiling that only the load test sets.

| Scenario | People | Before: answered | Before: silently lost | Before: p50 / p95 s | After: answered | After: silently lost | After: p50 / p95 s |
|---|---|---|---|---|---|---|---|
| One text a minute each | 100 | 66 of 135 | 22 | 3.5 / 4.3 | 133 of 133 | 0 | 3.3 / 4.3 |
| Everybody at once, model without limits | 100 | 100 of 100 | 0 | 4.3 / 5.8 | 100 of 100 | 0 | 10.0 / 16.2 |
| Everybody at once, two providers with 4 calls each (the real broker's shape) | 100 | 8 of 100 | 0 (92 told no) | 3.7 / 4.3 | 100 of 100 | 0 | 18.2 / 34.4 |
| Same | 25 | 8 of 25 | 0 (17 told no) | 3.9 / 4.3 | 25 of 25 | 0 | 6.6 / 12.1 |
| Everybody at once, 60 model calls a minute | 100 | 60 of 100 | 0 (40 told no) | 3.8 / 5.3 | 100 of 100 | 0 | 10.0 / 97.2 |
| 10 people send two texts a second; the other 90 | 100 | 17 of 117 | 48 | 3.4 / 4.3 | 105 of 105 | 0 | 3.3 / 4.5 |
| One person's files take 15 s each; the other 24 | 25 | 99 of 99 | 0 | 47.7 / 60.8 | 108 of 108 | 0 | 3.5 / 4.9 |
| Process killed three times | 25 | 42 of 60 | 12 | 3.5 / 4.9 | 52 of 68 | 0 (16 told to resend) | 3.7 / 5.1 |
| 16% of sends fail, 15% of events come twice | 25 | 62 of 64 | 0 (2 told) | 3.3 / 82.4 | 59 of 59 | 0 | 3.6 / 4.8 |
| Three 9 MB voice notes each | 25 | 0 of 25, 57 out-of-memory kills in a row | 0 | none | 25 of 25, 1 kill (3 in another run); since ADR-0340 none in two runs | 0 | 232 / 267 |
| 200 s at four texts a minute each | 25 | 244 of 428 | 141 | 1.8 / 2.6 | 457 of 457 | 0 | 1.7 / 2.7 |

- In every run, before and after: no text or reply reached another person, no text was answered twice, no message was sent twice. Two answers came out of order before (the run with failing sends), none after.
- Memory: 118 to 135 MB of its own in the runs with text only. Over the 200 s the heap stayed at 42 to 43 MB, so nothing piles up at that scale; hours were not run.
- Each text cost about 30 ms of processor time and 5 waits for the disk (before: about 115 ms and 26 at 25 people, 212 ms at 100).
- "Everybody at once" with a model without limits got slower on purpose: 12 turns run at a time instead of 79.

**Not shown:** Photon's real limits, delays and repeats; how fast the real free models answer and how many calls a day they give; a real phone; the 1 GB server's disk and processor; more than the free plan's 25 seats; anything longer than four minutes.

**Voice notes since ADR-0340 (2026-12-22, same container and limits, over a real local connection to a stand-in for the speech engine):** 25 people with one five-minute iPhone voice note each: before, 1 out-of-memory end and 0 of 25 heard; after, none and 25 of 25 heard, 145 MB (`voicenotes`, needs ffmpeg). The model broker in its 130 MB: before, ended by one 9 MB voice note; after, eight at once written down with a peak of 107 MB.

Re-run: `npm run load:imessage -- steady flood kill --users 25 --rate 2 --seconds 45 --limit-mb 180` (local, $0; the memory limit needs Linux and root).
