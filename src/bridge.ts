// The bridge (ADR-0057): Michael texts the server from his phone; the server's IMPEX hands anything that needs his
// PC (its apps, files, screen, its own browser with his sign-ins) to the PC's IMPEX through an SSH tunnel the PC opens
// to the server (127.0.0.1:17700 on the server reaches the PC's API). Nothing is opened to the internet; the server
// still needs the PC's API token. The server's IMPEX can also run commands on the server itself (server_shell).
import { spawn } from "node:child_process";
import { z } from "zod";
import type { App } from "./app.ts";
import type { Tool } from "./tools/registry.ts";
import { childEnv, runProcess } from "./tools/builtin/pc.ts";

export const BRIDGE_PORT = 17700;

/** On the PC: keep the tunnel to the server open, and open it again when it drops (the PC slept, the Wi-Fi changed). */
export function startBridge(a: App, localPort: number, target: { host: string; keyFile: string }): void {
  let stopped = false;
  let wait = 5_000;
  const open = () => {
    if (stopped) return;
    const started = Date.now();
    const child = spawn("ssh", ["-N", "-T", "-i", target.keyFile, "-o", "BatchMode=yes", "-o", "ExitOnForwardFailure=yes", "-o", "ServerAliveInterval=20", "-o", "ServerAliveCountMax=3", "-o", "StrictHostKeyChecking=accept-new",
      "-R", `127.0.0.1:${BRIDGE_PORT}:127.0.0.1:${localPort}`, target.host], { stdio: "ignore", windowsHide: true });
    a.logger.info("bridge_opening", {});
    child.on("error", (e) => a.logger.warn("bridge_failed", { detail: e.message }));
    child.on("close", (code) => {
      if (stopped) return;
      wait = Date.now() - started > 60_000 ? 5_000 : Math.min(wait * 2, 120_000); // a tunnel that held resets the wait
      a.logger.warn("bridge_closed", { code, retryInMs: wait });
      setTimeout(open, wait).unref();
    });
    a.onClose(() => { stopped = true; child.kill(); });
  };
  open();
}

/** On the server: do a job on Michael's PC through the bridge. */
export function pcBridgeTool(o: { token: string; fetch?: typeof globalThis.fetch }): Tool<any> {
  const input = z.object({
    task: z.string().min(3).max(4000).describe("The whole job for the PC, written as a complete request, e.g. \"Open Spotify and play my Discover Weekly\" or \"In your browser, log in to Amazon and tell me when my order arrives\"."),
  }).strict();
  return {
    name: "pc_do",
    description:
      "Use only when Michael's request needs a resource that exists specifically on his Windows PC: its desktop apps or screen, a file stored only there, or its signed-in browser session. " +
      "Do not use this as a general task runner or for work the always-on IMPEX server can do, including web/API requests, image or media generation, and creating files. Run those directly with the server's tools and send results back in the requesting chat. " +
      "The server has its own code, file, command and self-edit tools (read_code, code_search, edit_code, shell, git, read_file, run_command, self_check, self_restart): use those for IMPEX's own code and the server's files, never pc_do. " +
      "The PC's IMPEX carries out PC-only work and reports back. It works only while the PC is on; if it is off or asleep you are told so.",
    risk: "consequential",
    input,
    async run(i, ctx) {
      const f = o.fetch ?? globalThis.fetch;
      let res: Response;
      try {
        res = await f(`http://127.0.0.1:${BRIDGE_PORT}/v1/messages`, {
          method: "POST",
          headers: { authorization: `Bearer ${o.token}`, "content-type": "application/json" },
          body: JSON.stringify({ text: `(Sent from Michael's phone through the server. Do it now, then reply with a short result.)\n\n${i.task}` }),
          signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(20 * 60_000)]),
        });
      } catch (e) {
        if (ctx.signal.aborted) throw e;
        // A time-out is not "the PC is off": the PC may have done some or all of it (audit P18).
        if (e instanceof Error && e.name === "TimeoutError") throw new Error("Michael's PC took longer than 20 minutes and did not answer. The outcome is UNKNOWN: it may have done some or all of it. Check what happened (ask the PC) before doing anything again.");
        throw new Error("Michael's PC is not reachable right now (it is off, asleep or offline), so nothing was done there. Tell him, and offer to do it when the PC is back.");
      }
      const data = (await res.json().catch(() => ({}))) as { reply?: { text?: string; status?: string; stopReason?: string; steps?: Array<{ tool: string; ok: boolean }> }; error?: string };
      if (!res.ok) throw new Error(`The PC answered with an error, so it did not do it: ${data.error ?? `HTTP ${res.status}`}`);
      const steps = data.reply?.steps ?? [];
      const failedSteps = steps.filter((s) => !s.ok).length;
      const count = steps.length ? ` (${steps.length} step${steps.length === 1 ? "" : "s"}${failedSteps ? `, ${failedSteps} failed` : ""})` : "";
      const status = data.reply?.status ?? "done";
      const finished = status === "done" && data.reply?.stopReason !== "limit";
      // The PC's own words are its claim, not proof: say how it ended, and pass it on as its report.
      const head = finished ? `The PC's IMPEX finished${count}. Its report:` : `The PC's IMPEX stopped before finishing (${status === "done" ? "it hit a limit" : status})${count}. Its report:`;
      return { text: `${head}\n${data.reply?.text ?? "(no reply)"}`, failed: !finished };
    },
  };
}

/** On the server: run a shell command on the server itself (ADR-0057). */
/**
 * IMPEX's own code is changed only through the self-edit tools (edit_code, self_check, self_restart, self_undo),
 * which test it, check that it starts and can undo it. Twice (2026-11-20 and 2026-11-21) an edit made with sed
 * through server_shell broke the phone app. So a shell command that writes into ~/impex/src or ~/impex/test is
 * refused, with the way to do it instead; reading them (cat, grep, sed -n, node --check) is fine.
 */
export function editsOwnCode(command: string): boolean {
  // A path is IMPEX's own only at the start of a word (not workspace/app/test/, a project's own tests), and a
  // relative one only when the command has not moved into the workspace (cd workspace/app && ... > test/x).
  const inWorkspace = /\bcd\s+["']?[^&;|\n]*workspace\b/.test(command);
  const own = inWorkspace
    ? /(^|[\s'"=])((~|\$HOME|\/home\/ubuntu)\/impex\/)(src|test)\/[\w./-]*/
    : /(^|[\s'"=])(\.\/)?((~|\$HOME|\/home\/ubuntu)\/impex\/)?(src|test)\/[\w./-]*/;
  const parts = command.split(/&&|\|\||;|\n|\|(?!\|)/);
  return parts.some((p) => {
    if (!own.test(p) && !/\bcd\s+(~\/impex\/)?(src|test)\b/.test(command)) return false;
    return /\bsed\b[^]*?\s-[a-zA-Z]*i/.test(p) || /\bperl\b[^]*?\s-[a-zA-Z]*i/.test(p) || /\btee\b/.test(p) ||
      />{1,2}\s*["']?[\w./~$-]*(src|test)\//.test(p) || /\b(cp|mv|rm|truncate|patch|install|ln|dd|rsync|unzip)\b/.test(p) ||
      /\btar\b[^]*?\s-?[a-zA-Z]*x/.test(p) || /\bgit\s+(checkout|apply|reset|restore|stash|merge|pull|am|cherry-pick|revert)\b/.test(p) ||
      /\b(python3?|node)\b[^]*?\b(writeFile|open\([^)]*['"][wa])/.test(p);
  });
}

/** Why a shell command that edits IMPEX's own code is refused on the server, and the way to do it instead. */
export const OWN_CODE_REFUSAL =
  "Shell commands do not change IMPEX's own code (src/, test/): unchecked edits broke the app twice. Use edit_code (or write_code), then self_check and self_restart: " +
  "they work here on the server too, test the change and can undo it. Or ask Claude with claude_fix (or tell_claude). Reading the files with the shell is fine.";

export function serverShellTool(): Tool<any> {
  // Free models often send the arguments as a JSON string, or call the command "cmd"; both are read as meant.
  const input = z.preprocess((v) => {
    if (typeof v === "string") {
      try {
        v = JSON.parse(v);
      } catch { /* the schema error says what is wrong */ }
    }
    if (v && typeof v === "object" && !Array.isArray(v) && "cmd" in v && !("command" in v)) {
      const { cmd, ...rest } = v as Record<string, unknown>;
      return { ...rest, command: cmd };
    }
    return v;
  }, z.object({
    command: z.string().min(1).max(40_000).describe("A bash command for the Oracle server (Ubuntu). IMPEX lives in ~/impex."),
    timeout_s: z.number().int().min(1).max(1800).optional().describe("Time limit in SECONDS, not milliseconds (120 means 2 minutes). Default 300; at most 1800. IMPEX's full test suite takes about 5 minutes here."),
  }).strict());
  return {
    name: "server_shell",
    description: "Run a command on IMPEX's own cloud server (Ubuntu, always on): check its health, logs, disk, services, install tools. IMPEX lives in ~/impex. Never print or send secrets from .env. It does not edit IMPEX's own code (src/, test/): for that use edit_code, then self_check and self_restart (they work here too), or claude_fix / tell_claude (Claude makes, tests and restarts it).",
    risk: "consequential",
    input,
    async run(i, ctx) {
      if (editsOwnCode(i.command)) throw new Error(OWN_CODE_REFUSAL);
      const r = await runProcess("bash", ["-lc", i.command], { signal: ctx.signal, timeoutMs: (i.timeout_s ?? 300) * 1000, env: childEnv() });
      const out = `${r.stdout}${r.stderr ? `\n${r.stderr}` : ""}`.trim();
      return { text: `exit ${r.code}\n${out.length > 6000 ? `...${out.slice(-6000)}` : out || "(no output)"}`, failed: r.code !== 0 };
    },
  };
}
