# ADR-0087: What Michael asked for is not asked about again

Status: accepted (2026-12-02)

## Problem
In Full access, IMPEX still stopped on `browser__browser_click ... is a consequential action and needs explicit approval`
right after Michael said "click on my school email". Cause: reading any page taints the task (ADR-0011), and a tainted
task asks before every non-read-only call, even a click he had just asked for. The `browser_click` call also failed first
(`target: "link 'Use another account'"`) because the Playwright server only takes a snapshot ref or a real selector.

## Decision
1. **Provenance, not blanket taint, for auto/full.** `checkTool` gets `userText` (Michael's own messages of the task, never
   internal nudges). On `auto`/`full`, a tainted call still runs when `callIsUsersOwn` holds:
   - every string it carries is in his words (provenance), or is an opaque ref, a number/boolean, or a short control word
     (`button`, `key`, `nth` ...);
   - a web address is in his words, on the tool's `trustedHosts`, or on a site he named by its brand
     (`google` in his message allows `https://www.google.com/` but never `google.com.evil.example`, never with a query string);
   - for UI tools (`Tool.interaction`), the keys that *name a control* (`element`, `target`, `selector`, `name`) are checked for
     sending/destroying words (send, delete, pay, buy, publish, install, download, allow, share, forward ...): such a control is
     clicked only when he used that word himself.
   So clicks, key presses and navigation he asked for never prompt; a typed secret, a link or a command the *page* wrote,
   and a "Delete all" button the page offered still ask.
2. **`uiControl: true` in `impex.mcp.json`** marks a UI-driving MCP server (the browser): its non-read-only tools get
   `interaction`, and every call has a descriptive `target`/`ref` resolved against the newest snapshot
   (`src/mcp/browser-target.ts`): `link 'Use another account'` becomes `e41`. Refs and real selectors pass through; an
   ambiguous partial match is left for the server to report.

## Unchanged (on purpose)
- `ask` stays the default autonomy (CLAUDE.md). Nothing changes there; the new rule only applies on `auto`/`full`.
- `mustAsk` (work IMPEX gives itself, ADR-0086) and `askWhenTainted` (URLs that can carry data) are checked first.
- Untrusted-content gate still holds for anything not in Michael's words: shell commands, file writes, connector calls,
  sends after reading a page or mail. A task that is not tainted already ran without asking on `full`.
- Spend / paid-model limits, hard blocks and owner directives for bulk sends are separate code and untouched.

## Known limits
- A shell command or file write composed by the model after reading untrusted text still asks unless he wrote it verbatim.
- Risky-word detection is English and heuristic; it narrows, it does not prove, intent.

Tests: `test/unit/user-directed.test.ts` (governor rules, target resolution, MCP wiring, two whole-loop runs).

## Amendment (review, 2026-12-02)
The first version let a tainted call through when it carried *no* text at all: a no-argument consequential tool, a
`mouse` click at x/y, `keyboard` keys such as `{ENTER}` or `^a{DEL}`, a call with only numbers. It also matched his
words as a substring, so `mail` counted as said in "read my emails". Now refs and short control words pass without
provenance only for UI tools (`interaction`); any other tool must carry at least one value that is in his words, matched
as whole words. Regression test: "outside UI tools, a call without any of the user's words is not his request".
A browser click is also judged by the name the newest snapshot gives the control it acts on (`interaction.labelsOf`,
`controlLabels` in `src/mcp/browser-target.ts`): a bare ref such as `e9`, or a vague `account` that resolves to
"Delete account", asks unless he used that word. Test: "a browser control is judged by the name the page gives it".

## Amendment 2026-12-24: every way to press a control is judged by the page's name for it (E-1754, E-1942)
Tried with the real browser server (`@playwright/mcp` 0.0.86) on honest pages that carried a stranger's words: 20 of 25 ways to press
"Delete account" after outside text ran on `auto` and `full` without a question. Now (`src/mcp/browser-target.ts`, `src/governor*.ts`):
- **What counts as the page.** Names with `: `, `#`, braces or quotes are read. A ref counts only where the server writes it, not inside a
  name or a text. A click's answer only links to the new page, so that file is read. The console, a script's result, a server's reply and
  a pop-up's words never count as the page; after a change of tab nobody has seen it.
- **A click** goes by the thing itself, by what it is a part of, and on a box by the controls in it, since it lands in the middle. Where
  nothing has a name he is asked on `auto`, and on `full` it is refused. A bin or a paper plane is no name; ×, ☰ and › are.
- **Nobody can tell** (a selector, the mouse wherever it stands, a ref of another page, a box seen only in part, "yes" to a pop-up nobody saw):
  not run on `auto` and `full`. That is no question to him: the model is told to take a snapshot and use the ref.
- **A place on the screen** (E-1949): a drawing, a map or a game has no refs. The mouse goes there first (a row shows its buttons only
  then), and the page is asked what lies there and what stands on the things around it. The click runs where that is no control or a harmless
  one, else the model is told to use the ref. Nobody can tell: what is only painted in a drawing, a small box without words, hand or role that
  listens by script, and a page that lies about itself. A frame of another site is not clicked by place.
- **Enter and Space** go by what has the focus. Enter in a field goes by the button of its form; with his own words in the field only one
  that deletes, pays, orders or grants counts. Typed letter by letter, a line break is Enter. In a list Enter and the arrow keys go by the choices.
- **Right before it acts IMPEX looks again** (E-1943): his own word in the message field turns "Record" into "Send", a page changes by itself,
  another tab comes to the front. First at the thing alone (the server gives a renamed one a new number and says so only there), then at the
  whole page. Would it now press something with a riskier name than the one judged, it does not run, and the model looks at the new page.
- **What the page's text leaves out, the page is asked** (IMPEX's own `browser_evaluate`, half a second, only where it matters): the name of a
  button that holds a paragraph or a heading, which the server does not print; what lies in the middle of a row, where a bin without a name
  may be; which button Enter presses. Such a name counts from then on.
- **"Are you sure?"** needs half the words of the button that brought it up. A double click runs only when he says "double". What is dropped on
  a place goes by the words written there.
- **"Yes" to a pop-up** goes by what it asks. An option of a list and a tick go by the page's name for them, not as text he did not give.
- **Only on his own words** (`notHisOwn`): a file for a website, and then the file or folder he named; what a drop hands over; keys that
  type, paste, delete or send. Never: secrets, IMPEX's own folder and state, a folder that holds any of them, the system's files.
- **He seldom says "upload"** (E-1945, `src/governor-uploads.ts`). These ask for one too: a file he names in anything he wants done with it
  ("compress beach.jpg on tinypng.com") but read, kept or made; and a file he calls by its kind as what a job takes along ("post the beach
  photo", "apply with my resume"), then only one with an ending of that kind. Of 155 ordinary requests 150 are understood (17 of 49 before),
  and 2 of 146 messages that ask for nothing are taken for one.
- **Where the file lies.** Out of AppData and out of what starts with a dot goes only what he names himself, files of sign-ins never. His own
  folders called `data`, IMPEX's screenshots and what it made for him may go. Windows' short names are judged by what they stand for.

Measured on 12 large public pages, only looked at: of 2,873 things to press 97.4 % still run on `full` after outside text; 34 are held by a word
in a headline or on the button (order, checkout, submit, post), 40 because they have no name.
Known limits: behind "upload my photo" any file may go that holds no secret, and a bare "yes" or another language asks for no upload;
names in other languages are not understood ("Löschen" is clicked, as before, E-1944); what changes in the moment between the last
look and the press; a control that lies about its own name; a picture button without a name is refused on `full` though it may be harmless;
an icon drawn with an empty box is not in the page's text at all, so only a click that lands on it is noticed. Not noticed either: a
picture without a text, an svg or a closed web component with a click of its own in the middle of a row, and Enter in a form whose first
button is hidden. "Submit my timecard" lets any file without a secret go, and a file he only calls "the one from Anna" is no upload.
Tests: `browser-controls-e1754`, `browser-hands-out-e1754`, `user-directed`.
