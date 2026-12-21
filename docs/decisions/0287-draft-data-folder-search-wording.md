# ADR-0287: Drafts on auto, the real data folder for phone files, honest search failures

2026-12-18. Status proposed. Fixes E-1010 (E-97), E-1011 (E-448), E-1012 (E-95). Three small, independent changes.

## Context
- **E-97.** On `auto` (the fresh-install default) the live pack asked Michael where nothing leaves his hands. Plain links from a
  search result no longer ask (`mayCarryOut`, E-431). A draft he asked for still did: `email_draft` is `consequential` (it changes
  his mailbox) and, once the task has read mail, `auto` falls back to the ask rules.
- **E-448.** The PC refuses to hand IMPEX's own state to a phone, but named the folder by a guess: `impex*\data\`. A data
  folder moved with `IMPEX_DATA_DIR` (the off-OneDrive housekeeping move) was not covered.
- **E-95.** From a datacenter address `web_search` fails; its error told the model to "use fetch_url on a known site", and live
  runs then guessed a dozen page addresses that answered 404 and ran out of time.

## Decision
1. `Tool.draftOnly` (new, `src/tools/registry.ts`): the call only saves a draft in his own mailbox and carries no file.
   `checkTool` allows it on `auto` whether or not the task is tainted. `ask` still asks, `email_send` still asks, and
   the recipient rule (ADR-0280) runs first and still refuses an address nobody gave. `full` already allowed it.
2. `forbiddenPcFile(file, ownDirs)` and `createPhoneFiles({ ownDirs })`: files inside IMPEX's real data folder
   (`config.dataDir`) never travel, checked again after a link is resolved; `screenshots\` stays sendable. The old name rule stays
   as a second net.
3. The unavailable-search text no longer sends the model to guess: read only an address Michael gave or a result showed, else say
   plainly that web search is not working.

## Consequences and limits
- A draft written after reading a hostile mail can name an address that mail contained (it is traceable) and sits in
  Drafts until he sends it. That is the same exposure as reading the mail himself; the price is one draft he deletes.
- A file written to his workspace still asks on `auto` after outside text: that is `write_document`, whose path rules are
  E-446 (PR 165); not touched here to avoid editing the same lines.
- Not measured: a live search success rate from the server (E-95), live `auto` question counts (`eval:everyday:live` needs keys).
- E-444 (vault key-derivation cost) was looked at and left: raising scrypt N changes a file that syncs between devices, and
  an older device would then report a wrong passphrase. Needs a format field and the owner's word on rollout.
