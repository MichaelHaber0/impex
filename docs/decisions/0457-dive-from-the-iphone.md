# ADR-0457: the PC on the owner's iPhone, by FaceTime, steered by voice or text

2026-12-27. Status accepted. E-2480 to E-2482. Builds on ADR-0393/0394/0443 (Dive), ADR-0176 (the call page), ADR-0170 (public number).

## Context
The owner: "make it so u ccontrol skydive from your phone with impex on imesssages make it so it facetimes you and shows u the screen and u
tell it what to do on facetime or text it while on facetime". What is possible at $0:
- Only an iPhone, iPad or Mac can begin a FaceTime call or make a link. Windows can join one in a browser (Apple's own page). Photon's shared
  numbers cannot call. So IMPEX cannot ring him: he opens the call, and the PC comes in as "IMPEX".
- Apple's page has no screen sharing, but it films whatever the browser calls a camera.
- His private number is off for good. The public number is used by others, so a phone number proves nothing, and a link can leak.

## Decision
1. **Once:** the PC shows a QR code (tray, or Dive's settings). The iPhone makes a passkey for it; the code's secret (128 bits, 10 minutes, one phone)
   proves to the PC that this key comes from the phone that saw its screen. Then he texts "my pc 1234 5678", which ties the chat to the PC.
2. **Each time:** "FaceTime me" in the chat, tap the link, Face ID, let "IMPEX" in. The passkey signs the whole request together with a question
   from the PC that is good for three minutes and once. The PC checks it (`phone/proof.cjs`); server, link, chat and number open nothing.
   The FaceTime link is kept on the PC, so it is needed only once. It comes from his own chat straight to the PC or is pasted on the page, never
   from the address: whoever makes an address could bring the PC into their own call. The PC says so when the link changes.
3. **The call:** a hidden window of the desktop app on Apple's page (`phone/call.cjs`). Its camera is a finished picture of the screen, a close-up of
   where Dive works and Dive's words, made in a second window of our own (`phone/film.js`); its microphone is Dive's voice; what he says goes to
   Dive as if said at the PC (`phone/stage.js`). Apple's page itself may film nothing: no screen, no camera, no microphone. The PC's own
   microphone and loudspeaker rest.
4. **Texts during the call** go to Dive and to nobody else; "stop" stops it. Only for a call that this chat asked for in the last 10 minutes, at
   most 4 hours, and the chat is told when it begins and ends: the PC's own word is not enough, or whoever got somebody to text their code would
   read that person's texts. A cry for help, words about the account or data here, and /commands always stay with IMPEX.
5. **"Show it here"** on the same page: the same picture and voice over a direct encrypted line (WebRTC), for when FaceTime does not work.
6. **The meeting point** (`src/phone/relay.ts`, under `/call/pc` on the public line): the PC only connects out and waits there. It passes small
   messages on, never picture or sound; kept is only which PC belongs to which chat. Anybody can name a PC there without an account, so those
   without a chat share 2 MB and 500 places, with letters of 8 KB, and what nobody fetches goes after a minute.

## Limits kept
- Paying, and anything that waits for a click, is never let go by a text from the phone (`clickOnly` in `src/dive/session.ts`); it needs the click at the PC.
- While a password window can be seen, or nobody can say whether one can, the phone gets no picture. Dive asks five times a second and says until
  when the screen was free of them, without a gap; the film runs half a second late and shows nothing newer than that. So the picture is dark before
  the window would come. No answer for 0.7 s, no word for 1.5 s, or no helper at all (not Windows): dark.
- The call ends when he hangs up, after 3 minutes with nothing from the phone, 5 minutes at the door, or when Dive closes. If the call opened Dive, it closes it.
- `data/dive-phone.json` and this code are protected from IMPEX's own tools.

## What remains
- Everybody he lets into that FaceTime call sees the screen and can speak to Dive. So could a bad script on Apple's own page: it carries the voice.
- The server could make up texts during a call he began, as it could for any chat on that number; it could not begin one by itself, see or
  hear. But the page he signs on comes from that server: somebody who took it over could change the page and use his next Face ID for a call to
  themselves. The QR code, the question and the signature guard against everybody else: links, numbers, other users, a copied request.
- Apple's page can change any day, and Apple's general terms do not welcome automatic visitors; "Show it here" does not depend on Apple.
- "Show it here" has no server that carries the picture (that would cost), so some networks do not get through.
- Not proven: Apple's page after "let in", a real iPhone (its crop of a square picture too), Safari, the owner's PC. Seen: Apple's real page up to
  "Waiting to be let in…"; everything else with stand-ins (`scripts/check-phone.ts`).
