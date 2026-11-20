# ADR-0065: "Hey Siri, IMPEX" and the Dynamic Island

Date: 2026-11-19. Status: accepted.

## Context

Michael (iPhone 16) asked for IMPEX to hear him while the IMPEX app is closed, and for IMPEX's status on the Dynamic Island.

What iOS allows:
- A Home Screen web app cannot use the microphone in the background, so it cannot listen for a wake word while closed or locked. Only Siri can.
- Web push reaches a closed web app (iOS 16.4+), but a web app cannot send time-sensitive or critical notifications and cannot start a Live Activity.
- Live Activities (Dynamic Island, lock screen) need a native app built with ActivityKit: a Mac with Xcode and an Apple Developer Program membership ($99 a year). Push-to-start (iOS 17.2+) lets the server start one with the app closed.
- Siri gives up on a shortcut that takes too long to answer.

## Decision

- `POST /v1/ask` (token required): plain text or JSON `{text}` in, plain text to speak out (`spokenText` strips markdown, code and links, and shortens long answers). It runs with `spoken: true` in a Siri conversation that follow-ups within 30 minutes continue; `?new=1` starts a new one.
- After `?wait=` seconds (default 25, max 55) it answers "I'm working on it", finishes anyway (a locked phone hanging up does not stop the work), and sends the result through the notifier with the title "IMPEX: done". Failures arrive as "IMPEX: failed".
- Actions that need approval ask through `askMichael`, which sends an "IMPEX needs your approval" notification.
- The Siri Shortcut is built by Michael from `/siri` (a public page with no key). Settings in the app has "Copy Siri key", which copies `Bearer <token>` to the clipboard. The key never goes into a link or an iCloud share.
- The Dynamic Island is not built: no Mac. Status reaches the lock screen as web push notifications (urgency high).

## If Michael gets a Mac

A minimal SwiftUI companion app with a widget extension: one `ActivityAttributes` (task title, state: thinking / done / needs you), registered for push-to-start; the app sends its push-to-start and update tokens to a new `/v1/live` route; IMPEX's server sends APNs pushes (token-based .p8 key) when a task starts, changes state and ends. Cost: the $99/year Apple Developer Program, which only Michael can pay.
