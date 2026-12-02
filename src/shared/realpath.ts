// A path with its symbolic links and junctions resolved, even when the file itself does not exist yet (audit B-29).
// path.resolve only tidies the text, so a link inside a folder pointing outside it looked like it was inside.
import fs from "node:fs";
import path from "node:path";

export function realish(p: string): string {
  const abs = path.resolve(p);
  const rest: string[] = [];
  let cur = abs;
  for (;;) {
    try {
      return path.join(fs.realpathSync(cur), ...rest.reverse());
    } catch {
      const parent = path.dirname(cur);
      if (parent === cur) return abs;
      rest.push(path.basename(cur));
      cur = parent;
    }
  }
}
