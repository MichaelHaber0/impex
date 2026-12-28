// IMPEX for the Microsoft Store from end to end (ADR-0460), on a throwaway Windows (CI): the package is signed with a certificate made up here,
// as the Store signs it with its own, then installed, opened, updated and removed by Windows. Real Node, Electron and IMPEX; no model is asked.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { build, identityNow, sdk } from "./build-store-app.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
if (process.platform !== "win32" || !process.env.CI) {
  console.error("This installs and removes IMPEX for real and trusts a test certificate: it runs on Windows in CI only.");
  process.exit(2);
}
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "impex-store-app-"));
const ps = (script: string) => execFileSync("powershell", ["-NoProfile", "-Command", `$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue';${script}`], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], env: { ...process.env, PSModulePath: undefined } }).trim();
const local = process.env.LOCALAPPDATA!;
const home = path.join(local, "IMPEX-Store");
const alias = path.join(local, "Microsoft", "WindowsApps", "impex.exe");
const id = identityNow();

let step = "";
let steps = 0;
function is(ok: unknown, what: string): void { if (!ok) throw new Error(`${step}: ${what}`); }
async function check(name: string, act: () => Promise<void> | void): Promise<void> {
  step = name;
  const t = Date.now();
  await act();
  steps++;
  console.log(`ok  ${name} (${Math.round((Date.now() - t) / 1000)} s)`);
}
/** Runs the launcher by the place Windows gives it, to its end. */
const run = (args: string[], ms = 60_000) => new Promise<number>((resolve, reject) => {
  const p = spawn(alias, args, { stdio: "ignore" });
  const late = setTimeout(() => { p.kill(); reject(new Error(`${step}: impex.exe ${args.join(" ")} did not end`)); }, ms);
  p.once("error", reject);
  p.once("exit", (code) => { clearTimeout(late); resolve(code ?? -1); });
});
const installed = () => JSON.parse(ps(`$p=Get-AppxPackage -Name '${id.identity}'; if($p){[pscustomobject]@{version="$($p.Version)";folder=$p.InstallLocation;family=$p.PackageFamilyName;status="$($p.Status)"}|ConvertTo-Json}else{'null'}`)) as { version: string; folder: string; family: string; status: string } | null;
const processes = () => ps("Get-Process | Where-Object { $_.Path -like '*\\WindowsApps\\*\\app\\*' -or $_.Path -like '*\\LocalCache\\runtime-*' } | ForEach-Object { $_.ProcessName }").split(/\s+/).filter(Boolean);
const port = () => Number(/^IMPEX_API_PORT=(\d+)/m.exec(fs.readFileSync(path.join(home, ".env"), "utf8"))?.[1]);
const get = async (route: string) => { const r = await fetch(`http://127.0.0.1:${port()}${route}`, { signal: AbortSignal.timeout(3000) }); is(r.ok, `${route} answers ${r.status}`); return r.text(); };
async function isUp(): Promise<void> {
  for (const until = Date.now() + 3 * 60_000; ; await sleep(1000)) {
    try { await get("/health"); break; } catch (e) { if (Date.now() > until) throw new Error(`${step}: IMPEX does not answer (${String(e)})`); }
  }
  const all = processes();
  is(all.includes("electron") && all.includes("node"), `the window and IMPEX run: ${all.join(", ")}`);
}
const end = async () => { is((await run(["--end"])) === 0, "--end"); is(processes().length === 0, `everything ended: ${processes().join(", ")}`); };
/** Runs this as IMPEX: in the Node of the package, with the PATH that the launcher gives it. What it leaves in `out` comes back. */
const inside = async (script: string) => {
  const { folder, family } = installed()!, runtime = path.join(local, "Packages", family, "LocalCache");
  const tools = fs.readdirSync(runtime).find((d) => /^runtime-[\d.]+$/.test(d));
  is(tools, `Node is where every program may start it: ${fs.readdirSync(runtime).join(", ")}`);
  const answer = path.join(temp, "answer.json"), file = path.join(temp, "inside.cjs");
  fs.rmSync(answer, { force: true });
  fs.writeFileSync(file, `const { execFileSync, execSync } = require("node:child_process"), fs = require("node:fs"), out = {}, app = ${JSON.stringify(path.join(folder, "app"))};
process.env.PATH = ${JSON.stringify(path.join(runtime, tools!))} + ";" + process.env.PATH;
const t = (name, act) => { try { out[name] = String(act()).trim(); } catch (e) { out[name] = "FAILED " + e.message + String(e.stderr ?? ""); } };
${script}
fs.writeFileSync(${JSON.stringify(`${answer}.part`)}, JSON.stringify(out)); fs.renameSync(${JSON.stringify(`${answer}.part`)}, ${JSON.stringify(answer)});`);
  ps(`Invoke-CommandInDesktopPackage -PackageFamilyName '${family}' -AppId IMPEX -Command '${path.join(folder, "app", "runtime", "node.exe")}' -Args '"${file}"'`);
  for (let i = 0; i < 180 && !fs.existsSync(answer); i++) await sleep(500);
  is(fs.existsSync(answer), "nothing came back");
  return JSON.parse(fs.readFileSync(answer, "utf8")) as Record<string, string>;
};
const pictures = path.join(ROOT, "dist", "store-app-pictures");
function picture(name: string): void {
  fs.mkdirSync(pictures, { recursive: true });
  ps(`Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[Windows.Forms.Screen]::PrimaryScreen.Bounds; $p=New-Object Drawing.Bitmap $b.Width,$b.Height; [Drawing.Graphics]::FromImage($p).CopyFromScreen(0,0,0,0,$p.Size); $p.Save('${path.join(pictures, `${name}.png`)}')`);
}

const pfx = path.join(temp, "test.pfx");
function release(version: string, edit?: (app: string) => void): string {
  const file = build({ version, out: path.join(temp, version), ...(edit ? { edit } : {}) });
  execFileSync(sdk("signtool.exe"), ["sign", "/fd", "SHA256", "/f", pfx, "/p", "test", file], { stdio: ["ignore", "ignore", "inherit"] });
  return file;
}
const mine = path.join(home, "data", "mine.json"), work = path.join(home, "workspace", "work.txt");
const kept = () => fs.readFileSync(mine, "utf8") === "my notes" && fs.readFileSync(work, "utf8") === "my work";

try {
  let one = "";
  await check("the package is built and signed", () => {
    ps(`$c=New-SelfSignedCertificate -Type Custom -Subject '${id.publisher}' -KeyUsage DigitalSignature -CertStoreLocation Cert:\\CurrentUser\\My -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.3','2.5.29.19={text}');` +
      `$w=ConvertTo-SecureString test -AsPlainText -Force; Export-PfxCertificate -Cert $c -FilePath '${pfx}' -Password $w | Out-Null; Import-PfxCertificate -FilePath '${pfx}' -Password $w -CertStoreLocation Cert:\\LocalMachine\\TrustedPeople | Out-Null`);
    one = release("1.0.1");
    console.log(`    ${(fs.statSync(one).size / 1e6).toFixed(1)} MB`);
  });
  await check("Windows installs it", () => {
    ps(`Add-AppxPackage -Path '${one}'`);
    const it = installed();
    is(it?.version === "1.0.1.0" && it.status === "Ok", JSON.stringify(it));
    is(!fs.existsSync(home), "it has written nothing before it was opened");
  });
  await check("the first start says what it is and asks for a name", async () => {
    ps(`Start-Process 'shell:AppsFolder\\${installed()!.family}!IMPEX'`); // as from the Start menu
    await sleep(6000);
    picture("1-welcome");
    is(!fs.existsSync(path.join(home, ".env")), "it waits for a yes");
    ps("Get-Process IMPEX | Stop-Process -Force");
    await sleep(1000);
    is((await run(["--hidden"])) === 1 && !fs.existsSync(home) && processes().length === 0, "at sign-in, before that yes, it does nothing");
  });
  await check("opens, with settings of its own", async () => {
    is((await run(["--quiet", "--name", "Anna <b>O'Neil</b>"])) === 0, "the launcher ended well");
    await isUp();
    const env = fs.readFileSync(path.join(home, ".env"), "utf8");
    is(port() >= 7760 && port() < 7800, `a port that no other IMPEX takes: ${port()}`);
    is(fs.existsSync(path.join(home, "window")) && !fs.existsSync(path.join(process.env.APPDATA!, "IMPEX-Store")), "the window keeps its files there too");
    is(/IMPEX_OWNER_NAME="Anna b O'Neil b"/.test(env) && /IMPEX_API_TOKEN=\S{20,}/.test(env), "settings of its own");
    const page = await get("/app.js");
    is(page.includes("Good morning, Anna b O") && !page.includes("Michael") && !(await get("/siri")).includes("duckdns"), "it greets the person who installed it, and names no server of the owner");
    is(fs.existsSync(path.join(home, "data")), "its data lies in the person's folder");
    is((await run([])) === 0, "the icon brings the window forward");
    await sleep(8000);
    picture("2-window");
    const log = () => fs.readFileSync(path.join(home, "data", "log.jsonl"), "utf8");
    for (const until = Date.now() + 120_000; !log().includes('"mcp_connected"') && !log().includes('"mcp_failed"'); await sleep(1000)) is(Date.now() < until, "the list of tool servers is found");
    is(log().includes('"mcp_connected"'), "the browser tools started");
  });
  await check("what IMPEX starts works, and what it writes for the person is really there", async () => {
    const got = await inside(`t("node", () => execSync("node -p 6*7"));
t("npx", () => execSync("npx --version"));
t("deep", () => execFileSync("powershell", ["-NoProfile", "-Command", "cmd /c node -p 6*7"]));
t("dive", () => execFileSync("powershell", ["-NoProfile", "-Command", "[IO.File]::ReadAllText('" + app + "\\\\src\\\\dive\\\\windows\\\\Hands.cs').Length"]));
t("file", () => execSync('echo real> "%APPDATA%\\\\impex-probe.txt"'));
t("registry", () => execSync("reg add HKCU\\\\Software\\\\ImpexProbe /v a /d real /f"));
t("write", () => { try { fs.writeFileSync(app + "/x.txt", "x"); return "written"; } catch (e) { return e.code; } });`);
    console.log(`    ${JSON.stringify(got)}`);
    is(got.node === "42" && got.deep === "42" && /^\d+\./.test(got.npx!), "Node and npx run from the programs that IMPEX starts");
    is(Number(got.dive) > 10_000, "Windows' PowerShell can read the hands of IMPEX Dive");
    is(got.write !== "written", "IMPEX's own program cannot be changed");
    is(fs.existsSync(path.join(process.env.APPDATA!, "impex-probe.txt")), "a file in AppData is there for other programs");
    is(ps("(Get-ItemProperty HKCU:\\Software\\ImpexProbe).a") === "real", "so is an entry in the registry");
    ps("Remove-Item HKCU:\\Software\\ImpexProbe; Remove-Item $env:APPDATA\\impex-probe.txt");
  });
  fs.mkdirSync(path.dirname(work), { recursive: true });
  fs.writeFileSync(mine, "my notes");
  fs.writeFileSync(work, "my work");
  await check("it ends, and opens without a window", async () => {
    // As "Quit IMPEX" does it: the launcher in the package, started by the app. Its address outside can be switched off in Windows' settings.
    const { folder, family } = installed()!;
    ps(`Invoke-CommandInDesktopPackage -PackageFamilyName '${family}' -AppId IMPEX -Command '${path.join(folder, "IMPEX.exe")}' -Args '--end'`);
    for (const until = Date.now() + 60_000; processes().length; await sleep(1000)) is(Date.now() < until, `everything ended: ${processes().join(", ")}`);
    is((await run(["--hidden"])) === 0, "the launcher ended well");
    await isUp();
  });
  await check("a new version keeps everything", async () => {
    const two = release("1.0.2", (a) => fs.writeFileSync(path.join(a, "src", "added.txt"), "new"));
    ps(`Add-AppxPackage -Path '${two}' -ForceApplicationShutdown`);
    const it = installed()!;
    is(it.version === "1.0.2.0" && fs.existsSync(path.join(it.folder, "app", "src", "added.txt")), JSON.stringify(it));
    is((await run([])) === 0, "the launcher ended well");
    await isUp();
    is(kept() && /Anna/.test(fs.readFileSync(path.join(home, ".env"), "utf8")), "settings and files as they were");
  });
  await check("a person can log in, and Windows seals the login", () => {
    execFileSync(process.execPath, [path.join(ROOT, "scripts", "check-pc-login.ts"), "--store"], { stdio: "inherit", timeout: 12 * 60_000 });
  });
  await check("Windows removes it; the person's files stay", async () => {
    ps(`Get-AppxPackage -Name '${id.identity}' | Remove-AppxPackage`);
    is(installed() === null && processes().length === 0 && !fs.existsSync(alias), "the program is gone");
    is(ps("$r='HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'; (Get-Item $r).Property | Where-Object { (Get-ItemProperty $r).$_ -match 'impex' }") === "", "nothing starts with Windows");
    is(kept(), "chats, settings and files are there");
  });
  console.log(`${steps} steps passed`);
} catch (e) {
  console.error(`FAILED ${e instanceof Error ? e.stack : String(e)}`);
  try { picture("failed"); } catch { /* no screen */ }
  for (const f of [path.join(home, "window", "impex-output.log"), path.join(home, "data", "log.jsonl")]) if (fs.existsSync(f)) console.error(`--- ${f}\n${fs.readFileSync(f, "utf8").slice(-5000)}`);
  process.exitCode = 1;
}
process.exit();
