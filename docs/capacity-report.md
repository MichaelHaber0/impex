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
