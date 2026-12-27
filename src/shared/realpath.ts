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

/**
 * A path in the one spelling that stands for its file, to compare two of them: Windows and a Mac take .ENV for .env, and a Mac has its
 * whole disk a second time under /System/Volumes/Data (ADR-0445).
 */
export function foldCase(p: string, platform: NodeJS.Platform = process.platform): string {
  if (platform !== "win32" && platform !== "darwin") return p;
  const low = p.toLowerCase();
  return platform === "darwin" ? low.replace(/^\/system\/volumes\/data(?=\/)/, "") : low;
}
