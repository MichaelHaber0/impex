import { test } from "node:test";
import assert from "node:assert/strict";
import { parseIcs } from "../../src/tools/builtin/office.ts";
import { testApp } from "./helpers.ts";

test("calendar events are read from an iCal file (ADR-0036)", () => {
  const ics = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nDTSTART:20261117T140000Z\r\nDTEND:20261117T150000Z\r\nSUMMARY:Dentist\\, check-up\r\nLOCATION:Main St\r\n 12\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nDTSTART;VALUE=DATE:20261116\r\nSUMMARY:Holiday\r\nEND:VEVENT\r\nEND:VCALENDAR";
  const e = parseIcs(ics);
  assert.equal(e.length, 2);
  assert.equal(e[0]!.title, "Holiday");
  assert.equal(e[0]!.allDay, true);
  assert.equal(e[1]!.title, "Dentist, check-up");
  assert.equal(e[1]!.where, "Main St12");
  assert.equal(e[1]!.start.toISOString(), "2026-11-17T14:00:00.000Z");
});

test("a greeting is answered without the tool list; a real request gets it", async () => {
  const { app, anthropic } = testApp({ anthropic: [{ reply: "Hello!" }, { reply: "It is noon." }] });
  const s = app.orchestrator.createSession();
  await app.orchestrator.handle(s, "hi IMPEX");
  await app.orchestrator.handle(s, "what time is it");
  assert.equal(anthropic.calls[0]!.tools, undefined);
  assert.ok(anthropic.calls[1]!.tools!.length > 0);
  app.close();
});
