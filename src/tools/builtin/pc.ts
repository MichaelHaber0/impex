// PC control (ADR-0018): commands, files anywhere on the computer, apps, windows, keyboard, mouse, screenshots.
// Windows only, off unless IMPEX_PC_CONTROL=on. Everything that changes the computer asks first (governor);
// PowerShell is the one way out of the process, injected as `exec` so unit tests never start it.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { Risk, Tool } from "../registry.ts";

export interface PcExecResult {
  stdout: string;
  stderr: string;
  code: number | null;
}
export type PcExec = (script: string, opts: { signal: AbortSignal; timeoutMs: number; cwd?: string }) => Promise<PcExecResult>;

export interface PcOptions {
  /** Files inside this folder are IMPEX's own: writing there is reversible, elsewhere consequential. */
  workspace: string;
  /** Where screenshots are saved. */
  shotsDir: string;
  exec?: PcExec;
  now?: () => number;
}

const MAX_CAPTURE = 200_000;

/** Run a PowerShell script without a shell or quoting: the script travels base64-encoded. */
export const powershell: PcExec = (script, { signal, timeoutMs, cwd }) =>
  new Promise((resolve, reject) => {
    const encoded = Buffer.from(`$ProgressPreference='SilentlyContinue';${script}`, "utf16le").toString("base64");
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded], {
      windowsHide: true,
      ...(cwd ? { cwd } : {}),
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const stop = () => child.kill();
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, timeoutMs);
    signal.addEventListener("abort", stop, { once: true });
    child.stdout.on("data", (c: Buffer) => { if (stdout.length < MAX_CAPTURE) stdout += c.toString("utf8"); });
    child.stderr.on("data", (c: Buffer) => { if (stderr.length < MAX_CAPTURE) stderr += c.toString("utf8"); });
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", stop);
      if (timedOut) reject(new Error(`timed out after ${Math.round(timeoutMs / 1000)}s`));
      else if (signal.aborted) reject(new Error("cancelled"));
      else resolve({ stdout, stderr, code });
    });
  });

/** A PowerShell single-quoted string literal. */
export function psQuote(s: string): string {
  return `'${s.replace(/'/g, "''")}'`;
}

/** Text for SendKeys with its special characters made literal. */
export function sendKeysLiteral(text: string): string {
  return text.replace(/[+^%~(){}[\]]/g, "{$&}").replace(/\r?\n/g, "{ENTER}");
}

// Files whose contents are secrets: reading them sends them to the model provider, so it asks first.
const SENSITIVE = /(^|[\\/])(\.env[^\\/]*|\.ssh|\.aws|\.gnupg|id_(rsa|ed25519|ecdsa)[^\\/]*|[^\\/]*\.(pem|key|pfx|p12|kdbx)|login data[^\\/]*|cookies[^\\/]*|credentials[^\\/]*|[^\\/]*wallet[^\\/]*|[^\\/]*password[^\\/]*)([\\/]|$)/i;

export function isSensitivePath(p: string): boolean {
  return SENSITIVE.test(path.resolve(p));
}

export function isInside(dir: string, p: string): boolean {
  const rel = path.relative(path.resolve(dir), path.resolve(p));
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

async function run(exec: PcExec, script: string, signal: AbortSignal, timeoutMs = 30_000): Promise<string> {
  const r = await exec(script, { signal, timeoutMs });
  if (r.code !== 0) throw new Error((r.stderr || r.stdout || `exit code ${r.code}`).trim().slice(0, 2000));
  return r.stdout.trim();
}

const MOUSE_TYPE =
  "Add-Type -Name M -Namespace Impex -MemberDefinition '[DllImport(\"user32.dll\")] public static extern bool SetCursorPos(int x,int y); " +
  "[DllImport(\"user32.dll\")] public static extern void mouse_event(uint f,uint dx,uint dy,uint d,UIntPtr e);';";
const press = (down: number, up: number) => `[Impex.M]::mouse_event(${down},0,0,0,[UIntPtr]::Zero);[Impex.M]::mouse_event(${up},0,0,0,[UIntPtr]::Zero);`;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function pcTools(opts: PcOptions): Tool<any>[] {
  const exec = opts.exec ?? powershell;
  const now = opts.now ?? Date.now;

  const commandInput = z.object({
    command: z.string().min(1).max(8000).describe("A PowerShell command or script."),
    cwd: z.string().max(500).optional().describe("Folder to run in."),
    timeout_s: z.number().int().min(1).max(600).optional().describe("Default 60."),
  }).strict();
  const runCommand: Tool<z.infer<typeof commandInput>> = {
    name: "run_command",
    description: "Run a PowerShell command on Michael's Windows PC and return its output and exit code. Use it to install, build, move files, query the system, or start programs.",
    risk: "consequential",
    untrustedOutput: true,
    input: commandInput,
    async run({ command, cwd, timeout_s }, ctx) {
      const r = await exec(command, { signal: ctx.signal, timeoutMs: (timeout_s ?? 60) * 1000, ...(cwd ? { cwd } : {}) });
      const parts = [`exit code ${r.code}`];
      if (r.stdout.trim()) parts.push(r.stdout.trim());
      if (r.stderr.trim()) parts.push(`stderr:\n${r.stderr.trim()}`);
      return parts.join("\n");
    },
  };

  const readInput = z.object({ path: z.string().min(1).max(500), max_chars: z.number().int().min(1).max(20_000).optional() }).strict();
  const readFile: Tool<z.infer<typeof readInput>> = {
    name: "read_file",
    description: "Read a text file anywhere on the PC. Files that hold secrets (.env, keys, browser logins) need approval.",
    risk: "read_only",
    riskFor: (i): Risk => (isSensitivePath(i.path) ? "consequential" : "read_only"),
    untrustedOutput: true,
    input: readInput,
    async run({ path: p, max_chars }) {
      const file = path.resolve(p);
      const size = fs.statSync(file).size;
      const limit = max_chars ?? 20_000;
      const fd = fs.openSync(file, "r");
      try {
        const buf = Buffer.alloc(Math.min(size, limit * 4));
        fs.readSync(fd, buf, 0, buf.length, 0);
        if (buf.includes(0)) return `${file} is a binary file (${size} bytes).`;
        const text = buf.toString("utf8");
        return text.length > limit || buf.length < size ? `${text.slice(0, limit)}\n[truncated: file is ${size} bytes]` : text;
      } finally {
        fs.closeSync(fd);
      }
    },
  };

  const writeInput = z.object({ path: z.string().min(1).max(500), content: z.string().max(500_000), append: z.boolean().optional() }).strict();
  const writeFile: Tool<z.infer<typeof writeInput>> = {
    name: "write_file",
    description: "Create, overwrite or append to a text file anywhere on the PC (folders are created). Outside IMPEX's workspace folder this needs approval.",
    risk: "consequential",
    riskFor: (i): Risk => (isInside(opts.workspace, i.path) && !isSensitivePath(i.path) ? "reversible" : "consequential"),
    input: writeInput,
    async run({ path: p, content, append }) {
      const file = path.resolve(p);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      if (append) fs.appendFileSync(file, content, "utf8");
      else fs.writeFileSync(file, content, "utf8");
      return `${append ? "Appended" : "Wrote"} ${content.length} characters to ${file}.`;
    },
  };

  const dirInput = z.object({ path: z.string().min(1).max(500) }).strict();
  const listDir: Tool<z.infer<typeof dirInput>> = {
    name: "list_dir",
    description: "List a folder anywhere on the PC: names, sizes, and which entries are folders.",
    risk: "read_only",
    input: dirInput,
    async run({ path: p }) {
      const dir = path.resolve(p);
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      const lines = entries.slice(0, 500).map((e) => {
        if (e.isDirectory()) return `${e.name}/`;
        let size = "";
        try {
          size = ` (${fs.statSync(path.join(dir, e.name)).size} bytes)`;
        } catch {
          // unreadable entry: the name is still useful
        }
        return `${e.name}${size}`;
      });
      if (entries.length > 500) lines.push(`[${entries.length - 500} more entries]`);
      return lines.length ? `${dir}\n${lines.join("\n")}` : `${dir} is empty.`;
    },
  };

  const openInput = z.object({
    target: z.string().min(1).max(2000).describe('A program, file, folder or URL, e.g. "notepad", "C:\\\\Users\\\\Mikej\\\\Documents", "https://example.com".'),
    args: z.array(z.string().max(2000)).max(20).optional(),
  }).strict();
  const openApp: Tool<z.infer<typeof openInput>> = {
    name: "open_app",
    description: "Open a program, file, folder or web address on the PC, as if Michael double-clicked it.",
    risk: "reversible",
    askWhenTainted: () => true, // a URL chosen after reading untrusted text can carry data out
    input: openInput,
    async run({ target, args }, ctx) {
      const list = args?.length ? ` -ArgumentList ${args.map(psQuote).join(",")}` : "";
      await run(exec, `Start-Process -FilePath ${psQuote(target)}${list}`, ctx.signal);
      return `Opened ${target}.`;
    },
  };

  const none = z.object({}).strict();
  const listWindows: Tool<z.infer<typeof none>> = {
    name: "list_windows",
    description: "List the windows open on the PC (process id, program, title).",
    risk: "read_only",
    untrustedOutput: true, // titles come from web pages and documents
    input: none,
    async run(_i, ctx) {
      const out = await run(exec, 'Get-Process | Where-Object { $_.MainWindowTitle } | ForEach-Object { "$($_.Id)`t$($_.ProcessName)`t$($_.MainWindowTitle)" }', ctx.signal);
      return out || "No open windows.";
    },
  };

  const focusInput = z.object({ title: z.string().min(1).max(300).describe("Window title, or the start of it.") }).strict();
  const focusWindow: Tool<z.infer<typeof focusInput>> = {
    name: "focus_window",
    description: "Bring a window to the front so the keyboard tool types into it.",
    risk: "reversible",
    input: focusInput,
    async run({ title }, ctx) {
      const out = await run(exec, `(New-Object -ComObject WScript.Shell).AppActivate(${psQuote(title)})`, ctx.signal);
      if (!/true/i.test(out)) throw new Error(`no window titled "${title}"`);
      return `Focused "${title}".`;
    },
  };

  const keyInput = z.object({
    text: z.string().max(5000).optional().describe("Text to type exactly as written."),
    keys: z.string().max(500).optional().describe('Key presses in SendKeys notation: "{ENTER}", "^c" (Ctrl+C), "%{F4}" (Alt+F4), "+{TAB}" (Shift+Tab).'),
  }).strict().refine((i) => Boolean(i.text) !== Boolean(i.keys), "give either text or keys");
  const keyboard: Tool<z.infer<typeof keyInput>> = {
    name: "keyboard",
    description: "Type text or press keys in the window that has focus (use focus_window first).",
    risk: "consequential",
    input: keyInput,
    async run({ text, keys }, ctx) {
      const send = text ? sendKeysLiteral(text) : keys!;
      await run(exec, `Add-Type -AssemblyName System.Windows.Forms;[System.Windows.Forms.SendKeys]::SendWait(${psQuote(send)})`, ctx.signal);
      return text ? `Typed ${text.length} characters.` : `Pressed ${keys}.`;
    },
  };

  const mouseInput = z.object({
    x: z.number().int().min(0).max(20_000),
    y: z.number().int().min(0).max(20_000),
    action: z.enum(["move", "click", "double_click", "right_click"]),
  }).strict();
  const mouse: Tool<z.infer<typeof mouseInput>> = {
    name: "mouse",
    description: "Move the mouse to screen pixel (x, y) and optionally click there.",
    risk: "consequential",
    riskFor: (i): Risk => (i.action === "move" ? "reversible" : "consequential"),
    input: mouseInput,
    async run({ x, y, action }, ctx) {
      const clicks = { move: "", click: press(2, 4), double_click: press(2, 4) + press(2, 4), right_click: press(8, 16) }[action];
      await run(exec, `${MOUSE_TYPE}[void][Impex.M]::SetCursorPos(${x},${y});${clicks}`, ctx.signal);
      return `${action} at (${x}, ${y}).`;
    },
  };

  const screenshot: Tool<z.infer<typeof none>> = {
    name: "screenshot",
    description: "Save a picture of the whole screen to a PNG file and return its path and size. IMPEX cannot look at the picture itself; use list_windows or the browser tools to read what is on screen.",
    risk: "read_only",
    input: none,
    async run(_i, ctx) {
      fs.mkdirSync(opts.shotsDir, { recursive: true });
      const file = path.join(opts.shotsDir, `screen-${now()}.png`);
      const size = await run(
        exec,
        "Add-Type -AssemblyName System.Windows.Forms,System.Drawing;$b=[System.Windows.Forms.SystemInformation]::VirtualScreen;" +
          "$bmp=New-Object System.Drawing.Bitmap $b.Width,$b.Height;$g=[System.Drawing.Graphics]::FromImage($bmp);" +
          `$g.CopyFromScreen($b.Left,$b.Top,0,0,$bmp.Size);$bmp.Save(${psQuote(file)},[System.Drawing.Imaging.ImageFormat]::Png);$g.Dispose();$bmp.Dispose();"$($b.Width)x$($b.Height)"`,
        ctx.signal,
      );
      return `Saved ${file} (${size}).`;
    },
  };

  return [runCommand, readFile, writeFile, listDir, openApp, listWindows, focusWindow, keyboard, mouse, screenshot];
}
