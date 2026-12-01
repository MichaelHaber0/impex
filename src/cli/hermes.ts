import { spawn } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const [command, ...words] = process.argv.slice(2);
const usage = 'Usage: npm run hermes -- ask "your question"';
if (command === undefined || command === "--help") {
  console.log(usage);
} else if (command !== "ask" || !words.join(" ").trim() || words.join(" ").length > 4000) {
  console.error(usage + " (1–4000 characters)");
  process.exitCode = 2;
} else {
  const source = fileURLToPath(new URL("../../workspace/repos/hermes-agent/", import.meta.url));
  const worker = fileURLToPath(new URL("../../scripts/hermes-local.py", import.meta.url));
  const python = path.join(source, ".venv", ...(process.platform === "win32" ? ["Scripts", "python.exe"] : ["bin", "python"]));
  if (!existsSync(python)) {
    console.error("Hermes is unavailable. Install it using docs/hermes-agent.md.");
    process.exitCode = 1;
  } else {
    const home = mkdtempSync(path.join(tmpdir(), "impex-hermes-"));
    // Pass OS essentials only. IMPEX provider keys and account state stay in IMPEX.
    const osVariables = new Set(["PATH", "SYSTEMROOT", "WINDIR", "SYSTEMDRIVE", "COMSPEC", "PATHEXT", "TEMP", "TMP", "TMPDIR"]);
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => osVariables.has(key.toUpperCase())));
    const child = spawn(python, ["-I", "-X", "utf8", worker], {
      cwd: home,
      env: { ...env, HERMES_HOME: home, HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home },
      stdio: ["pipe", "inherit", "inherit"],
      windowsHide: true,
    });
    child.stdin.on("error", () => { /* Report the process failure through its exit status. */ });
    child.stdin.end(words.join(" "), "utf8");
    child.on("error", () => console.error("Could not start the Hermes runtime."));
    let stopped: string | undefined;
    const stop = (reason: string) => {
      if (stopped || !child.pid || child.exitCode !== null) return;
      stopped = reason;
      if (process.platform !== "win32") {
        child.kill("SIGKILL");
        return;
      }
      // A Windows venv launcher starts Python as a child of its own.
      const systemRoot = env.SystemRoot ?? env.SYSTEMROOT ?? "C:\\Windows";
      const killTree = spawn(path.join(systemRoot, "System32", "taskkill.exe"), ["/pid", String(child.pid), "/t", "/f"], {
        stdio: "ignore", windowsHide: true,
      });
      killTree.on("error", () => child.kill());
    };
    const interrupt = () => stop("The Hermes request was interrupted.");
    const timer = setTimeout(() => stop("The Hermes request exceeded its time limit."), 180_000);
    process.once("SIGINT", interrupt);
    child.on("close", async (code, signal) => {
      clearTimeout(timer);
      process.removeListener("SIGINT", interrupt);
      if (stopped || signal) console.error(stopped ?? "The Hermes request was interrupted.");
      process.exitCode = stopped ? 1 : code ?? 1;
      try {
        await rm(home, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
      } catch {
        console.error(`Could not clean up the temporary Hermes profile at ${home}.`);
        process.exitCode ||= 1;
      }
    });
  }
}
