// Is this module the file Node was started with? `import.meta.main` says so only from Node 24.2, while IMPEX accepts any
// Node 24 (`engines`, test/node-version.ts): on 24.0 and 24.1 it is undefined, so `npm run setup` would exit 0 having done
// nothing (ISSUES E-104). Node loads the entry by its real path, so a path through a symlink or junction is resolved first.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** True when `moduleUrl` (pass `import.meta.url`) is the script this process was started with. */
export function isEntryPoint(moduleUrl: string, argv1: string | undefined = process.argv[1]): boolean {
  if (!argv1) return false;
  let file = path.resolve(argv1);
  try { file = fs.realpathSync(file); } catch { /* a missing file is compared as written */ }
  if (pathToFileURL(file).href === moduleUrl) return true;
  // `node src/cli/setup` (no extension) runs src/cli/setup.ts only through a loader; compare with the extension too.
  return !path.extname(file) && pathToFileURL(`${file}.ts`).href === moduleUrl;
}
