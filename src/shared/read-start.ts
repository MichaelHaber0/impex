// The start of a file, by what it holds and not by the size it reports (E-1767). Everything under /proc reports 0 bytes,
// and /proc/<pid>/pagemap goes on for hundreds of gigabytes. "Ask for the size, then read the whole file" took such a
// file for an empty one and read until the memory limit ended IMPEX.
import fs from "node:fs";

const BLOCK = 64 * 1024;

/** At most `max` bytes from the start of a file (its path, or a descriptor just opened), and whether it goes on after them. */
export function readStart(file: string | number, max: number): { data: Buffer; more: boolean } {
  const fd = typeof file === "number" ? file : fs.openSync(file, "r");
  try {
    const size = fs.fstatSync(fd).size;
    const parts: Buffer[] = [];
    let got = 0;
    let ask = size > 0 ? Math.min(size, max) + 1 : BLOCK;
    while (got <= max) {
      const part = Buffer.allocUnsafe(ask);
      const n = fs.readSync(fd, part, 0, part.length, null);
      if (n === 0) break;
      parts.push(part.subarray(0, n));
      got += n;
      ask = got === size ? 1 : BLOCK; // an ordinary file ends here: one byte more is enough to see that
    }
    const all = parts.length === 1 ? parts[0]! : Buffer.concat(parts);
    return { data: all.subarray(0, max), more: got > max };
  } finally {
    if (typeof file === "string") fs.closeSync(fd);
  }
}
