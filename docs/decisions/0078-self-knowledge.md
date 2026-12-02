# ADR-0078: self-knowledge

Date: 2026-11-21. Status: accepted. Michael: "give impex full self knowledge and to know everything that's going on
with itself (EX whatsapp ban, new updates with it etc)".

- `docs/impex-status.md` is the hand-kept truth about IMPEX: where it runs and how Michael reaches it, known issues
  and limits (WhatsApp banned by Meta #131031, sign-ins waiting, missing accounts, the small server), how it changes
  itself, Michael's standing rules, and its main abilities. **Update it with every change that alters any of these.**
- `docs/CHANGELOG.md` is made from git (`npm run changelog`, before each deploy), so the server knows the latest updates
  too (its own checkout has no history).
- `self_status` combines the live state (machine, uptime, health check without tidying, sign-ins waiting, jobs,
  triggers, goals), the known issues and the latest 15 updates. With `topic`, it searches the status file, the
  changelog, the capability plan and every decision record.
- The core prompt says: asked about yourself, call self_status.
