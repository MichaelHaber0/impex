# ADR-0440: Mails in his own style, counted and not imitated

Status: accepted (2026-12-27, feature request #319, built on the owner's word). Made-up mailbox and scripted models only.

1. **Plain code learns the style, no model reads his mail for it**: greeting, sign-off, length, tone, contractions, emoji, each with its count, from up to 40 of
   his sent mails of the last 180 days. Left out: what others wrote below, signatures, forwards, invitations, automated mails and what IMPEX itself sent.
2. Fewer than five mails: nothing is learned, and that is said. It is learned before the first mail he has written, which waits 6 seconds at most, and again in
   the background after 30 days.
3. The model gets a note of at most 600 characters, only with a mail task: counts and fixed kinds of greeting and sign-off. **No sentence of his mails is in it**;
   examples are shown only by the tool, when he asks.
4. His own rules ("never say Best regards") come before what was learned. A "never" word is checked by code in the finished draft or mail, not left to the model.
5. The style allows nothing: a mail still goes out only as before.
6. One tool, `writing_style` (show, learn, add a rule, remove one). "Undo that" takes a rule back.

## Limits
A draft of IMPEX that he changed in Gmail and sent cannot be told from his own. Greetings are known in English and a few other languages.
Public number: no. It has no mailbox of the person to learn from; a rule for texts works there through its memory.
