// A path with its symbolic links and junctions resolved, even when the file itself does not exist yet (audit B-29).
// path.resolve only tidies the text, so a link inside a folder pointing outside it looked like it was inside.
import fs from "node:fs";
import path from "node:path";

// On a Mac the system answers: with the name as it stands on the disk, however it was spelled.
export function realish(p: string): string {
  const abs = path.resolve(p);
  const rest: string[] = [];
  let cur = abs;
  for (;;) {
    try {
      return path.join(process.platform === "darwin" ? fs.realpathSync.native(cur) : fs.realpathSync(cur), ...rest.reverse());
    } catch {
      const parent = path.dirname(cur);
      if (parent === cur) return abs;
      rest.push(path.basename(cur));
      cur = parent;
    }
  }
}

/**
 * A path in the one spelling that stands for its file, to compare two of them: Windows and a Mac take .ENV for .env, a Mac also a long s for an s, and it has its
 * whole disk a second time under /System/Volumes/Data (ADR-0445).
 */
export function foldCase(p: string, platform: NodeJS.Platform = process.platform): string {
  if (platform !== "win32" && platform !== "darwin") return p;
  if (platform === "win32") return p.toLowerCase();
  return p.normalize("NFKC").toUpperCase().toLowerCase().normalize("NFKC").replace(/^\/system\/volumes\/data(?=\/)/, "");
}
