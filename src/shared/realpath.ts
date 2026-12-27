// A path with its symbolic links and junctions resolved, even when the file itself does not exist yet (audit B-29).
// path.resolve only tidies the text, so a link inside a folder pointing outside it looked like it was inside.
import fs from "node:fs";
import path from "node:path";

/**
 * The same as the system itself says it: Windows' short names written out as well (C:\PROGRA~1 is C:\Program Files). A mapped
 * drive becomes the share behind it, so this is for comparing, not for a path to work with.
 */
export function written(p: string): string {
  const rest: string[] = [];
  for (let at = path.resolve(p); ; at = path.dirname(at)) {
    try { return path.join(fs.realpathSync.native(at), ...rest); } catch { rest.unshift(path.basename(at)); }
    if (at === path.dirname(at)) return path.resolve(p);
  }
}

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
