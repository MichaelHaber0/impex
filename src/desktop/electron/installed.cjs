// Whether this is the IMPEX that was downloaded and installed (ADR-0412), and the small program that starts and updates it. A checkout of
// the code, like the owner's, is none. No Electron in here: IMPEX itself and the tests read it too.
"use strict";
const fs = require("node:fs");
const path = require("node:path");

const markOf = (root) => { try { return JSON.parse(fs.readFileSync(path.join(root, "pc-app.json"), "utf8")); } catch { return {}; } };

/**
 * `{ version, launcher, store }`, or null for a checkout. `root` is IMPEX's folder; the launcher lies beside it, on a Mac as a link to IMPEX.app
 * (ADR-0445) and on Linux as a link to the program in /opt/IMPEX or in the unpacked folder (ADR-0500). The folder of the app from the Microsoft Store (ADR-0460) has another name after each update: Windows gives its launcher one
 * place that stays.
 */
function installedAt(root, platform = process.platform, env = process.env) {
  try {
    const { version, store } = markOf(root);
    const mac = platform === "darwin" || platform === "linux", launcher = path.join(root, "..", mac ? "IMPEX" : "IMPEX.exe");
    if (typeof version !== "string" || !fs.existsSync(launcher)) return null;
    if (store === true && env.LOCALAPPDATA) return { version, launcher: path.join(env.LOCALAPPDATA, "Microsoft", "WindowsApps", "impex.exe"), store: true };
    return { version, launcher: mac ? fs.realpathSync(launcher) : launcher };
  } catch {
    return null;
  }
}

/** Where the person's settings, data and work lie: IMPEX's own folder, but nobody can write into that of the app from the Microsoft Store (StoreApp.cs). Not %LOCALAPPDATA%\IMPEX: IMPEX for iMessage and a checkout's moved data live there. */
const homeOf = (root, env = process.env) => (markOf(root).store === true && env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, "IMPEX-Store") : root);

/** Whether this code came out of a download: such a copy is never the owner's (ADR-0412), whatever its settings say. */
const isCopy = (root) => fs.existsSync(path.join(root, "pc-app.json"));

/** What the launcher's --check ends with when there is a newer version. */
const NEWER = 10;

module.exports = { installedAt, homeOf, isCopy, NEWER };
