# Free services for IMPEX

Reviewed 2026-11-24 against the providers' official pricing and setup docs. The integrations below use free plans and fail closed when authentication or quota is missing. IMPEX does not enable paid upgrades or paid CI.

## Added to IMPEX

### Private GitHub reads

IMPEX can already search public repositories and read their files. It now uses an optional read-only GitHub token from the encrypted vault for private repository files too; the token is never put in prompts or logs. Create a fine-grained token restricted to the needed private repositories with **Contents: read-only** and **Metadata: read-only**, then in a private Telegram chat:

1. `/vault unlock <your passphrase>` (or in the IMPEX window: Settings, Vault)
2. `/secret set github-token <token>`
3. Ask IMPEX to read `owner/repository/path/to/file`.

Keep the token scope read-only. Git operations in IMPEX continue to use the local Git installation and its normal approval checks. GitHub Free includes unlimited private repositories for personal accounts, but this checkout currently has no Git remote configured; no code was pushed as part of this setup. [GitHub Free plan](https://docs.github.com/en/get-started/learning-about-github/githubs-plans)

### Cloudflare Pages publishing

The new `cloudflare_pages_publish` tool deploys static workspace sites to `https://<name>.pages.dev`. It refuses paths outside `workspace`, `.env`/key files, and symlinks; publishing is consequential and asks before deployment. It uses Wrangler 4 via `npx`, so there is no permanent package dependency. One-time setup:

```powershell
npx wrangler login
```

Then ask IMPEX to publish a workspace folder to Cloudflare Pages. Pages Free currently allows 500 builds per month; the tool does not use paid Workers features or paid GitHub Actions. [Pages free limits](https://developers.cloudflare.com/pages/platform/limits/), [Wrangler direct upload](https://developers.cloudflare.com/pages/get-started/direct-upload/)

### Encrypted Google Drive vault backup

The `drive_vault_backup` tool keeps one private Drive file containing only the encrypted `data/vault.json` ciphertext. It never uploads plaintext secrets and never backs up the passphrase. The tool requires Gmail/Google Drive to be connected and asks before each upload. Google Drive free storage is up to 15 GB shared with Gmail and Photos. The existing OAuth token only had Drive read access, so reauthorize once with:

```powershell
npm run gmail:auth
```

This adds Google's `drive.file` scope, which lets IMPEX create and update the one backup file it owns. If the account's free quota is full, the backup fails without switching to a paid tier. [Google Account storage](https://support.google.com/googleone/answer/9004014?hl=en)

### Free lookups, no key (2026-11-25, ADR-0079)

All in the on-demand group `lookup`, checked live with `node scripts/smoke-lookup.ts`:

| Tool | Service |
|---|---|
| find_place, directions | OpenStreetMap Nominatim, OSRM routing (Google Maps link for turn-by-turn) |
| translate | MyMemory (500 characters a call) |
| define_word | dictionaryapi.dev, then Wiktionary |
| public_holidays | Nager.Date |
| research_papers | OpenAlex |
| find_books | Open Library |
| qr_code | api.qrserver.com (PNG in workspace/images) |
| domain_info | RDAP (rdap.org) |
| market_price | Yahoo chart feed (stocks, funds), CoinGecko (coins); information only |
| package_info | npm registry, PyPI |
| wayback | Internet Archive availability API |
| air_quality | Open-Meteo air quality and sunrise/sunset |

Tried and left out: Overpass (timed out), restcountries v3.1 (retired), Stooq CSV (no longer keyless).

### For the public number, no key (2026-12-23, ADR-0367, ADR-0368)

| What | Service | Terms |
|---|---|---|
| Weather | MET Norway, `api.met.no` | free for any use when credited (CC BY 4.0) and told who asks: the public address of the site goes in the User-Agent |
| 64,743 towns, in the repository (`src/shared/places.ts`) | GeoNames | CC BY 4.0; nothing is asked at run time |
| Search when the big engines refuse (both lines) | Mwmbl, `mwmbl.org`, non-profit | no "excessive automated queries": one at a time, once for a search, ten minutes of rest after a refusal |
| The likely time zone of a phone number, in the repository (`src/shared/phone-zone.ts`) | libphonenumber's list | Apache 2.0; nothing is asked at run time, the number goes nowhere |

## Researched, not connected

- **Supabase Free:** up to 500 MB database and 1 GB file storage, but inactive free projects pause after one week. That makes it a poor always-on store for IMPEX's live state. [Supabase pricing](https://supabase.com/pricing)
- **Cloudflare R2:** 10 GB-month, 1 million writes, and 10 million reads are included each month, but usage above the free allowance is billable. It is intentionally not wired as an automatic backup target while the requirement is strictly free. [R2 pricing](https://developers.cloudflare.com/r2/pricing/)
- **GitHub Actions:** free usage includes an allowance, but additional private-repository compute can be billed. IMPEX does not add a workflow that could run up a bill; its local test commands remain available. [Actions billing](https://docs.github.com/en/actions/concepts/billing-and-usage)
- **OneDrive:** this checkout is already under `OneDrive\\Desktop`; if sync is active, the project folder may already be syncing. This is not treated as a credential backup destination because project secrets and older local state can be plaintext. Use the encrypted vault backup for cloud copies of credentials. [Microsoft free storage](https://support.microsoft.com/en-us/windows/experience/backup-recovery/getting-the-most-out-of-your-pc-backup)

