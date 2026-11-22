# ADR-0077: contacts from sent email, and security in the health check

Date: 2026-11-21. Status: accepted.

- **Contacts from email.** `email_send` is wrapped in app.ts: after a send, each recipient (to and cc, but never
  Michael himself) is upserted by address. The name comes from the "Name <address>" form or from the address, and the
  last contact and a dated note record the subject. A failure here is logged and never fails the send.
- **Security.** The server logs `login_failed` for each wrong app sign-in (never what was tried). The daily health
  check:
  - flags 5 or more wrong sign-ins a day;
  - makes .env readable by IMPEX only when other users could read it (Linux);
  - flags files in published sites, downloads and the workspace that hold something shaped like an API key or a
    private key. Downloaded repos and node_modules are skipped.
