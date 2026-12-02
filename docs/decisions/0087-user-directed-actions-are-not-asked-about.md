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
