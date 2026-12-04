// TEMPORARY (E-53 investigation): where do PowerShell's seconds go? Same script, different environments and scripts.
import { spawnSync, spawn } from "node:child_process";
import os from "node:os";
console.log("cores", os.availableParallelism());
const e = process.env;
const minimal = { SystemRoot: e.SystemRoot ?? "C:\\Windows", PATH: e.PATH ?? "" };
const pick = (...names: string[]) => Object.fromEntries(names.filter((n) => e[n] !== undefined).map((n) => [n, e[n]!]));
const envs: Record<string, NodeJS.ProcessEnv> = {
  minimal,
  full: { ...e },
  profile: { ...minimal, ...pick("USERPROFILE", "LOCALAPPDATA", "APPDATA", "TEMP", "TMP", "HOMEDRIVE", "HOMEPATH", "USERNAME", "USERDOMAIN", "COMPUTERNAME", "ProgramData", "ALLUSERSPROFILE", "windir", "SystemDrive", "ProgramFiles", "ProgramFiles(x86)", "CommonProgramFiles", "PROCESSOR_ARCHITECTURE", "NUMBER_OF_PROCESSORS", "PATHEXT", "ComSpec", "PSModulePath") },
  local: { ...minimal, ...pick("LOCALAPPDATA") },
  temp: { ...minimal, ...pick("TEMP", "TMP") },
  userprofile: { ...minimal, ...pick("USERPROFILE", "HOMEDRIVE", "HOMEPATH") },
  psmodule: { ...minimal, ...pick("PSModulePath") },
  sys32path: { SystemRoot: minimal.SystemRoot, PATH: `${minimal.SystemRoot}\\System32;${minimal.SystemRoot}\\System32\\WindowsPowerShell\\v1.0` },
};
const SEAL = "$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security;$in=[Convert]::FromBase64String($env:IMPEX_SEAL_IN);$out=[System.Security.Cryptography.ProtectedData]::Protect($in,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser);[Console]::Out.Write([Convert]::ToBase64String($out))";
const scripts: Record<string, string> = {
  seal: SEAL,
  one: "[Console]::Out.Write('x')",
  addtype: "Add-Type -AssemblyName System.Security;[Console]::Out.Write('x')",
  reflection: "[void][Reflection.Assembly]::LoadWithPartialName('System.Security');$in=[Convert]::FromBase64String($env:IMPEX_SEAL_IN);$out=[System.Security.Cryptography.ProtectedData]::Protect($in,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser);[Console]::Out.Write([Convert]::ToBase64String($out))",
};
const args = (s: string) => ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", Buffer.from(s, "utf16le").toString("base64")];
const IN = Buffer.from("0123456789abcdef0123456789abcdef").toString("base64");
function once(envName: string, scriptName: string, exe = "powershell.exe"): string {
  const t = Date.now();
  const r = spawnSync(exe, args(scripts[scriptName]!), { env: { ...envs[envName], IMPEX_SEAL_IN: IN }, encoding: "utf8", windowsHide: true, timeout: 60_000 });
  return `${Date.now() - t}${r.status === 0 && r.stdout ? "" : `(BAD ${r.status} ${(r.error as NodeJS.ErrnoException | undefined)?.code ?? ""} ${(r.stderr ?? "").slice(0, 200)})`}`;
}
for (const s of ["one", "seal"]) for (const n of Object.keys(envs)) console.log(`ROW script=${s} env=${n}: ${once(n, s)} ${once(n, s)} ${once(n, s)}`);
for (const s of ["addtype", "reflection"]) for (const n of ["minimal", "full"]) console.log(`ROW script=${s} env=${n}: ${once(n, s)} ${once(n, s)}`);
const full32 = `${minimal.SystemRoot}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
console.log(`ROW abs-path minimal seal: ${once("minimal", "seal", full32)} ${once("minimal", "seal", full32)}`);
// in parallel: 4 at once, per environment
for (const n of ["minimal", "full", "profile"]) {
  const t = Date.now();
  const times = await Promise.all(Array.from({ length: 4 }, () => new Promise<number>((res) => { const c = spawn("powershell.exe", args(SEAL), { env: { ...envs[n], IMPEX_SEAL_IN: IN }, stdio: "ignore", windowsHide: true }); c.on("close", () => res(Date.now() - t)); })));
  console.log(`ROW parallel4 env=${n}: ${times.join(" ")}`);
}
console.log("ROW env names:", Object.keys(e).sort().join(","));
