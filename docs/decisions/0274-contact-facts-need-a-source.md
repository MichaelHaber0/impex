# ADR-0274: Contact details on a built site must say where they came from

Status: accepted (2026-12-14). Closes E-897.

## Context
The first live website build on a free model (2026-12-13) showed a phone number, a street address and opening hours that
the model had made up, and `site_check` answered "publish-ready, no sample content". The only defence was a list of known
fake patterns (`555-01xx`, `123 Main St`). A pattern list cannot tell a true fact from a false one; the spec never said
who gave the fact.

## Decision
`contact.source` is required whenever the spec gives an email, phone, address or opening hours:
- `owner`: the owner wrote it in the request.
- `research`: read on the business's own real page; `contact.sourceUrl` (https) is required.
- `sample`: made up as an example. The footer of every page shows a "Sample content" notice, the build reports it, the
  details stay out of the schema.org data, and `site_check` keeps the site from publish-ready.
A number that looks made up (a 555 exchange, a counted run of digits) is refused unless declared `sample`.

## Limits
`owner` is the model's claim; the builder cannot check it against the request. The honest path is cheaper than the lie and
the lie is now a visible, wrong statement in the spec, but the final answer must still tell the owner to confirm each fact.
Not covered: invented prices, menu items, testimonials (the existing `sample: true` section flag and the placeholder
patterns remain the only guard).
