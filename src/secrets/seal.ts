// Sealing the vault key to this Windows account (the opt-in "remember this PC").
// Windows' own data protection (DPAPI, scope CurrentUser) encrypts the key so that only this Windows user on this
// PC can open it again. IMPEX never writes the passphrase or the key anywhere in plaintext: the bytes go to
// PowerShell through an environment variable of the child process (not the command line) and the sealed result
// comes back as base64. Only Windows has this; elsewhere there is no sealer and the option does not exist.
import { spawnSync } from "node:child_process";

export interface Sealer {
  protect(plain: Buffer): Buffer;
  unprotect(sealed: Buffer): Buffer;
  /** Looked at before the sealed file is used: a problem (in words) means it is not trusted and the passphrase is asked for. */
  check?(sealedFile: string): string | undefined;
}

// .NET calls only, no PowerShell command (cmdlet) anywhere in this script (ISSUES E-53). The child gets a minimal
// environment with no PSModulePath, and there the first cmdlet makes PowerShell search for its module: measured on a
// Windows runner, `Add-Type -AssemblyName System.Security` took 12.5 s on an idle machine and passed the 45 s limit
// with four sealers running at once, while loading the assembly through .NET takes 0.2 s in the same environment.
const SCRIPT = (op: "Protect" | "Unprotect") =>
  "$ErrorActionPreference='Stop';" +
  "[void][System.Reflection.Assembly]::Load('System.Security, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b03f5f7f11d50a3a');" +
  "$in=[Convert]::FromBase64String($env:IMPEX_SEAL_IN);" +
  `$out=[System.Security.Cryptography.ProtectedData]::${op}($in,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser);` +
  "[Console]::Out.Write([Convert]::ToBase64String($out))";

/** What `spawnSync` returns that this file uses; tests pass a stand-in. */
export type SealSpawn = (command: string, args: string[], options: { env: NodeJS.ProcessEnv; encoding: "utf8"; windowsHide: boolean; timeout: number }) => { status: number | null; stdout: string | null; error?: Error | undefined };

// PowerShell can still start slowly on a busy PC (antivirus scanning, a full test run). The 20 s that were not enough
// in audit E-34 came from the cmdlet removed above (E-53); the limit and the second try stay as a margin. A start
// that timed out did nothing yet, so it is tried once more before giving up.
export const SEAL_TIMEOUT_MS = 45_000;
const SEAL_TRIES = 2;

export function runSealer(op: "Protect" | "Unprotect", input: Buffer, spawn: SealSpawn = spawnSync as unknown as SealSpawn, timeoutMs = SEAL_TIMEOUT_MS): Buffer {
  const encoded = Buffer.from(SCRIPT(op), "utf16le").toString("base64");
  let r: ReturnType<SealSpawn> | undefined;
  for (let attempt = 1; attempt <= SEAL_TRIES; attempt++) {
    r = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded], {
      env: { SystemRoot: process.env.SystemRoot ?? "C:\\Windows", PATH: process.env.PATH ?? "", IMPEX_SEAL_IN: input.toString("base64") },
      encoding: "utf8", windowsHide: true, timeout: timeoutMs,
    });
    if ((r.error as NodeJS.ErrnoException | undefined)?.code !== "ETIMEDOUT") break;
  }
  if (!r || r.status !== 0 || !r.stdout) {
    // Why, without a byte of what PowerShell wrote (on "open" its output is the key itself).
    const code = (r?.error as NodeJS.ErrnoException | undefined)?.code;
    const why = code === "ETIMEDOUT" ? `PowerShell did not answer within ${Math.round(timeoutMs / 1000)} s, ${SEAL_TRIES} times` : code ? `PowerShell did not start: ${code}` : r && r.status !== 0 ? `PowerShell ended with code ${r.status}` : "PowerShell returned nothing";
    throw new Error(`Windows could not ${op === "Protect" ? "seal" : "open"} the vault key for this account (${why}).`);
  }
  return Buffer.from(r.stdout.trim(), "base64");
}

/** The Windows account-bound sealer, or undefined on any other system. */
export function windowsSealer(platform: NodeJS.Platform = process.platform): Sealer | undefined {
  if (platform !== "win32") return undefined;
  return { protect: (plain) => runSealer("Protect", plain), unprotect: (sealed) => runSealer("Unprotect", sealed) };
}

// ---------- the always-on server: a key file only the service account can read ----------
// The server (Linux) has no account-bound sealer, and it has to come back after a restart with nobody to type a
// passphrase (Brevo, Gmail, scheduled work while the PC is off). So, when the server's own .env says
// IMPEX_VAULT_REMEMBER=file AND a person has run the one-time "remember" there, the vault key sits in
// data/vault.json.sealed: mode 0600, owned by the account IMPEX runs as, and never synced (only vault.json travels),
// never in git, never inside vault.json. Trade-off, stated plainly: anyone who gets into that account on the server
// can read the connector keys. A file with looser rights, or another owner, is refused.
import fs from "node:fs";

const FILE_TAG = Buffer.from("FILEKEY1:");

export function serverKeySealer(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, uid: number | undefined = process.getuid?.()): Sealer | undefined {
  if (platform === "win32" || env.IMPEX_VAULT_REMEMBER?.trim().toLowerCase() !== "file") return undefined;
  return {
    protect: (plain) => Buffer.concat([FILE_TAG, plain]),
    unprotect(sealed) {
      if (!sealed.subarray(0, FILE_TAG.length).equals(FILE_TAG)) throw new Error("This is not a server key file.");
      return sealed.subarray(FILE_TAG.length);
    },
    check(file) {
      try {
        const st = fs.statSync(file);
        // The host, not the platform argument: mode bits mean something only on a POSIX file system (Windows reports
        // 0o666 even after chmod 600), and the tests build a Linux sealer on Windows too. (ISSUES E-13, rejected.)
        if (process.platform !== "win32" && st.mode & 0o077) return `${file} can be read by other accounts (mode ${(st.mode & 0o777).toString(8)}); it must be 600. Run /vault forget, then /vault remember again.`;
        if (uid !== undefined && st.uid !== uid) return `${file} belongs to another account than the one IMPEX runs as.`;
        return undefined;
      } catch (e) {
        return e instanceof Error ? e.message : String(e);
      }
    },
  };
}
