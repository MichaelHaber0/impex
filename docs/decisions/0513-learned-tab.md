# ADR-0513: The app shows what was learned, what each note rests on, and how it went when tried

Status: accepted (2026-12-31, owner's specification, phase "visibility"). E-2837.

Settings, Memory & skills has a tab **Learned** (`src/http/web/app.js`, from `GET /v1/knowledge`): every note with a badge
(tried and worked, verified, supported, not verified, sources disagree, tried and did not work), its confidence, who learned it
(IMPEX or Dive) and when, when it was last checked and whether it needs a fresh check, its sources with how each was taken in (page
read, video transcript only, video title only, found out by doing), its steps, tries, doubts and earlier versions. Search uses the
store's own search; Delete removes a note (`DELETE /v1/knowledge/<id>`). While IMPEX studies, the chat already shows each step
(`research_read`, `learn_video`, `knowledge_keep`) as it does for every tool; no second progress display was built.

Checked by hand in a real browser on practice data (three notes; open details, search, no page error from the tab). There is no
automated test of the tab's content; `web-ui.test.ts` only proves the page still opens.
