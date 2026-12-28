// The login in the installed Windows or Mac app (ADR-0412, ADR-0424, ADR-0445), or with --store in the one from the Microsoft Store (ADR-0460), as a person does it: the card at the first start, "Not now", an account made,
// kept by Windows through a restart, logged out and in, deleted. For a fresh computer that is thrown away afterwards (GitHub's), never the owner's:
// it asks the live service and deletes its test account. Run with a Node outside the installation: `IMPEX.exe --end` stops every program inside it.
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { homeOf, installedAt } from "../src/setup/installed.ts";

const MAC = process.platform === "darwin";
if ((process.platform !== "win32" && !MAC) || !process.env.GITHUB_ACTIONS) throw new Error("Only for GitHub's computers: it uses the installed app and its data.");
const there = MAC ? path.join(os.homedir(), "Library", "IMPEX") : path.join(process.env.LOCALAPPDATA!, "Programs", "IMPEX"), app = path.join(there, "app");
/** The app from the Microsoft Store: Windows knows where it lies, and its files are not beside its code. */
const store = process.argv.includes("--store") ? powershell("$p=Get-AppxPackage -Name '*IMPEX*'; [pscustomobject]@{folder=$p.InstallLocation;family=$p.PackageFamilyName}|ConvertTo-Json") as { folder: string; family: string } : undefined;
const home = store ? homeOf(path.join(store.folder, "app")) : app, data = path.join(home, "data");
const launcher = store ? installedAt(path.join(store.folder, "app"))!.launcher : path.join(there, MAC ? "IMPEX" : "IMPEX.exe");
function powershell(script: string): unknown {
  const said = execFileSync("powershell", ["-NoProfile", "-Command", `$ProgressPreference='SilentlyContinue';${script}`], { encoding: "utf8", env: { ...process.env, PSModulePath: undefined } }).trim();
  return said ? JSON.parse(said) : undefined;
}
const PORT = 9555, name = "impex-check-" + randomBytes(5).toString("hex"), password = randomBytes(15).toString("base64url");
// PORT: not 9333 to 9336, where IMPEX's own browser listens (src/browser/internal.ts): it would answer in the window's place.
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const say = (line: string) => console.log("ok  ", line);

/** Where IMPEX listens: the Store app never has 7700. */
const port = () => { try { return /^IMPEX_API_PORT=(\d+)/m.exec(fs.readFileSync(path.join(home, ".env"), "utf8"))?.[1] ?? "7700"; } catch { return "7700"; } };
/** What the window's page answers; undefined while there is no page. */
async function page(code: string): Promise<unknown> {
  const list = await fetch(`http://127.0.0.1:${PORT}/json/list`).then((r) => r.json(), () => []) as { type: string; url: string; webSocketDebuggerUrl: string }[];
  const it = list.find((t) => t.type === "page" && new RegExp(`^http://(127\\.0\\.0\\.1|localhost):${port()}/`).test(t.url));
  if (!it) return undefined;
  const socket = new WebSocket(it.webSocketDebuggerUrl);
  try {
    return await new Promise((resolve, reject) => {
      const late = setTimeout(() => reject(new Error("the page does not answer: " + code)), 20_000);
      socket.onerror = () => reject(new Error("no connection to the page"));
      socket.onopen = () => socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression: code, returnByValue: true, awaitPromise: true, userGesture: true } }));
      socket.onmessage = (m) => {
        const { result } = JSON.parse(String(m.data)) as { result: { result: { value?: unknown }; exceptionDetails?: { exception?: { description?: string } } } };
        clearTimeout(late);
        if (result.exceptionDetails) reject(new Error(result.exceptionDetails.exception?.description ?? "error in the page")); else resolve(result.result.value);
      };
    });
  } finally { socket.close(); }
}
async function until(what: string, code: string, seconds = 60): Promise<unknown> {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(500)) {
    const value = await page(code).catch(() => undefined);
    if (value) return value;
  }
  throw new Error(`${what}: not within ${seconds} s. The page shows: ${await page("(document.querySelector('dialog.account')||document.body).innerText.slice(0,400)").catch(String)}`);
}
const press = (label: string, inside = "dialog.account") => until(`the button "${label}"`,
  `(()=>{const b=[...document.querySelectorAll(${JSON.stringify(inside + " button")})].find(x=>x.textContent.trim()===${JSON.stringify(label)}&&!x.disabled);if(!b)return false;b.click();return true})()`);
const fill = (values: string[]) => until("the fields", `(()=>{const v=${JSON.stringify(values)},f=[...document.querySelectorAll("dialog.account input")];if(f.length!==v.length)return false;f.forEach((x,i)=>{x.value=v[i]});return true})()`);
/** What IMPEX has on the disk about the account: an end at once loses what is still on its way. */
async function saved(what: string): Promise<void> {
  const file = path.join(data, "account.json");
  for (const end = Date.now() + 15_000; Date.now() < end; await wait(100)) {
    try { if ((JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>)[what]) return; } catch { /* not there yet, or being written */ }
  }
  throw new Error(`"${what}" was not saved within 15 s`);
}
const closed = "!document.querySelector('dialog.account')";
const nav = "document.querySelector('#account-nav:not([hidden])')";

/** `--end` only asks an open window to end. Until that one lets go of PORT, the next window gets none and nobody can look into it (E-2402). */
async function end(): Promise<void> {
  execFileSync(launcher, ["--end", "--quiet"], { timeout: 60_000 });
  for (const late = Date.now() + 40_000; await fetch(`http://127.0.0.1:${PORT}/json/version`).then(() => true, () => false); await wait(200)) {
    if (Date.now() > late) throw new Error("the window did not end within 40 s");
  }
}
async function start(): Promise<void> {
  if (MAC) execFileSync("/usr/bin/open", ["-n", "-a", "/Applications/IMPEX.app", "--args", `--remote-debugging-port=${PORT}`]);
  else startOnWindows();
  await until("the window", `!!${nav}`, 180);
}
function startOnWindows(): void {
  if (store) {
    const code = path.join(store.folder, "app");
    powershell(`Invoke-CommandInDesktopPackage -PackageFamilyName '${store.family}' -AppId IMPEX -Command '${path.join(code, "node_modules", "electron", "dist", "electron.exe")}' -Args '--remote-debugging-port=${PORT} "${path.join(code, "src", "desktop", "electron")}" "--node=${path.join(code, "runtime", "node.exe")}"'`);
    return;
  }
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: path.join(app, "runtime") + ";" + process.env.PATH };
  for (const n of ["NODE_OPTIONS", "ELECTRON_RUN_AS_NODE", "IMPEX_STARTED_BY"]) delete env[n];
  spawn(path.join(app, "node_modules", "electron", "dist", "electron.exe"), [`--remote-debugging-port=${PORT}`, path.join(app, "src", "desktop", "electron"), `--node=${path.join(app, "runtime", "node.exe")}`], { cwd: app, env, stdio: "ignore", detached: true }).unref();
}
async function restart(): Promise<void> { await end(); await wait(3000); await start(); }
const settings = async (label: string) => { await page(`${nav}.click()`); await press(label, ".account-row"); };
async function remove(): Promise<void> { await settings("Delete account"); await fill([password]); await press("Delete the account"); await until("the account is deleted", `${closed} && ${nav}.innerText.includes("Log in")`); }

let made = false;
try {
  await restart();
  await until("the card at the first start", "[...document.querySelectorAll('dialog.account button')].some(b=>b.textContent==='Not now')");
  say("the first start shows the login card, with \"Not now\"");
  await press("Not now");
  await until("the card is closed", closed);
  await saved("later"); // the page closes the card first and tells IMPEX then; --end stops IMPEX at once
  await restart();
  await wait(5000);
  if (!await page(closed)) throw new Error("the card came back after \"Not now\"");
  say("\"Not now\" closes it, and it stays away at the next start");

  await page(`${nav}.click()`);
  await press("Create an account");
  await fill([name, password, password]);
  made = true;
  await press("Create account");
  await until("the recovery code", "!!document.querySelector('dialog.account .account-code')?.textContent", 90);
  await press("I have kept it");
  await until("logged in", `${closed} && !${nav}.innerText.includes("Log in")`);
  const file = path.join(data, "account.key");
  const key = JSON.parse(fs.readFileSync(file, "utf8")) as { sealed?: string; plain?: string };
  if (MAC) {
    if (fs.statSync(file).mode & 0o77) throw new Error("others can read the login on the disk");
    say("an account is made, and only this person can read the login on the disk");
  } else {
    if (!key.sealed || key.plain) throw new Error("the login on the disk is not sealed by Windows");
    say("an account is made, and Windows seals the login on the disk");
  }
  await restart();
  await page(`${nav}.click()`);
  await press("Save now", ".account-row");
  await until("saved after the restart", "document.body.innerText.includes('Saved to your account.')");
  say("after a restart it is still logged in and saves");

  await page("window.confirm = () => true");
  await press("Log out", ".account-row");
  await until("logged out", `${nav}.innerText.includes("Log in")`);
  await page(`${nav}.click()`);
  await fill([name, password]);
  await press("Log in");
  await until("logged in again", `${closed} && !${nav}.innerText.includes("Log in")`, 90);
  say("logged out and in again");
  await remove();
  made = false;
  say("the test account is deleted");
} finally {
  if (made) await remove().then(() => console.log("cleaned up"), (e: Error) => console.log("NOT cleaned up:", name, e.message));
}
