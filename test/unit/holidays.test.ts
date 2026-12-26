// Days on which ordinary opening hours often do not hold (E-1858): worked out, checked against calendars printed for these years.
import assert from "node:assert/strict";
import { test } from "node:test";
import { easter, holidayNote, holidayOn } from "../../src/shared/holidays.ts";

test("Easter and the days that move, for several years", () => {
  assert.deepEqual([2024, 2025, 2026, 2027, 2028, 2030, 2038].map(easter), ["2024-03-31", "2025-04-20", "2026-04-05", "2027-03-28", "2028-04-16", "2030-04-21", "2038-04-25"]);
  for (const [iso, name] of [["2026-11-26", "Thanksgiving"], ["2027-11-25", "Thanksgiving"], ["2027-11-26", "the day after Thanksgiving"], ["2027-05-31", "Memorial Day"], ["2026-05-25", "Memorial Day"], ["2027-09-06", "Labor Day"], ["2027-01-18", "Martin Luther King Jr. Day"], ["2027-02-15", "Presidents' Day"], ["2027-10-11", "Columbus Day"], ["2027-07-04", "Independence Day"]] as const) assert.equal(holidayOn(iso, "us")?.name, name, iso);
  for (const iso of ["2026-11-19", "2027-05-24", "2027-09-13", "2027-03-27", "2027-03-29", "2026-12-26", "2026-12-23"]) assert.equal(holidayOn(iso, "us"), undefined, iso);
});

test("each country keeps its own: Boxing Day, Easter Monday, and none where nothing is known", () => {
  assert.equal(holidayOn("2026-12-26", "gb")?.name, "Boxing Day"); assert.equal(holidayOn("2026-12-26", "de")?.name, "the second day of Christmas");
  assert.equal(holidayOn("2027-03-29", "gb")?.name, "Easter Monday"); assert.equal(holidayOn("2027-03-26", "de")?.name, "Good Friday");
  assert.equal(holidayOn("2027-03-28", "gr"), undefined, "Greece keeps another Easter"); assert.equal(holidayOn("2026-11-26", "ca"), undefined);
  for (const c of ["il", "jp", "", "xx"]) assert.equal(holidayOn("2026-12-25", c), undefined, c);
  assert.equal(holidayNote("2026-12-24", undefined), undefined);
});

test("over the turn of a year, and banks on a day when the shops are open", () => {
  assert.match(holidayNote("2026-12-30", "us")!, /^Tomorrow is New Year's Eve, Jan 1 is New Year's Day: the hours above are the ordinary ones/);
  assert.match(holidayNote("2027-01-01", "us")!, /^Today is New Year's Day: /);
  assert.match(holidayNote("2026-11-11", "us")!, /^Today is Veterans Day, a federal holiday: banks, post offices and public offices are closed, most shops are open/);
  assert.equal(holidayNote("2026-12-15", "us"), undefined);
});
