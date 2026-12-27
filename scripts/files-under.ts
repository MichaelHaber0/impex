import fs from "node:fs";
import path from "node:path";

/** Every file under a folder, relative and with forward slashes. Chrome deletes folders of its profile while they are being
 * listed: one that is gone by then holds nothing (E-2173). Any other error is thrown. */
export function filesUnder(root: string, dir = root): string[] {
  let found: fs.Dirent[];
  try { found = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) {
    if (dir !== root && (e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
  return found.flatMap((f) => f.isDirectory() ? filesUnder(root, path.join(dir, f.name)) : [path.relative(root, path.join(dir, f.name)).replaceAll("\\", "/")]);
}
