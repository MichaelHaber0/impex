# ADR-0223: Quiet hours for background texts

2026-12-13. Status proposed. Part of the iMessage-home work (ADR-0222). Owner rule: IMPEX must not "bug you every second".

## Decision
`src/notify/quiet.ts`: a window in the owner's zone (`localZone`, default America/New_York on a UTC server), set by
`IMPEX_QUIET_HOURS` (e.g. `22:00-07:00`) or by his words ("quiet hours 10pm to 7am", "no quiet hours") through the `quiet_hours`
tool (dashboard group, so it costs no tokens until asked for). His words are kept in `data/quiet-hours.json` and beat the
environment value, including "off". Default: off, so nothing changes until he sets it.
Inside the window the notifier holds a message only when its sender marked it `deferrable`: a goal's progress, finish, block
or pause; a scheduled job's result; `notify_michael` without `urgent`. Never held: a reminder he set for a time, an alert,
`urgent`, an approval question, any reply to something he just wrote. Held items are in the inbox at once and in
`data/quiet-held.json` (survives a restart, at most 40). A one-minute timer sends one summary when the window ends ("While you
were resting (n updates)" with the titles, files attached), or the single item as it was. `/ops` shows the window and the count.

## Limits
A message that is held is not sent on any channel, including the desktop pop-up. If IMPEX is down at 07:00 the summary goes
out at the next start. Not live-verified (E-626).
