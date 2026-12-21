# IMPEX on your iPhone, for free (ADR-0315)

IMPEX can read the screen of your iPhone, open apps, tap, type and scroll, from this Windows PC over a USB cable. Nothing in it
costs money: no Mac, no paid Apple developer account, no ChatGPT plan. **State: built and tested against a pretend iPhone only.
It has not been run on a real iPhone yet.** The setup below comes from other projects that report it working on Windows with
iOS 17 to 27 ([SideTap](https://github.com/ucsandman/SideTap), [ios-wda-bridge](https://github.com/gsuiaoll/ios-wda-bridge)).

## What it can and cannot do
| Works (by design) | Does not |
|-|-|
| Open apps, read what is on the screen, tap, type, scroll, long-press, switches, sliders, notifications | Work without the cable, with the PC off, or while the iPhone is locked |
| Text someone from Messages, WhatsApp, Instagram: "text Mom happy birthday from my iPhone" | Passwords, passcode, Face ID, Apple Pay: you do those |
| Settings, notes, reminders, maps, most ordinary apps | Games, video and hand-drawn screens (it can look at a picture, not find buttons in it) |
| | Open Passwords, Wallet or authenticator apps: never read or touched |

Buying, subscribing, erasing, deleting an account and emergency calls ask you every time, at every autonomy level.
A free Apple signature lasts **7 days**: once a week the helper app has to be installed again (step 3, a few minutes).

## Setup, once
1. **PC.** Install **Apple Devices** (free, Microsoft Store) and open it once. Plug in the iPhone, unlock it, tap **Trust**. Install
   go-ios (free): `npm install -g go-ios`.
2. **iPhone.** Run `ios devmode reveal` on the PC, then on the iPhone: Settings, Privacy & Security, Developer Mode, on. It restarts.
3. **The helper.** WebDriverAgent (Apple's own UI-testing robot, packaged by the open-source Appium project) has to be on the phone,
   signed with a free Apple ID. **Use a spare Apple ID**, not your main one: the signing program (Sideloadly, free, closed source)
   asks for its password. Never give that password to IMPEX or put it in a chat.
   - Download `WebDriverAgentRunner-Runner.zip` from [Appium's releases](https://github.com/appium/appium-ios/releases), the device build,
     not a simulator one. Put `WebDriverAgentRunner-Runner.app` in a folder named `Payload`, zip that folder, name it `WebDriverAgent.ipa`.
     Leave out any `*.dSYM` folder (Sideloadly 0.72 fails on it).
   - In Sideloadly choose the file and the iPhone, sign in with the spare Apple ID, Start.
   - iPhone: Settings, General, VPN & Device Management, trust that developer.
   - If the helper installs but does not start, its inner test bundle is unsigned: SideTap's `phone-harness fix-input` signs it.
4. **Check.** `npm run iphone` lists what is in place and the next step. `npm run iphone -- look` prints the screen as IMPEX sees it.

Then just ask: "open Spotify on my iPhone", "what are my notifications on my phone", "on my iPhone text Dan I'm late". It works from your
iMessage line too: the server passes the job to the PC the phone is plugged into. Settings, Display & Brightness, Auto-Lock decides how
long it stays unlocked.

## Switching it off
Unplug the cable. Or say "revoke pc phone" in your chat; "allow pc phone" brings it back. `IMPEX_IPHONE=off` removes the tools.
Turning Developer Mode off or deleting the WebDriverAgent app from the phone ends it completely.

## What it risks
- The helper can operate everything on an unlocked phone. IMPEX starts it bound to the phone's own loopback, so it is reached over the
  cable and not from the Wi-Fi, and opens no port on the PC. Do not start it with another tool that forwards port 8100 on a shared network.
- Developer Mode lowers some of the iPhone's protections while it is on.
- What the screen shows is sent to the AI model IMPEX is using; it counts as private data, so with private routing on it goes only to
  providers that do not train on it. After an iOS update the first start needs the internet and an unlocked phone.
