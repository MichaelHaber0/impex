// Start a server command without a shell, safely on Windows too.
// - Resolve the command on PATH (with PATHEXT on Windows).
// - .exe/.com (and every command elsewhere): spawn directly; arguments are passed as-is.
// - .cmd/.bat shims (npx, …): cmd.exe is unavoidable, so build the command line ourselves with
//   cmd escaping (the approach of the cross-spawn package) instead of `shell: true`, which drops
//   quoting and lets `&` in an argument run a second command.
import fs from "node:fs";
import path from "node:path";

export interface SpawnPlan {
  file: string;
  args: string[];
  windowsVerbatimArguments: boolean;
}

const META = /([()\][%!^"`<>&|;, *?])/g;

function escapeCommand(cmd: string): string {
  return cmd.replace(META, "^$1");
}

/** Quote for CommandLineToArgvW, then escape cmd metacharacters (twice for .cmd/.bat shims). */
export function escapeArgument(arg: string, doubleEscape: boolean): string {
  let a = arg.replace(/(\\*)"/g, '$1$1\\"'); // double backslashes before quotes, escape the quote
  a = a.replace(/(\\*)$/, "$1$1"); // double trailing backslashes (they precede our closing quote)
  a = `"${a}"`;
  a = a.replace(META, "^$1");
  if (doubleEscape) a = a.replace(META, "^$1");
  return a;
}

export function resolveCommand(
  command: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  // Windows: a bare name means name + PATHEXT. The extension-less file next to it (Node ships a
  // shell script called `npx` beside `npx.cmd`) is not runnable there, so it is only a last resort.
  const pathext = (env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean);
  const exts = platform !== "win32" ? [""] : path.extname(command) ? ["", ...pathext] : [...pathext, ""];
  const hasDir = command.includes("/") || command.includes("\\");
  const dirs = hasDir ? [""] : (env.PATH ?? env.Path ?? "").split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = dir ? path.join(dir, command + ext) : command + ext;
      try {
        if (fs.statSync(candidate).isFile()) return candidate;
      } catch {
        // not here
      }
    }
  }
  return undefined;
}

export function planSpawn(command: string, args: string[], env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): SpawnPlan {
  const resolved = resolveCommand(command, env, platform) ?? command;
  if (platform !== "win32" || !/\.(cmd|bat)$/i.test(resolved)) {
    return { file: resolved, args, windowsVerbatimArguments: false };
  }
  const line = [escapeCommand(path.normalize(resolved)), ...args.map((a) => escapeArgument(a, true))].join(" ");
  return { file: env.ComSpec ?? env.COMSPEC ?? "cmd.exe", args: ["/d", "/s", "/c", `"${line}"`], windowsVerbatimArguments: true };
}
