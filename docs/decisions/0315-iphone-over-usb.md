# ADR-0315: IMPEX operates the owner's iPhone over USB with WebDriverAgent, at $0

2026-12-21. Status accepted; mocked only, not run on a real iPhone (E-1200).

## Context
The owner: "make Skydive for IMPEX so it can fully control your iphone, find a free way" (his words, spelling fixed). OpenAI's Skydive drives an
iPhone through macOS iPhone Mirroring: it needs a Mac and a paid ChatGPT plan. He has a Windows PC and an iPhone, and nothing may cost money.

## Options
| Route | Cost | Why (not) |
|-|-|-|
| iPhone Mirroring (what Skydive uses) | a Mac | he has none |
| Tapwright and similar | $99 a year Apple developer account | not free |
| Hardware keyboard/mouse board (ESP32) | buys a board | not free, sees nothing |
| PC as Bluetooth keyboard and mouse + AirPlay picture | $0 | no cable and no weekly renewal, but early software, needs a model that reads pictures for every step |
| Shortcuts app only | $0 | runs fixed recipes, cannot see or tap |
| **WebDriverAgent over USB, started by go-ios** | **$0** | real names of controls, so a free text model can drive it; proven by others on Windows; weekly re-signing |

## Decision
- `src/iphone/`: `usbmux.ts` (Apple's USB service protocol, spoken directly), `wda.ts` (helper client), `screen.ts` (element tree to short rows
  with refs), `link.ts` (brings the link up, every failure answered with one next step), `tools.ts` (`iphone_look`, `iphone_go`, `iphone_act`, group `iphone`).
  No new dependency; go-ios is a program the owner installs, found only in its usual absolute places.
- **No listening port.** `ios forward` listens on every network interface without a password, and the helper listens on the phone's Wi-Fi address.
  IMPEX connects through the USB service and starts the helper with `USE_IP=127.0.0.1`.
- **No blind touches.** An action names a ref from a reading; the screen is read again and the same element (app, kind, name; place when
  several share a name) must be there, else nothing is touched. Typed text is read back; return is pressed only when the field is right.
- **Refused:** password fields, passcodes, a locked phone, Passwords/Wallet/authenticator apps, addresses other than http(s).
- **Asked at every level** (`mustAsk`): spending ($0 rule), erasing, deleting an account, emergency calls.
- **Whose request it is.** Reading a screen taints the task, so every action is judged after outside text. Two hooks on `Tool.interaction`:
  `requires` (what the call does and how to read his words for it: "text Mom hi" asks for Send; an unnamed button beside a draft counts as Send; calls
  need call words) and `composes` (at full access IMPEX may word a text he asked for, in an app but never in a browser page). Other tools set neither.
- New PC scope `phone` ("revoke pc phone"), setting `IMPEX_IPHONE`. Tools exist only where PC control is on, on Windows.

## Limits
- The recipient on the phone's screen cannot be checked by code as `email_send`'s can: the model picks the chat, so text on the screen could steer a
  message he asked for to another chat (E-1201). On `auto`, text IMPEX words itself still asks.
- Weekly signature, cable, unlocked phone (docs/iphone-control.md). Games and drawings show no controls; no coordinate taps in this version (E-1202).
- An older PC refuses a narrowed scope list that names `phone`: deploy the PC before the server.

## Verification
`test/unit/iphone.test.ts`: a pretend USB service (its real wire format) and a pretend helper; screens, stale screens, lost answers, locked phone,
refusals, governor verdicts, link failures, and one whole task through the app. The helper's routes and answers were taken from its source.
