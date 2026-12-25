// Which changes in a folder count (E-1960). Windows reports the first reading of a file in an hour as a change of its folder too. A
// minute after a start IMPEX reads all its code, for the copy that self-heal keeps, and for that alone the window restarted itself.
"use strict";
const fs = require("node:fs");
const path = require("node:path");

const PASSING = /(^|[\\/])\.|~$|\.tmp$/; // what editors and updates keep for a moment

/** The files under a folder: names, sizes and when they were written, not when they were read. undefined: the folder cannot be read. */
function contents(dir) {
  let names;
  try { names = fs.readdirSync(dir, { recursive: true }).map(String); } catch { return undefined; }
  return names.filter((n) => !PASSING.test(n)).sort().map((n) => {
    try { const s = fs.statSync(path.join(dir, n)); return s.isDirectory() ? n : `${n} ${s.size} ${s.mtimeMs}`; } catch { return `${n} ?`; }
  }).join("\n");
}

/** Calls `onChange` when the folder holds something else than before, once it has been quiet: an update is several writes. */
function watchFolder(dir, onChange, quietMs = 1500) {
  let timer = null;
  let was = contents(dir);
  const look = () => {
    const is = contents(dir);
    if (is === undefined || is === was) return;
    was = is;
    onChange();
  };
  return fs.watch(dir, { recursive: true }, (_event, file) => {
    if (file && PASSING.test(String(file))) return; // without a name: Windows' list of changes ran over, as in a big update
    clearTimeout(timer);
    timer = setTimeout(look, quietMs);
  }).on("error", () => { /* the folder is gone: nothing to watch any more */ });
}

module.exports = { watchFolder };
