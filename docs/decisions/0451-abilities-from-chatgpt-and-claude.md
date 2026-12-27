# ADR-0451: Four abilities people use in ChatGPT and Claude, at $0

Status: accepted (2026-12-27, the owner's request: "find very useful abilities that chatgpt and claude use and add them to IMPEX"). Scripted models only.

Compared on 2026-12-27 with [ChatGPT's release notes](https://help.openai.com/en/articles/6825453-chatgpt-release-notes) and
[Claude's changelog](https://claude.com/changelog). Most of what they list IMPEX has. Four were missing and can be solid without a paid service:

1. **Work on a PDF** somebody has: `edit_pdf` (ADR-0452). 2. **Change a photo**: `edit_photo` (ADR-0453). 3. **Look at a video** (ADR-0453).
4. **Bring over what another assistant knows** of them (`src/shared/memory-import.ts`).

**Both lines.** One set of tools (`src/tools/builtin/edit-files.ts`) with a "desk" each line fills in: which files can be meant and where the new one goes. The owner's
desk takes paths and links to files IMPEX made; the public one the photos and PDFs of the chat's last half hour (`src/public/recent-files.ts`): copies in
memory, 12 MB a chat and 16 MB in all, never on disk, gone with the account. Without that "now brighter" would need the photo sent again.

**Memory from elsewhere is read by rule, not by a model.** The person pastes IMPEX's request into the other assistant and its answer here. Only their own typed message
counts, and only between the two marker lines. Lines with a password, card or ID number and lines that say what IMPEX may do unasked are left out. On the
owner's line an older list never replaces what he said himself (`supersedes`), and the notes are kept as "strong", not "confirmed". "Undo the import" takes the last one out.

## Left out
Links to YouTube and other video sites (they turn servers away); removing or adding people and things in photos (no free model does it reliably); live event
tickets and bank links (paid keys); a temporary chat, study mode and a watch app (nothing solid in a day).
