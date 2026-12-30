# What IMPEX contains that others made

IMPEX itself is under the [GNU Affero General Public License, version 3 or later](LICENSE). These parts keep their own licence.

## In the source and in every download
| Part | Where | Made by | Licence |
|-|-|-|-|
| Motion | `src/http/web/app.js` | Motion B.V., <https://motion.dev> | MIT, its text is in the file |
| potion-base-8M, shortened | `src/shared/meaning.br` | Thomas van Dongen, <https://huggingface.co/minishlab/potion-base-8M> | MIT, its text is in `src/shared/meaning.ts` |
| Towns of the world, shortened | `src/shared/places.br` | GeoNames, <https://www.geonames.org> | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Space Grotesk | `src/http/web/font.woff2` | The Space Grotesk Project Authors | SIL Open Font License 1.1, below |

## Packages that come with the downloads
Each one brings its licence text in its own folder under `node_modules`.

| Package | Licence |
|-|-|
| `@anthropic-ai/sdk`, `groq-sdk`, `@photon-ai/api`, `@opentelemetry/api` | Apache-2.0 |
| `zod`, `quickjs-wasi`, `@babel/runtime`, `json-schema-to-ts`, `standardwebhooks`, `ts-algebra` | MIT |
| `electron` | MIT; Chromium's many parts are listed in `LICENSES.chromium.html` beside it (Mac: in `IMPEX.app/Contents/Resources`) |
| Node.js with npm (`runtime`) | MIT, and Artistic-2.0 for npm; the text is in `runtime/LICENSE` |

Nothing else is in the packages. Programs and voices that a person installs later (Ollama and its models, Piper's voices, ffmpeg, Chrome) come from their makers
under their own terms.

## Not in IMPEX: fetched by the desktop app when a person opens it
| Part | From | Made by | Licence |
|-|-|-|-|
| T3 Code, unchanged | <https://github.com/pingdotgg/t3code/releases>, the version and checksums in `src/desktop/electron/t3code/release.cjs` | T3 Tools Inc. | MIT for the code; "T3 Code" and its logo are trademarks of T3 Tools Inc. IMPEX is not affiliated with, endorsed by or maintained by T3 Tools Inc. |

## SIL Open Font License 1.1 (Space Grotesk)

```
Copyright 2020 The Space Grotesk Project Authors (https://github.com/floriankarsten/space-grotesk)

This Font Software is licensed under the SIL Open Font License, Version 1.1.
This license is copied below, and is also available with a FAQ at:
http://scripts.sil.org/OFL


-----------------------------------------------------------
SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
-----------------------------------------------------------

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font creation
efforts of academic and linguistic communities, and to provide a free and
open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded, 
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply
to any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components as
distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting -- in part or in whole -- any of the components of the
Original Version, by changing formats or by porting the Font Software to a
new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,
in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the corresponding
Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created
using the Font Software.

TERMINATION
This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.
```
