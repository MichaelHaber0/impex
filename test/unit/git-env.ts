// E-132: a test that builds real git repositories must not read the machine's git configuration. On the owner's PC the
// same three tests took 52-58 s (3.5-5 s on the CI Windows runner): a global setting such as a file-system monitor, a
// credential helper or a maintenance job on every temp repository is the leading suspect, and whatever it is, a test of
// IMPEX's own git calls has no business depending on it. `isolateGit()` points git at an empty home and no system file
// for the rest of the calling test and returns the function that puts everything back.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const NAMES = ["HOME", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "XDG_CONFIG_HOME", "APPDATA", "LOCALAPPDATA", "GIT_CONFIG_NOSYSTEM", "GIT_CONFIG_GLOBAL", "GIT_TERMINAL_PROMPT"] as const;

export function isolateGit(): () => void {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "impex-git-home-"));
  const saved = new Map<string, string | undefined>(NAMES.map((n) => [n, process.env[n]]));
  Object.assign(process.env, {
    HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: path.join(home, ".config"), APPDATA: path.join(home, "AppData"), LOCALAPPDATA: path.join(home, "AppDataLocal"),
    GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: path.join(home, ".gitconfig"), GIT_TERMINAL_PROMPT: "0",
  });
  delete process.env.HOMEDRIVE;
  delete process.env.HOMEPATH;
  return () => {
    for (const [n, v] of saved) { if (v === undefined) delete process.env[n]; else process.env[n] = v; }
    fs.rmSync(home, { recursive: true, force: true });
  };
}
