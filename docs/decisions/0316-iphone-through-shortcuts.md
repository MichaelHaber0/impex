# ADR-0316: IMPEX uses the owner's iPhone through Apple Shortcuts, with no computer

2026-12-21. Status accepted, mocked only: never run on a real iPhone (E-1204). Replaces the USB route of closed PR 186 (its ADR-0315
was never merged).

## Context
The owner asked for a "Skydive" for his iPhone, free, and then: "we don't need a pc thats the whole point just an iPhone". PR 186
worked through a cable to the Windows PC and a signature renewed every seven days, so it was closed.

What iOS 27 allows without a computer (Apple's pages and reviews read 2026-12-21, nothing tried on a phone):
- No app may read or tap another app's screen. Shortcuts runs Apple's own actions, and a received message can start a shortcut with
  Confirm Before Run off, also while locked. Actions that open an app stop on the lock screen; after a restart the phone must be
  unlocked once. ([Apple](https://support.apple.com/guide/shortcuts/add-automations-apdfbdbd7123/ios))
- "Describe a Shortcut" (iOS 27, Apple Intelligence) builds a shortcut from pasted words.
- A ready-made shortcut link has to be signed by an Apple device signed in to iCloud, which IMPEX does not have.

## Decision
- **A job is a text.** IMPEX texts six fixed lines to the owner's own iMessage line. The shortcut they start does the job and texts
  "iPhone done <ref>" back. No key, app, server address or computer on the phone; no new host, dependency or cost.
- **Three shortcuts** (`src/iphone/jobs.ts`): `plan` (alarm, timer, reminder, event, note), `device` (Do Not Disturb, volume,
  brightness, flashlight, Low Power Mode, battery, location) and `reach` (a text from his number, opening a link). He pastes
  one text per shortcut; `iphone_setup` sends it.
- **Done means the phone answered** with this job's reference. No answer in 30 seconds is "outcome unknown" and is never sent again.
  The answer means the shortcut ran to its end: iOS gives it no way to say that one action inside failed.
- **Only what he asked.** A start code keeps other texts out. A text goes to a number he wrote or to the one number of a contact with
  exactly that name. A link from a page he did not name asks first. An alarm, timer or reminder that is IMPEX's own idea is refused.
- **A number read on a page, in a mail or off a picture is marked, and so is one nothing gave** (E-1205, 2026-12-23, `outsidePhones` and
  `unsurePhones` in `src/memory/contacts.ts`). The number he has himself always wins over it. If it is the only one, the first text to
  it asks him at every autonomy level and shows the number; his yes, or the number in his own words, makes it his. A number nobody gave
  is not kept in a note, a list, a reminder or a goal at all (ADR-0280). The question in a chat now says why it is asked (E-1485).
- The tools exist only while his line is paired. Nothing on the lock screen, passwords, Face ID or payments.

## Rejected: tapping in any app from the phone itself
iOS 27 phones can pair with themselves, so a self-installed test runner can see and tap in every app at $0. It needs scripts from
strangers or leaked company certificates, an Apple ID typed into them, Developer Mode, a new signature every seven days, work after
every restart, and an unlocked phone. It breaks often and hands strangers the phone, so it is not built. Apple's Siri is to act in
other companies' apps from spring 2027; look again then.

## Consequences
- Apple's builder may get a shortcut wrong; the test text finds that before a job relies on it.
- Each job shows as two texts in the chat.
- `src/brain/verifier.ts` knows what each phone job proves: an alarm is no proof of a sent text.
- Once he has the shortcuts, his phone can share them as iCloud links, and the pasting can go.
