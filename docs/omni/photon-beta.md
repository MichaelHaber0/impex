# Photon Beta: what the free shared iMessage line can do (read 2026-12-21)

Sources: Photon's Beta docs, capability tables for API version 2026-07-01
([iMessage capabilities](https://photon.codes/docs/beta/messaging/imessage/capabilities),
[iMessage guide](https://photon.codes/docs/beta/messaging/imessage), [voice](https://photon.codes/docs/beta/get-started/voice),
[plans](https://photon.codes/docs/beta/plans-and-billing/plans)). Beta is a preview: Photon may change it at any time. What IMPEX may
call is decided in `src/photon/capabilities.ts`, which refuses anything not listed there.

| Feature | Photon, shared line | IMPEX |
|-|-|-|
| Text in and out | yes; the person must text first (`SHARED_LINE_INBOUND_REQUIRED`) | yes, live |
| Files | up to 100 MB, groups of 2 to 10 | up to 10 MB, one by one |
| Voice note | M4A (AAC) or CAF; **may not be sent as a reply** to a message | yes; it was sent as a reply when newer texts had arrived, which Photon refuses (E-1220, fixed) |
| Typing, read marks | yes; since 2026-12-12 a read mark is for the whole conversation (`POST /spaces/{id}/read`), as a message it is refused (422) | yes; the new read mark was seen on a phone on 2026-12-23 (E-1304) |
| Native reply | yes | yes, when newer messages came in between |
| Delivery status | `dispatched` and `accepted` do not confirm delivery (`acceptance.code` says why), `failed` was not sent; asking is free (read 2026-12-23) | asked until Photon's last word, the reason is kept ([ADR-0383](../decisions/0383-a-text-is-followed-to-its-last-word.md)); 180 of 217 texts on the owner's line were confirmed between 2026-12-10 and 12-24, none failed, and one of the 37 others was not on the phone |
| Unsend | text, file or voice note within 2 minutes, on either line type: `DELETE /messages/{id}` answers 202, the message then has `deletedAt` (read 2026-12-25) | on the owner's line, for a text nobody confirms within a minute, before it is sent once more; never seen on a phone |
| Tapbacks, edit (5 times in 15 min), text effects | listed as supported now; on 2026-12-09 the docs said "not on Beta" | not used; needs a phone test |
| Stickers, polls | the table lists them, the guide says they are refused (422) or not supported | not used |
| App cards | listed | not used |
| Chat background | yes | yes, not proven on a phone |
| Groups, contact name and photo | dedicated line only | no (**cost**) |
| Live calls | "Shared lines cannot take calls" | a link instead ([voice](voice.md)) |

## Money
| | Free plan |
|-|-|
| Shared iMessage people | 25 |
| iMessage, WhatsApp, Telegram messages | no charge per message |
| SMS / email | $0.01 a part / $0.90 per 1,000 |
| Voice minutes (on an SMS number or dedicated line) | $0.013 a minute, rounded up |
| Pro | $25 a month, 100 people |
| Dedicated iMessage line | $250 a month |

IMPEX refuses the paid routes in code; a paid plan is only ever the owner's decision.
