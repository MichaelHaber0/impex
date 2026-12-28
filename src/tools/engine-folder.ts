// A shell command with no `cwd` runs in IMPEX's own checkout. In a background goal that is almost never meant: the game
// benchmark (docs/evals/game-benchmark, G-13 and G-20) saw PyInstaller write `*.spec` and `build/` into the engine folder
// and a `git commit` there commit an unrelated edit to the engine's branch. The commands that build, install or write
// history refuse to run there unless the goal names its folder (an explicit `cwd`, even the engine's own, is respected).
import path from "node:path";
import { homeOf } from "../setup/installed.ts";
import type { Tool } from "./registry.ts";

const WRITES_HERE = /\bpyinstaller\b|\bgit\s+(init|add|commit|reset|checkout|switch|clean|stash|rebase|merge|rm|mv|restore|branch|tag)\b|-m\s+(venv|PyInstaller)\b|\bvirtualenv\b|\bnpm\s+(init|install|ci)\b/i;

export function engineFolderRefusal(command: string, cwd: string | undefined, selfRoot: string, processCwd: string = process.cwd()): string | undefined {
  if (cwd?.trim()) return undefined;
  const here = path.resolve(processCwd);
  const root = path.resolve(selfRoot);
  const rel = path.relative(root, here);
  const inEngine = rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel) && !/^(workspace|data)([\\/]|$)/.test(rel));
  if (!inEngine || !WRITES_HERE.test(command)) return undefined;
  return `Not run: no cwd was given, so this would run in IMPEX's own source folder (${root}) and write build files or git history there. Pass cwd with the absolute path of your project's folder.`;
}

/** Wraps `shell` and `run_command`: a goal's command without a folder may not write into the engine's own checkout. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function guardEngineFolder(t: Tool<any>, o: { selfRoot: string; unattended: () => string | undefined; goalRun: string; processCwd?: () => string }): Tool<any> {
  if (t.name !== "shell" && t.name !== "run_command") return t;
  const own = [...new Set([o.selfRoot, homeOf(o.selfRoot)])]; // the Store app works beside the person's settings and data, not in its code (ADR-0460)
  return {
    ...t,
    async run(i, ctx) {
      if (o.unattended() === o.goalRun) {
        const why = own.map((folder) => engineFolderRefusal(String(i.command ?? ""), typeof i.cwd === "string" ? i.cwd : undefined, folder, o.processCwd?.())).find(Boolean);
        if (why) throw new Error(why);
      }
      return t.run(i, ctx);
    },
  };
}
