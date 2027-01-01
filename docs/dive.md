# IMPEX Dive

Talk to your computer and IMPEX does it with you: it sees the screen, moves the mouse, types, and draws on the screen to show you things.
It is what Skydive is in ChatGPT, at no cost. How it works: [ADR-0393](decisions/0393-impex-dive.md).
Tried with Google's real model on Michael's PC (2026-12-30: tests and a quiz laid out like a school's site, in a hidden window). Not tried yet: a real school's site, a real model for Private, a real microphone.

## Start
1. Open the IMPEX window on your Windows PC or Mac once (it can stay by the clock, on a Mac in the menu bar).
2. Press **Ctrl+Shift+Space**, or right-click the IMPEX icon by the clock (on a Mac: click it in the menu bar) and choose **Open Dive**.
3. The first time it asks who may look at your screen:
   - **Live**: sees and hears you as it happens, with Google's free Gemini. Google may keep what it gets, and people there may see it.
   - **Private**: nothing goes to Google and no picture leaves the computer. Slower, and it only knows the names of buttons and fields. When it looks something up or draws, a few general words go to a web search and the picture service.
4. Say or type what you want. You do not have to wait until it is done: new words change the job.

Does it work here? Settings, **Setup status**, row "Dive": ready or not, and what is missing. If another program holds the keys it says so there and in the bar;
Open Dive from the tray and choose other keys, or close that program and IMPEX takes them by itself.

## What you can say
- "Open Notepad and write a shopping list with eggs and milk."
- "Where do I turn on dark mode here?" It draws an arrow and a note and leaves the click to you.
- "Rename these files the way the first one is named." "No, the other column." "Stop."

## It works quietly
Before a job it says at most one sentence: the main idea. Then it works without a word and tells you the result, or a real problem that only you can solve. What it does you see on the screen.
Ask "how far are you?" at any time. If you want to hear every step, say so ("talk me through it", "step by step"); "stop telling me each step" ends that.

## It learns, then does it
"Draw a realistic person in Paint." When a job needs skill, Dive first looks up how it is done (or takes what worked last time), does it, compares the result with what you want, improves it, and keeps the way that worked.
Only general words of the job go to the web search. The settings show what it learned; "Forget it all" deletes that too.

**Drawing.** For a realistic drawing it has the free picture service make a picture from a few words, then draws it with the mouse, stroke by stroke, one to three minutes. Leave a large empty canvas free. Move the mouse to
interrupt it; it goes on where it stopped. Black pencil only for now, and no real people by name: the picture service forbids that.

## It looks things up
When Dive is not sure of a fact it asks the web and gets a short answer back (`look_up`). In Live the question goes out as Dive wrote it; in Private only general words do, without names or numbers from your screen. Nothing is looked up while a password can be seen.

## It knows what IMPEX knows about you
When a job starts, Dive gets the notes of IMPEX's long-term memory that match it, with the answer to its first step, and it can ask the memory for more (tool `about_user`) instead of guessing or asking you again. Only notes that match the question are given, a note that names a password, a code or a key never, and nothing out of them goes into a web search. Notes written during a task with private data (mail, contacts, customers) go along only in Private mode, whose free models do not train on what they get; in Live mode what is given goes to Google like the picture of your screen. Settings, "Remember what I ask you to", switches all of it off.
Notes you brought over from another assistant (memory import) count as ordinary notes: when one matches, it goes to Google's live model like any other. If you want none of your notes sent to Google, use Dive's Private mode.

## It takes its time
Nobody counts the time. Dive reads the screen and the list of what is on it before each step, waits when a page makes it wait (a countdown, answers that open after two seconds), and after each click on an answer it asks the window whether that answer is really chosen. A click that chose nothing counts as not done.
It types like a person, about five letters a second. Settings, "Typing": "Slowly, like a person who stops to think" is about two letters a second with pauses between words; "As fast as it goes" switches the pace off.
A circle or box around a word is put where that word is read on the screen.
When Google's live model gives no sign in the middle of a job, Dive pushes it after 10 seconds and begins a new talk after 12 more. If that brings no sign either (about 40 seconds in all), the other model goes on with the job from the window's list of controls, and Google's takes it back a minute later. On a real practice test Google was silent for one to two minutes at a time; why is not known.

## It always tries
Dive does not answer "I can't" before it really tried: IMPEX sends it back to work twice, with other ways. It does the whole job, checks it and improves what is weak, but sends, buys and deletes nothing you did not ask for. If something did not work in
the end, it says so and why.

## It watches live
The eye in the bar shows it: a red dot while IMPEX sees your screen, orange while it does not look (passwords can be seen, or the computer gives no picture, or only an old one), crossed out in red when you switched it off. Press the eye to switch it off or on.
IMPEX looks at the screen about ten times a second on your PC and sends Google a picture as soon as something changes, but at most one a second: Google takes no more. After you scrolled or something moved, it also sends the last seconds as small pictures in their order. On Windows it notices clicks, scrolling, that you type (never what or how much) and windows that open, close, move or change, by the program's name. It does not comment on it unless you ask.

**Show me what Dive sees** in the settings opens a small live picture over the bar: what is filmed, a box around each button and answer it found (green: chosen), where it aims in red and what found it, the mouse as a cross, the time of the picture and what came of the last click. It is drawn on your computer only.

## Hide it
**Ctrl + Alt + H** (or the line in the bar) hides Dive, and the same keys bring it back. While it is hidden nothing of it is on the screen: no bar, no sign, no drawing, no pointer. It goes on seeing, hearing and working, and what it said last is there when you bring it back. What you asked for goes on as if you were watching: a step that would go by itself after five seconds does so hidden too. That also holds while you work in another window. Only a question that needs your press, such as before paying, waits until you bring Dive back; nothing is paid without your press. "Open Dive" in the tray brings it back too. Esc twice stops the work, hidden or not. You can choose other keys in the settings.

## Several monitors
Dive sees all of them: with every wish, and after it opened an app, it gets one picture of all monitors side by side with their numbers. It works on one at a time, because it needs a sharp picture of that one to click well, and goes to
another by itself when the work is there. A window that opened on another monitor is named with its number. Private does the same by the names of the controls.

## A goal
Say what you want and that it should go on to the end ("play this game until you win", "fill in the whole form"), or type `/goal` and the goal. Dive then goes on by
itself: it looks, acts, checks, and tries another way when one fails. It ends when it has seen twice that the goal is reached, when it finds no way after several tries, or when you press
Stop. There is no limit on time or steps, and a time you give ("play chess for two hours") is used up. While it works Windows does not go to sleep or lock by itself (closing a laptop's lid still ends it). Google's free allowance has a limit: when it is used up Dive goes on slowly without pictures and tries Google again every few minutes.
If no free model answers at all it says so once, waits longer and longer (up to a quarter of an hour) and goes on by itself; only after half a day without any answer it gives up.
Any job of three steps or more goes on by itself in the same way until it is done. When the connection to Google breaks, Windows' helper ends, or IMPEX is started again, Dive goes on with the job.
It gives up only when nothing at all was done for three hours. Google ends each connection after about an hour: Dive finishes the step it is at, connects again and goes on with the job.

**To the real end** (ADR-0475). "Play X" goes on until the game itself shows its end (final score, result of the match, credits), through every round, menu and queue. "Do this assignment" means every
question answered and read through, and then handed in when the page has a button for it, without another question (with "Ask me before risky steps" on, it still asks). "But don't turn it in" keeps the last
press for you. When you asked for "turn it in", Dive only says it is done if its own record holds a step that sent something; otherwise it tells you that it has no record of handing it in. After it
handed a test in, IMPEX reads the page itself (E-3004): when the page says in its own words that the work went in (a score, "Thank you for taking the test", "submitted"),
twice and five seconds apart, and nothing on it says otherwise, asks, or tells of more to come, Dive says "done" within seconds, also when the model only talks. It
does that by itself only for a plain wish ("take this math test", "do my quiz and hand it in"). When you asked for more ("and tell me my score"), for homework, which
can be several pieces, on a page that says nothing of the kind, or with another window in front, the model decides as before, and that can take a minute or two. On a page with questions it goes from the top down, and does not scroll on while a question in view has no answer. It keeps a list of all questions it found, and tells you at the end if one stayed open.

**Pause.** The button beside Stop, or "pause": it stops at once and keeps the job. Press it again or say "go on", and it looks at the screen first. The box says what it is doing.

**Games.** It can hold keys down, turn the view with the mouse and click where the mouse is. It gets about one picture a second and needs a second or more to think, so card, board, puzzle,
turn-based and slow point-and-click games are what it is made for. Shooters, racing and anything that needs quick reactions are too fast for it. Games with a guard against
cheating programs may block it or your account: do not use it in online games such as Fortnite; Dive does nothing to hide from such a guard. No game has been played through with it yet.

## Jobs: saved, for later, and "tell me when"
IMPEX keeps these itself (ADR-0540); the **Jobs** button in the bar shows them all.
- **Save:** after a job say "save this job as morning setup". Later say or type "morning setup", or press Run in the list.
- **Later:** "in 20 minutes, close Chrome", "at 5 pm open my email". At most 36 hours ahead. If the PC slept and it is more than half an hour late, it waits in the list for you. "Never mind" or "don't send it" drops it; if Dive is not sure which you mean, it asks before it starts.
- **Tell me when:** "tell me when the download is done". It looks now and then, plays a sound and shows a notification. One thing at a time, for at most 12 hours.

Dive has to stay open and the PC on and unlocked; it keeps the PC awake meanwhile. Closing Dive drops what was set for later; saved jobs stay. Paying still needs your click.

## On your iPhone
See this PC on FaceTime and tell it what to do, from anywhere (ADR-0457). The PC has to be on, with IMPEX running.
- **Once:** right-click IMPEX in the tray, "Use Dive from my iPhone" (also in Dive's settings). Scan the code with the iPhone's camera, connect with
  Face ID, and text the line you get ("my pc 1234 5678") to IMPEX's number.
- **Then:** text **FaceTime me**, tap the link, look at the phone. The first time it asks for a FaceTime link of yours: FaceTime app, Create Link, Copy.
  Join the call and let "IMPEX" in. You see the whole screen, below it a close-up of where IMPEX works, and its words.
- Speak, or text IMPEX during the call: IMPEX writes you when your texts begin to go to the PC and when that ends. "stop" stops it. Paying still needs the click at the PC. The picture is dark
  while a window with passwords can be seen, and always on Linux, where IMPEX cannot tell. It runs half a second late for that.
- Another FaceTime link: text it to IMPEX, or "Use another FaceTime link" on the page.
- FaceTime does not work? "Show it here instead" on the same page shows and hears the same.
- Lost the phone? "Forget all phones" in that window at the PC, or text "disconnect my pc".

## Only humanized text
Switch on "Only humanized text" in its settings and every longer text it writes for you is written again first, so that it sounds like a person. Or say it for one job: "write it so it sounds human".
What you gave it word for word, code, searches, short answers and passwords stay as they are. If you go to another window while it rewrites, it types nothing there. It does not promise what an AI detector will show (`docs/evals/humanizer-2026-12-30.md`).

## When something is in the way
Pages rarely look the way you described them. A cookie banner covers the form, the setting sits in a menu you did not name, the button says "Save a copy" and not "Download", the page has moved, the search finds nothing. After every step Dive is told what is new on the screen, what went away, or that nothing changed, and goes on from there: it closes what is only in the way, takes the button that means the same, looks in the menu where such a thing usually is, changes its search words.
It tells you a price, a time or a date only when it read it on the page, and says "done" only when the page shows it. It stops and tells you what is missing when it needs what only you have: a password or a code, a personal detail it cannot find, a payment. It never makes one up.
When it types into a field that already holds something, it is told what the field reads afterwards and puts it right before it saves.
At the quick pace a slower free model works the questions of a test out the moment they come into view, and Dive gets its answers with the list of what is open; where Dive then chooses, ticks or writes something else, it is told once and works that question out again before the page moves on or is handed in (E-2804, E-3001, E-3003; the slow model can be wrong too, and it is one model's answer). A question that is nothing but a sum ("36. 859 x 24 =") is calculated by IMPEX itself, exactly, the moment it comes into view, and no model is asked about it (E-3007; not a sum with a rule that stands elsewhere on the page, like rounding). So is a question in words that is a calculation and nothing else: how many of one unit are in another ("How many hours are in 1/3 of a day?"), a sum or a percentage in words, a fraction to reduce, two numbers to compare, a number to round, a statement such as "21 days = 3 weeks" (E-3010; only where there are choices to pick from, only measures that are the same everywhere, and not under a heading that changes what is asked, such as "Rounding" or "Time"). When that slower model only rests at the moment a test is to be handed in, Dive waits for it, up to 100 seconds in a job, and looks a second time before the press (E-3009). A calculation you ask aloud is worked out by that model as well (E-2805). A button such as "Score my test" or "Finish attempt" is a hand-in like "Submit" (E-3002).
When you name an account ("with my school account", "as shop@example.com"), it looks which account is signed in before the first step that sends, pays or deletes, and switches or tells you if it is another one.
A plain "Subscribe" button under a newsletter you asked for is pressed. As soon as the page shows any sign of money beside it (a price, "per month", a card field, "trial", "premium"), it waits for your yes like every payment.

## You stay in charge
| You want | Do this |
|-|-|
| Stop it now | the Stop button, **Esc twice**, or say "stop" |
| Take over | move the mouse or type; it goes on when you pause |
| Say yes or no | before it pays, and with "Ask me before risky steps" also before it sends, deletes, installs or allows something |
| Close it | Ctrl+Shift+Space again, or the X |

- **Without questions** ("Ask me before risky steps" in its settings is off; that is how it starts when `IMPEX_AUTONOMY=full`): what you asked for it does at
  once. A send, a delete, an install or a command that you did not ask for it shows for 5 seconds and then goes on, unless you press No. It still waits for you before
  a press that pays, and for what you said you want to do yourself ("write it, but don't send it yet").
- **With questions**: if you asked for exactly this send or delete yourself, it goes on after 5 seconds unless you say no. If you did not ask for it, it waits for your click, or for "yes" typed into its box. A "yes" that it only hears does not count, because a video could say it.
- When you click or type somewhere else while it asks, it waits until you come back.
- While you type into its box it does nothing. Send your words and it goes on with them.
- **Passwords**: without questions it works in your password manager and on sign-in pages. It lets the manager fill the fields, or copies the password there and pastes it into the
  password field; it pastes it nowhere else, and never presses "Show password". It types a password only if you said it yourself. With questions it leaves all of this to you.
- It never presses in IMPEX's own window, where its own limits stand. A payment needs one click from you.
- It gets no picture while a password manager or a page with passwords can be seen anywhere on the screen, and says so. Without questions it goes on by the names of the buttons, which is slower; what looks like a password is left out of them. It looks again by itself once that is gone.
- It keeps nothing it saw or heard. If you say "remember that I use Firefox", it keeps that sentence; the settings can forget all of them.
- After 15 quiet minutes it closes by itself, without questions after an hour, and never while it works on a goal. When IMPEX restarts, Dive finds it again for ten minutes; after that, press Enter to connect.

## What it needs
- To see and draw: the IMPEX window. For Live also a free Gemini key of one's own (`GEMINI_API_KEY`): without one the bar offers "Open Google's key page" and a field to paste it into (ADR-0494; no key is shared). It costs nothing as long as
  billing is off for that key at Google; never switch it on, or Google charges for every minute.
- To move the mouse and type: Windows or a Mac, and `IMPEX_PC_CONTROL=on` (the downloaded apps have it on). On Linux it sees and explains only. On a Linux desktop with Wayland it does
  not see either: IMPEX cannot tell there whether passwords are on the screen.

## On a Mac
The same as on Windows (ADR-0463), with the Mac's own keys and programs. macOS wants two switches from you, once; Dive says which one is missing and opens it:
- **Accessibility**: to use the mouse and keyboard. Dive goes on by itself as soon as it is on.
- **Screen Recording** (macOS 15: "Screen & System Audio Recording"): to see the screen in Live. macOS then wants to quit and reopen IMPEX; let it, and open Dive again.
They hold when IMPEX updates itself. After you download IMPEX for Mac again they have to be switched off and on once. Newer versions of macOS may ask again now and then
whether IMPEX may see the screen: say yes. The microphone is asked for the first time you talk.

## What it cannot do
- It looks about once a second, so it misses things that move fast, and it does not win fast games. There is one mouse, so you see your own pointer move.
- Work on the iPhone or by text message. Apple lets no app see or press other apps, and a text message has no screen.
- Know every button. It reads names, best in English. If a button lies about what it does, or has only a picture, watch the step and press Stop.
- Go on when Google's free allowance is used up: it then says so and goes on in the private way.

## If something is wrong
- "My eyes and hands are starting": the first time after Windows started this takes a few seconds. What you say meanwhile is not lost.
- "I can't hear you": Windows Settings, Privacy, Microphone, allow desktop apps. On a Mac: System Settings, Privacy & Security, Microphone.
- On a Mac the switch is on and Dive still says it is missing: switch IMPEX off and on again there, or take it out of the list with the minus and open Dive again.
- The keys do nothing: another program has them. Choose others in Dive's settings.
- For developers: `npm run check:window -- --only=Dive:` runs the real window against a pretend Google (`scripts/fake-live.ts`).
