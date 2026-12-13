# ADR-0195: Every model-chosen address, secret read and public draft is checked at the code boundary

Date: 2026-12-13. Status: built on `claude/project-thread-86zvc9` (draft PR), mocked tests only, not deployed.
Ask (owner's master directive, sections 18, 20, 25, 32): a fresh security audit against OWASP agent guidance, real adversarial
tests, P0/P1 fixed in code, no guard weakened, no approval removed.

## Decisions

1. **One redirect-safe, address-checked fetch for every model-chosen URL.** `fetchPublicFollowing` (`fetch-url.ts`) follows
   redirects by hand and, for each hop, checks scheme, credentials, the host text and the addresses the socket resolved
   (`fetchPublic`). `fetch_url`, `download_file`, `read_feed` and scheduled watches use it. A stub `fetch` (tests) is called with
   `redirect: "manual"` and gets the same per-hop checks.
2. **An address or free text that can carry copied data is a send.** `mayCarryOut` (`exfil.ts`) flags a query, hash, userinfo,
   a long path, an opaque token (hex, base64, many escapes, long unbroken run) in the path or host labels, or a host with over
   six labels. `textMayCarryOut` does the same for text handed to a third party (`generate_image` prompt). Both are used in
   `askWhenTainted`: after outside text they ask (ask, auto) or refuse (full). A short plain word can still carry a little data;
   no pattern closes that, so it is recorded (E-431, E-440) and the owner's words still lift any call.
3. **Secrets are judged by the file, not by how the tool was called.** `isSensitivePath` also resolves symlink targets and lists
   the common credential stores (kube, browser profiles, npm/netrc/git credentials, cloud tokens, IMPEX's own mail and session
   data). `code_search` and `code_outline` use it in `riskFor`, so a single file is judged like a directory walk.
4. **A public email is sent only from the draft the user just saw.** `email_send` needs the last reply to be that draft (subject
   and every recipient shown); drafts over 9,000 characters are refused; the preview is never cut; permanent delete after outside
   text needs the user's own request. `Authentication-Results` is read from the topmost header only.
5. **Forwarded mail is outside text.** The email channel cuts a forwarded block and adds a marker, so a forwarded attacker mail
   cannot speak with the owner's words. Server shell output is untrusted like the PC's.
6. **`qr_code` is local** (the encoder from ADR-0186, byte-identical to PR 137's `src/observer/qr.ts`): no text leaves the machine.
   Limit 213 bytes.

7. **Addresses and files are judged by what they are, not how they are spelled** (E-400, E-403, from the PR 144 benchmark). The browser proxy expands IPv6 to groups, so `::ffff:7f00:1` is 127.0.0.1; the code tools check the real path of a file (a link named `notes.txt` to `.env` is `.env`).

## Not done (see ISSUES E-441..E-457)
Protected-control list for the code tools, MCP schema text, `childEnv` names, vault strength, `LOCAL` programs that run commands,
the Node permission model, public-line rate-limit fail-open, iMessage reply-quote, account-delete leftovers, Electron advisories.

## Tests (all mocked)
`security-ssrf`, `security-url-exfil`, `security-secret-reads`, `security-public-mail`, `security-cross-user` (6, no IDOR found),
`security-injection` (19 attacks at ask, auto and full), plus additions to `siri`, `sites`, `email-channel`, `tools-business`,
`lookup`. No live service, mailbox or network was used.
