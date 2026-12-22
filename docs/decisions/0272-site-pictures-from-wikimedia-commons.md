# ADR-0272: Free, licensed pictures for sites from Wikimedia Commons, always marked as stock

Date: 2026-12-13. Status: built (draft, uncommitted working tree); tested with a stub `fetch` only. One live call to the Commons
API from the build container was answered with a rate-limit message ("You are making too many requests to the API"), so the
response shape is the documented one, not a recorded one; not deployed. Addresses E-736. Extends ADR-0245.

## Problem
A site could only use pictures already in the workspace; without them it showed generated abstract art (E-736). The owner's
rule is $0 and no new dependency, and a picture must never be passed off as the business's own.

## Decision (`src/sitebuilder/images.ts`, tool `site_image`, group `site`)
1. **Source**: Wikimedia Commons' keyless public API (`action=query&generator=search&prop=imageinfo`, `iiprop=url|size|mime|
   extmetadata`, `iiurlwidth` for a thumbnail), bitmap results only. No key, no account, no paid service.
2. **Licences**: only CC0, public domain, CC BY and CC BY-SA. NC, ND, non-free, unknown and missing licence metadata are
   skipped; CC BY and CC BY-SA also need an author and a licence link, or the result is skipped.
3. **Network fence**: `https://commons.wikimedia.org`, `https://upload.wikimedia.org` and, since 2026-12-22, `https://thumb.wikimedia.org` (E-1297) only; every redirect is followed by
   hand and re-checked against the same list; no credentials, no user info, default port only; the fetch is the tool context's
   (injectable; tests use a stub). The answer is capped (1.5 MB), the picture at 2 MB on the wire.
4. **The bytes decide**: JPEG, PNG or WebP by magic bytes, and the server's content type must agree; the real size is read from
   the file. A picture over 400 KB (the file check's `img-heavy` line), under 320 px wide or with absurd dimensions is skipped
   and the next result tried. Alt text is required from the caller (at least 8 characters, not a file name, generic word or
   placeholder): the same rule the spec and file checks apply.
5. **Records**: the picture is saved as `assets/img/<slug>.<ext>` in the site folder, and `assets/img/credits.json` gets title,
   author (HTML stripped), licence, licence link, Commons page, the attribution line, `stock: true`, alt, size and time. Both
   files are marked untrusted in the workspace (they came from the web), and the tool's output is untrusted.
6. **Credit and honesty on the site**: `site_build` reads the credits; when the spec shows a credited picture it writes
   `credits.html` (noindex: author, licence link, source link, and that the pictures are stock and do not show the business)
   and a "Picture credits" link in every footer. A stock picture used as a team member's photo is refused. The file check
   lists every shown stock picture (`stock-picture`, info, in the report) and fails a CC BY / BY-SA picture with no link to its
   source (`picture-credit-missing`, major). `site_check`'s answer names the stock pictures.
7. **Risk**: `reversible` (it writes files into the workspace and reads a public service); not `contained` (it uses the
   network), so the governor's usual rules apply.

## Not done, on purpose
- No image generation and no other library (Openverse, Unsplash need keys or terms); public-domain marks can be
  jurisdiction-specific ("PD-US"), and Commons' metadata is taken as given: the owner remains responsible for a final look.
- The server's egress allow-list (`deploy/impex-egress.service`) does not yet list the two hosts.
