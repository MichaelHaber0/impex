// The newest lines of an append-only record file, read from its end (E-172, 2026-12-09). data/tasks.jsonl is never cut
// back, and the dashboard, the MCP server and the lessons read only its newest records, yet each read loaded the whole
// file and split it: on the 1 GB server a file of N MB cost about 3N MB of memory for 25 records. This reads backwards
// in blocks and stops as soon as the caller has enough, so the cost follows what is read, not the file's age.
import fs from "node:fs";

const BLOCK = 64 * 1024;

/**
 * Lines of `file`, newest first, without the trailing empty line. Stop iterating to stop reading. A line is split
 * only at "\n" bytes, so multi-byte characters are never cut. A missing file yields nothing.
 */
export function* linesFromEnd(file: string, block = BLOCK): Generator<string> {
  let fd: number;
  try { fd = fs.openSync(file, "r"); } catch { return; }
  try {
    let pos = fs.fstatSync(fd).size;
    let carry: Buffer = Buffer.alloc(0); // the start of a line whose beginning lies in an earlier block
    while (pos > 0) {
      const len = Math.min(block, pos);
      pos -= len;
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, pos);
      let chunk = carry.length ? Buffer.concat([buf, carry]) : buf;
      let end = chunk.length;
      for (let i = chunk.length - 1; i >= 0; i--) {
        if (chunk[i] !== 0x0a) continue;
        if (i + 1 < end) yield chunk.toString("utf8", i + 1, end);
        end = i;
      }
      carry = chunk.subarray(0, end);
      chunk = Buffer.alloc(0);
    }
    if (carry.length) yield carry.toString("utf8");
  } finally {
    fs.closeSync(fd);
  }
}

/** The newest `max` non-empty lines of `file`, oldest first (the order they were written). */
export function lastLines(file: string, max: number): string[] {
  const out: string[] = [];
  if (max <= 0) return out;
  for (const line of linesFromEnd(file)) {
    if (!line.trim()) continue;
    out.push(line);
    if (out.length >= max) break;
  }
  return out.reverse();
}
