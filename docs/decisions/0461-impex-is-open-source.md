# ADR-0461: IMPEX is open source (AGPL), so that its download can be signed for free

Status: accepted (2026-12-29, owner: "fix that permanenetly with no microsoft developer access", then the card "Free open-source signing"). Issue E-2501. The
SignPath Foundation declined on 2026-12-29 (see the end). The Store version (ADR-0460) stays ready; it needs the developer account the owner does not want.

## Why
Windows blocks or warns about `IMPEX-Setup.exe` because nobody has signed it. Smart App Control has no exception for one program. Without Microsoft's developer
account a signature comes from: the SignPath Foundation (free, open source only, may refuse a project that few people know), Azure Artifact Signing (9.99 dollars a month) or a
certificate from a shop (from 49 euros a year). The owner chose the free one. It wants an OSI-approved licence for everything in the program, and nothing proprietary.

## Decision
1. **AGPL-3.0-or-later** (`LICENSE`). Of the approved licences it gives away the least: whoever changes IMPEX or runs it as a service has to publish their changes. The owner
   may allow more later (MIT, say), but what was once released stays free under the licence it came with.
2. **Checked for parts that are not ours**: runtime packages (MIT, Apache-2.0), the font (OFL), Motion and the word table (MIT), GeoNames' towns (CC BY 4.0), pictures (our
   own). Nothing proprietary. `THIRD-PARTY-NOTICES.md` names them and is in every download with `LICENSE`; `pc-app.test.ts` fails on a new package that is not in it.
3. **`docs/code-signing.md`** is the policy SignPath asks for, linked from the README and every release. It says that nothing is signed yet, until it is.
4. **The bytes of `IMPEX-Setup.exe` stay the same until a signature is there**: Windows has begun to know this file, and a new unsigned one starts from zero.

## When SignPath accepts
- One step in `pc-app.yml` before `build-pc-app.ts`: compile the launcher, have SignPath sign it, put it at `dist/pc-app/IMPEX-Setup.exe`. `build` takes a file that is there
  as it is, and packs the same one as `launcher/IMPEX.exe`. Sign once and use that file again until `src/desktop/app` changes: every signing needs a person's approval.
- In the same change the installer's first window gets a link to the privacy page (SignPath wants it shown during installation).
- The page, the text of the releases and the ADR say then that IMPEX is signed. The page has to say: "Free code signing provided by SignPath.io, certificate by SignPath Foundation".

## Limits
- The Foundation may refuse, and takes its time. Then only the Store or a paid certificate is left.
- A signature ends the block of Smart App Control. SmartScreen can still warn until enough people have used the file, and an antivirus such as Panda decides for itself.
- The Mac app stays unsigned (99 dollars a year).

## 2026-12-29: declined
- SignPath said no. What it asked for (licence, policy, notices) stays: the versions that were released are open source for good.
- OSSign, the other free service, wants six months of history and has stopped taking applications. IMPEX's repository is from 2026-12-01.
- Next free step: the owner reports the block at microsoft.com/wdsi/filesubmission, whose form knows "Smart App Control" as a product (seen 2026-12-30). A verdict is about this one file,
  so its bytes have to stay the same (decision 4). Not proven that Microsoft clears it, or that this lasts.
- Lasting for certain: the Store (ADR-0460) or a paid signature. "When SignPath accepts" describes where any signature goes into the release.
