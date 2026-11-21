# ADR-0068 to ADR-0071: team of agents, relationship memory, health check, publishing

Date: 2026-11-21. Status: accepted. Items 3-6 of docs/capability-plan.md.

- **ADR-0068 team** (`team` in `src/brain/delegate.ts`). A job is split into 2-6 parts, each handled by a specialist
  sub-agent (researcher, analyst, writer or critic) with a fresh context and read-only tools, up to three at a time.
  A checker then joins the reports into one answer, with sources, disagreements and gaps. The team only finds things
  out and writes; IMPEX acts on the result.
- **ADR-0069 contacts** (`src/memory/contacts.ts`, `data/contacts.json`). People and companies, with emails, phones,
  role, tags, dated notes, links between them and the last contact. A person's company is linked automatically.
  The file is synced with the server like notes and skills (newer wins).
- **ADR-0070 health** (`src/automations/health.ts`). Daily at 08:00 local it checks disk, memory and load, real
  errors in the log (model fallbacks are not problems), failing triggers and connections, and self-heal events.
  Old screenshots and broken-code copies are cleared, and Michael is messaged only when something needs attention.
  `system_health` gives the same report on demand. `IMPEX_HEALTH=off` turns the daily check off.
- **ADR-0071 sites** (`src/http/sites.ts`). `site_publish` puts a folder with an `index.html` online at
  `/sites/<name>/` on IMPEX's own server (from the PC it is sent over the sync SSH link). The pages are served with
  `Content-Security-Policy: sandbox` (no allow-same-origin), so a published page can never read the IMPEX app's
  sign-in in localStorage. Nothing outside `data/sites/<name>` is served, and key/.env files are never published.
  Publishing is consequential (public).
- **ADR-0074 capabilities** (`src/tools/builtin/capabilities.ts`). It answers "what can you do / why can't you / what do
  you need from me" from the real setup: tool groups, connected services and sign-ins still waiting, and which
  integrations are set up (true/false only, never a key's value). It also lists what only Michael can provide
  (payments, video credits, a smart-home hub, Alexa setup).
