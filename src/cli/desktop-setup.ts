// npm run setup:desktop [-- --autostart | --no-autostart]
// One-time setup of the desktop app (ADR-0018): makes sure .env has an API token and PC control switched on,
// and puts an "IMPEX" icon on the desktop. --autostart also starts IMPEX when Windows starts.
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";
import { powershell, psQuote } from "../tools/builtin/pc.ts";

const root = path.resolve(import.meta.dirname, "../..");
const envFile = path.join(root, ".env");

/** Lines to add to a .env that lacks them. Existing values are never changed. */
export function missingSettings(current: Record<string, string | undefined>, newToken: () => string): string[] {
  const lines: string[] = [];
  if (!current.IMPEX_API_TOKEN?.trim()) lines.push(`IMPEX_API_TOKEN=${newToken()}`);
  if (!current.IMPEX_PC_CONTROL?.trim()) lines.push("IMPEX_PC_CONTROL=on");
  if (!current.IMPEX_SELF_IMPROVE?.trim()) lines.push("IMPEX_SELF_IMPROVE=on");
  return lines;
}

function updateEnv(): string[] {
  const buf = fs.existsSync(envFile) ? fs.readFileSync(envFile) : Buffer.alloc(0);
  const utf16 = (buf[0] === 0xff && buf[1] === 0xfe) || (buf.length > 1 && buf[1] === 0x00);
  const text = utf16 ? buf.toString("utf16le") : buf.toString("utf8");
  const lines = missingSettings(parseEnv(text.replace(/^﻿/, "")), () => randomBytes(24).toString("base64url"));
  if (lines.length) {
    const addition = `${text.length && !text.endsWith("\n") ? "\r\n" : ""}${lines.join("\r\n")}\r\n`;
    fs.appendFileSync(envFile, utf16 ? Buffer.from(addition, "utf16le") : addition);
  }
  return lines.map((l) => l.split("=")[0]!);
}

function shortcutScript(folder: string): string {
  return (
    `$dir=[Environment]::GetFolderPath(${psQuote(folder)});$s=(New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $dir 'IMPEX.lnk'));` +
    `$s.TargetPath=${psQuote(process.execPath)};$s.Arguments=${psQuote(`"${path.join(root, "src", "cli", "app.ts")}"`)};` +
    `$s.WorkingDirectory=${psQuote(root)};$s.WindowStyle=7;$s.Description='IMPEX - You dream. IMPEX builds.';$s.Save();(Join-Path $dir 'IMPEX.lnk')`
  );
}

async function ps(script: string): Promise<string> {
  const r = await powershell(script, { signal: new AbortController().signal, timeoutMs: 30_000 });
  if (r.code !== 0) throw new Error(r.stderr.trim() || `PowerShell exit code ${r.code}`);
  return r.stdout.trim();
}

if (import.meta.main) {
  if (process.platform !== "win32") {
    console.error("The desktop app is for Windows. Elsewhere use: npm run agent");
    process.exitCode = 1;
  } else {
    const added = updateEnv();
    console.log(added.length ? `Added to .env: ${added.join(", ")}` : ".env already has what the app needs.");
    console.log(`Desktop icon: ${await ps(shortcutScript("Desktop"))}`);
    if (process.argv.includes("--autostart")) console.log(`Starts with Windows: ${await ps(shortcutScript("Startup"))}`);
    if (process.argv.includes("--no-autostart")) {
      await ps("Remove-Item (Join-Path ([Environment]::GetFolderPath('Startup')) 'IMPEX.lnk') -ErrorAction SilentlyContinue");
      console.log("IMPEX no longer starts with Windows.");
    }
    console.log("Double-click IMPEX on the desktop to open it.");
  }
}
