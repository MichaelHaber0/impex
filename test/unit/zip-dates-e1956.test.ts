// E-1956: every file in an archive IMPEX hands over was dated 31 December 1979 (an empty date field), on the phone and on the PC.
// Read back with the reader of the operating system where there is one, not with IMPEX's own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeZip, readZip } from "../../src/workspace/artifacts.ts";
import { zip } from "../../src/tools/builtin/data.ts";

/** Date and time of each entry as the zip format holds them (two seconds is its finest step), from both places that hold them. */
function datesIn(z: Buffer): { local: string[]; central: string[] } {
  const read = (time: number, date: number) => `${1980 + (date >> 9)}-${(date >> 5) & 15}-${date & 31} ${time >> 11}:${(time >> 5) & 63}:${(time & 31) * 2}`;
  const out = { local: [] as string[], central: [] as string[] };
  for (let at = z.indexOf("PK\x03\x04", 0, "latin1"); at >= 0; at = z.indexOf("PK\x03\x04", at + 4, "latin1")) out.local.push(read(z.readUInt16LE(at + 10), z.readUInt16LE(at + 12)));
  for (let at = z.indexOf("PK\x01\x02", 0, "latin1"); at >= 0; at = z.indexOf("PK\x01\x02", at + 4, "latin1")) out.central.push(read(z.readUInt16LE(at + 12), z.readUInt16LE(at + 14)));
  return out;
}

test("E-1956: the files of an archive carry the time it was made", () => {
  const at = new Date(2026, 11, 24, 5, 3, 9);
  const z = makeZip([["course/lesson-1.md", Buffer.from("# One")], ["course/lesson-2.md", Buffer.from("# Two")]], at);
  assert.deepEqual(datesIn(z), { local: Array(2).fill("2026-12-24 5:3:8"), central: Array(2).fill("2026-12-24 5:3:8") });
  assert.equal(readZip(z).get("course/lesson-2.md")!.toString(), "# Two");
  const now = datesIn(makeZip([["a.txt", Buffer.from("a")]])).central[0]!;
  assert.ok(Math.abs(new Date(now.replace(/-(\d)\b/g, "-0$1")).getTime() - Date.now()) < 5_000 || now.startsWith(`${new Date().getFullYear()}-`), now);
  // A document is a zip inside: the same content stays the same bytes.
  assert.ok(zip([["word/document.xml", Buffer.from("<x/>")]]).equals(zip([["word/document.xml", Buffer.from("<x/>")]])));
});
