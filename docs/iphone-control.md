# IMPEX on your iPhone

No computer and no cost. You need iOS 27 with Apple Intelligence on, and your iPhone paired with IMPEX over iMessage.
Not tried on a real iPhone yet ([ADR-0316](decisions/0316-iphone-through-shortcuts.md)).

## Set it up
1. Text IMPEX "connect my iPhone". It sends you the steps and one long text.
2. Touch and hold the long text and tap Copy.
3. Open Shortcuts, tap +, paste it where it says to describe a shortcut, and send it.
4. In the new shortcut, tap the first step and turn off **Confirm Before Run**.
5. Text IMPEX "test my iPhone". If your iPhone asks for permission, tap **Always Allow**.

That covers alarms, timers, reminders, calendar events and notes. Say "connect my iPhone settings" or "let IMPEX text from my number"
for the other two; each is the same five steps.

## What you can say
| Works while locked | Needs the phone unlocked |
|-|-|
| "Set an alarm for 7", "remind me at 5 to call Dana", "add dinner on Friday from 7 to 9" | "Open the menu of that restaurant on my phone" |
| "Do not disturb on", "volume 20", "how much battery is left", "where is my phone" | |
| "Text Rita from my number that I am late" | |

## What it cannot do
- See your screen or tap inside other apps. iOS does not let any app do that without tools we do not trust with your phone.
- Unlock the phone, type passwords, use Face ID or pay.
- Work before you unlock the phone once after a restart, or while it is off or offline.

## Turn it off
Open Shortcuts, touch and hold the IMPEX shortcut and tap Delete. IMPEX then says that your phone did not answer.
