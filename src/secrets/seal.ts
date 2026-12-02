// Sealing the vault key to this Windows account (the opt-in "remember this PC").
// Windows' own data protection (DPAPI, scope CurrentUser) encrypts the key so that only this Windows user on this
// PC can open it again. IMPEX never writes the passphrase or the key anywhere in plaintext: the bytes go to
// PowerShell through an environment variable of the child process (not the command line) and the sealed result
// comes back as base64. Only Windows has this; elsewhere there is no sealer and the option does not exist.
import { spawnSync } from "node:child_process";

export interface Sealer {
  protect(plain: Buffer): Buffer;
  unprotect(sealed: Buffer): Buffer;
}

const SCRIPT = (op: "Protect" | "Unprotect") =>
  "$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security;" +
  "$in=[Convert]::FromBase64String($env:IMPEX_SEAL_IN);" +
  `$out=[System.Security.Cryptography.ProtectedData]::${op}($in,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser);` +
  "[Console]::Out.Write([Convert]::ToBase64String($out))";

function run(op: "Protect" | "Unprotect", input: Buffer): Buffer {
  const encoded = Buffer.from(SCRIPT(op), "utf16le").toString("base64");
  const r = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded], {
    env: { SystemRoot: process.env.SystemRoot ?? "C:\\Windows", PATH: process.env.PATH ?? "", IMPEX_SEAL_IN: input.toString("base64") },
    encoding: "utf8", windowsHide: true, timeout: 20_000,
  });
  if (r.status !== 0 || !r.stdout) throw new Error(`Windows could not ${op === "Protect" ? "seal" : "open"} the vault key for this account.`);
  return Buffer.from(r.stdout.trim(), "base64");
}

/** The Windows account-bound sealer, or undefined on any other system. */
export function windowsSealer(platform: NodeJS.Platform = process.platform): Sealer | undefined {
  if (platform !== "win32") return undefined;
  return { protect: (plain) => run("Protect", plain), unprotect: (sealed) => run("Unprotect", sealed) };
}
