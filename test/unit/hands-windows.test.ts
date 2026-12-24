// ADR-0408 on a real Windows: the look before a key press compiles there, knows IMPEX's window by its mark or its program, and
// leaves a window of Michael's alone that is only called IMPEX. Two small windows of its own; nothing is typed anywhere.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import { test } from "node:test";
import { OWN_MARK } from "../../src/shared/own-window.ts";
import { lookFirst } from "../../src/tools/builtin/hands.ts";
import { powershell, powershellArgs, psQuote } from "../../src/tools/builtin/pc.ts";

test("the look knows IMPEX's own window", { skip: process.platform !== "win32" && "Windows only", timeout: 110_000 }, async (t) => {
  const show = `Add-Type -AssemblyName System.Windows.Forms;$all=@(${[`IMPEX${OWN_MARK}`, "IMPEX notes - Editor"].map(psQuote).join(",")})|ForEach-Object{$f=New-Object System.Windows.Forms.Form;$f.Text=$_;$f.ShowInTaskbar=$false;$f.Show();$f};` +
    "[System.Windows.Forms.Application]::DoEvents();[Console]::Out.WriteLine(($all|ForEach-Object{$_.Handle.ToInt64()}) -join ' ');[Console]::Out.Flush();for($i=0;$i -lt 900;$i++){[System.Windows.Forms.Application]::DoEvents();Start-Sleep -Milliseconds 100}";
  const windows = spawn("powershell.exe", powershellArgs(show), { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
  t.after(() => windows.kill());
  const [marked, his] = await new Promise<string[]>((resolve, reject) => {
    let out = "";
    windows.stdout.on("data", (c: Buffer) => { out += c.toString("utf8"); const m = /(\d+) (\d+)\r?\n/.exec(out); if (m) resolve([m[1]!, m[2]!]); });
    windows.on("close", () => reject(new Error(`the windows did not open: ${out}`)));
  });
  const look = async (handle: string, root?: string) => {
    const r = await powershell(`${lookFirst(root)}LookWindow ([IntPtr][long]${handle});'free'`, { signal: new AbortController().signal, timeoutMs: 60_000 });
    assert.ok(r.code === 0 || r.code === 3, r.stderr);
    return r.code === 0 ? r.stdout.trim() : r.stderr;
  };
  assert.match(await look(marked!), /^IMPEX's own window is there\. Nothing was pressed\./);
  assert.equal(await look(his!), "free");
  assert.equal(await look("0"), "free");
  // By its program: PowerShell shows these windows, so a folder PowerShell lies in stands for IMPEX's.
  const home = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0");
  const inHome = lookFirst().replace("[string[]]@()", `[string[]]@(${psQuote(home + path.sep)})`);
  const r = await powershell(`${inHome}LookWindow ([IntPtr][long]${his});'free'`, { signal: new AbortController().signal, timeoutMs: 60_000 });
  assert.equal(r.code, 3, r.stderr || r.stdout);
});
