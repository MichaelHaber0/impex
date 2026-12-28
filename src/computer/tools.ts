// The tools for IMPEX's own computer (ADR-0469). They exist only while it is connected (src/app.ts). A web page there is worked with the usual
// web_go, web_read and web_act; these are for everything else on it. What stands on its screen, in its files and in a command's output counts
// as somebody else's text without exception: it lives on the open internet, and nobody but IMPEX looks after it.
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { realish } from "../shared/realpath.ts";
import { inWorkspace } from "../tools/builtin/data.ts";
import type { Tool, ToolContext, ToolOutput } from "../tools/registry.ts";
import { freeName, MAX_FILE, type OwnComputer } from "./own.ts";

export const COMPUTER_GROUP = "computer";
export const COMPUTER_DESCRIPTION = "IMPEX's own Linux computer in the cloud, always on, also when his PC is off: commands, installing programs, files, programs with windows. Not Michael's PC";

export const COMPUTER_TOOLS = ["computer_run", "computer_files", "computer_screen", "computer_state"];

const MAX_TEXT = 30_000;
const clip = (s: string) => (s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT / 2)}\n[... ${s.length - MAX_TEXT} characters left out: write long output to a file there and read parts of it ...]\n${s.slice(-MAX_TEXT / 2)}` : s);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function computerTools(o: { computer: OwnComputer; workspace: string; canSee: () => boolean }): Tool<any>[] {
  const { computer } = o;
  const runInput = z.object({
    command: z.string().min(1).max(8000).describe("A bash command or script."),
    cwd: z.string().max(500).optional().describe("Folder there; default its home folder."),
    timeout_s: z.number().int().min(1).max(1800).optional().describe("Default 120."),
  }).strict();
  const run: Tool<z.infer<typeof runInput>> = {
    name: "computer_run",
    description: "Run a bash command on IMPEX's own Linux computer in the cloud and return its output and exit code. It is Debian with Python, Node, git, ffmpeg, LibreOffice and build tools; `sudo apt-get install -y ...`, pip (in a venv) and npm install more, and files stay between calls. It has none of Michael's files or sign-ins, and sends no mail. Its 3 GB of memory and 2 slow cores are shared with his models.",
    risk: "consequential",
    untrustedOutput: true,
    group: COMPUTER_GROUP,
    timeoutMs: 1_860_000,
    input: runInput,
    async run({ command, cwd, timeout_s }, ctx) {
      const r = await computer.run(command, { cwd, timeoutMs: (timeout_s ?? 120) * 1000, signal: ctx.signal });
      if (r.stopped) throw new Error([`The command was ${r.stopped}.`, clip(r.stdout.trim()), clip(r.stderr.trim())].filter(Boolean).join("\n"));
      return { text: [`exit code ${r.code}`, clip(r.stdout.trim()), r.stderr.trim() && `stderr:\n${clip(r.stderr.trim())}`].filter(Boolean).join("\n"), failed: r.code !== 0 };
    },
  };

  const filesInput = z.object({
    action: z.enum(["list", "read", "write", "send", "bring"]).describe("list a folder there, read or write a text file there, send a file of IMPEX's workspace there, bring one from there into the workspace."),
    path: z.string().min(1).max(500).describe("The file or folder on that computer, like ~/report.docx."),
    content: z.string().max(500_000).optional().describe("For write: the whole text."),
    file: z.string().min(1).max(500).optional().describe("For send: the file in IMPEX's workspace."),
  }).strict();
  const files: Tool<z.infer<typeof filesInput>> = {
    name: "computer_files",
    description: "Files on IMPEX's own computer in the cloud: list, read, write, send one there from IMPEX's workspace, or bring one into the workspace (needed before it can be delivered to Michael).",
    risk: "reversible",
    riskFor: (i) => (i.action === "list" || i.action === "read" ? "read_only" : "reversible"),
    untrustedOutput: true,
    group: COMPUTER_GROUP,
    timeoutMs: 660_000,
    input: filesInput,
    async run(i, ctx) {
      if (i.action === "write") {
        if (i.content === undefined) throw new Error("write needs content.");
        const r = await computer.write(i.path, i.content, ctx.signal);
        return `Wrote ${r.path} (${r.bytes} bytes) on IMPEX's own computer.`;
      }
      if (i.action === "send") {
        if (!i.file) throw new Error("send needs file, a file in IMPEX's workspace.");
        const root = realish(path.resolve(o.workspace)), file = realish(inWorkspace(o.workspace, i.file));
        if (!file.startsWith(root + path.sep)) throw new Error("Only files in IMPEX's workspace can be sent there. Copy it into the workspace first.");
        if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) throw new Error(`No file ${i.file} in IMPEX's workspace.`);
        const r = await computer.write(i.path, await fs.openAsBlob(file), ctx.signal);
        return `Sent ${i.file} to ${r.path} (${r.bytes} bytes) on IMPEX's own computer.`;
      }
      const got = await computer.read(i.path, { signal: ctx.signal, max: i.action === "read" ? 2_000_000 : MAX_FILE });
      if (!Buffer.isBuffer(got)) {
        if (i.action === "bring") throw new Error(`${got.folder} is a folder. Pack it first with computer_run (zip -r), then bring the zip.`);
        return `${got.folder}:\n${got.entries.map((e) => (e.folder ? `${e.name}/` : `${e.name} ${e.bytes} bytes`)).join("\n") || "(empty)"}`;
      }
      if (i.action === "list") return `${i.path} is a file of ${got.length} bytes.`;
      if (i.action === "read") {
        if (got.includes(0)) throw new Error(`${i.path} is not a text file (${got.length} bytes). Bring it into the workspace, or turn it into text there with computer_run.`);
        return clip(got.toString("utf8"));
      }
      // "downloads" is where others' text lands: what is read from there later counts as that (trust.ts).
      const dir = path.join(path.resolve(o.workspace), "downloads");
      fs.mkdirSync(dir, { recursive: true });
      const file = freeName(dir, path.posix.basename(i.path));
      fs.writeFileSync(file, got, { flag: "wx" });
      return `Brought ${i.path} to ${file} (${got.length} bytes).`;
    },
  };

  const point = z.number().int().min(0).max(4000).optional();
  const screenInput = z.object({
    action: z.enum(["look", "open", "click", "double_click", "right_click", "drag", "scroll", "type", "key", "focus", "close"]).default("look"),
    text: z.string().min(1).max(5000).optional().describe("open: the program (mousepad, libreoffice, pcmanfm, ...); type: the text; key: like Return or ctrl+s; focus, close: part of the window's title; scroll: up or down."),
    file: z.string().min(1).max(500).optional().describe("open: a file there to open, alone or with the program."),
    x: point, y: point, to_x: point, to_y: point,
  }).strict();
  const screen: Tool<z.infer<typeof screenInput>> = {
    name: "computer_screen",
    description: "The screen of IMPEX's own computer in the cloud, for programs that have only windows: look, open a program or file, click at x,y, type, press keys, scroll, drag. Each answer lists the windows and the words on the screen with the place to click. Prefer computer_run where a command can do it, and web_go for web pages.",
    risk: "reversible",
    riskFor: (i) => (i.action === "look" ? "read_only" : "reversible"),
    untrustedOutput: true,
    group: COMPUTER_GROUP,
    timeoutMs: 260_000,
    input: screenInput,
    async run({ action, text, file, x, y, to_x, to_y }, ctx: ToolContext): Promise<ToolOutput> {
      if (action !== "look") await computer.act({ action, text, file, x, y, toX: to_x, toY: to_y }, ctx.signal);
      const s = await computer.look(ctx.signal), see = o.canSee();
      const lines = [
        ...(action === "look" ? [] : [`Done: ${action}.`]),
        `Screen ${s.width} x ${s.height}. Windows: ${s.windows.map((w) => `"${w.title}" (${w.program}${w.front ? ", in front" : w.hidden ? ", minimized" : ""})`).join(", ") || "none open"}.`,
        s.words.length ? `Words on it, with their place:\n${s.words.map((w) => `${w.x},${w.y} ${w.text}`).join("\n")}` : "No words on it.",
      ];
      return { text: clip(lines.join("\n")), ...(see ? { images: [{ mediaType: "image/png", data: s.png }] } : {}) };
    },
  };

  const resetInput = z.object({ action: z.enum(["status", "start_fresh"]).describe("start_fresh deletes everything on it and gives a new one.") }).strict();
  const state: Tool<z.infer<typeof resetInput>> = {
    name: "computer_state",
    description: "How IMPEX's own computer in the cloud is doing (memory, disk, open windows), or start_fresh: delete all that is on it and begin with a new one, about a minute.",
    risk: "consequential",
    riskFor: (i) => (i.action === "status" ? "read_only" : "consequential"),
    untrustedOutput: true, // the titles of its windows
    noReplay: true,
    group: COMPUTER_GROUP,
    timeoutMs: 300_000,
    input: resetInput,
    async run({ action }, ctx) {
      if (action === "start_fresh") {
        await computer.fresh(ctx.signal);
        for (let t = 0; ; t++) {
          await new Promise((r) => setTimeout(r, 5_000));
          ctx.signal.throwIfAborted();
          try { await computer.status(ctx.signal); return "IMPEX's own computer is new: everything that was on it is gone."; } catch (e) { if (t >= 40) throw new Error(`It was reset, but does not answer yet: ${(e as Error).message}`); }
        }
      }
      const s = await computer.status(ctx.signal);
      return `IMPEX's own computer runs: ${s.system}, ${s.cores} cores, ${s.memoryUsedMB} of ${s.memoryMB} MB of memory in use, ${s.diskFreeGB} GB of disk free, home folder ${s.home}. Open windows: ${s.windows.join(", ") || "none"}.`;
    },
  };
  return [run, files, screen, state];
}
