// Whether this is the IMPEX that was downloaded and installed (ADR-0412), and the small program that starts and updates it. A checkout of
// the code, like the owner's, is none. No Electron in here: IMPEX itself and the tests read it too.
"use strict";
const fs = require("node:fs");
const path = require("node:path");

/** `{ version, launcher }`, or null for a checkout. `root` is IMPEX's folder; the launcher lies beside it. */
function installedAt(root) {
  try {
    const { version } = JSON.parse(fs.readFileSync(path.join(root, "pc-app.json"), "utf8"));
    const launcher = path.join(root, "..", "IMPEX.exe");
    return typeof version === "string" && fs.existsSync(launcher) ? { version, launcher } : null;
  } catch {
    return null;
  }
}

/** Whether this code came out of a download: such a copy is never the owner's (ADR-0412), whatever its settings say. */
const isCopy = (root) => fs.existsSync(path.join(root, "pc-app.json"));

/** What the launcher's --check ends with when there is a newer version. */
const NEWER = 10;

module.exports = { installedAt, isCopy, NEWER };
