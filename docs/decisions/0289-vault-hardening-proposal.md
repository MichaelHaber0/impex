# ADR-0289: Vault hardening (proposal, no code)

2026-12-18. Status: built with changes by [ADR-0374](0374-the-vault-is-harder-to-guess.md) (2026-12-22). Answers E-444 (P2). Nothing here is built; the numbers below were measured
on this container (Node 24.22, `scryptSync`, one run each, so read them as sizes, not benchmarks).

## What E-444 says, checked against the code
| Claim | Verdict | Evidence |
|-|-|-|
| scrypt `N=2^15` is weak | **True, modest.** | `src/secrets/vault.ts` `derive()`: `N=1<<15, r=8, p=1, maxmem 64 MiB`. OWASP's current minimum for scrypt is `N=2^17, r=8, p=1` (or `2^16, r=8, p=2`, or `2^15, r=8, p=3`). Today's setting is below every row. A stolen `vault.json` (it travels through Drive) can be guessed offline; a 12-character minimum passphrase is the other half of the defence. |
| The Linux key is a plaintext file next to the data | **True only when the owner opts in.** | `serverKeySealer()` (`src/secrets/seal.ts`) exists only when the server's `.env` says `IMPEX_VAULT_REMEMBER=file` and someone ran "remember" there. Default: no file, the vault asks for its passphrase after each restart. The file is `data/vault.json.sealed`, mode 0600, owner checked, never synced. Anyone who reads the account's files reads the key. |
| DPAPI `CurrentUser` seal is readable by any process of the same user | **True and unfixable by IMPEX.** | Windows has no per-process isolation inside one account. The `/vault remember` text already says so. Adding DPAPI entropy would not help: a same-user process reads the source and passes the same entropy. |
| Telegram `/vault unlock <passphrase>` sends the passphrase through Telegram | **True.** | `src/telegram/bot.ts`: the bot deletes the message and refuses if it cannot, but the passphrase has already reached Telegram's servers (bot chats are not end-to-end encrypted). There is a second way in: the setup page (`src/connections/setup.ts`, the passphrase over the authenticated HTTP page), so chat is not the only route. |

## Measured cost of a stronger derivation
| Setting | Memory | Time per unlock |
|-|-|-|
| today `N=2^15, r=8, p=1` | 32 MiB | 86 ms |
| `N=2^16, r=8, p=2` | 64 MiB | 310 ms |
| `N=2^17, r=8, p=1` (OWASP minimum) | 128 MiB | 367 ms |
| `N=2^18, r=8, p=1` | 256 MiB | 724 ms |

Unlock happens once per start (or per `/vault unlock`), so even 2^18 is invisible. The cost is memory: `N=2^17` needs
`maxmem` above 128 MiB, fine on the PC, tight on the 1 GB server while IMPEX is running (the 2026-12-16 server freeze came from memory).
Recommend `N=2^17`: it meets the guidance and peaks at 128 MiB for under half a second, once.

## Proposal
1. **Record the derivation in the file, then raise it in a second step.** Today `VaultFile` is `version: 1` with no KDF
   parameters, so changing `N` makes every existing vault unopenable and the file syncs between devices, so an updated device
   would lock out one that is not updated yet.
   - Step A (safe to ship first): `VaultFile` gains an optional `kdf: { N, r, p }`. Reading uses it; a file without it means the
     legacy `2^15/8/1`. Creating still writes legacy parameters. Test: a file written by the old code opens; a file with `kdf` opens.
   - Step B (after the owner confirms every device runs step A): new vaults, and an explicit "strengthen" action
     (`/vault upgrade`, or the setup page button, passphrase needed), write `kdf: 2^17/8/1` with a new salt. An older build
     reading it says "this vault was written by a newer IMPEX" instead of "wrong passphrase". The upgrade keeps `vault.json.bak`.
   - Cost of waiting: until step B, the offline guess rate stays as today. Mitigation costs nothing: ask for a 16+ character
     passphrase on create (the minimum is 12 today).
2. **Keep the opt-in server key file, move it out of `data/` when asked.** Add `IMPEX_VAULT_KEY_FILE` (a path) so the owner can put
   it outside the folder that backups and Drive-sync touch. Default unchanged. Nothing else changes: this is a documented
   trade-off for connectors that must survive a restart with nobody there to type.
3. **DPAPI: accept, document.** No code. The warning in `/vault remember` stays; `docs/security` gets one sentence.
4. **Chat unlock: make it a setting, default on until the setup-page route is proven.** `IMPEX_VAULT_CHAT_UNLOCK=on|off`
   (default `on`, today's behaviour). `off` makes `/vault create|unlock` answer "use the setup page" and never read the text.
   The owner flips it after trying the setup page once from his phone. Switching the default to `off` is a separate, later decision
   because on the server the setup page is reachable only through the PC, and a locked server vault with no chat route could
   leave connectors down until he is at the PC.

## What the owner decides
- Go ahead with step A (invisible, reversible)? Recommended: yes.
- When step B runs: only after he has opened IMPEX once on every device that holds the vault file.
- Whether `IMPEX_VAULT_CHAT_UNLOCK` should default to `off` once the setup-page unlock works from the phone.

## Not decided here
Hardware-backed keys (TPM, Secure Enclave): no free, portable Node route without a new runtime dependency (CLAUDE.md: another needs an ADR of its own).
